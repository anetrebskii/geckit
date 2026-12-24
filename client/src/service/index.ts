import { forRemote, readAccess, remoteAccess } from './remote/access'
import { remoteComputers } from './remote/computers'
import type { RemoteComputers } from './remote/computers'
import { setLiveServer, setTabHandoff } from '../cli/live-view'
import { tabHandoffs } from './remote/tab-handoff'
import { shareRooms } from './remote/share-rooms'
import type { RemoteAccess } from './remote/access'
import { randomBytes } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir, hostname } from 'node:os'

import log from 'electron-log'

import { serviceHandler } from '../core/operator'
import { ownDataDirectory } from '../core/ownership'
import { applyConfigurationImport } from '../core/configuration-transfer'
import { configureCorePlatform, defaultDataDirectory } from '../core/platform'
import { createRuntime } from '../core/runtime'
import { flushPluginLogs } from '../main/sessions/plugin-logs'
import { sessionListUpdates } from '../core/session-list-sync'
import { application } from '../core/application'
import { serveLocal } from '../core/socket'
import { listenRpc } from '../core/rpc'
import type { RpcServer } from '../core/rpc'
import { serviceAccount } from './account'
import type { ServiceAccount } from './account'
import { accountPlaces } from '../shared/account'
import { metPerson } from '../core/people'
import { identities } from '../core/identities'
import { machineName } from '../shared/hosts'
import { whoIsHere } from '../core/here'
import { nativeIdle, nativeRequests, nativeScaler, serviceApplication, serviceSecurity } from './application'
import { serveSecrets } from './secrets'
import type { ServiceEvents, ServiceMethods } from './application'
import { version } from '../shared/version'

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const usage = 'node service.js [--data <directory>] [--source] [--app-home <directory>]'
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) { console.log(usage); return }
  let directory = defaultDataDirectory()
  let source = false
  let appHome: string | undefined
  const seen = new Set<string>()
  for (let index = 0; index < args.length; index++) {
    const flag = args[index]
    if (flag === undefined || seen.has(flag)) throw new Error(`Use ${usage}.`)
    seen.add(flag)
    if (flag === '--source') { source = true; continue }
    const value = args[++index]
    if ((flag !== '--data' && flag !== '--app-home') || !value || value.startsWith('--')) throw new Error(`Use ${usage}.`)
    if (flag === '--data') directory = resolve(value)
    else appHome = resolve(value)
  }
  const script = join(import.meta.dirname, 'cli.js')
  let rpc: RpcServer<ServiceEvents> | undefined
  const native = nativeRequests((id, path) => { if (rpc === undefined || rpc.connections === 0) return false; rpc.broadcast('core:trash', id, path); return true })
  const idler = nativeIdle((id) => { if (rpc === undefined || rpc.connections === 0) return false; rpc.broadcast('core:idle', id); return true })
  const scaler = nativeScaler((id, image, width) => { if (rpc === undefined || rpc.connections === 0) return false; rpc.broadcast('core:scale', id, image, width); return true })
  const fromSource = appHome === undefined || source
  configureCorePlatform({ directory: () => directory, source: () => fromSource, headless: appHome === undefined, command: () => appHome === undefined ? join(directory, 'bin', 'geckit') : join(homedir(), '.geckit', 'bin', source ? 'geckit-local' : 'geckit'), launcher: () => ({ executable: process.execPath, script }), trash: native.trash })
  process.env['GECKIT_DATA'] = directory
  if (appHome !== undefined) process.env['GECKIT_APP_HOME'] = appHome
  log.transports.file.level = false
  const release = await ownDataDirectory(directory)
  log.info('GeckIt service starting', { pid: process.pid, version })
  const tokenPath = join(directory, 'operator-token')
  const token = randomBytes(32).toString('hex')
  let runtime: Awaited<ReturnType<typeof createRuntime>> | undefined
  let listener: ReturnType<typeof serveLocal> | undefined
  let activation: Promise<void> | undefined
  let unsubscribe: (() => void) | undefined
  let remote: RemoteAccess | undefined
  let computers: RemoteComputers | undefined
  let account: ServiceAccount | undefined
  let stopComputers: (() => void) | undefined
  let stopSecrets: (() => void) | undefined
  let rooms: ReturnType<typeof shareRooms> | undefined
  let stopping: Promise<void> | undefined
  const handoffs = tabHandoffs(() => remote?.server()?.name ?? hostname(), (event) => {
    if (rpc === undefined || rpc.connections === 0) return false
    rpc.broadcast('core:tabVideo', event)
    return true
  })
  const stop = (): Promise<void> => stopping ??= (async () => {
    runtime?.stopUpdates()
    setTabHandoff(undefined)
    handoffs.dispose()
    rooms?.dispose()
    remote?.dispose()
    account?.dispose()
    stopSecrets?.()
    stopComputers?.()
    computers?.dispose()
    native.dispose()
    scaler.dispose()
    idler.dispose()
    unsubscribe?.()
    try {
      const results = await Promise.allSettled([listener?.close(), rpc?.close(), activation])
      for (const result of results) if (result.status === 'rejected') throw result.reason
    } finally {
      try { await runtime?.dispose() }
      finally {
        try { await flushPluginLogs(); rmSync(tokenPath, { force: true }) }
        finally { await release() }
      }
    }
  })()
  let started = false
  let requested = false
  // Pending writes and logs finish on their own; a leftover socket or timer must not hold Node until the service manager kills it.
  const shutdown = (): void => {
    requested = true
    if (!started || stopping) return
    // Keep ownership until exit if a handler never settles. Leave room for systemd's 60s deadline.
    const deadline = setTimeout(() => { console.error('GeckIt shutdown timed out.'); process.exit(1) }, 45_000)
    void stop().then(
      () => { console.log('GeckIt service stopped.') },
      (error: Error) => { console.error(error.message); process.exitCode = 1 },
    ).finally(() => {
      clearTimeout(deadline)
      setTimeout(() => process.exit(), 10_000).unref()
    })
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
  try {
    applyConfigurationImport(directory)
    const security = serviceSecurity(directory)
    delete process.env['GECKIT_VAULT_KEY']
    // The paired devices are known before the notes are read, since older ones say a device only by its name.
    readAccess(directory, security)
    runtime = await createRuntime(script, { vault: security.vault, secrets: security.secrets })
    rmSync(tokenPath, { force: true })
    writeFileSync(tokenPath, token, { mode: 0o600, flag: 'wx' })
    const emit = runtime.emit
    const here = whoIsHere((all) => emit('here:changed', all))
    remote = await remoteAccess(runtime, directory, security, application(runtime), scaler.scale, idler.idle, here)
    const access = remote
    // Who is signed in at this computer, kept among the accounts its client ID has had.
    const met = (...who: Parameters<typeof metPerson>): string | undefined => {
      const user = metPerson(...who)
      if (user !== undefined && account !== undefined) identities().client(account.client, machineName(hostname()), user)
      return user
    }
    account = serviceAccount(directory, security, version, (view) => { rpc?.broadcast('account:changed', view); runtime?.sessions.setOwner(view.state === 'signed' ? met(view.person, view.photo) : undefined); here.named() }, accountPlaces(process.env['GECKIT_ACCOUNT_EMULATOR']), (given) => identities().computer(machineName(hostname()), given))
    runtime.sessions.setOwner(met(account.person(), account.view().photo))
    const targetRuntime = runtime
    const linkCompleted = (session: string, text: string): void => {
      if (stopping !== undefined) return
      try {
        if (targetRuntime.sessions.isManager(session)) targetRuntime.manager.linkCompleted(session, text)
        else targetRuntime.sessions.linkCompleted(session, text)
      } catch (error) { log.error('Could not resume after a completed link', error) }
    }
    setLiveServer(() => access.server())
    setTabHandoff(async (target) => {
      const origin = targetRuntime.sessions.requestOrigin(target.conversation)
      const link = await handoffs.issue(target, () => linkCompleted(origin, `GeckIt: Browser tab returned: tab ${target.tab} in geckit:${target.name}. Check the current page and continue the task that requested the handoff.`))
      const paused = targetRuntime.sessions.goalBrowserSignIn(origin, target.name, target.tab, link)
      return { ...link, paused }
    })
    computers = remoteComputers(directory, security)
    const paired = computers
    runtime.setCliTargets({ local: (args) => application(targetRuntime)['cli:product'](args, 'manager'), registry: (args) => {
      const [domain, command, id, ...rest] = args
      if (rest.length > 0) throw new Error('Unsupported registry arguments.')
      if (domain === 'computers' && command === 'list' && id === undefined) return JSON.stringify(paired.list())
      if (domain === 'computers' && command === 'forget' && id !== undefined) return JSON.stringify(paired.forget(id))
      if (domain === 'devices' && command === 'list' && id === undefined) return JSON.stringify(access.devices())
      if (domain === 'devices' && command === 'revoke' && id !== undefined) return JSON.stringify(access.revoke(id) ?? null)
      if (domain === 'access' && command === 'status' && id === undefined) return JSON.stringify({ reachable: access.server() !== undefined })
      if (domain === 'access' && command === 'disable' && id === undefined) return JSON.stringify(access.disable())
      throw new Error('Pairing and authentication require the user on the target; registry supports list/forget, devices list/revoke, access status/disable.')
    }, run: (name, args, authorized) => paired.product(name, args, authorized, 'manager'), list: () => paired.list() })
    stopComputers = computers.serve()
    stopSecrets = serveSecrets({
      source: fromSource,
      sessions: () => targetRuntime.current().sessions,
      origin: (session) => targetRuntime.sessions.requestOrigin(session),
      complete: linkCompleted,
      notice: (session, title, body) => { targetRuntime.emit('chat:notice', { session, title, subtitle: '', body, asks: false }) },
      log: (line) => { console.log(line) },
    })
    listener = serveLocal(directory, serviceHandler(runtime, token, shutdown))
    rpc = listenRpc<ServiceMethods, ServiceEvents>(directory, token, serviceApplication(runtime, directory, security, native, remote, computers, scaler, idler, account, here), {
      drainOnClose: true,
      observeCloseAfter: 'service:bootstrap',
      scoped: ['desktop:time', 'time:mark', 'time:inputClosed', 'here:say', 'here:closed'],
      onScopeClose: (owner) => { targetRuntime.time.desktopClosed(owner); here.lostAll(`desktop:${owner}:`) },
      onSocketClose: (details) => log.info('GeckIt service RPC socket closed', { pid: process.pid, ...details }),
      onAnswered: (method) => {
        if ((method === 'service:shutdownForUpdate' || method === 'service:importConfiguration') && runtime?.sessions.working().length === 0) shutdown()
      },
    })
    rooms = shareRooms(runtime.shares)
    rooms.keep(runtime.shares.rooms())
    let previousSessions = targetRuntime.sessionList().sessions
    let sessionUpdates: ReturnType<typeof sessionListUpdates> | undefined
    unsubscribe = runtime.subscribe((event) => {
      if (event.name === 'chat:sessions') {
        const { sessions, sessionRevision } = targetRuntime.sessionList()
        if (rpc?.hasSubscribers('session-deltas') === true) {
          sessionUpdates ??= sessionListUpdates(previousSessions)
          const change = sessionUpdates(sessions, sessionRevision)
          if (change !== undefined) rpc.broadcastTo('session-deltas', 'desktop:sessionsChanged', change)
        } else sessionUpdates = undefined
        previousSessions = sessions
        rpc?.broadcastTo('legacy', 'chat:sessions', sessions)
        return
      }
      if (event.name === 'peer:shares') rooms?.keep(event.args[0])
      if (event.name === 'core:terminal' && rpc?.connections === 0) {
        const status = event.args[2]
        if (status !== undefined) { try { writeFileSync(status, '1') } catch (error) { console.error(error) } }
        console.warn('Open GeckIt desktop to use a terminal.')
        return
      }
      // Desktop draws Manager as remote clients do; the full view is megabytes and changes on every note.
      if (event.name === 'manager:view') { rpc?.broadcast(event.name, forRemote(event.args[0])); return }
      rpc?.broadcast(event.name, ...event.args)
    })
    await Promise.all([listener.ready, rpc.ready])
    started = true
    if (requested) shutdown()
    else { activation = runtime.start(); await activation; if (!requested) console.log(`GeckIt service ready. ${directory}`) }
  } catch (error) { await stop(); throw error }
}

void main().catch((error: Error) => { console.error(error); process.exitCode = 1 })
