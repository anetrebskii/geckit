import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { ChatSession } from '../src/shared/api'
import type { ManagerView } from '../src/shared/manager'
import type { RemoteChannel, RemoteIdentity, RemoteResponse, RemoteSignal } from '../src/shared/remote/protocol'
import type { RemoteAccess } from '../src/service/remote/access'
import type { ObservationRuntime } from '../src/service/remote/gateway'
import type { Identities } from '../src/core/identities'
import type { Person } from '../src/shared/account'

const transport = vi.hoisted(() => ({ listeners: [] as { pairing: RemoteSignal; joined: (channel: RemoteChannel) => void; stopped: boolean }[] }))
vi.mock('../src/service/remote/transport', () => ({ disposeTransport: () => undefined, nodeListen: (pairing: RemoteSignal, joined: (channel: RemoteChannel) => void) => { const listener = { pairing, joined, stopped: false }; transport.listeners.push(listener); return () => { listener.stopped = true } } }))
vi.mock('../src/main/store', () => ({ getSettings: () => ({ projects: ['/srv/allowed', '/srv/private'], profiles: [] }) }))
vi.mock('../src/core/people', () => ({ metPerson: vi.fn((person: Person | undefined, photo: string | undefined, people: Identities) => (person === undefined ? undefined : people.met(person, photo).user)) }))
vi.mock('../src/core/application', () => ({ application: () => ({}) }))

import { metPerson } from '../src/core/people'
import { actorNow } from '../src/core/person'
import { identities } from '../src/core/identities'
import type { CoreMethods } from '../src/core/application'
import { forRemote, readAccess, remoteAccess } from '../src/service/remote/access'
import * as push from '../src/main/push'
import { serviceSecurity } from '../src/service/application'
import { coreEvents } from '../src/core/events'
import { whoIsHere } from '../src/core/here'
import { DEFAULT_MANAGER_CONFIG } from '../src/shared/manager'
import { identity, sign, transcript } from '../src/shared/remote/identity'
import { REMOTE_PROTOCOL, remoteRef, requestOf } from '../src/shared/remote/protocol'

const folders: string[] = []
const opened: RemoteAccess[] = []
const runtime: ObservationRuntime = {
  sessions: { list: async () => [], items: async () => [] },
  manager: { view: async () => ({ config: DEFAULT_MANAGER_CONFIG, state: 'off', workers: [], activity: [], providers: [], decisions: [], queued: 0 }), inspect: async (id) => ({ id, items: [] }) },
  subscribe: coreEvents().subscribe,
}
async function access(source: ObservationRuntime = runtime) {
  const directory = mkdtempSync(join(tmpdir(), 'geckit-remote-access-'))
  folders.push(directory)
  const security = serviceSecurity(directory, { key: Buffer.alloc(32, 97).toString('base64') })
  const result = await remoteAccess(source, directory, security)
  opened.push(result)
  await result.enable('http://127.0.0.1:47932')
  return { result, directory, security }
}
function channel(key: string, address = '203.0.113.7') {
  const responses: RemoteResponse[] = []
  let heard: ((text: string) => void) | undefined
  const closers: (() => void)[] = []
  let closed = false
  const link: RemoteChannel = {
    binding: Promise.resolve('test-binding'),
    address,
    send: (text) => responses.push(JSON.parse(text) as RemoteResponse),
    onMessage: (listener) => { heard = listener },
    onClose: (listener) => closers.push(listener),
    close: () => { if (closed) return; closed = true; for (const listener of closers) listener() },
  }
  const listener = transport.listeners.findLast((one) => one.pairing.key === key && !one.stopped)
  if (listener === undefined) throw new Error('No active listener for this test device')
  listener.joined(link)
  return { responses, send: (value: object) => heard?.(JSON.stringify(value)), close: link.close, closed: () => closed }
}
async function enroll(key: string, client?: RemoteIdentity) {
  const device = client ?? await identity()
  const link = channel(key)
  const challenge = link.responses.find((one) => one.type === 'challenge')
  if (challenge?.type !== 'challenge') throw new Error('No server challenge')
  const text = transcript(challenge.server.id, challenge.nonce, device.publicKey, 'test-client-nonce', 'test-binding')
  link.send({ type: 'hello', protocol: REMOTE_PROTOCOL, publicKey: device.publicKey, name: 'Isolated test client', nonce: 'test-client-nonce', proof: await sign(device, text) })
  return { ...link, device }
}
async function pending(result: RemoteAccess) {
  await vi.waitFor(() => expect(result.pending()).toHaveLength(1))
  const request = result.pending()[0]
  if (request === undefined) throw new Error('No pending enrollment')
  return request
}
afterEach(() => {
  for (const result of opened.splice(0)) result.dispose()
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
  transport.listeners.length = 0
})

