import { actorNow } from './person'
import { ratingReason } from '../shared/ratings'
import type { RatingKind } from '../shared/ratings'
import { knownPerson, removePerson } from './people'
import { identities } from './identities'
import { timeDesktop } from '../shared/time'
import type { TimeDevice } from '../shared/time'
import { version } from '../shared/version'
import { providerChange } from '../main/provider-changes'
import { assertProviderUnused } from '../main/provider-settings'
import type { ChannelScreenRequest } from '../shared/channel-ui'
import type { ProductAuthority } from '../shared/product-cli'
import { dispatchProduct } from './product-cli'
import { createTags, deleteTag, editTag, usedTags } from './tags'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import type { BrowserLocationOverrides, BrowserProxy, ChatSession, TagChange, TaskTag, ViewInput } from '../shared/api'
import type { Answered, ConversationContinuation, CorrectRequest, Recording, SessionMessage, Settings, ShortcutDraft, TranscribeRequest } from '../shared/api'
import { assistantsIn, providerOf, shownProjects, resumeCommand } from '../shared/api'
import type { EmployeeDraft } from '../shared/employees'
import type { HostAnswer, HostDraft } from '../shared/hosts'
import { hostOf, isRemote, machineName } from '../shared/hosts'
import type { LocalAsk } from '../shared/local'
import type { ManagerConfig } from '../shared/manager'
import type { ChannelJson } from '../shared/channels'
import type { ChannelChange, ChannelId, ChannelInspectRequest } from '../shared/channels'
import { recordedNote } from '../shared/recording'
import { commandsFor } from '../main/commands'
import { continueConversation, followUp, prepareConversation, writeConversationExport } from '../main/conversation-export'
import { correct } from '../main/correct'
import { cliPath } from '../main/guide'
import { fileShown } from '../main/file-shown'
import { isThere } from '../main/file-at'
import { projectFiles } from '../main/files'
import { foldersIn } from '../main/folders'
import { fetchGit, gitRepo, gitState } from '../main/git'
import { hostExists, hostFile, hostFiles, hostGit, hostRepo, hostResumeLine, hostTerminal, hostUpload } from '../main/hosts/route'
import { localPort, withPort } from '../main/hosts/forward'
import { keepToken, pushTo } from '../main/push'
import type { SessionNotice } from '../shared/api'
import { localFetch } from '../main/local-page'
import { browserBridgeOn, browserBridgeState, openTest, stopTest } from '../cli/browser'
import { deleteTestProfile, makeTestAccount, updateBrowserLocation, updateBrowserProxy, updateTestProfile } from '../cli/testing'
import { signInLink, viewEnd, viewFrame, viewInput, viewStart } from '../cli/live-view'
import { runCli } from './cli-run'
import { deleteFindModel, fetchFindModel, findModelServer } from '../cli/find-model'
import { localTranscriptionReadiness } from '../main/local-transcription'
import { askOrders, carryOut, saying } from '../main/orders'
import type { Order, Told } from '../main/orders'
import { keepRecording, startRecording, addToRecording, dropRecording } from '../main/recordings'
import { holdShortcut, postponeShortcut, removeShortcut, runShortcut, saveShortcut } from '../main/shortcuts'
import { forgetProject, getSettings, rememberProject, setSettings } from '../main/store'
import type { Sessions } from '../main/sessions'
import { transcribe } from '../main/transcribe'
import { voiceMemosConnection } from '../main/voice-memos'
import { checkVpnIp } from '../main/vpn-ip'
import { fetchSpeechModel, installedSpeechModel, speechModel, whisperCli } from '../main/whisper'
import { voiceActivity } from '../main/silero'
import { cartesiaVoice } from '../main/cartesia'
import { applyReadyPlugin, installPlugin, providerPluginFailures, reinstallFailedPlugin, uninstallPlugin } from '../main/sessions/plugins'
import { instructionsFor, registerProviderInfo } from '../shared/providers'
import type { SessionProvider } from '../shared/api'
import type { CoreRuntime } from './runtime'
import { shortcutVersions } from './configuration'
import { dataDirectory } from './platform'
import { runningSecrets } from './secrets'
import type { SecretEntry, SecretLifetime } from '../shared/secrets'
import type { SealedValue } from '../shared/secret-seal'
import { TURNS, foldFor, turnsOf } from './client-view'

const LOCAL_CHAT_VIEW = new Set(['steps'])

