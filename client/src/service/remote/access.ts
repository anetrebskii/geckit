import type { CoreRuntime } from '../../core/runtime'
import type { SessionMessage } from '../../shared/api'
import { asActor } from '../../core/person'
import { metPerson } from '../../core/people'
import { identities } from '../../core/identities'
import { guestOf, personOf, photoOf } from '../../shared/account'
import type { Actor, Person } from '../../shared/account'
import type { ManagerSendRequest } from '../../shared/manager'
import type { TimeMarkInput } from '../../shared/time'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import type { ServiceSecurity } from '../application'
import { getSettings } from '../../main/store'
import { managerProjects } from '../../shared/manager'
import { newKey, SIGNAL } from '../../shared/pairing'
import { identity, phraseOf, sign, transcript, trustProof, verify } from '../../shared/remote/identity'
import { CODE_TTL, invitationLink, REMOTE_PROTOCOL, requestOf, validSignal } from '../../shared/remote/protocol'
import { stringifyRemote } from '../../shared/remote/codec'
import type { RemoteChannel, RemoteIdentity, RemoteRequest, RemoteResponse, RemoteResult, RemoteServer, RemoteTrust } from '../../shared/remote/protocol'
import { observation } from './gateway'
import type { CoreMethods } from '../../core/application'
import type { CoreEvent } from '../../core/events'
import type { ObservationRuntime } from './gateway'
import { disposeTransport, nodeListen } from './transport'
import { coalesceEvents } from '../../shared/remote/coalesce'
import { CAN, clientView } from '../../core/client-view'
import type { ClientView } from '../../core/client-view'
import type { WhoIsHere } from '../../core/here'
import type { ChatSession, SessionImage, SessionNotice } from '../../shared/api'
// Past these a request to a remote client is said in the log, to find what makes a connect slow.
const SLOW_CALL = 500
const LARGE = 256 * 1024
// The Manager's view is large and changes often, so a remote client gets its latest at most this often, and only when it changed.
const MANAGER_EVERY = 3000
/** A conversation in the Manager view as Manager's screens read it; the rest of it reaches a client through the list. */
const slim = (one: ChatSession): ChatSession => ({ id: one.id, root: one.root, title: one.title, stands: one.stands, state: one.state, at: one.at, here: one.here, mode: one.mode, ...(one.status === undefined ? {} : { status: one.status }), ...(one.model === undefined ? {} : { model: one.model }), ...(one.spend === undefined ? {} : { spend: one.spend }), ...(one.chosen === undefined ? {} : { chosen: one.chosen }), ...(one.retryNotice === undefined ? {} : { retryNotice: one.retryNotice }), ...(one.manager === undefined ? {} : { manager: one.manager }) })
/** Task rows use checklist titles, progress and completion, so the check instructions can stay on the host. */
function slimWorker(one: ChatSession): ChatSession {
  const row = slim(one)
  const checklist = one.checklist
  if (checklist === undefined || checklist.items.length === 0) return row
  const items = checklist.items.map(({ description: _description, command: _command, ...item }) => item)
  return { ...row, checklist: { items, ...(checklist.rechecked === true ? { rechecked: true } : {}) } }
}