it('denies task control, native capabilities and generic service RPC at the remote boundary', () => {
  for (const type of ['chat:send', 'manager:configure', 'manager:history', 'manager.history', 'core:trash', 'settings:set', 'desktop:hello', 'answer']) expect(() => requestOf(JSON.stringify({ type, id: 1, args: [] }))).toThrow()
  expect(() => requestOf('{')).toThrow()
  expect(() => requestOf(JSON.stringify({ type: 'history', id: 1, session: 'remote', before: -1 }))).toThrow()
})

it('requires device proof and operator phrase, consumes once, persists encrypted trust and revokes an individual device', async () => {
  const { result, directory, security } = await access()
  const invitation = result.create(['/srv/allowed'])
  const first = await enroll(invitation.code)
  const request = await pending(result)
  await expect(result.approve(request.id, 'wrong-phrase')).rejects.toThrow('phrase')
  expect(result.devices()).toHaveLength(0)
  const approved = await result.approve(request.id, request.phrase)
  await vi.waitFor(() => expect(first.responses.some((one) => one.type === 'trusted')).toBe(true))
  const trust = first.responses.find((one) => one.type === 'trusted')
  if (trust?.type !== 'trusted') throw new Error('Missing trust')
  const persisted = readFileSync(join(directory, 'remote-access.sealed')).toString('utf8')
  expect(persisted).not.toContain(trust.trust.key)
  expect(persisted).not.toContain(invitation.code)
  const recovered = await enroll(invitation.code, first.device)
  await vi.waitFor(() => expect(recovered.responses).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'trusted', trust: expect.objectContaining({ device: approved.id }) })])))
  expect(result.devices()).toHaveLength(1)
  const attacker = await enroll(invitation.code)
  await vi.waitFor(() => expect(attacker.responses).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'error', code: 'reused' })])))
  const returning = await enroll(trust.trust.key, first.device)
  await vi.waitFor(() => expect(returning.responses.some((one) => one.type === 'trusted')).toBe(true))
  returning.send({ type: 'snapshot', id: 10 })
  await vi.waitFor(() => expect(returning.responses).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'snapshot', id: 10 })])))
  result.revoke(approved.id)
  await vi.waitFor(() => expect(returning.responses).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'error', code: 'revoked' })])))
  const denied = await enroll(trust.trust.key, first.device)
  await vi.waitFor(() => expect(denied.responses).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'error', code: 'revoked' })])))
  expect(result.devices()).toEqual([expect.objectContaining({ id: approved.id, revoked: expect.any(Number) })])
  result.dispose()
  const restarted = await remoteAccess(runtime, directory, security)
  opened.push(restarted)
  const persistedDenial = await enroll(trust.trust.key, first.device)
  await vi.waitFor(() => expect(persistedDenial.responses).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'error', code: 'revoked' })])))
})

it('rejects expired enrollment approval and denies scopes outside registered projects', async () => {
  const { result } = await access()
  expect(() => result.create(['/srv/unregistered'])).toThrow('registered')
  expect(() => result.create(['/srv/allowed'], true)).toThrow('all registered')
  const everything = result.create([], true)
  expect(everything.projects.length).toBeGreaterThan(1)
  expect(everything.manager).toBe(true)
  result.cancel(everything.id)
  const invitation = result.create(['/srv/allowed'], false, 1000)
  const one = await enroll(invitation.code)
  const request = await pending(result)
  await new Promise((resolve) => setTimeout(resolve, 1050))
  await expect(result.approve(request.id, request.phrase)).rejects.toThrow('expired')
  expect(result.devices()).toHaveLength(0)
  await vi.waitFor(() => expect(one.responses.some((response) => response.type === 'error' && response.code === 'expired') || one.closed()).toBe(true))
})