export function uninstallProvider(runtime: Pick<CoreRuntime, 'managerView'> & { readonly sessions: Pick<Sessions, 'providerInUse' | 'setInstructions' | 'refresh'> }, id: string, safe = false): Promise<void> {
  const { sessions } = runtime
  return providerChange(getSettings().providerPlugins.find((one) => one.id === id)?.family, async () => {
    const previous = getSettings()
    const provider = previous.providerPlugins.find((one) => one.id === id)
    if (provider === undefined) {
      if (!providerPluginFailures().some((one) => one.id === id)) throw new Error('Library is not installed.')
      await uninstallPlugin(id)
      setSettings({ providerRemovalPending: true })
      return
    }
    const ownInstructions = instructionsFor(provider) === 'own' && previous.guidePlugins[id] !== false
    const check = (): void => {
      if (!safe) return
      const current = getSettings()
      if (current.chatProviders.includes(provider.family)) throw new Error('Disable this provider explicitly before uninstalling.')
      assertProviderUnused(provider.family, current, { manager: () => runtime.managerView().config, inUse: (family) => sessions.providerInUse(family) })
    }
    check()
    if (ownInstructions) await sessions.setInstructions(provider.family, false, previous.browserNames)
    try { check(); await uninstallPlugin(id) }
    catch (error) {
      if (ownInstructions) void sessions.setInstructions(provider.family, true, previous.browserNames)
      throw error
    }
    const current = getSettings()
    const providerPlugins = current.providerPlugins.filter((one) => one.id !== id)
    const enabled = assistantsIn(current).filter((one) => one !== provider.family)
    const fallback: SessionProvider = provider.runtime === 'codex' ? 'codex' : 'claude'
    const chatProviders: readonly SessionProvider[] = enabled.length > 0 ? enabled : [fallback]
    const chatProvider: SessionProvider = chatProviders.includes(current.chatProvider) ? current.chatProvider : chatProviders[0] ?? fallback
    setSettings({
      providerPlugins,
      providerUpdatesReady: current.providerUpdatesReady.filter((one) => one !== id),
      providerRemovalPending: true,
      chatProviders,
      chatProvider,
      correctProvider: current.correctProvider === provider.family ? chatProvider : current.correctProvider,
    })
    registerProviderInfo(providerPlugins)
    void sessions.refresh(getSettings().projects)
    })
}