/** The Manager's view as a remote client draws it: its activity log is shown nowhere, and its conversations carry only what Manager's screens read. */
export function forRemote(view: ManagerView): ManagerView {
  const lean: ManagerView = { ...view, activity: [], workers: view.workers.map(slimWorker), ...(view.session === undefined ? {} : { session: slim(view.session) }), ...(view.threads === undefined ? {} : { threads: view.threads.map((thread) => thread.conversation === undefined ? thread : { ...thread, conversation: slim(thread.conversation) }) }) }
  const size = JSON.stringify(lean).length
  if (size > LARGE) console.warn(`Remote Manager view is ${String(Math.round(size / 1024))} KB: ${Object.entries(lean).map(([key, value]) => `${key} ${String(Math.round(JSON.stringify(value ?? null).length / 1024))} KB`).join(', ')}`)
  return lean
}
import type { ManagerView } from '../../shared/manager'
import { pushWith, tokenOf } from '../../main/push'
interface Device { readonly id: string; readonly name: string; readonly publicKey: string; readonly key: string; readonly projects: readonly string[]; readonly manager: boolean; readonly created: number; readonly seen?: number; readonly revoked?: number; readonly full?: true; readonly push?: readonly string[]; /** The ID of who is signed in on it, as it says: someone to name, and no proof of anything. */ readonly user?: string; /** The IP address it was last connected from, where the link told it. */ readonly address?: string | undefined }
interface AccessRecord { readonly server: RemoteServer; readonly identity: RemoteIdentity; readonly enabled: boolean; readonly signal: string; readonly devices: readonly Device[] }
interface Invitation { readonly id: string; readonly key: string; readonly expires: number; readonly projects: readonly string[]; readonly manager: boolean; readonly full?: true; consumed: string | undefined; readonly stop: () => void }
interface Pending { readonly id: string; readonly name: string; readonly publicKey: string; readonly phrase: string; readonly invitation: Invitation; readonly approve: (device: Device) => Promise<void>; readonly close: () => void }
function writeAccess(directory: string, security: ServiceSecurity, record: AccessRecord): void {
  const path = join(directory, 'remote-access.sealed')
  writeFileSync(`${path}.new`, security.vault.encrypt(JSON.stringify(record)), { mode: 0o600 })
  renameSync(`${path}.new`, path)
}
/** The devices and trust as kept, each device known by its ID from here on; nothing where it cannot be opened. */
export function readAccess(directory: string, security: ServiceSecurity): AccessRecord | undefined {
  const path = join(directory, 'remote-access.sealed')
  if (!existsSync(path)) return undefined
  let record: AccessRecord
  try { record = JSON.parse(security.vault.decrypt(readFileSync(path))) as AccessRecord }
  catch { console.warn('Remote access is locked; existing trust was preserved.'); return undefined }
  const people = identities(directory)
  // Builds before 2026-12-24 kept a name and an email on the device.
  const devices = record.devices.map((one: Device & { readonly person?: Person }): Device => {
    const { person, ...device } = one
    return person === undefined ? one : { ...device, ...people.converted(person) }
  })
  for (const one of devices) people.client(one.id, one.name, one.user)
  if (devices.every((one, at) => one === record.devices[at])) return record
  const converted = { ...record, devices }
  people.save()
  writeAccess(directory, security, converted)
  return converted
}
/** Scales a picture to the width a client draws it, where something on this computer can. */
export type PictureScaler = (image: SessionImage, width: number) => Promise<SessionImage>
export async function remoteAccess(runtime: ObservationRuntime & Partial<Pick<CoreRuntime, 'time'>>, directory: string, security: ServiceSecurity, core?: Partial<CoreMethods>, scale?: PictureScaler, idle?: () => Promise<boolean>, here?: WhoIsHere) {
  const path = join(directory, 'remote-access.sealed')
  const people = identities(directory)
  let record = readAccess(directory, security)
  const actorOf = ({ id, user }: Device): Actor => ({ client: id, ...(user === undefined ? {} : { user }) })
  const nameOf = (one: Device): Person => people.named(actorOf(one)) ?? guestOf(one)
  const personIn = (user: string | undefined): { readonly person?: Person } => ((person) => (person === undefined ? {} : { person }))(people.person(user))
  const pending = new Map<string, Pending>()
  const invitations = new Map<string, Invitation>()
  const listeners = new Map<string, () => void>()
  const channels = new Map<string, Set<RemoteChannel>>()
  let gateway: ReturnType<typeof observation> | undefined
  let disposed = false
  const save = (): void => {
    if (record === undefined) throw new Error('Remote access is not initialized.')
    writeAccess(directory, security, record)
  }
  // A phone open on this server is told what happens there; one that is not, or is in the background, gets a push when nobody is at this computer.
  const away = new Set<RemoteChannel>()
  // When a device was last connected and from where, saved at most once a minute from one address so a link that keeps dropping does not keep writing.
  const touch = (id: string, { address }: Pick<RemoteChannel, 'address'>): void => {
    const now = Date.now()
    if (record === undefined || !record.devices.some((one) => one.id === id && (one.address !== address || now - (one.seen ?? 0) > 60_000))) return
    record = { ...record, devices: record.devices.map((one) => (one.id === id ? { ...one, seen: now, address } : one)) }
    try { save() } catch (error) { console.warn(`When a device was seen was not saved: ${String(error)}`) }
  }
  const present = (id: string): boolean => [...(channels.get(id) ?? [])].some((one) => !away.has(one))
  const pushNotice = async (notice: SessionNotice): Promise<void> => {
    if (notice.session === '' || record?.enabled !== true) return
    const wanted = record.devices.filter((one) => one.full === true && one.revoked === undefined && (one.push?.length ?? 0) > 0 && !present(one.id))
    if (wanted.length === 0) return
    // A phone someone is signed in on waits only while they are at a computer, which the push service knows; one nobody is waits while this computer is used.
    const used = idle !== undefined && wanted.some((one) => one.user === undefined) && !(await idle())
    for (const one of wanted) {
      if (used && one.user === undefined) continue
      // The phone may have reopened or lost access while the desktop was answering.
      if (disposed || !record.enabled) return
      if (present(one.id) || !record.devices.some((device) => device.id === one.id && device.revoked === undefined)) continue
      const gone = await pushWith(one.key, one.push ?? [], notice)
      const current: AccessRecord | undefined = record
      if (gone.length === 0 || current === undefined) continue
      record = { ...current, devices: current.devices.map((device) => (device.id === one.id ? { ...device, push: (device.push ?? []).filter((token) => !gone.includes(token)) } : device)) }
      save()
    }
  }
  const stopNotices = runtime.subscribe((event: CoreEvent) => { if (event.name === 'chat:notice') void pushNotice(event.args[0]).catch((error: unknown) => console.warn(`A push was not sent: ${String(error)}`)) })
  const active = (): AccessRecord => { if (record === undefined || !record.enabled) throw new Error('Enable remote access first.'); return record }
  const send = (channel: RemoteChannel, message: RemoteResponse): void => {
    const text = stringifyRemote(message)
    channel.send(text)
    // A large message to a remote client is what makes it slow, so it is said with what it was.
    if (text.length > LARGE) console.warn(`Remote ${message.type === 'core-event' ? `event ${message.event.name}` : message.type} sent ${String(Math.round(text.length / 1024))} KB`)
  }
  const timed = (what: string, from: number): void => { const took = Date.now() - from; if (took > SLOW_CALL) console.warn(`Remote ${what} took ${String(took)} ms`) }
  const refuse = (channel: RemoteChannel, code: Extract<RemoteResponse, { type: 'error' }>['code'], message: string): void => { console.warn(`Remote client refused (${code}): ${message}`); send(channel, { type: 'error', code, message }); setTimeout(() => channel.close(), 100) }
  const serve = (channel: RemoteChannel, invitation?: Invitation, trusted?: Device): void => {
    const server = record?.server
    if (server === undefined || disposed) { channel.close(); return }
    const challenge = newKey()
    let device: Device | undefined
    let authenticating = false
    let ended = false
    let requests = 0
    let stopChanges: (() => void) | undefined
    let stopEvents: (() => void) | undefined
    let requestId: string | undefined
    let updateTimer: ReturnType<typeof setTimeout> | undefined
    let flushTimer: ReturnType<typeof setTimeout> | undefined
    let queued: CoreEvent[] = []
    let managerTimer: ReturnType<typeof setTimeout> | undefined
    let managerLatest: CoreEvent | undefined
    let managerSent = ''
    const sendManager = (): void => {
      managerTimer = undefined
      const event = managerLatest
      managerLatest = undefined
      if (ended || event === undefined) return
      const lean = forRemote(event.args[0] as ManagerView)
      const text = JSON.stringify(lean)
      if (text === managerSent) return
      managerSent = text
      send(channel, { type: 'core-event', event: { ...event, args: [lean] } as CoreEvent })
    }
    // This link's own window among those who are here; a device can have several.
    const window = randomUUID()
    let view: ClientView | undefined
    let phone: 'iphone' | 'android' | undefined
    // Events go out in batches, so a streaming conversation sends its latest state rather than every step of it.
    const flush = (): void => { flushTimer = undefined; const batch = coalesceEvents(queued); queued = []; if (!ended) for (const event of batch) send(channel, { type: 'core-event', event }) }
    const timeout = setTimeout(() => { if (device === undefined) refuse(channel, 'expired', 'Code expired. Create a new code on the server.') }, invitation === undefined ? 15_000 : Math.max(1, invitation.expires - Date.now()))
    const end = (): void => { if (ended) return; ended = true; clearTimeout(timeout); if (updateTimer !== undefined) clearTimeout(updateTimer); clearTimeout(flushTimer); clearTimeout(managerTimer); queued = []; stopChanges?.(); stopEvents?.(); view?.dispose(); away.delete(channel); here?.lost(window); if (requestId !== undefined) pending.delete(requestId); if (device !== undefined) { channels.get(device.id)?.delete(channel); touch(device.id, channel) } }
    channel.onClose(end)
    const establish = async (one: Device, text: string): Promise<void> => {
      if (ended) return
      device = one
      clearTimeout(timeout)
      const held = channels.get(one.id) ?? new Set<RemoteChannel>()
      held.add(channel); channels.set(one.id, held)
      touch(one.id, channel)
      const trust: RemoteTrust = { server, device: one.id, key: one.key, signal: active().signal, projects: one.projects, manager: one.manager, ...(one.full ? { full: true } : {}) }
      const proof = await sign(active().identity, trustProof(text, trust))
      if (ended || !record?.enabled || record.devices.find((device) => device.id === one.id)?.revoked !== undefined) { channel.close(); return }
      send(channel, { type: 'trusted', trust, proof })
      const live = (): boolean => !ended && record?.enabled === true && record.devices.some((current) => current.id === one.id && current.revoked === undefined)
      if (one.full && core?.['chat:items'] !== undefined) {
        const items = core['chat:viewItems'] ?? core['chat:items']
        const queuedPicture = core['chat:queuedPicture']
        view = clientView({
          items: (id) => items(id),
          queuedPicture: async (id, message, index) => (await queuedPicture?.(id, message, index)) ?? undefined,
          ...(scale === undefined ? {} : { scale }),
        }, CAN, (event) => { if (live()) send(channel, { type: 'core-event', event: event as CoreEvent }) })
      }
      if (one.full) stopEvents = runtime.subscribe((event: CoreEvent) => {
        if (!live() || event.name === 'time:changed' || view?.event(event) === true) return
        if (event.name === 'manager:view') { managerLatest = event; managerTimer ??= setTimeout(sendManager, MANAGER_EVERY); return }
        queued.push(event); flushTimer ??= setTimeout(flush, 50)
      })
      stopChanges = gateway?.changed((seq) => {
        if (updateTimer !== undefined) return
        updateTimer = setTimeout(() => { updateTimer = undefined; if (!ended) send(channel, { type: 'changed', epoch: gateway?.epoch ?? '', seq }) }, 300)
      })
    }
    channel.onMessage((raw) => {
      void (async () => {
        if (ended || !record?.enabled) { channel.close(); return }
        if (requests >= 128) {
          let busy: RemoteRequest | undefined
          try { busy = requestOf(raw) } catch { busy = undefined }
          if (busy?.type === 'core-call') send(channel, { type: 'core-failure', id: busy.id, message: 'GeckIt on the server is busy. Try again in a moment.' })
          else refuse(channel, 'denied', 'GeckIt on the server is busy.')
          return
        }
        requests++
        try {
          const request = requestOf(raw)
          if (request.type === 'hello') {
            if (device !== undefined || authenticating) throw new Error('Already authenticated')
            authenticating = true
            if (request.protocol !== REMOTE_PROTOCOL) { refuse(channel, 'incompatible', 'Server version is not compatible with this client.'); return }
            const text = transcript(server.id, challenge, request.publicKey, request.nonce, await channel.binding)
            if (!await verify(request.publicKey, text, request.proof)) throw new Error('Device proof rejected')
            if (ended) return
            if (trusted !== undefined) {
              if (trusted.publicKey !== request.publicKey || active().devices.find((one) => one.id === trusted.id)?.revoked !== undefined) { refuse(channel, 'revoked', 'Device access revoked. Pair again with a new code.'); return }
              await establish(trusted, text); return
            }
            if (invitation === undefined || Date.now() >= invitation.expires) { refuse(channel, 'expired', 'Code expired. Create a new code on the server.'); return }
            if (invitation.consumed !== undefined) {
              const enrolled = active().devices.find((one) => one.id === invitation.consumed && one.publicKey === request.publicKey && one.revoked === undefined)
              if (enrolled !== undefined) { await establish(enrolled, text); return }
              refuse(channel, 'reused', 'Code already used. Create a new code on the server.'); return
            }
            if (invitation.full) {
              const current = active()
              const enrolled: Device = { id: randomUUID(), name: request.name, publicKey: request.publicKey, key: newKey(), projects: [], manager: true, full: true, created: Date.now() }
              record = { ...current, devices: [...current.devices, enrolled] }
              people.client(enrolled.id, enrolled.name)
              try { save() } catch (error) { record = current; throw error }
              invitation.consumed = enrolled.id
              listenDevice(enrolled)
              await establish(enrolled, text); return
            }
            if (pending.size >= 16) throw new Error('Too many pending devices')
            requestId = randomUUID()
            const phrase = await phraseOf(text)
            if (ended || Date.now() >= invitation.expires || invitation.consumed !== undefined) { channel.close(); return }
            pending.set(requestId, { id: requestId, name: request.name, publicKey: request.publicKey, phrase, invitation, close: () => channel.close(), approve: (one) => establish(one, text) })
            send(channel, { type: 'pending', request: requestId, phrase }); return
          }
          if (device === undefined) throw new Error('Confirm this device on the server first.')
          const current = active().devices.find((one) => one.id === device?.id)
          if (current === undefined || current.revoked !== undefined) { refuse(channel, 'revoked', 'Device access revoked. Pair again with a new code.'); return }
          if (request.type === 'core-call') {
            try {
              if (!current.full || core === undefined) throw new Error('Pair again with geckit pair to control this server.')
              const { method, args } = request.call
              const from = Date.now()
              // Older clients still send desktop focus and read commands. Never apply them to the host.
              if (method === 'chat:watching' || method === 'chat:read') {
                send(channel, { type: 'core-result', id: request.id, value: null })
                return
              }
              if ((method as string) === 'push:here' || (method as string) === 'push:token') {
                const said: unknown = args[0]
                if ((method as string) === 'push:here') { if (said === true) away.add(channel); else away.delete(channel) }
                const token = typeof said === 'string' ? tokenOf(said) : undefined
                const now = record
                if ((method as string) === 'push:token' && token !== undefined && now !== undefined && !(now.devices.find((one) => one.id === current.id)?.push ?? []).includes(token)) {
                  record = { ...now, devices: now.devices.map((one) => (one.id === current.id ? { ...one, push: [...(one.push ?? []), token] } : one)) }
                  save()
                }
                if (!ended) send(channel, { type: 'core-result', id: request.id, value: null })
                return
              }
              if ((method as string) === 'account:me') {
                const person = personOf(args[0])
                const user = metPerson(person, photoOf((args[0] as { photo?: unknown } | null | undefined)?.photo), people)
                const now = record
                people.client(current.id, current.name, user)
                if (now !== undefined && current.user !== user) {
                  record = { ...now, devices: now.devices.map((one) => { if (one.id !== current.id) return one; const { user: _was, ...rest } = one; return user === undefined ? rest : { ...rest, user } }) }
                  save()
                }
                here?.named()
                // Told what it goes by here, so it knows its own tasks and messages.
                if (!ended) send(channel, { type: 'core-result', id: request.id, value: { ...nameOf(record?.devices.find((one) => one.id === current.id) ?? current) } })
                return
              }
              if ((method as string) === 'here:say' && here !== undefined) {
                const value = here.say(window, { device: current.id, name: current.name, person: () => { const now = record?.devices.find((one) => one.id === current.id) ?? current; return nameOf(now) } }, args[0])
                if (!ended) send(channel, { type: 'core-result', id: request.id, value: value as unknown as RemoteResult })
                return
              }
              // A device that forgets this computer takes itself off its list.
              if ((method as string) === 'remote:leave') {
                if (!ended) send(channel, { type: 'core-result', id: request.id, value: null })
                revoke(current.id)
                return
              }
              // A device with full access may invite another one, which gets no more than it has.
              if ((method as string) === 'remote:pair') {
                const value = await pair()
                if (!ended) send(channel, { type: 'core-result', id: request.id, value })
                return
              }
              // Which devices are connected, as Settings lists them; where each connects from is told to none of the others.
              if ((method as string) === 'remote:devices') {
                const value = active().devices.filter((one) => one.revoked === undefined).map(({ id, name, created, seen, user }) => ({ id, name, created, live: (channels.get(id)?.size ?? 0) > 0, ...(seen === undefined ? {} : { seen }), ...personIn(user) })) as RemoteResult
                if (!ended) send(channel, { type: 'core-result', id: request.id, value })
                return
              }
              if ((method as string) === 'link:can') {
                const platform: unknown = (args as readonly unknown[])[1]
                phone = platform === 'iphone' || platform === 'android' ? platform : undefined
              }
              if ((method as string) === 'time:marks') {
                if (phone === undefined || view?.can('timeMarks') !== true || runtime.time === undefined) throw new Error('Phone time tracking is unavailable.')
                const value = runtime.time.phone(args[0] as readonly TimeMarkInput[], phone, current.id, typeof args[1] === 'string' ? args[1] : undefined, (args as readonly object[])[2] as readonly TimeMarkInput[] | undefined)
                if (!ended) send(channel, { type: 'core-result', id: request.id, value })
                return
              }
              const owned = view?.call(method, args)
              if (owned !== undefined) {
                const value = await owned as RemoteResult
                timed(method, from)
                if (!ended && record.enabled && record.devices.some((one) => one.id === current.id && one.revoked === undefined)) send(channel, { type: 'core-result', id: request.id, value })
                // Said back plainly first, so the client knows before anything deflated reaches it.
                if ((method as string) === 'link:can' && view?.can('deflate') === true) channel.compress?.(true)
                return
              }
              if (!Object.hasOwn(core, method) || Object.hasOwn(Object.prototype, method)) throw new Error('Unknown GeckIt method.')
              const operation = core[method] as (...args: never[]) => RemoteResult | Promise<RemoteResult>
              const value = await asActor(actorOf(current), async () => method === 'chat:send' && core['chat:send'] !== undefined ? await core['chat:send'](args[0] as SessionMessage, phone === undefined ? 'desktop' : 'phone', phone)
                : method === 'chat:resumeGoalSafeguard' && core['chat:resumeGoalSafeguard'] !== undefined ? await core['chat:resumeGoalSafeguard'](args[0] as string, args[1] as SessionMessage | undefined, phone === undefined ? 'desktop' : 'phone', phone)
                : (method === 'manager:sendAppPhone' || method === 'manager:sendApp' && phone !== undefined) && core['manager:sendAppPhone'] !== undefined ? await core['manager:sendAppPhone'](args[0] as ManagerSendRequest, phone)
                : method === 'chat:mark' && phone !== undefined && core['chat:markPhone'] !== undefined ? core['chat:markPhone'](args[0] as string, args[1] as Parameters<CoreMethods['chat:markPhone']>[1], args[2] === true) as RemoteResult
                : method === 'manager:view' ? forRemote(await operation(...args as never[]) as ManagerView) as RemoteResult : await operation(...args as never[]))
              timed(method, from)
              if (!ended && record.enabled && record.devices.some((one) => one.id === current.id && one.revoked === undefined)) send(channel, { type: 'core-result', id: request.id, value })
            } catch (error) { if (!ended && record?.enabled && record.devices.some((one) => one.id === current.id && one.revoked === undefined)) send(channel, { type: 'core-failure', id: request.id, message: error instanceof Error ? error.message : 'Remote operation failed.' }) }
            return
          }
          if (gateway === undefined) throw new Error('Remote data is unavailable')
          const projects = current.full ? managerProjects(getSettings()) : current.projects
          const from = Date.now()
          const response: RemoteResponse = request.type === 'snapshot' ? { type: 'snapshot', id: request.id, snapshot: await gateway.snapshot(projects, current.manager, request.lean === true) } : { type: 'history', id: request.id, history: await gateway.history(projects, request.session, request.before, current.manager) }
          timed(request.type, from)
          if (!ended && record.enabled && record.devices.find((one) => one.id === current.id)?.revoked === undefined) send(channel, response)
        } catch (error) { refuse(channel, 'denied', error instanceof Error ? error.message : 'Remote operation denied.') }
        finally { requests-- }
      })()
    })
    send(channel, { type: 'challenge', server, nonce: challenge, protocol: REMOTE_PROTOCOL, expires: invitation?.expires ?? 0 })
  }
  const listenDevice = (device: Device): void => {
    if (record === undefined || !record.enabled || listeners.has(device.id)) return
    listeners.set(device.id, nodeListen({ key: device.key, signal: record.signal }, (channel) => serve(channel, undefined, device), (error) => console.warn(`Remote signaling unavailable: ${error.message}`)))
  }
  const start = (): void => {
    if (record === undefined || !record.enabled) return
    gateway ??= observation(runtime, record.server)
    for (const device of record.devices) listenDevice(device)
  }
  const stop = (): void => {
    for (const listener of listeners.values()) listener(); listeners.clear()
    for (const invitation of invitations.values()) invitation.stop(); invitations.clear()
    for (const request of pending.values()) request.close(); pending.clear()
    for (const links of channels.values()) for (const channel of links) channel.close(); channels.clear()
    gateway?.dispose(); gateway = undefined
  }
  start()
  const sweep = setInterval(() => {
    for (const [id, invitation] of invitations) if (Date.now() >= invitation.expires + 60_000) { invitation.stop(); invitations.delete(id) }
    for (const request of pending.values()) if (Date.now() >= request.invitation.expires) { request.close(); pending.delete(request.id) }
  }, 1000)
  const enable = async (signal = record?.signal ?? SIGNAL) => {
      if (!validSignal(signal)) throw new Error('Use the managed signaling service or a localhost test endpoint.')
      if (!security.vault.available()) throw new Error('Secure storage is unavailable.')
      if (record === undefined) {
        if (existsSync(path)) throw new Error('Existing remote trust could not be unlocked. It was not overwritten.')
        const keys = await identity()
        record = { server: { id: randomUUID(), name: hostname(), publicKey: keys.publicKey }, identity: keys, enabled: true, signal, devices: [] }
      } else { stop(); record = { ...record, enabled: true, signal } }
      save(); start(); return { server: record.server, enabled: true, signal }
  }
  const pair = async () => {
    if (!record?.enabled) await enable()
    const current = active()
    if (invitations.size >= 16) throw new Error('Cancel an outstanding invitation first.')
    const key = newKey(); const id = randomUUID(); const expires = Date.now() + CODE_TTL
    const invitation: Invitation = { id, key, expires, projects: [], manager: true, full: true, consumed: undefined, stop: nodeListen({ key, signal: current.signal }, (channel) => serve(channel, invitation), (error) => console.warn(`Invitation signaling unavailable: ${error.message}`)) }
    invitations.set(id, invitation)
    return { code: current.signal === SIGNAL ? key : invitationLink(key, current.signal), expires }
  }
  const revoke = (id: string) => {
    const current = active()
    if (!current.devices.some((one) => one.id === id)) throw new Error('Device not found.')
    record = { ...current, devices: current.devices.map((one) => one.id === id ? { ...one, revoked: Date.now() } : one) }; save()
    for (const channel of channels.get(id) ?? []) refuse(channel, 'revoked', 'Device access revoked. Pair again with a new code.')
    // Keep a deny-only listener so this device gets an explicit revoked state rather than a timeout.
    return { revoked: id }
  }
  return {
    server: (): RemoteServer | undefined => record?.enabled === true && record.devices.some((one) => one.revoked === undefined) ? record.server : undefined,
    enable,
    pair,
    disable: () => { const current = active(); record = { ...current, enabled: false }; save(); stop(); return { enabled: false } },
    create: (chosen: readonly string[], manager = false, ttl = CODE_TTL) => {
      const current = active()
      const projects = chosen.length === 0 ? managerProjects(getSettings()) : chosen
      if (projects.length === 0 || projects.some((root) => !managerProjects(getSettings()).includes(root))) throw new Error('Choose registered projects for this device.')
      if (!Number.isInteger(ttl) || ttl < 1000 || ttl > CODE_TTL) throw new Error('Invitation lifetime must be between 1 second and 5 minutes.')
      if (manager && managerProjects(getSettings()).some((root) => !projects.includes(root))) throw new Error('Manager history requires all registered projects.')
      if (invitations.size >= 16) throw new Error('Cancel an outstanding invitation first.')
      const key = newKey(); const id = randomUUID(); const expires = Date.now() + ttl
      const invitation: Invitation = { id, key, expires, projects: [...projects], manager, consumed: undefined, stop: nodeListen({ key, signal: current.signal }, (channel) => serve(channel, invitation), (error) => console.warn(`Invitation signaling unavailable: ${error.message}`)) }
      invitations.set(id, invitation)
      return { id, code: key, link: invitationLink(key, current.signal), expires, server: current.server, projects, manager }
    },
    pending: () => [...pending.values()].map(({ id, name, phrase, invitation }) => ({ id, name, phrase, expires: invitation.expires, projects: invitation.projects, manager: invitation.manager })),
    approve: async (id: string, phrase: string) => {
      const request = pending.get(id)
      if (request === undefined || Date.now() >= request.invitation.expires) throw new Error('Enrollment expired or disconnected.')
      if (phrase !== request.phrase) throw new Error('Verification phrase does not match.')
      if (request.invitation.consumed !== undefined) throw new Error('Code already used.')
      const current = active()
      const device: Device = { id: randomUUID(), name: request.name, publicKey: request.publicKey, key: newKey(), projects: request.invitation.projects, manager: request.invitation.manager, created: Date.now() }
      record = { ...current, devices: [...current.devices, device] }
      people.client(device.id, device.name)
      try { save() } catch (error) { record = current; throw error }
      request.invitation.consumed = device.id
      pending.delete(id)
      listenDevice(device)
      await request.approve(device)
      return { id: device.id, name: device.name }
    },
    cancel: (id: string) => { const invitation = invitations.get(id); invitation?.stop(); invitations.delete(id); for (const request of pending.values()) if (request.invitation.id === id) { request.close(); pending.delete(request.id) }; return { cancelled: invitation !== undefined } },
    devices: () => (record?.devices ?? []).map(({ key: _key, publicKey: _publicKey, user, ...device }) => ({ ...device, ...personIn(user), live: (channels.get(device.id)?.size ?? 0) > 0 })),
    revoke,
    dispose: () => { disposed = true; clearInterval(sweep); stopNotices(); stop(); disposeTransport() },
  }
}
export type RemoteAccess = Awaited<ReturnType<typeof remoteAccess>>