it('rejects forged device signatures and incompatible clients before creating an approval request', async () => {
  const { result } = await access()
  const invitation = result.create(['/srv/allowed'])
  const device = await identity()
  const forged = channel(invitation.code)
  forged.send({ type: 'hello', protocol: REMOTE_PROTOCOL, publicKey: device.publicKey, name: 'Forged', nonce: 'forged', proof: 'invalid' })
  await vi.waitFor(() => expect(forged.responses).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'error', code: 'denied' })])))
  const incompatible = channel(invitation.code)
  incompatible.send({ type: 'hello', protocol: REMOTE_PROTOCOL + 1, publicKey: device.publicKey, name: 'Future', nonce: 'future', proof: '' })
  await vi.waitFor(() => expect(incompatible.responses).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'error', code: 'incompatible' })])))
  expect(result.pending()).toEqual([])
  expect(result.devices()).toEqual([])
})

it('cancels pending invitations without granting trust and denies reads before operator approval', async () => {
  const { result } = await access()
  const invitation = result.create(['/srv/allowed'])
  const first = await enroll(invitation.code)
  const request = await pending(result)
  result.cancel(invitation.id)
  expect(first.closed()).toBe(true)
  await expect(result.approve(request.id, request.phrase)).rejects.toThrow('expired')
  expect(result.devices()).toEqual([])
  const another = result.create(['/srv/allowed'])
  const unapproved = await enroll(another.code)
  await pending(result)
  unapproved.send({ type: 'snapshot', id: 3 })
  await vi.waitFor(() => expect(unapproved.responses).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'error', code: 'denied' })])))
  expect(unapproved.responses.some((one) => one.type === 'snapshot')).toBe(false)
})


it('scopes snapshots and history on the server and qualifies identifiers with server identity', async () => {
  const allowed: ChatSession = { id: 'same-provider-id', root: '/srv/allowed', title: 'Allowed conversation', stands: 'Visible', state: 'idle', at: 1, here: false, mode: 'manual' }
  const hidden: ChatSession = { ...allowed, id: 'private-id', root: '/srv/private', title: 'Private conversation' }
  const source: ObservationRuntime = { ...runtime, sessions: { list: async () => [allowed, hidden], items: async () => [{ id: 'message-id', kind: 'theirs', text: 'Server-owned history', at: 1 }] } }
  const { result } = await access(source)
  const invitation = result.create(['/srv/allowed'])
  const client = await enroll(invitation.code)
  const request = await pending(result)
  await result.approve(request.id, request.phrase)
  client.send({ type: 'snapshot', id: 21 })
  await vi.waitFor(() => expect(client.responses.some((one) => one.type === 'snapshot')).toBe(true))
  const snapshot = client.responses.find((one) => one.type === 'snapshot')
  if (snapshot?.type !== 'snapshot') throw new Error('Missing snapshot')
  expect(snapshot.snapshot.projects.map((one) => one.path)).toEqual(['/srv/allowed'])
  expect(snapshot.snapshot.sessions).toEqual([expect.objectContaining({ id: remoteRef(invitation.server.id, 'session', allowed.id), title: allowed.title })])
  expect(JSON.stringify(snapshot.snapshot)).not.toContain(hidden.title)
  client.send({ type: 'history', id: 22, session: snapshot.snapshot.sessions[0]?.id, before: 0 })
  await vi.waitFor(() => expect(client.responses.some((one) => one.type === 'history')).toBe(true))
  const history = client.responses.find((one) => one.type === 'history')
  expect(history?.type === 'history' && history.history.items[0]?.text).toBe('Server-owned history')
  client.send({ type: 'history', id: 23, session: remoteRef(invitation.server.id, 'session', hidden.id), before: 0 })
  await vi.waitFor(() => expect(client.responses).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'error', code: 'denied' })])))
  expect(client.responses.some((one) => one.type === 'history' && one.id === 23)).toBe(false)
})