export function application(runtime: CoreRuntime) {
  const { sessions, employees, manager, routes, shares, channels, vault } = runtime
  // Voice mode hears pauses and reads aloud here, so every client, this computer's or another's, only sends audio and plays what comes back.
  const activity = voiceActivity()
  const cartesia = cartesiaVoice(join(dataDirectory(), 'cartesia.json'), { isEncryptionAvailable: () => vault.available(), encryptString: (text) => vault.encrypt(text), decryptString: (bytes) => vault.decrypt(bytes) })
  let cutOffered = false
  let planned: { readonly orders: readonly Order[]; readonly told: readonly Told[]; readonly recording?: Recording } | undefined
  const unfavorite = (ids: readonly string[]): void => {
    const favorites = getSettings().favorites
    if (favorites.some((id) => ids.includes(id))) setSettings({ favorites: favorites.filter((id) => !ids.includes(id)) })
  }
  const remove = async (ids: readonly string[]) => { const gone = await sessions.remove(ids); unfavorite(gone); return gone }
  const list = (root: string | undefined, every: readonly string[]) => {
    const where = typeof root === 'string' && root !== '' ? root : undefined
    if (where !== undefined) rememberProject(where)
    return sessions.kept(where === undefined ? every : [where])
  }
  const search = async (asked: string, root: string | undefined, every: readonly string[]) => {
    const roots = typeof root === 'string' && root !== '' ? [root] : every
    const found = await sessions.search(roots, asked)
    return [...sessions.queuedHolding(roots, asked).filter((hit) => !found.some((one) => one.id === hit.id)), ...found].filter((one) => assistantsIn(getSettings()).includes(providerOf(one.id)))
  }
  // Said by the computer that takes it: what a client writes there itself is dropped.
  const signed = ({ by: _said, ...message }: SessionMessage): SessionMessage => ((by) => (by === undefined ? message : { ...message, by }))(actorNow())
  const moved = (origin: 'desktop' | 'phone' | 'geckit') => ((by) => ({ executor: 'user' as const, origin, ...(by === undefined ? {} : { by }) }))(actorNow())
  const typed = (message: SessionMessage, source: 'desktop' | 'phone', device?: TimeDevice): Promise<SessionMessage> => followUp({
    ...signed(message), timeSource: { source, via: 'geckit', by: 'you', device: source === 'desktop' ? timeDesktop(process.platform) : device, chars: message.text.length },
  }, exportDeps())
  const exportDeps = () => ({ directory: join(dataDirectory(), 'conversation-exports'), settings: getSettings, snapshot: (id: string) => sessions.snapshot(id), send: (message: SessionMessage) => sessions.send(signed(message)), upload: (root: string, path: string) => hostUpload(routes, root, path), cli: cliPath() })
  const transfer = (request: ConversationContinuation, copy = false) => {
    const deps = exportDeps()
    return copy ? prepareConversation(request, deps).then((message) => sessions.prepare(signed(message))) : continueConversation(request, deps)
  }
  const forwardLink = async (root: string, href: string) => {
    const id = hostOf(root)
    const port = localPort(href)
    if (id === undefined || port === undefined) return { href }
    const local = await routes.forwards.open(id, port)
    const name = routes.hosts.config(id)?.name ?? id
    if (local === undefined) return { href, problem: `Could not bring ${name}'s ${String(port)} here. Check that ${name} is connected, then open the link again.` }
    return { href: withPort(href, local), ...(local === port ? {} : { moved: `${name}'s ${String(port)} is at ${String(local)} on ${machineName(hostname())}` }) }
  }
  const readOrders = async (said: string, recording?: Recording): Promise<Answered> => {
    planned = undefined
    const projects = getSettings().projects
    const told: Told[] = (await sessions.kept(projects)).map(({ id, title, root, state }) => ({ id, title, root, state }))
    try { await checkVpnIp(getSettings) } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
    const read = await askOrders(said, projects, told, undefined, runtime.hostNamed)
    if (read.error !== undefined) return { ok: false, error: read.error }
    const { orders, lines } = saying(read.orders, projects, told, runtime.hostNamed)
    if (orders.length === 0) return { ok: false, error: `Nothing to do in "${said}"` }
    planned = { orders, told, ...(recording === undefined ? {} : { recording }) }
    return { ok: true, plan: lines, heard: said }
  }
  const executeOrders = async (): Promise<Answered & { readonly open?: string }> => {
    const plan = planned
    planned = undefined
    if (plan === undefined) return { ok: false, error: 'There is nothing waiting to be done' }
    const mode = getSettings().chatMode
    let opened: string | undefined
    const did = await carryOut(plan.orders, getSettings().projects, plan.told, {
      start: async (root, text, goal) => {
        const recording = plan.recording
        if (recording !== undefined) keepRecording()
        const note = recording === undefined ? undefined : recordedNote(recording.seconds, recording.frames, recording.video, isRemote(root))
        const id = await sessions.send(signed({ root, mode, text: note === undefined ? text : `${text}\n\n${note}`, ...(recording === undefined ? {} : { images: recording.frames.map((frame) => frame.image) }) }))
        if (goal !== undefined) await sessions.send({ session: id, root, mode, text: `/goal ${goal}` })
        return id
      },
      say: async (id, text) => { const chat = plan.told.find((one) => one.id === id); if (chat !== undefined) await sessions.send(signed({ session: id, root: chat.root, mode, text })) },
      stop: (id) => sessions.stop(id), mark: (id, status) => sessions.mark(id, status, moved('geckit')),
      open: (id) => { opened = id; runtime.emit('chat:show', id) }, delete: async (id) => { await remove([id]) },
    }, runtime.hostNamed)
    return did.length === 0 ? { ok: false, error: 'None of that could be done' } : { ok: true, text: did.join('\n'), ...(opened === undefined ? {} : { open: opened }) }
  }
  return {
    'service:bootstrap': async () => {
      void sessions.refresh(getSettings().projects).then(() => runtime.refreshManager()).catch(() => undefined)
      const state: Omit<ReturnType<CoreRuntime['current']>, 'sessionRevision'> & { readonly sessionRevision?: number } = runtime.current()
      return { ...state, manager: runtime.managerView(), speech: speechModel(), home: homedir(), platform: process.platform, name: machineName(hostname()), version }
    },
    /** What a remote workspace needs of this computer to start, without the whole state that `service:bootstrap` carries. */
    'service:about': () => ({ speech: speechModel(), home: homedir(), platform: process.platform, name: machineName(hostname()), version }),
    'core:state': () => runtime.current(),
    'core:resume': () => runtime.wake(),
    'settings:get': () => getSettings(),
    // The people are those who connected, so no client writes them.
    'settings:set': ({ people: _people, ...change }: Partial<Settings>) => setSettings(change.analytics === false ? { ...change, client: '' } : change),
    'phone:settings': () => ({ ...getSettings(), profile: '', chatProjects: [], chatAll: true }),
    'phone:list': (root: string | undefined) => list(root, getSettings().projects),
    'phone:search': (asked: string, root: string | undefined) => search(asked, root, getSettings().projects),
    'phone:channelRequest': (id: ChannelId, request: ChannelJson) => channels.request(id, request, 'phone'),
    'employees:list': () => employees.list(),
    'employees:save': (draft: EmployeeDraft) => employees.save(draft),
    'employees:archive': (id: string, revision: number) => employees.archive(id, revision),
    'employees:restore': (id: string, revision: number) => employees.archive(id, revision, false),
    'employees:retryInstructions': () => employees.retryInstructions(),
    'employees:memory': (id: string, cursor?: string) => employees.memory(id, cursor),
    // The view the runtime keeps is current; working it out again took seconds on a long Manager history.
    'manager:view': () => runtime.managerView(),
    'manager:configure': (change: Partial<ManagerConfig>) => runtime.configureManager(change),
    'manager:history': (...args: Parameters<typeof manager.history>) => manager.history(...args),
    'manager:inspect': (...args: Parameters<typeof manager.inspect>) => manager.inspect(...args),
    'manager:sendApp': (request: Parameters<typeof manager.sendApp>[0]) => manager.sendApp(request, 'desktop', timeDesktop(process.platform)),
    'manager:sendAppPhone': (request: Parameters<typeof manager.sendApp>[0], device?: TimeDevice) => manager.sendApp(request, 'phone', device),
    'manager:receipt': (...args: Parameters<typeof manager.receipt>) => manager.receipt(...args),
    'manager:answerApp': (...args: Parameters<typeof manager.answerApp>) => manager.answerApp(...args),
    'manager:answerCard': (...args: Parameters<typeof manager.answerCard>) => manager.answerCard(...args),
    'manager:unfollow': (...args: Parameters<typeof manager.unfollow>) => manager.unfollow(...args),
    'manager:voice-memos': () => voiceMemosConnection({ transcription: () => localTranscriptionReadiness({ cli: whisperCli(), model: installedSpeechModel() }) }, manager.voiceMemosDirectory()),
    'channels:view': () => channels.view(),
    'channels:install': (url: string) => channels.install(url),
    'channels:configure': (id: ChannelId, change: ChannelChange) => channels.configure(id, change),
    'channels:remove': (id: ChannelId) => channels.remove(id),
    'channels:inspect': (id: ChannelId, request: ChannelInspectRequest) => channels.inspect(id, request),
    'channels:checkUpdates': () => channels.checkUpdates(),
    'channels:screen': (id: ChannelId, request: ChannelScreenRequest) => channels.screen(id, request),
    'channels:request': (id: ChannelId, request: ChannelJson) => channels.request(id, request, 'desktop'),
    'correct': (request: CorrectRequest) => correct(request),
    'transcribe': (request: TranscribeRequest) => transcribe(request),
    'speech:model': () => speechModel(),
    'speech:fetch': () => fetchSpeechModel(),
    'vad:install': () => activity.install(),
    'vad:frame': (id: string, samples: Uint8Array, first: boolean) => activity.frame(id, samples, first),
    'vad:end': (id: string) => activity.end(id),
    'cartesia:voice': () => cartesia.voice(),
    'cartesia:save': (key: string, voice: string) => cartesia.save(key, voice),
    'cartesia:remove': () => cartesia.remove(),
    'cartesia:speak': (id: string, text: string) => cartesia.speak(id, text),
    'cartesia:stop': (id: string) => cartesia.stop(id),
    'browser:state': () => browserBridgeState(),
    'browser:fetchModel': () => { if (browserBridgeOn() && findModelServer()) void fetchFindModel() },
    'browser:deleteModel': async () => { if (!browserBridgeOn()) await deleteFindModel() },
    'browser:openTest': async (name: string) => { if (!browserBridgeOn()) throw new Error('Chrome through GeckIt is off. Turn it on in Settings > Web Browser.'); const result = await openTest(name); if (!result.ok) throw new Error(result.said) },
    'browser:deleteTest': async (name: string) => { const stopped = await stopTest(name); if (!stopped.ok) throw new Error(stopped.said); deleteTestProfile(name) },
    'browser:account': (name: string, note: string) => makeTestAccount(name, note, undefined, true),
    'browser:updateTest': (name: string, next: string, note: string) => updateTestProfile(name, next, note),
    'browser:locationSettings': (name: string | null, location: BrowserLocationOverrides) => updateBrowserLocation(name, location),
    'browser:proxySettings': (name: string | null, proxy: BrowserProxy | null) => updateBrowserProxy(name, proxy),
    'browser:signInLink': (name: string) => signInLink(name),
    'browser:viewStart': (name: string, url?: string, token?: string) => viewStart(name, url, token),
    'browser:viewFrame': (name: string) => viewFrame(name),
    'browser:viewInput': (name: string, input: ViewInput) => viewInput(name, input),
    'browser:viewEnd': (name: string) => viewEnd(name),
    'cli:product': (args: readonly string[], authority: ProductAuthority = 'operator'): Promise<string> => dispatchProduct(runtime, args, authority),
    'cli:run': (args: readonly string[]) => runCli(args),
    'voice:video': () => startRecording(),
    'recording:start': (ext: string) => startRecording(ext),
    'recording:part': (part: string) => addToRecording(Buffer.from(part, 'base64')),
    'recording:keep': () => keepRecording(),
    'recording:drop': () => dropRecording(),
    'push:token': (token: string) => keepToken(getSettings().phoneKey, token),
    'push:send': (notice: SessionNotice) => pushTo(getSettings().phoneKey, notice),
    'voice:videoPart': (part: Uint8Array) => addToRecording(part),
    'voice:keepRecording': () => keepRecording(),
    'voice:dropRecording': () => dropRecording(),
    'orders:read': (said: string) => readOrders(said),
    'orders:recorded': async (recording: Recording): Promise<Answered> => {
      const read = await readOrders(`Start this as one task, in the project it is about:\n${recording.text}`, recording)
      const at = planned?.orders.findIndex((one) => one.do === 'start') ?? -1
      const start = planned?.orders[at]
      const line = read.plan?.[at]
      if (planned === undefined || start === undefined || line === undefined) { planned = undefined; return { ok: false, error: 'No folder fits what was said. Name the folder and try again.' } }
      planned = { orders: [start], told: planned.told, recording }
      return { ok: true, plan: [line], heard: recording.text }
    },
    'voice:ask': async (recording: Recording): Promise<Answered> => {
      const id = await sessions.send({ root: '', mode: getSettings().chatMode, text: `${recording.text}\n\n${recordedNote(recording.seconds, recording.frames, recording.video)}`, images: recording.frames.map((frame) => frame.image), question: true })
      keepRecording()
      runtime.emit('chat:show', id)
      return { ok: true }
    },
    'orders:do': () => executeOrders(),
    'orders:cancel': () => { planned = undefined },
    'shortcuts:destinations': () => runtime.channels.shortcutDestinations(),
    'shortcuts:runs': (id?: string) => runtime.shortcutRuns.all(id),
    'shortcuts:history': (id: string) => shortcutVersions(dataDirectory(), id),
    'shortcuts:save': (draft: ShortcutDraft) => saveShortcut(draft),
    'shortcuts:remove': (id: string) => removeShortcut(id),
    'shortcuts:postpone': (id: string, at: number) => postponeShortcut(id, at),
    'shortcuts:hold': (id: string, hold: boolean) => holdShortcut(id, hold),
    'shortcuts:run': (id: string) => runShortcut(id, 'hand'),
    'chat:list': (root: string | undefined) => list(root, shownProjects(getSettings())),
    'chat:listStatus': () => sessions.listStatus(),
    'chat:search': (asked: string, root: string | undefined) => search(asked, root, shownProjects(getSettings())),
    'chat:hidden': (older: boolean) => sessions.hidden(getSettings().projects, older),
    'chat:forgetProject': (root: string) => forgetProject(root),
    'chat:rememberProject': (root: string) => rememberProject(root),
    'chat:delete': (ids: readonly string[]) => remove(ids),
    'chat:hide': (id: string) => { sessions.hide(id); unfavorite([id]) },
    'chat:exportConversation': async (id: string) => writeConversationExport(await sessions.snapshot(id), join(dataDirectory(), 'conversation-exports')),
    'chat:continueConversation': (request: ConversationContinuation) => transfer(request),
    'chat:copyConversation': (request: ConversationContinuation) => transfer(request, true),
    'chat:waiting': async (id: string) => (await sessions.items(id)).findLast((item) => item.kind === 'card' && item.card.answered === undefined),
    'chat:cutOff': () => { if (cutOffered) return []; cutOffered = true; return sessions.cutOff().filter((one) => routes.runs.get(one.id) === undefined) },
    'chat:proceed': async (ids: readonly string[]) => { await Promise.all(ids.map((id) => sessions.proceed(id))) },
    'lineup:state': () => runtime.current().lineup,
    'chat:terminalCommand': (id: string, root: string) => { const line = resumeCommand(id); if (line === undefined) return undefined; sessions.handOver(id); return { root: isRemote(root) ? homedir() : root, line: isRemote(root) ? hostTerminal(routes, root, line) : line } },
    'hosts:terminalCommand': (id: string, run: string | undefined) => routes.hosts.terminalCommand(id, undefined, run),
    'chat:plan': () => { void sessions.measure(); return sessions.plan() },
    'chat:plans': () => runtime.plans.asked(),
    'chat:git': async (root: string) => { if (isRemote(root)) return hostGit(routes, root); const state = await gitState(root); if (state?.upstream !== undefined) void fetchGit(root).then(async (done) => { if (done) runtime.emit('chat:git', { root, state: await gitState(root) }) }); return state },
    'chat:upload': (root: string, path: string) => isRemote(root) ? hostUpload(routes, root, path) : { path },
    'chat:exists': (root: string, path: string) => isRemote(root) ? hostExists(routes, root, path) : isThere(root, path),
    'chat:file': (root: string, path: string) => isRemote(root) ? hostFile(routes, root, path) : fileShown(root, path),
    'chat:repo': (root: string) => isRemote(root) ? hostRepo(routes, root) : gitRepo(root),
    'chat:files': (root: string) => isRemote(root) ? hostFiles(routes, root) : projectFiles(root),
    'chat:commands': (root: string) => commandsFor(root),
    'chat:folders': (path: string | undefined) => foldersIn(path),
    'chat:firstAsked': async (id: string) => { const first = (await sessions.items(id)).find((item) => item.kind === 'mine'); return first?.kind === 'mine' ? first.text : '' },
    'local:fetch': (asked: LocalAsk) => localFetch(asked),
    'share:rooms': () => shares.rooms(),
    'share:about': (id: string) => shares.about(id),
    'share:fetch': (id: string, asked: LocalAsk) => shares.fetch(id, asked),
    'share:read': (id: string, path: string) => shares.read(id, path),
    'secrets:list': async () => { const secrets = runningSecrets(); if (secrets === undefined) throw new Error('Secrets are not started yet.'); return (await secrets.list()).secrets },
    'secrets:history': async (name: string) => { const secrets = runningSecrets(); if (secrets === undefined) throw new Error('Secrets are not started yet.'); const key = (id: string): string => id.split(':').pop() ?? id; const titles = new Map(runtime.current().sessions.map((one) => [key(one.id), one.title])); return (await secrets.history(name, 20)).records.map((one) => one.taskId === undefined ? one : { ...one, taskId: titles.get(key(one.taskId)) ?? 'a finished conversation' }) },
    'secrets:revoke': async (name: string) => { const secrets = runningSecrets(); if (secrets === undefined) throw new Error('Secrets are not started yet.'); return (await secrets.revoke(name)).removed },
    'secrets:prepare': async (entry: SecretEntry) => { const secrets = runningSecrets(); if (secrets === undefined) throw new Error('Secrets are not started yet.'); return secrets.prepareEntry(entry) },
    'secrets:save': async (requestId: string, ciphertext: SealedValue, lifetime: SecretLifetime) => { const secrets = runningSecrets(); if (secrets === undefined) throw new Error('Secrets are not started yet.'); return (await secrets.saveEntry(requestId, ciphertext, lifetime)).name },
    'secrets:update': async (entry: SecretEntry) => { const secrets = runningSecrets(); if (secrets === undefined) throw new Error('Secrets are not started yet.'); return (await secrets.updateEntry(entry)).name },
    'secrets:status': async (): Promise<{ readonly store?: string; readonly locked?: boolean; readonly problem?: string }> => { const secrets = runningSecrets(); if (secrets === undefined) return { problem: 'the secrets broker has not started' }; try { const status = await secrets.status(); return { store: status.store, locked: status.locked } } catch (error) { return { problem: (error as Error).message } } },
    'hosts:list': () => routes.hosts.views(),
    'hosts:known': () => routes.hosts.known(),
    'hosts:check': (draft: HostDraft) => routes.hosts.check(draft),
    'hosts:update': (id: string, draft: HostDraft) => routes.hosts.update(id, draft),
    'hosts:remove': (id: string) => { routes.forwards.closeHost(id); return routes.hosts.remove(id) },
    'hosts:forget': (id: string) => routes.hosts.forget(id),
    'hosts:connect': (id: string) => routes.hosts.connect(id),
    'hosts:reconnect': (id: string) => routes.hosts.reconnect(id),
    'hosts:disconnect': (id: string) => { routes.forwards.closeHost(id); routes.hosts.disconnect(id) },
    'hosts:folders': (id: string, path: string | undefined) => routes.hosts.folders(id, path),
    'hosts:addFolder': (id: string, path: string) => routes.hosts.addFolder(id, path),
    'hosts:addFolderSaying': (id: string, path: string) => routes.hosts.addFolderSaying(id, path),
    'hosts:prompts': () => routes.hosts.prompts(),
    'hosts:answer': (answer: HostAnswer) => routes.hosts.answer(answer),
    'hosts:install': (id: string) => routes.hosts.install(id),
    'hosts:trustNewKey': (id: string) => routes.hosts.trustNewKey(id),
    'hosts:running': (id: string) => routes.hosts.running(id),
    'hosts:working': (id: string) => sessions.ids((root) => hostOf(root) === id).filter((one) => sessions.busy(one)).length,
    'hosts:conversations': (id: string) => sessions.ids((root) => hostOf(root) === id).length,
    'hosts:terminal': (id: string, run: string | undefined) => { const line = routes.hosts.terminalCommand(id, undefined, run); if (line !== undefined) runtime.emit('core:terminal', homedir(), line) },
    'hosts:resumeLine': (root: string, id: string) => hostResumeLine(routes, root, id),
    'hosts:forwardLink': (root: string, href: string) => forwardLink(root, href),
    'chat:account': (...args: Parameters<Sessions['account']>) => sessions.account(...args),
    'chat:signIn': (provider: SessionProvider) => runtime.signIns.start(provider),
    'chat:signInCode': (provider: SessionProvider, code: string) => { runtime.signIns.enter(provider, code) },
    'chat:signInCancel': (provider: SessionProvider) => { runtime.signIns.cancel(provider) },
    'chat:taskUsage': (provider: Parameters<Sessions['taskUsage']>[0], query: Parameters<Sessions['taskUsage']>[2]) =>
      sessions.taskUsage(provider, getSettings().projects, query),
    'chat:models': (...args: Parameters<Sessions['models']>) => sessions.models(...args),
    'chat:bring': (...args: Parameters<Sessions['bring']>) => sessions.bring(...args),
    'chat:items': (...args: Parameters<Sessions['items']>) => sessions.items(...args),
    /** What a client view reads of a conversation, the Manager's included. */
    'chat:viewItems': (id: string) => sessions.isManager(id) ? sessions.inspectManager(id) : sessions.items(id),
    'chat:viewRecentItems': async (id: string) => {
      const items = await sessions.recentItems(id, TURNS)
      return items === undefined ? undefined : turnsOf(foldFor(LOCAL_CHAT_VIEW, id, items), TURNS).items
    },
    'chat:schedule': async (message: Parameters<Sessions['schedule']>[0]) => sessions.schedule(await followUp(signed(message), exportDeps())),
    'chat:preparedDraft': (...args: Parameters<Sessions['preparedDraft']>) => sessions.preparedDraft(...args),
    'chat:savePreparedDraft': (...args: Parameters<Sessions['savePreparedDraft']>) => sessions.savePreparedDraft(...args),
    'chat:links': (...args: Parameters<Sessions['links']>) => sessions.links(...args),
    'chat:steer': (...args: Parameters<Sessions['steer']>) => sessions.steer(...args),
    'chat:retry': (...args: Parameters<Sessions['retry']>) => sessions.retry(...args),
    'chat:retryVpn': () => sessions.retryVpn(),
    'chat:send': async (message: SessionMessage, source: 'desktop' | 'phone' = 'desktop', device?: TimeDevice) => sessions.send(await typed(message, source, device)),
    'chat:answer': (...args: Parameters<Sessions['answer']>) => sessions.answer(...args),
    'chat:answerRequest': (...args: Parameters<Sessions['answerRequest']>) => sessions.answerRequest(...args),
    'chat:startAll': (...args: Parameters<Sessions['startAll']>) => sessions.startAll(...args),
    'chat:answerTeamRequest': (...args: Parameters<Sessions['answerTeamRequest']>) => sessions.answerTeamRequest(...args),
    'chat:resumeGoalSafeguard': async (id: string, message?: SessionMessage, source: 'desktop' | 'phone' = 'desktop', device?: TimeDevice) =>
      sessions.resumeGoalSafeguard(id, message === undefined ? undefined : await typed(message, source, device)),
    'chat:goalSignInLink': (id: string) => sessions.goalSignInLink(id),
    'chat:stop': (...args: Parameters<Sessions['stop']>) => sessions.stop(...args),
    'chat:unqueue': (...args: Parameters<Sessions['unqueue']>) => sessions.unqueue(...args),
    'chat:injectQueued': (id: string, queued: string) => sessions.injectQueued(id, queued),
    'chat:queuedPicture': (...args: Parameters<Sessions['queuedPicture']>) => sessions.queuedPicture(...args),
    'chat:requeue': (...args: Parameters<Sessions['requeue']>) => sessions.requeue(...args),
    'chat:reorderQueued': (...args: Parameters<Sessions['reorderQueued']>) => sessions.reorderQueued(...args),
    'chat:delegate': (id: string, queued: string, history: boolean) => sessions.delegate(id, queued, history),
    'chat:mode': (...args: Parameters<Sessions['mode']>) => sessions.mode(...args),
    'chat:transport': (...args: Parameters<Sessions['transport']>) => sessions.transport(...args),
    'chat:rename': (...args: Parameters<Sessions['rename']>) => sessions.rename(...args),
    'chat:setChecklist': (id: string, checklist: Parameters<Sessions['setChecklist']>[1], edit?: Parameters<Sessions['setChecklist']>[2]) => sessions.setChecklist(id, checklist, edit, moved('geckit')),
    'chat:skipCompact': (id: string, deadline: number) => sessions.skipCompact(id, deadline),
    // In progress comes as null over a remote link.
    'chat:mark': (id: string, status: Parameters<Sessions['mark']>[1] | null, subtasks?: boolean) => sessions.mark(id, status ?? undefined, moved('desktop'), { subtasks: subtasks === true }),
    'chat:markPhone': (id: string, status: Parameters<Sessions['mark']>[1] | null, subtasks?: boolean) => sessions.mark(id, status ?? undefined, moved('phone'), { subtasks: subtasks === true }),
    'chat:keep': (...args: Parameters<Sessions['keep']>) => sessions.keep(...args),
    'chat:followParent': (...args: Parameters<Sessions['followParent']>) => sessions.followParent(...args),
    'chat:watching': (id: ChatSession['id'] | undefined) => sessions.watching(id, actorNow()),
    'chat:read': (id: ChatSession['id']) => sessions.read(id, actorNow()),
    'chat:remote': (...args: Parameters<Sessions['remote']>) => sessions.remote(...args),
    'chat:handOver': (...args: Parameters<Sessions['handOver']>) => sessions.handOver(...args),
    'chat:shell': (...args: Parameters<Sessions['shell']>) => sessions.shell(...args),
    'chat:stopShell': (...args: Parameters<Sessions['stopShell']>) => sessions.stopShell(...args),
    'chat:typeShell': (...args: Parameters<Sessions['typeShell']>) => sessions.typeShell(...args),
    'chat:toBackground': (...args: Parameters<Sessions['toBackground']>) => sessions.toBackground(...args),
    'chat:stopTask': (...args: Parameters<Sessions['stopTask']>) => sessions.stopTask(...args),
    'chat:clearTask': (...args: Parameters<Sessions['clearTask']>) => sessions.clearTask(...args),
    'chat:taskOutput': (...args: Parameters<Sessions['taskOutput']>) => sessions.taskOutput(...args),
    'chat:assignEmployee': (...args: Parameters<Sessions['assignEmployee']>) => sessions.assignEmployee(...args),
    'chat:tag': (ids: readonly ChatSession['id'][], change: TagChange) => {
      const settings = getSettings()
      const made = createTags(settings.taskTags, change.create ?? [], Date.now())
      const add = [...(change.add ?? []).filter((id) => made.catalog.some((one) => one.id === id)), ...made.tags.map((one) => one.id)]
      sessions.setTags(ids, add, change.remove ?? [])
      setSettings({ taskTags: usedTags(made.catalog, add, Date.now()) })
      return made.tags
    },
    // By ID, or by email from a client that knows no ID.
    'chat:assignPerson': (ids: readonly ChatSession['id'][], who: string | null) => {
      const person = who === null ? undefined : knownPerson(who)
      if (who !== null && person === undefined) throw new Error('This person has not signed in and connected to this computer.')
      sessions.assignPerson(ids, person?.id)
    },
    // Given, switched, or taken back with null; the reason only with a 👎.
    'chat:rate': (id: ChatSession['id'], answer: string, kind: RatingKind | null, reason?: string | null) => {
      if (typeof id !== 'string' || typeof answer !== 'string' || (kind !== null && kind !== 'up' && kind !== 'down')) throw new Error('Rate an answer with up, down or null.')
      sessions.rate(id, answer, kind ?? undefined, ratingReason(reason), actorNow() ?? {})
    },
    'chat:readAs': (reads: readonly (readonly [ChatSession['id'], number])[]) => {
      const { client, user } = actorNow() ?? {}
      // A device nobody is signed in on has no one to share its reading with.
      if (user === undefined || !Array.isArray(reads)) return
      sessions.readAs({ ...(client === undefined ? {} : { client }), user }, reads.filter((one) => Array.isArray(one) && typeof one[0] === 'string' && Number.isFinite(one[1])))
    },
    'people:remove': (who: string) => removePerson(who),
    'people:photos': () => identities().photos(),
    /** The names behind the IDs a client keeps by itself, as its unsent comments do, and who it is taken for. */
    'people:names': () => identities().names(actorNow()),
    'tags:edit': (id: TaskTag['id'], change: { readonly name?: string; readonly color?: number }) => {
      const taskTags = editTag(getSettings().taskTags, id, change)
      setSettings({ taskTags })
      return taskTags.find((one) => one.id === id)
    },
    'tags:delete': (id: TaskTag['id']) => {
      const settings = getSettings()
      const removedFrom = sessions.stripTag(id)
      const { catalog, filter } = deleteTag(settings.taskTags, settings.tagFilter, id)
      setSettings({ taskTags: catalog, tagFilter: filter })
      return { removedFrom }
    },
    'chat:link': (...args: Parameters<Sessions['link']>) => sessions.link(...args),
    'chat:taskId': (...args: Parameters<Sessions['taskId']>) => sessions.taskId(...args),
    'chat:snapshot': (...args: Parameters<Sessions['snapshot']>) => sessions.snapshot(...args),
    'chat:prepare': (message: SessionMessage) => sessions.prepare(signed(message)),
    'manager:pause': (...args: Parameters<typeof manager.pause>) => manager.pause(...args),
    'manager:stop': (...args: Parameters<typeof manager.stop>) => manager.stop(...args),
    'manager:setModel': (...args: Parameters<typeof manager.setModel>) => manager.setModel(...args),
    'manager:rename': (...args: Parameters<typeof manager.rename>) => manager.rename(...args),
    'manager:resume': (...args: Parameters<typeof manager.resume>) => manager.resume(...args),
    'manager:retry': (...args: Parameters<typeof manager.retry>) => manager.retry(...args),
    'manager:restart': (...args: Parameters<typeof manager.restart>) => manager.restart(...args),
    'manager:compact': (...args: Parameters<typeof manager.compact>) => manager.compact(...args),
    'manager:send': (text: string) => manager.send(text),
    'manager:answer': (id: string, choice: string) => manager.answer(id, choice),
    'chat:installProvider': async (url: string, enable = true) => providerChange(undefined, async () => {
    const installed = await installPlugin(url)
    sessions.addProvider(installed.provider)
    const enabled = assistantsIn(getSettings())
    setSettings({ providerPlugins: [...getSettings().providerPlugins, installed.info], chatProviders: !enable || enabled.includes(installed.provider.family) ? enabled : [...enabled, installed.provider.family] })
    registerProviderInfo(getSettings().providerPlugins)
    void sessions.refresh(getSettings().projects)
    return installed.info
    }),
    'chat:reinstallProvider': async (id: string, enable = true) => providerChange(getSettings().providerPlugins.find((one) => one.id === id)?.family, async () => {
    const reinstalled = await reinstallFailedPlugin(id)
    sessions.addProvider(reinstalled.provider)
    const previous = getSettings()
    const enabled = assistantsIn(previous)
    const providerPlugins = [...previous.providerPlugins.filter((one) => one.id !== reinstalled.info.id), reinstalled.info]
    setSettings({ providerPlugins, providerUpdatesReady: previous.providerUpdatesReady.filter((one) => one !== reinstalled.info.id), chatProviders: !enable || enabled.includes(reinstalled.info.family) ? enabled : [...enabled, reinstalled.info.family] })
    registerProviderInfo(providerPlugins)
    void sessions.refresh(getSettings().projects)
    return reinstalled.info
    }),
    'chat:uninstallProvider': (id: string, safe = false) => uninstallProvider(runtime, id, safe),
    'chat:applyProviderUpdate': async (id: string) => providerChange(getSettings().providerPlugins.find((one) => one.id === id)?.family, async () => {
    const previous = getSettings()
    if (!previous.providerUpdatesReady.includes(id)) throw new Error('No update is ready for this library. Check for updates and try again.')
    const updated = await applyReadyPlugin(id)
    sessions.replaceProvider(updated.provider)
    const current = getSettings()
    const providerPlugins = current.providerPlugins.map((one) => one.id === id ? updated.info : one)
    setSettings({ providerPlugins, providerUpdatesReady: current.providerUpdatesReady.filter((one) => one !== id) })
    registerProviderInfo(providerPlugins)
    void sessions.refresh(getSettings().projects)
    return updated.info
    }),
    'chat:checkProviderUpdates': () => runtime.checkProviderUpdates(),
    'chat:providerPluginFailures': () => providerPluginFailures(),
  }
}

export type CoreMethods = ReturnType<typeof application>
export type ServiceSnapshot = Awaited<ReturnType<CoreMethods['service:bootstrap']>>