it('binds client authentication to the negotiated transport and suppresses data that completes after revocation', async () => {
  let finish: ((items: Awaited<ReturnType<ObservationRuntime['sessions']['items']>>) => void) | undefined
  let reading = false
  const one: ChatSession = { id: 'in-flight', root: '/srv/allowed', title: 'In flight', stands: '', state: 'idle', at: 1, here: false, mode: 'manual' }
  const source: ObservationRuntime = { ...runtime, sessions: { list: async () => [one], items: () => { reading = true; return new Promise((resolve) => { finish = resolve }) } } }
  const { result } = await access(source)
  const invitation = result.create(['/srv/allowed'])
  const attacker = await identity()
  const forged = channel(invitation.code)
  const challenge = forged.responses.find((response) => response.type === 'challenge')
  if (challenge?.type !== 'challenge') throw new Error('No challenge')
  forged.send({ type: 'hello', protocol: REMOTE_PROTOCOL, publicKey: attacker.publicKey, name: 'MITM', nonce: 'attack', proof: await sign(attacker, transcript(challenge.server.id, challenge.nonce, attacker.publicKey, 'attack', 'different-transport')) })
  await vi.waitFor(() => expect(forged.responses).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'error', code: 'denied' })])))
  const client = await enroll(invitation.code)
  const request = await pending(result)
  const approved = await result.approve(request.id, request.phrase)
  client.send({ type: 'history', id: 31, session: remoteRef(invitation.server.id, 'session', one.id), before: 0 })
  await vi.waitFor(() => expect(reading).toBe(true))
  result.revoke(approved.id)
  finish?.([{ id: 'secret', kind: 'theirs', text: 'Should not escape after revoke', at: 1 }])
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(client.responses.some((response) => response.type === 'history')).toBe(false)
})

it('pushes to a background phone only while the desktop is away', async () => {
  const events = coreEvents()
  const idle = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValue(true)
  const directory = mkdtempSync(join(tmpdir(), 'geckit-phone-push-'))
  folders.push(directory)
  const security = serviceSecurity(directory, { key: Buffer.alloc(32, 97).toString('base64') })
  const result = await remoteAccess({ ...runtime, subscribe: events.subscribe }, directory, security, {}, undefined, idle)
  opened.push(result)
  const phone = await enroll((await result.pair()).code)
  await vi.waitFor(() => expect(phone.responses.some((one) => one.type === 'trusted')).toBe(true))
  const token = 'a'.repeat(64)
  phone.send({ type: 'core-call', id: 1, call: { method: 'push:token', args: [token] } })
  phone.send({ type: 'core-call', id: 2, call: { method: 'push:here', args: [true] } })
  await vi.waitFor(() => expect(phone.responses.filter((one) => one.type === 'core-result')).toHaveLength(2))
  const sent = vi.spyOn(push, 'pushWith').mockResolvedValue([])
  try {
    const notice = { session: 'task', title: 'Finished', subtitle: '', body: '', asks: false }
    events.emit('chat:notice', notice)
    events.emit('chat:notice', { ...notice, title: 'Waiting', asks: true })
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(sent).toHaveBeenCalledTimes(1)
    expect(sent.mock.calls[0]?.[2].title).toBe('Waiting')
    events.emit('chat:notice', notice)
    result.disable()
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(sent).toHaveBeenCalledTimes(1)
  } finally {
    sent.mockRestore()
  }
})

it('names what a signed-in device sends, and pushes to it though this computer is used', async () => {
  const events = coreEvents()
  const directory = mkdtempSync(join(tmpdir(), 'geckit-person-'))
  folders.push(directory)
  const security = serviceSecurity(directory, { key: Buffer.alloc(32, 98).toString('base64') })
  const seen: unknown[] = []
  const core = { 'chat:rename': (() => { seen.push(actorNow()) }) as unknown as CoreMethods['chat:rename'] }
  const result = await remoteAccess({ ...runtime, subscribe: events.subscribe }, directory, security, core, undefined, async () => false)
  opened.push(result)
  const phone = await enroll((await result.pair()).code)
  await vi.waitFor(() => expect(phone.responses.some((one) => one.type === 'trusted')).toBe(true))
  let id = 0
  const call = async (method: string, ...args: unknown[]): Promise<void> => {
    const mine = ++id
    phone.send({ type: 'core-call', id: mine, call: { method, args } } as never)
    await vi.waitFor(() => expect(phone.responses.some((one) => one.type === 'core-result' && one.id === mine)).toBe(true))
  }
  const dana = { name: 'Dana Example', email: 'dana@example.com', id: 'danaUid' }
  await call('push:token', 'b'.repeat(64))
  await call('push:here', true)
  const sent = vi.spyOn(push, 'pushWith').mockResolvedValue([])
  try {
    const notice = { session: 'task', title: 'Finished', subtitle: '', body: '', asks: false }
    events.emit('chat:notice', notice)
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(sent).not.toHaveBeenCalled()
    const photo = 'data:image/jpeg;base64,AAAA'
    await call('account:me', { ...dana, admin: true, photo })
    expect(metPerson).toHaveBeenLastCalledWith(dana, photo, identities(directory))
    await call('account:me', { ...dana, photo: 'https://example.com/me.jpg' })
    expect(metPerson).toHaveBeenLastCalledWith(dana, undefined, identities(directory))
    expect(result.devices()[0]?.person).toEqual(dana)
    await call('chat:rename', 'task', 'New name')
    events.emit('chat:notice', notice)
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    await call('account:me', null)
    expect(result.devices()[0]).not.toHaveProperty('person')
    await call('chat:rename', 'task', 'New name')
    // Signed out, the device is named by its own ID, which its record maps to an address, and it is told so.
    const device = result.devices()[0]
    const guest = { name: `Isolated test client ${device?.id.slice(0, 6).toUpperCase() ?? ''}`, email: '' }
    expect(seen).toEqual([{ client: device?.id, user: dana.id }, { client: device?.id }])
    // What was done under either name keeps it once the device is gone.
    result.revoke(device?.id ?? '')
    expect((seen as { client: string }[]).map((one) => identities(directory).named(one))).toEqual([dana, guest])
    expect(phone.responses).toContainEqual({ type: 'core-result', id: 6, value: guest })
    expect(device?.address).toBe('203.0.113.7')
  } finally { sent.mockRestore() }
})

it('pairs an empty server without enable or approval and grants live whole-server control', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'geckit-full-access-'))
  folders.push(directory)
  const security = serviceSecurity(directory, { key: Buffer.alloc(32, 97).toString('base64') })
  const rename = vi.fn<(id: string, title: string) => void>()
  const answer = vi.fn<CoreMethods['chat:answer']>().mockResolvedValue(true)
  const focus = vi.fn()
  const result = await remoteAccess(runtime, directory, security, { 'chat:rename': rename, 'chat:answer': answer, 'chat:watching': focus, 'chat:read': focus })
  opened.push(result)
  const invitation = await result.pair()
  const first = await enroll(invitation.code)
  await vi.waitFor(() => expect(first.responses.some((one) => one.type === 'trusted')).toBe(true))
  expect(result.pending()).toEqual([])
  const trusted = first.responses.find((one) => one.type === 'trusted')
  if (trusted?.type !== 'trusted') throw new Error('No full trust')
  expect(trusted.trust.full).toBe(true)
  first.send({ type: 'core-call', id: 38, call: { method: 'chat:watching', args: ['remote-id'] } })
  first.send({ type: 'core-call', id: 39, call: { method: 'chat:read', args: ['remote-id'] } })
  await vi.waitFor(() => expect(first.responses.filter((one) => one.type === 'core-result' && (one.id === 38 || one.id === 39))).toHaveLength(2))
  expect(focus).not.toHaveBeenCalled()
  first.send({ type: 'core-call', id: 40, call: { method: 'chat:rename', args: ['remote-id', 'Changed remotely'] } })
  await vi.waitFor(() => expect(rename).toHaveBeenCalledWith('remote-id', 'Changed remotely'))
  await vi.waitFor(() => expect(first.responses.some((one) => one.type === 'core-result' && one.id === 40)).toBe(true))
  first.send({ type: 'core-call', id: 41, call: { method: 'chat:answer', args: ['remote-id', 'approval-id', 'allow'] } })
  await vi.waitFor(() => expect(answer).toHaveBeenCalledWith('remote-id', 'approval-id', 'allow'))
  const attacker = await enroll(invitation.code)
  await vi.waitFor(() => expect(attacker.responses.some((one) => one.type === 'error' && one.code === 'reused')).toBe(true))
  first.send({ type: 'snapshot', id: 42 })
  await vi.waitFor(() => expect(first.responses.some((one) => one.type === 'snapshot' && one.id === 42)).toBe(true))
  const snapshot = first.responses.find((one) => one.type === 'snapshot')
  expect(snapshot?.type === 'snapshot' && snapshot.snapshot.projects.map((one) => one.path)).toEqual(['/srv/allowed', '/srv/private'])
  first.send({ type: 'core-call', id: 43, call: { method: 'desktop:hello', args: [] } })
  await vi.waitFor(() => expect(first.responses.some((one) => one.type === 'core-failure' && one.id === 43)).toBe(true))
  expect(first.closed()).toBe(false)
  first.send({ type: 'core-call', id: 44, call: { method: 'chat:rename', args: ['remote-id', 'Still connected'] } })
  await vi.waitFor(() => expect(rename).toHaveBeenCalledWith('remote-id', 'Still connected'))
  result.revoke(trusted.trust.device)
  const rejected = await enroll(trusted.trust.key, first.device)
  await vi.waitFor(() => expect(rejected.responses.some((one) => one.type === 'error' && one.code === 'revoked')).toBe(true))
})

it('lets a device with full control make a code that pairs another device', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'geckit-pair-from-device-'))
  folders.push(directory)
  const security = serviceSecurity(directory, { key: Buffer.alloc(32, 97).toString('base64') })
  const result = await remoteAccess(runtime, directory, security, {})
  opened.push(result)
  const first = await enroll((await result.pair()).code)
  await vi.waitFor(() => expect(first.responses.some((one) => one.type === 'trusted')).toBe(true))
  first.send({ type: 'core-call', id: 50, call: { method: 'remote:pair', args: [] } as never })
  await vi.waitFor(() => expect(first.responses.some((one) => one.type === 'core-result' && one.id === 50)).toBe(true))
  const made = first.responses.find((one) => one.type === 'core-result' && one.id === 50)
  const code = made?.type === 'core-result' ? (made.value as { code: string }).code : ''
  const second = await enroll(code)
  await vi.waitFor(() => expect(second.responses.some((one) => one.type === 'trusted')).toBe(true))
})

it('lists the devices to a paired one without their addresses, keys or push tokens', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'geckit-devices-from-device-'))
  folders.push(directory)
  const security = serviceSecurity(directory, { key: Buffer.alloc(32, 99).toString('base64') })
  const result = await remoteAccess(runtime, directory, security, {})
  opened.push(result)
  const gone = await enroll((await result.pair()).code)
  await vi.waitFor(() => expect(gone.responses.some((one) => one.type === 'trusted')).toBe(true))
  result.revoke(result.devices()[0]?.id ?? '')
  const first = await enroll((await result.pair()).code)
  await vi.waitFor(() => expect(first.responses.some((one) => one.type === 'trusted')).toBe(true))
  first.send({ type: 'core-call', id: 55, call: { method: 'push:token', args: ['a'.repeat(64)] } as never })
  first.send({ type: 'core-call', id: 56, call: { method: 'remote:devices', args: [] } as never })
  await vi.waitFor(() => expect(first.responses.some((one) => one.type === 'core-result' && one.id === 56)).toBe(true))
  const said = first.responses.find((one) => one.type === 'core-result' && one.id === 56)
  const listed = said?.type === 'core-result' ? said.value as object[] : []
  expect(listed).toEqual([expect.objectContaining({ id: result.devices().find((one) => one.revoked === undefined)?.id, live: true })])
  expect(Object.keys(listed[0] ?? {}).filter((key) => !['id', 'name', 'created', 'seen', 'live', 'person'].includes(key))).toEqual([])
})

it('tells full devices who is here and where, by the name each is signed in with, and no other device', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'geckit-here-'))
  folders.push(directory)
  const security = serviceSecurity(directory, { key: Buffer.alloc(32, 96).toString('base64') })
  const events = coreEvents()
  const here = whoIsHere((all) => events.emit('here:changed', all))
  const result = await remoteAccess({ ...runtime, subscribe: events.subscribe }, directory, security, {}, undefined, undefined, here)
  opened.push(result)
  const first = await enroll((await result.pair()).code)
  const limited = await enroll(result.create(['/srv/allowed']).code)
  const request = await pending(result)
  await result.approve(request.id, request.phrase)
  const second = await enroll((await result.pair()).code)
  await vi.waitFor(() => { for (const one of [limited, first, second]) expect(one.responses.some((said) => said.type === 'trusted')).toBe(true) })
  const dana = { name: 'Dana', email: 'dana@example.com' }
  first.send({ type: 'core-call', id: 70, call: { method: 'account:me', args: [dana] } as never })
  first.send({ type: 'core-call', id: 71, call: { method: 'here:say', args: [{ at: { task: 'claude:1' }, away: false }] } as never })
  limited.send({ type: 'core-call', id: 72, call: { method: 'here:say', args: [{ at: { task: 'claude:2' }, away: false }] } as never })
  const told = (link: typeof first) => link.responses.flatMap((one) => (one.type === 'core-event' && one.event.name === 'here:changed' ? [one.event.args[0]] : []))
  await vi.waitFor(() => expect(told(second).at(-1)).toEqual([expect.objectContaining({ person: expect.objectContaining(dana) as Person, at: { task: 'claude:1' }, away: false })]))
  await vi.waitFor(() => expect(limited.responses.some((one) => one.type === 'core-failure' && one.id === 72)).toBe(true))
  expect(told(limited)).toEqual([])
  first.send({ type: 'core-call', id: 73, call: { method: 'account:me', args: [null] } as never })
  await vi.waitFor(() => expect(told(second).at(-1)?.[0]?.person).toEqual({ name: expect.stringMatching(/^Isolated test client [0-9A-F]{6}$/) as string, email: '' }))
})

it('shows when a device was last here, and lets it take itself off the list', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'geckit-device-leave-'))
  folders.push(directory)
  const security = serviceSecurity(directory, { key: Buffer.alloc(32, 98).toString('base64') })
  const result = await remoteAccess(runtime, directory, security, {})
  opened.push(result)
  const first = await enroll((await result.pair()).code)
  await vi.waitFor(() => expect(first.responses.some((one) => one.type === 'trusted')).toBe(true))
  expect(result.devices()).toEqual([expect.objectContaining({ live: true, seen: expect.any(Number) })])
  first.send({ type: 'core-call', id: 60, call: { method: 'remote:leave', args: [] } as never })
  await vi.waitFor(() => expect(first.responses.some((one) => one.type === 'core-result' && one.id === 60)).toBe(true))
  await vi.waitFor(() => expect(result.devices()).toEqual([expect.objectContaining({ revoked: expect.any(Number) })]))
})

it('does not silently upgrade an existing scoped device to full control', async () => {
  const { result } = await access()
  const invitation = result.create(['/srv/allowed'])
  const first = await enroll(invitation.code)
  const request = await pending(result)
  await result.approve(request.id, request.phrase)
  first.send({ type: 'core-call', id: 50, call: { method: 'chat:rename', args: ['remote-id', 'No upgrade'] } })
  await vi.waitFor(() => expect(first.responses.some((one) => one.type === 'core-failure' && one.id === 50)).toBe(true))
  expect(first.closed()).toBe(false)
})

it('sends a remote client the Manager view with its conversations cut to what Manager draws', () => {
  const heavy: ChatSession = { id: 'codex:w', root: '/p', title: 'Worker', stands: 'Working', state: 'working', at: 5, here: true, mode: 'auto', status: 'blocked', moves: Array.from({ length: 500 }, (_, at) => ({ status: 'progress' as const, at })), tasks: [{ id: 't', kind: 'local_bash', what: 'x'.repeat(5000), status: 'running', started: 1 }], queued: [{ id: 'q', text: 'y'.repeat(5000), images: 0 }] }
  const backing: ChatSession = { ...heavy, id: 'manager-1', manager: true, model: 'opus', retryNotice: 'Retrying', spend: { used: 163_000, window: 1_000_000, cost: 12.864 } }
  const lean = forRemote({ appChat: true, queued: 0, config: DEFAULT_MANAGER_CONFIG, state: 'working', session: backing, workers: [heavy], activity: [{ id: 'a', at: 1, command: ['x'], state: 'done' }], providers: [], decisions: [], threads: [{ id: 'main', title: 'Manager', provider: 'claude', model: '', labels: {}, session: backing.id, conversation: backing, state: 'working', at: 1, owns: [heavy.id] }] })
  expect(lean.workers[0]).toEqual({ id: 'codex:w', root: '/p', title: 'Worker', stands: 'Working', state: 'working', at: 5, here: true, mode: 'auto', status: 'blocked' })
  expect(lean.session).toMatchObject({ id: 'manager-1', state: 'working', model: 'opus', retryNotice: 'Retrying', manager: true })
  expect(lean.session?.spend).toEqual({ used: 163_000, window: 1_000_000, cost: 12.864 })
  expect(lean.threads?.[0]?.conversation?.spend).toEqual({ used: 163_000, window: 1_000_000, cost: 12.864 })
  expect(lean.session?.moves).toBeUndefined()
  expect(lean.threads?.[0]?.conversation?.tasks).toBeUndefined()
  expect(lean.activity).toEqual([])
  expect(JSON.stringify(lean).length).toBeLessThan(2000)
})

it('keeps checklist progress in Manager worker updates without sending the check instructions', () => {
  const worker: ChatSession = {
    id: 'codex:w', root: '/p', title: 'Worker', stands: 'Working', state: 'working', at: 5, here: true, mode: 'auto',
    checklist: { items: [
      { id: 'build', title: 'Build passes', check: 'command', state: 'passed', final: true, description: 'Use the working tree', command: 'npm run build' },
      { id: 'verify', title: 'Verify the result', check: 'none' },
    ] },
  }
  const view: ManagerView = { queued: 0, config: DEFAULT_MANAGER_CONFIG, state: 'working', workers: [worker], activity: [], providers: [], decisions: [] }
  expect(forRemote(view).workers[0]?.checklist).toEqual({ items: [
    { id: 'build', title: 'Build passes', check: 'command', state: 'passed', final: true },
    { id: 'verify', title: 'Verify the result', check: 'none' },
  ] })
})

it('converts the person on a device of an older build once, and knows its devices before anything connects', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'geckit-device-converted-'))
  folders.push(directory)
  const security = serviceSecurity(directory, { key: Buffer.alloc(32, 96).toString('base64') })
  const result = await remoteAccess(runtime, directory, security, {})
  opened.push(result)
  await enroll((await result.pair()).code)
  await vi.waitFor(() => expect(result.devices()).toHaveLength(1))
  const path = join(directory, 'remote-access.sealed')
  const kept = JSON.parse(security.vault.decrypt(readFileSync(path))) as { devices: { id: string }[] }
  const dana = { name: 'Dana', email: 'dana@example.com' }
  writeFileSync(path, security.vault.encrypt(JSON.stringify({ ...kept, devices: kept.devices.map((one) => ({ ...one, person: dana })) })))
  const device = readAccess(directory, security)?.devices[0]
  expect(device).not.toHaveProperty('person')
  expect(identities(directory).named({ client: device?.id ?? '', user: device?.user ?? '' })).toMatchObject(dana)
  expect(security.vault.decrypt(readFileSync(path))).not.toContain(dana.email)
  expect(readAccess(directory, security)?.devices[0]).toEqual(device)
})
