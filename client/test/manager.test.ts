import { ShortcutRuns } from '../src/main/shortcut-runs'
import { noteLinks } from '../src/shared/task-links'
import { restoreTelegramManager } from '../src/main/channels/telegram-record'
import type { ChannelFileReceipt, ChannelFileSender } from '../src/main/channels/channel-files'
import { Employees } from '../src/main/employees'
import { configuration } from '../src/core/configuration'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { ChannelAttachments } from '../src/main/channel-attachments'
import { threadActivity } from '../src/main/manager-status'
import { Manager, runManagerCli } from '../src/main/manager'
import { MANAGER_WORKFLOWS } from '../src/main/guide'
import type { ManagerCliContext, ManagerDeps } from '../src/main/manager'
import { ManagerOperations, managerFile, managerProvider, managerReadOnly } from '../src/main/manager-operations'
import { managerContext, managerHistoryItem, managerMessage, managerNote, managerOutput, managerVisibleItem, MANAGER_INSTRUCTIONS } from '../src/main/manager-protocol'
import { manage } from '../src/cli/manage'
import { askedEndpoint } from '../src/cli/endpoint'
import type { ManagerActivity, ManagerCliAnswered, ManagerCliAsked, ManagerReplyOrigin, ManagerThread, ManagerView } from '../src/shared/manager'
import { Sessions, memoryNotes } from '../src/main/sessions'
import type { SessionsDeps } from '../src/main/sessions'
import { llmProvider } from '../src/main/sessions/provider'
import type { LlmProvider } from '../src/main/sessions/provider'
import type { ClaudeOptions } from '../src/main/sessions/claude'
import { claudeArgs } from '../src/main/sessions/claude'
import type { Driver, Heard } from '../src/main/sessions/heard'
import { DEFAULT_MANAGER_INTAKE } from '../src/shared/manager-intake'
import type { TaskSource } from '../src/shared/manager-intake'
import { DEFAULT_SETTINGS } from '../src/shared/api'
import type { SessionItems, Settings } from '../src/shared/api'
import { VPN_IP_CONFIGURATION_ERROR, VPN_IP_UNAVAILABLE_ERROR, vpnIpMismatchError, vpnIpPausedError } from '../src/shared/vpn-ip'

interface NativeAnswer { readonly id: string; readonly ask: string; readonly answer: string }

interface Sent {
  readonly id: string
  readonly text: string
  readonly input: string
  /** The message itself, without a system prompt. */
  readonly message?: string
}

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { vi.useRealTimers(); for (const cleanup of cleanups.splice(0)) await cleanup() })

function library() {
  const made: ClaudeOptions[] = []
  const sent: Sent[] = []
  const hearing = new Map<string, (heard: Heard) => void>()
  let created = 0
  const create = vi.fn<LlmProvider['create']>(async () => `plugin:manager-test:${String(++created)}`)
  const provider: LlmProvider = {
    ...llmProvider({}, 'claude'), systemPrompt: false, id: 'plugin:manager-test', family: 'plugin:manager-test', name: 'Manager test library',
    create, list: async () => [], read: async () => undefined, has: async () => false,
    program: async () => undefined, limits: async () => ({ windows: new Map<string, number | undefined>() }), goal: async () => undefined,
    models: async () => [{ value: 'library-model', name: 'Library model' }, { value: 'library-other', name: 'Other library model' }],
    account: async () => ({ provider: 'plugin:manager-test', here: true, signedIn: true }),
    hold: (options, hear) => {
      made.push(options)
      hearing.set(options.id, hear)
      return { send: (text) => { const item = managerHistoryItem({ kind: 'mine', id: 'input', text }); sent.push({ id: options.id, text: item.kind === 'mine' ? item.text : text, input: text }) }, answer: () => undefined, stop: () => hear({ items: [], gone: [], signals: [{ kind: 'ended', how: 'stopped' }] }), end: async () => undefined }
    },
  }
  return { provider, create, made, sent, hear: (id: string, heard: Heard) => hearing.get(id)?.(heard), finish: (id: string, text = 'Coordinated') => hearing.get(id)?.({ items: [{ kind: 'theirs', id: `reply:${String(sent.length)}`, text }], gone: [], signals: [{ kind: 'ended', how: 'done' }] }) }
}

async function fixture(limit = 0, over: Partial<SessionsDeps> = {}, inject?: Driver['inject'], intake?: ManagerDeps['intake'], employees?: ManagerDeps['employees'], syncInstructions?: ManagerDeps['syncInstructions']) {
  const directory = await mkdtemp(join(tmpdir(), 'geckit-manager-'))
  const root = join(directory, 'project')
  await mkdir(root)
  let settings: Settings = { ...DEFAULT_SETTINGS, projects: [root], chatProviders: ['claude', 'codex'], chatProvider: 'claude', vpnIpCheck: false }
  const current: { manager?: Manager } = {}
  const notes = memoryNotes()
  const made: ClaudeOptions[] = []
  const sent: Sent[] = []
  const fanned: SessionItems[] = []
  const answers: NativeAnswer[] = []
  const cli: { readonly args: readonly string[]; readonly context: ManagerCliContext }[] = []
  let callCli: ManagerDeps['cli'] | undefined
  const hearings = new Map<string, (heard: Heard) => void>()
  const sessions = new Sessions({
    notes,
    changed: (all) => current.manager?.observeSessions(all),
    items: (items) => fanned.push(items),
    account: () => undefined,
    notify: () => undefined,
    claude: (options, hear): Driver => {
      made.push(options)
      hearings.set(options.id, hear)
      // What the model reads: Manager's instructions arrive as the system prompt, the message as itself.
      return { ...(inject === undefined ? {} : { inject }), send: (text) => { const item = managerHistoryItem({ kind: 'mine', id: 'input', text }); sent.push({ id: options.id, text: item.kind === 'mine' ? item.text : text, input: options.managerPrompt === undefined ? text : `${options.managerPrompt}\n\n${text}`, message: text }) }, answer: (ask, answer) => answers.push({ id: options.id, ask, answer }), stop: () => hear({ items: [], gone: [], signals: [{ kind: 'ended', how: 'stopped' }] }), end: async () => undefined }
    },
    disk: { list: async () => [], read: async () => undefined, has: async () => false },
    claudeAccount: async () => ({ here: true, signedIn: true, plan: 'Max' }),
    claudeModels: async () => [{ value: 'sonnet', name: 'Sonnet' }, { value: 'missing', name: 'Missing', disabled: true }],
    claudeProgram: async () => undefined,
    usage: async () => ({ windows: new Map<string, number | undefined>() }),
    limit: () => limit,
    ...over,
  })
  const deps: ManagerDeps = { directory, sessions, notes, ...(syncInstructions === undefined ? {} : { syncInstructions }), ...(employees === undefined ? {} : { employees }), ...(intake === undefined ? {} : { intake }), settings: () => settings, saveSettings: (change) => settings = { ...settings, ...change }, cli: async (args, context) => {
    cli.push({ args, context })
    if (callCli !== undefined) return callCli(args, context)
    const result = await current.manager?.command({ action: 'manage', args, session: context.session, token: context.token, operation: context.operation })
    if (result === undefined || !result.ok) throw new Error(result?.error ?? 'Manager missing')
    return result.result
  } }
  const manager = new Manager({ ...deps, restoreRecord: restoreTelegramManager })
  current.manager = manager
  const active = manager
  cleanups.push(async () => { current.manager?.dispose(); sessions.dispose(); await rm(directory, { recursive: true, force: true }) })
  const finish = (id: string, text: string): void => hearings.get(id)?.({ items: [{ kind: 'theirs', id: `answer:${sent.length}`, text }], gone: [], signals: [{ kind: 'ended', how: 'done' }] })
  const command = (id: string, args: readonly string[]): string => `I will coordinate that.\n\n\`\`\`geckit\n${JSON.stringify({ id, args })}\n\`\`\``
  return { manager: active, sessions, root, directory, notes, made, sent, fanned, answers, cli, finish, hear: (id: string, heard: Heard) => hearings.get(id)?.(heard), command, setCli: (run: ManagerDeps['cli'] | undefined) => { callCli = run }, reload: (over: Partial<ManagerDeps> = {}) => { current.manager?.dispose(); const next = new Manager({ ...deps, restoreRecord: restoreTelegramManager, ...over }); current.manager = next; return next }, settings: () => settings, set: (change: Partial<Settings>) => { settings = { ...settings, ...change } } }
}

describe('Manager selected thread history', () => {
  it('propagates skill versions from a live worker to the right Slack thread, final answer and history once', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread({ channel: 'channel:slack', place: 'Slack', key: 'C1:1730.2', title: 'Review' })
    const manager = await f.manager.open(thread)
    const replies: string[] = []
    f.manager.onResponse((text, origin) => { if (origin.thread === thread) replies.push(text) })
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Check release' }, 'manager', 'check', manager, () => true, { managerThread: thread })
    const use = { kind: 'skill' as const, use: { id: 'read', name: 'review', version: 2, source: '/private/skills/review/SKILL.md' } }
    f.hear(worker, { items: [{ kind: 'theirs', id: 'progress', phase: 'commentary', text: 'Checking' }], gone: [], signals: [use, use] })
    const view = await f.manager.view()
    expect(threadActivity(view, thread)?.manager).toContain('Check release · review (v2)')
    expect(threadActivity(view, 'main')?.manager).not.toContain('review (v2)')
    expect(f.notes.all()[worker]?.skillRuns?.[0]?.uses).toHaveLength(1)
    f.finish(worker, 'Verified.')
    await vi.waitFor(() => expect(f.sent.some(one => one.id === manager && one.text.includes('[Worker update'))).toBe(true))
    const transcript = await f.sessions.items(worker)
    expect(transcript.find(item => item.id === 'progress')).toMatchObject({ text: 'Checking' })
    expect(transcript.at(-1)).toMatchObject({ text: 'Verified.\n\nSkills used\n- review (v2)' })
    f.hear(manager, { items: [], gone: [], signals: [{ kind: 'skill', use: { id: 'native', name: 'coordinate', pluginVersion: '3.1' } }] })
    f.finish(manager, 'Ready.')
    await vi.waitFor(() => expect(replies).toEqual(['Ready.\n\nSkills used\n- Check release · review (v2)\n- Manager · coordinate (plugin 3.1)']))
    expect((await f.manager.inspect(manager)).items.at(-1)).toMatchObject({ text: replies[0] })
    await f.manager.send('New request', 'channel', 'slack:next', [], () => true, [], [], thread)
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toBe('New request'))
    f.finish(manager, 'Other.')
    await vi.waitFor(() => expect(replies.at(-1)).toBe('Other.'))
  })

  it('keeps workers and their native permissions, reroutes deleted ownership to GeckIt', async () => {
    const f = await fixture(0, { disk: { list: async () => [], read: async () => undefined, has: async () => false, delete: async () => true } })
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread({ channel: 'telegram', place: 'Telegram', key: '42' })
    const session = await f.manager.open(thread)
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Keep worker' }, 'manager', 'keep-worker', thread)
    f.notes.set(worker, { ...f.notes.all()[worker], managerThread: thread })
    f.hear(worker, { items: [{ kind: 'card', id: 'native-worker-card', card: { kind: 'permission', title: 'Native worker request', detail: 'Keep pending' } }], gone: [], signals: [{ kind: 'asks', ask: 'native-worker-ask', wanted: { kind: 'command', command: 'inspect project' } }] })
    expect(f.sessions.pendingForManager(worker)).toHaveLength(1)
    const answers = f.answers.length
    await f.manager.history({ id: thread, session, action: 'delete' })
    expect(f.notes.all()[worker]?.managerOwner).toBe('manager')
    expect(f.notes.all()[worker]?.managerThread).toBe('main')
    expect(f.answers).toHaveLength(answers)
    expect(f.sessions.pendingForManager(worker)).toHaveLength(1)
    expect((await f.manager.view()).workers.some((one) => one.id === worker)).toBe(true)
    const fresh = f.manager.thread({ channel: 'telegram', place: 'Telegram', key: '42' })
    expect(fresh).not.toBe(thread)
    expect(f.manager.historyBoundaryFor('telegram', '42')?.action).toBe('clear')
    expect(f.notes.all()[worker]?.managerThread).toBe('main')
  })

  it('fences a CLI result returning after clear instead of adding old text to fresh context', async () => {
    const f = await fixture(0, { disk: { list: async () => [], read: async () => undefined, has: async () => false, delete: async () => true } })
    await f.manager.configure({ enabled: true })
    const old = (await f.manager.view()).session?.id ?? ''
    let complete: ((text: string) => void) | undefined
    f.setCli(() => new Promise<string>((resolve) => { complete = resolve }))
    await f.manager.send('old private request')
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === old)).toBe(true))
    f.finish(old, f.command('late-history-op', ['sessions', 'list']))
    await vi.waitFor(() => expect(complete).toBeDefined())
    const next = await f.manager.history({ id: 'main', session: old, action: 'clear' })
    complete?.('private late CLI result')
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect((await f.manager.view()).activity.some((one) => one.id === 'late-history-op')).toBe(false)
    expect(f.sent.filter((one) => one.id === next.session?.id).some((one) => one.text.includes('private'))).toBe(false)
    expect(await f.manager.inspect(next.session?.id ?? '')).toEqual({ id: next.session?.id, items: [] })
  })
})

describe('Manager exact-session deletion', () => {
  it.each(['automatic', 'approve'] as const)('requires product confirmation under %s delegation', async (policy) => {
    const f = await fixture()
    const operations = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: (change) => { f.set(change); return f.settings() }, owner: 'manager', managed: () => true, managerSession: () => 'manager' })
    const args = ['sessions', 'delete', '--id', 'exact-worker-id']
    expect(operations.confirmation(args, policy)).toContain('Delete this worker conversation permanently?')
    expect(operations.confirmation(args, policy)).toContain('exact-worker-id')
    expect(managerReadOnly(args)).toBe(false)
    expect(MANAGER_INSTRUCTIONS).toContain('Check the deleted field')
    expect(MANAGER_INSTRUCTIONS).toContain('move that worker to Done yourself with sessions mark --status done')
  })

  it('rejects partial, unknown, unmanaged, Manager, question and unregistered targets without deleting', async () => {
    const remove = vi.fn<NonNullable<NonNullable<SessionsDeps['disk']>['delete']>>(async () => true)
    const f = await fixture(0, { disk: { list: async () => [], read: async () => undefined, has: async () => false, delete: remove } })
    const configured = await f.manager.configure({ enabled: true })
    const managerId = configured.session?.id
    if (managerId === undefined) throw new Error('Missing Manager fixture')
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Managed worker' }, 'manager', 'managed')
    const ordinary = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Ordinary worker' }, 'other', 'ordinary')
    const question = await f.sessions.send({ root: f.root, mode: 'manual', text: 'General question', question: true })
    const operations = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: (change) => { f.set(change); return f.settings() }, owner: 'manager', managed: (id) => f.notes.all()[id]?.managerOwner === 'manager', managerSession: () => managerId })
    for (const id of [worker.slice(0, 8), 'unknown', ordinary, managerId, question]) {
      await expect(operations.run(['sessions', 'delete', '--id', id], 'invalid-' + id)).rejects.toThrow()
    }
    for (const args of [['sessions', 'delete'], ['sessions', 'delete', '--id', worker, '--all'], ['sessions', 'delete', '--id', worker, '--id', ordinary]]) await expect(operations.run(args, 'invalid-shape')).rejects.toThrow()
    f.set({ projects: [], profiles: [] })
    await expect(operations.run(['sessions', 'delete', '--id', worker], 'unregistered')).rejects.toThrow()
    expect(remove).not.toHaveBeenCalled()
  })

  it('finds a worker newer than the held list by reading the list again', async () => {
    const remove = vi.fn<NonNullable<NonNullable<SessionsDeps['disk']>['delete']>>(async () => true)
    const f = await fixture(0, { disk: { list: async () => [], read: async () => undefined, has: async () => false, delete: remove } })
    const managerId = (await f.manager.configure({ enabled: true })).session?.id
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Worker' }, 'manager', 'managed')
    vi.spyOn(f.sessions, 'kept').mockResolvedValue([])
    const read = vi.spyOn(f.sessions, 'list')
    const operations = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: (change) => { f.set(change); return f.settings() }, owner: 'manager', managed: () => true, managerSession: () => managerId })
    await operations.run(['sessions', 'delete', '--id', worker], 'newer-worker')
    expect(read).toHaveBeenCalled()
    expect(remove).toHaveBeenCalled()
  })

  it('revalidates Manager identity after reading the worker and before deletion', async () => {
    const remove = vi.fn<NonNullable<NonNullable<SessionsDeps['disk']>['delete']>>(async () => true)
    const f = await fixture(0, { disk: { list: async () => [], read: async () => undefined, has: async () => false, delete: remove } })
    let managerId = (await f.manager.configure({ enabled: true })).session?.id
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Worker' }, 'manager', 'managed')
    const list = f.sessions.kept.bind(f.sessions)
    vi.spyOn(f.sessions, 'kept').mockImplementationOnce(async (roots) => { const rows = await list(roots); managerId = 'replacement-manager'; return rows })
    const operations = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: (change) => { f.set(change); return f.settings() }, owner: 'manager', managed: () => true, managerSession: () => managerId })
    await expect(operations.run(['sessions', 'delete', '--id', worker], 'stale-manager')).rejects.toThrow('no longer authorized')
    expect(remove).not.toHaveBeenCalled()
  })

  it('keeps the confirmed deletion receipt when saving favorites fails', async () => {
    const remove = vi.fn<NonNullable<NonNullable<SessionsDeps['disk']>['delete']>>(async () => true)
    const f = await fixture(0, { disk: { list: async () => [], read: async () => undefined, has: async () => false, delete: remove } })
    const managerId = (await f.manager.configure({ enabled: true })).session?.id
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Worker' }, 'manager', 'managed')
    f.set({ favorites: [worker] })
    const operations = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: () => { throw new Error('Disk unavailable') }, owner: 'manager', managed: () => true, managerSession: () => managerId })
    expect(JSON.parse(await operations.run(['sessions', 'delete', '--id', worker], 'favorite-error'))).toMatchObject({ id: worker, deleted: true, notice: expect.stringContaining('Do not repeat deletion') })
    expect(remove).toHaveBeenCalledOnce()
  })

  it.each(['false', 'throw'] as const)('returns an explicit unconfirmed receipt and keeps favorites/subscriptions: %s', async (failure) => {
    const remove = vi.fn<NonNullable<NonNullable<SessionsDeps['disk']>['delete']>>(async () => { if (failure === 'throw') throw new Error('Offline'); return false })
    const f = await fixture(0, { disk: { list: async () => [], read: async () => undefined, has: async () => true, delete: remove } })
    const managerId = (await f.manager.configure({ enabled: true })).session?.id
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Worker' }, 'manager', 'managed')
    f.set({ favorites: [worker] })
    f.notes.set(worker, { ...f.notes.all()[worker], managerUntracked: true })
    const operations = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: (change) => { f.set(change); return f.settings() }, owner: 'manager', managed: () => true, managerSession: () => managerId })
    const result = await operations.run(['sessions', 'delete', '--id', worker], 'failed-delete')
    expect(JSON.parse(result)).toMatchObject({ id: worker, deleted: false, stopped: true, queueCleared: true, projectFilesKept: true, notice: expect.stringContaining('Deletion was not confirmed') })
    expect(f.settings().favorites).toEqual([worker])
    expect(f.notes.all()[worker]).toMatchObject({ managerOwner: 'manager', managerUntracked: true })
    expect((await f.sessions.list([f.root])).some((one) => one.id === worker)).toBe(true)
  })
})

describe('Manager app conversation', () => {
  it('advertises app chat support in snapshots and lifecycle events', async () => {
    const f = await fixture()
    expect((await f.manager.view()).appChat).toBe(true)
    const changed: ManagerView[] = []
    const off = f.manager.on((view) => changed.push(view))
    await f.manager.configure({ enabled: true })
    await f.manager.pause()
    off()
    expect(changed.length).toBeGreaterThan(0)
    expect(changed.every((view) => view.appChat === true)).toBe(true)
  })

  it('hands an app attachment to a main-thread worker only while it belongs to that thread', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const session = await f.manager.open()
    const file = { name: 'report.txt', media: 'text/plain', data: Buffer.from('Report').toString('base64') }
    await f.manager.sendApp({ id: 'app:handoff', text: 'Review', session, files: [file] })
    const attachments = new ChannelAttachments(f.directory)
    const [attachment] = await readdir(attachments.directory)
    if (!attachment) throw new Error('Missing attachment')
    const ops = new ManagerOperations({ attachments, sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: () => f.settings(), owner: 'manager', managed: (id) => f.manager.manages(id), managerSession: () => session })
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Review' }, 'manager', 'app-worker')
    const args = ['attachments', 'send', '--attachment', attachment, '--id', worker, '--text', 'Read this']
    const note = f.notes.all()[worker] ?? {}
    f.notes.set(worker, { ...note, managerThread: 'other' })
    await expect(ops.run(args, 'wrong-thread')).rejects.toThrow(/thread/)
    f.notes.set(worker, { ...note, managerUntracked: true })
    await expect(ops.run(args, 'untracked')).rejects.toThrow(/thread/)
    expect(existsSync(join(f.root, '.geckit-attachments'))).toBe(false)
    f.notes.set(worker, note)
    const copy = JSON.parse(await ops.run(args, 'same-thread')) as { path: string }
    expect(await readFile(copy.path, 'utf8')).toBe('Report')
  })

  it('keeps simultaneous retries of a new app attachment in one conversation', async () => {
    const f = await fixture()
    const view = await f.manager.configure({ enabled: true })
    const request = { id: 'app:double', text: '', create: {}, files: [{ name: 'brief.txt', media: 'text/plain', data: 'YWJj' }] }
    const [first, second] = await Promise.all([f.manager.sendApp(request), f.manager.sendApp(request)])
    expect(first.session).toBe(second.session)
    expect(first.thread).toMatch(/^geckit:/)
    expect(f.manager.receipt(request.id)?.thread).toBe(first.thread)
    expect((await f.manager.view()).threads).toHaveLength((view.threads?.length ?? 0) + 1)
    expect(await readdir(new ChannelAttachments(f.directory).directory)).toHaveLength(1)
  })

  it('delivers app files once and binds the receipt to their contents', async () => {
    const f = await fixture()
    const view = await f.manager.configure({ enabled: true })
    expect(view.appFiles).toBe(true)
    if (!view.session) throw new Error('Missing Manager session')
    const deliver = vi.spyOn(f.sessions, 'sendManager')
    const doc = { name: 'notes.txt', media: 'text/plain', data: Buffer.from('File contents').toString('base64') }
    const image = { name: 'shot.png', media: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==' }
    const request = { id: 'app:files', text: 'Check both', session: view.session.id, files: [doc, image] }
    await Promise.all([f.manager.sendApp(request), f.manager.sendApp(request)])
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    expect(f.sent[0]?.text).toContain('File contents')
    expect(deliver.mock.calls[0]?.[0].images).toEqual([{ media: image.media, data: image.data }])
    const visible = (await f.manager.inspect(request.session)).items.find((item) => item.kind === 'mine')
    expect(visible).toMatchObject({ text: 'Check both\n📎 notes.txt, shot.png' })
    await expect(f.manager.sendApp({ ...request, files: [{ ...doc, data: 'YWJj' }, image] })).rejects.toThrow('different request')
    expect(await f.reload().sendApp(request)).toMatchObject({ session: request.session })
    expect(f.sent).toHaveLength(1)
  })

  it('accepts an attachment alone in a new phone conversation and scopes it to that thread', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const file = { name: 'brief.pdf', media: 'application/pdf', data: 'JVBERg==' }
    const receipt = await f.manager.sendApp({ id: 'app:only', text: '', create: {}, files: [file] }, 'phone')
    await vi.waitFor(() => expect(f.sent.some((one) => one.text.includes('brief.pdf'))).toBe(true))
    const thread = (await f.manager.view()).threads?.find((one) => one.session === receipt.session)
    const cache = new ChannelAttachments(f.directory)
    const [id] = await readdir(cache.directory)
    if (!id || !thread) throw new Error('Missing attachment or thread')
    const visible = (await f.manager.inspect(receipt.session)).items.find((item) => item.kind === 'mine')
    expect(visible).toMatchObject({ text: '📎 brief.pdf' })
    expect(cache.read(id, thread.id).bytes.toString()).toBe('%PDF')
    expect(() => cache.read(id, 'main')).toThrow('unavailable')
  })

  it('leaves no new app attachment or conversation when storage or opening fails', async () => {
    const f = await fixture()
    const view = await f.manager.configure({ enabled: true })
    const request = { id: 'app:rollback', text: '', create: {}, files: [{ name: 'brief.pdf', media: 'application/pdf', data: 'JVBERg==' }] }
    const cache = new ChannelAttachments(f.directory)
    const existing = cache.put(Buffer.from('kept'), 'kept.txt', 'text/plain')
    const full = vi.spyOn(ChannelAttachments.prototype, 'stage').mockImplementationOnce(() => { throw new Error('Attachment storage is full') })
    try { await expect(f.manager.sendApp(request)).rejects.toThrow('storage is full') } finally { full.mockRestore() }
    const open = vi.spyOn(f.manager, 'open').mockRejectedValueOnce(new Error('Cannot open'))
    try { await expect(f.manager.sendApp(request)).rejects.toThrow('Cannot open') } finally { open.mockRestore() }
    expect(f.manager.receipt(request.id)).toBeUndefined()
    expect((await f.manager.view()).threads).toHaveLength(view.threads?.length ?? 0)
    expect(await readdir(cache.directory)).toEqual([existing.id])
    await expect(f.manager.sendApp(request)).resolves.toMatchObject({ id: request.id })
  })

  it('rejects invalid batches before creating a conversation or saving partial input', async () => {
    const f = await fixture()
    const view = await f.manager.configure({ enabled: true })
    const file = { name: 'brief.pdf', media: 'application/pdf', data: 'JVBERg==' }
    const start = { id: 'app:invalid', text: 'Check', create: {} }
    for (const files of [[file, { ...file, data: 'broken!' }], [{ ...file, data: '' }], Array.from({ length: 9 }, () => file)]) {
      await expect(f.manager.sendApp({ ...start, files })).rejects.toThrow(/attachment|files/i)
    }
    expect(f.manager.receipt(start.id)).toBeUndefined()
    expect((await f.manager.view()).threads?.length).toBe(view.threads?.length)
    expect(await readdir(new ChannelAttachments(f.directory).directory)).toEqual([])
    expect(f.sent).toHaveLength(0)
  })

  it('accepts app messages without Telegram once, queues across channels and keeps receipts after restart and pruning', async () => {
    const f = await fixture()
    const view = await f.manager.configure({ enabled: true })
    const session = view.session?.id
    if (session === undefined) throw new Error('Missing Manager session')
    const request = { id: 'app:stable', text: '/pause remains a text request', session }
    const accepted = await Promise.all([f.manager.sendApp(request), f.manager.sendApp(request)])
    expect(accepted).toHaveLength(2)
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    expect(f.sent[0]?.text).toBe('[User request]\n/pause remains a text request')
    const sender = { sender: { id: '81', name: 'Alex' }, messageId: '42' }
    await f.manager.send('Telegram follow-up', 'channel', 'telegram:after-app', [], undefined, [], [], undefined, undefined, undefined, sender)
    await f.manager.send('Telegram follow-up', 'channel', 'telegram:after-app', [], undefined, [], [], undefined, undefined, undefined, sender)
    await f.manager.sendApp({ id: 'app:after-telegram', text: 'App follow-up', session })
    expect((await f.manager.view()).requests?.map((one) => one.id)).toEqual(['app:stable', 'telegram:after-app', 'app:after-telegram'])
    await expect(f.manager.sendApp({ ...request, text: 'Changed work' })).rejects.toThrow('different request')
    await f.manager.pause()
    expect(await f.manager.sendApp(request)).toMatchObject({ id: request.id, session })
    const path = join(f.directory, 'manager.json')
    const stored = JSON.parse(await readFile(path, 'utf8')) as { readonly inbox: readonly object[] }
    expect(stored.inbox).toContainEqual(expect.objectContaining({ id: 'telegram:after-app', ...sender }))
    await writeFile(path, JSON.stringify({ ...stored, inbox: [] }))
    const restored = f.reload()
    expect(restored.receipt(request.id)).toEqual({ id: request.id, session, state: 'sent' })
    expect(await restored.sendApp(request)).toMatchObject({ id: request.id, session })
    expect(f.sent).toHaveLength(1)
  })

  it('stops the reply being written without pausing Manager, and the next message goes', async () => {
    const f = await fixture()
    const view = await f.manager.configure({ enabled: true })
    const session = view.session?.id
    if (session === undefined) throw new Error('Missing Manager session')
    await f.manager.sendApp({ id: 'app:long', text: 'Long task', session })
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    await f.manager.sendApp({ id: 'app:next', text: 'Next task', session })
    const stopped = await f.manager.stop(session)
    expect(stopped.state).not.toBe('paused')
    expect(f.manager.receipt('app:long')).toMatchObject({ state: 'sent' })
    await vi.waitFor(() => expect(f.sent.map((one) => one.text)).toEqual(['Long task', 'Next task']))
    await expect(f.manager.stop('not-a-manager')).rejects.toThrow('session changed')
  })

  it('rejects disabled, paused, oversized, blank and stale-session app requests without accepting them', async () => {
    const f = await fixture()
    await expect(f.manager.sendApp({ id: 'app:off', text: 'Task' })).rejects.toThrow('disabled')
    const configured = await f.manager.configure({ enabled: true })
    const session = configured.session?.id
    if (session === undefined) throw new Error('Missing Manager session')
    await expect(f.manager.sendApp({ id: 'app:missing-session', text: 'Task' })).rejects.toThrow('session changed')
    await expect(f.manager.sendApp({ id: 'app:blank', text: '  ', session })).rejects.toThrow('Write a message')
    await expect(f.manager.sendApp({ id: 'app:large', text: 'x'.repeat(100_001), session })).rejects.toThrow('too long')
    await f.manager.pause()
    await expect(f.manager.sendApp({ id: 'app:paused', text: 'Task', session })).rejects.toThrow('paused')
    expect(f.manager.receipt('app:paused')).toBeUndefined()
    expect(f.sent).toHaveLength(0)
  })

  it('answers typed native questions once through the current Manager boundary and preserves VPN checks', async () => {
    let allowed = true
    const f = await fixture(0, { beforeSend: async () => { if (!allowed) throw new Error('VPN refused') } })
    const configured = await f.manager.configure({ enabled: true })
    const session = configured.session?.id
    if (session === undefined) throw new Error('Missing Manager session')
    await f.manager.sendApp({ id: 'app:question', text: 'Coordinate', session })
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    f.hear(session, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'details', wanted: { kind: 'question', question: 'What details?', choices: [] } }] })
    expect((await f.manager.view()).decisions[0]?.title).toContain('Open Manager chat in GeckIt to review and answer it.')
    await expect(f.manager.answerCard('old-manager', 'card:details', 'Details')).rejects.toThrow('session changed')
    allowed = false
    expect(await f.manager.answerCard(session, 'card:details', 'Details')).toBe(false)
    expect(f.answers).toHaveLength(0)
    allowed = true
    expect(await f.manager.answerCard(session, 'card:details', 'Details')).toBe(true)
    expect(await f.manager.answerCard(session, 'card:details', 'Details')).toBe(false)
    expect(f.answers).toEqual([{ id: session, ask: 'details', answer: 'Details' }])
  })

  it('shares a bound delegation decision across app and Telegram without accepting stale-session answers', async () => {
    const f = await fixture()
    const configured = await f.manager.configure({ enabled: true, delegation: 'approve' })
    const session = configured.session?.id
    if (session === undefined) throw new Error('Missing Manager session')
    await f.manager.sendApp({ id: 'app:delegate', text: 'Delegate this task', session })
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    f.finish(session, f.command('app-start', ['sessions', 'start', '--project', f.root, '--text', 'Fix a bug', '--goal', 'Tests pass']))
    await vi.waitFor(async () => expect((await f.manager.view()).decisions).toHaveLength(1))
    const decision = (await f.manager.view()).decisions[0]
    if (decision === undefined) throw new Error('Missing decision')
    await expect(f.manager.answerApp({ session: 'old-manager', id: decision.id, choice: 'allow' })).rejects.toThrow('session changed')
    await f.manager.answerApp({ session, id: decision.id, choice: 'allow' })
    await expect(f.manager.answer(decision.id, 'allow')).resolves.toMatchObject({ answer: expect.stringContaining('no longer pending') })
    expect(f.cli).toHaveLength(1)
    expect((await f.manager.view()).workers).toHaveLength(1)
  })
})

describe('Manager Telegram response ownership', () => {
  it('keeps input correlation through commentary and CLI continuation, independently of queued requests', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Inspect work', 'channel', 'telegram:first')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    await f.manager.send('Clarification', 'channel', 'telegram:second')
    expect(f.manager.pendingRequests()).toEqual(['telegram:first', 'telegram:second'])
    f.finish(id, f.command('typing-status', ['status']))
    await vi.waitFor(() => expect(f.sent.length).toBeGreaterThan(1))
    expect(f.manager.pendingRequests()).toContain('telegram:first')
    expect(f.manager.pendingRequests()).toContain('telegram:second')
    f.finish(id, 'The clarification is answered.')
    await vi.waitFor(() => expect(f.sent.length).toBeGreaterThan(2))
    expect(f.manager.pendingRequests()).toEqual(['telegram:first'])
    f.finish(id, 'Final inspected state.')
    await vi.waitFor(() => expect(f.manager.pendingRequests()).toEqual([]))
    await f.manager.send('Unrelated worker state', 'event', 'worker-event')
    expect(f.manager.pendingRequests()).toEqual([])
    f.finish(id, 'Worker event answer.')
    await vi.waitFor(() => expect(f.manager.pendingRequests()).toEqual([]))
  })

  it('suppresses blocked, native permission, paused and disposed progress, then respects queue recovery', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Work', 'channel', 'telegram:work')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    expect(f.manager.working()).toBe(true)
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'typing-approval', wanted: { kind: 'command', command: 'inspect project' } }] })
    expect(f.manager.working()).toBe(false)
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'ended', how: 'failed', text: 'Provider unavailable' }] })
    await vi.waitFor(() => expect(f.manager.working()).toBe(false))
    await f.manager.send('Queued clarification', 'channel', 'telegram:queued')
    expect(f.manager.working()).toBe(false)
    expect(f.manager.pendingRequests()).toContain('telegram:queued')
    await f.manager.pause()
    expect(f.manager.working()).toBe(false)
    f.manager.dispose()
    expect(f.manager.pendingRequests()).toContain('telegram:queued')
    expect(f.manager.working()).toBe(false)
  })

  it('restores queued ownership but does not revive sent input or replay it on restart', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    await f.manager.send('Already handed to runtime', 'channel', 'telegram:sent')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    await f.manager.send('Still queued', 'channel', 'telegram:queued')
    const restored = f.reload()
    expect(restored.pendingRequests()).not.toContain('telegram:sent')
    expect(restored.pendingRequests()).toContain('telegram:queued')
    expect(f.sent.filter((message) => message.text.includes('Already handed to runtime'))).toHaveLength(1)
    restored.dispose()
  })
})

describe('Manager CLI delivery recovery', () => {
  const settle = async (): Promise<void> => { for (let turn = 0; turn < 8; turn++) await new Promise<void>((resolve) => setImmediate(resolve)) }

  it('attaches and follows an existing worker without a product card when asked to watch it', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Keep an eye on the existing worker')
    await settle()
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Existing work' }, 'other', 'existing-worker')
    f.finish(id, f.command('attach-existing', ['sessions', 'attach', '--id', worker]))
    await settle()
    const view = await f.manager.view()
    expect(view.decisions).toEqual([])
    expect(view.activity[0]).toMatchObject({ id: 'attach-existing', state: 'done', result: expect.stringContaining('"attached":true') })
    expect(f.notes.all()[worker]?.managerOwner).toBe('manager')
    expect(f.cli).toEqual([expect.objectContaining({ args: ['sessions', 'attach', '--id', worker] })])
    const again = await f.manager.send('Stop watching it, then watch it again')
    await settle()
    f.finish(again, f.command('unfollow-existing', ['sessions', 'unfollow', '--id', worker]))
    await settle()
    expect((await f.manager.view()).decisions).toEqual([])
    expect((await f.manager.view()).activity[0]).toMatchObject({ id: 'unfollow-existing', state: 'done' })
  })

  it.each(['done', 'failed'] as const)('preserves an existing %s attach receipt while retiring its stale decision', async (state) => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Existing work' }, 'manager', 'existing-worker')
    const path = join(f.directory, 'manager.json')
    const stored = JSON.parse(await readFile(path, 'utf8')) as Pick<ManagerView, 'config'>
    const args = ['sessions', 'attach', '--id', worker]
    const receipt: ManagerActivity & { readonly approved: true } = { id: 'attach-receipt', at: 123, command: args, state, result: 'Original host receipt', approved: true }
    await writeFile(path, JSON.stringify({ ...stored, operations: [receipt], decisions: [{ id: 'stale-attach', command: { id: receipt.id, args }, title: 'Allow attach?', choices: [{ label: 'Allow', value: 'allow' }] }] }))
    const restored = f.reload()
    expect((await restored.view()).decisions).toEqual([])
    expect((await restored.view()).activity).toEqual([receipt])
    const saved = JSON.parse(await readFile(path, 'utf8')) as { readonly operations: readonly ManagerActivity[] }
    expect(saved.operations).toEqual([receipt])
    expect(f.cli).toHaveLength(0)
  })

  it.each(['unknown', 'removed project', 'manager', 'question'] as const)('does not satisfy an attach approval for a %s target from ownership alone', async (kind) => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Existing work' }, 'manager', 'existing-worker')
    const rows = await f.sessions.allForManager([f.root])
    const path = join(f.directory, 'manager.json')
    const stored = JSON.parse(await readFile(path, 'utf8')) as Pick<ManagerView, 'config'>
    const args = ['sessions', 'attach', '--id', worker]
    await writeFile(path, JSON.stringify({ ...stored, decisions: [{ id: 'pending-attach', command: { id: 'attach', args }, title: 'Allow attach?', choices: [{ label: 'Allow', value: 'allow' }] }] }))
    vi.spyOn(f.sessions, 'keptForManager').mockResolvedValue(kind === 'unknown' ? [] : rows.map((row) => row.id !== worker ? row : { ...row, ...(kind === 'removed project' ? { project: '/unregistered' } : kind === 'manager' ? { manager: true } : { question: true }) }))
    const restored = f.reload()
    expect((await restored.view()).decisions.map((one) => one.id)).toEqual(['pending-attach'])
    expect((await restored.view()).activity).toEqual([])
    expect(f.cli).toHaveLength(0)
  })

  it('binds a pending operation ID to its original arguments and requires its actual approval', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true, delegation: 'approve' })
    const id = await f.manager.send('Delegate work')
    await settle()
    const args = ['sessions', 'start', '--project', f.root, '--text', 'Original task', '--goal', 'Verified']
    f.finish(id, f.command('bound-start', args))
    await settle()
    const decision = (await f.manager.view()).decisions[0]
    if (decision === undefined) throw new Error('Missing start approval')
    f.finish(id, f.command('bound-start', ['sessions', 'start', '--project', f.root, '--text', 'Changed task', '--goal', 'Different']))
    await settle()
    expect(f.sent.at(-1)?.text).toContain('different pending request')
    expect((await f.manager.view()).decisions[0]?.id).toBe(decision.id)
    expect(f.cli).toHaveLength(0)
    await f.manager.answer(decision.id, 'allow')
    await f.manager.answer(decision.id, 'allow')
    expect(f.cli).toHaveLength(1)
    expect(f.cli[0]?.args).toEqual(args)
  })

  it('delivers independent lookup results when Slack threads use the same command ID', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const first = f.manager.thread({ channel: 'slack', place: 'Slack', key: 'C1:1.1' })
    const second = f.manager.thread({ channel: 'slack', place: 'Slack', key: 'C1:2.1' })
    const firstSession = await f.manager.send('Find projects', 'channel', undefined, [], undefined, [], [], first)
    const secondSession = await f.manager.send('Find projects', 'channel', undefined, [], undefined, [], [], second)
    await vi.waitFor(() => expect(f.sent.filter((one) => one.text === 'Find projects')).toHaveLength(2))
    const lookup = f.command('list-projects', ['projects', 'list'])
    f.finish(firstSession, lookup)
    f.finish(secondSession, lookup)
    await vi.waitFor(() => {
      for (const session of [firstSession, secondSession]) {
        expect(f.sent.find((one) => one.id === session && one.text.includes('"operation":"list-projects"'))?.text ?? '').toContain(f.root)
      }
    })
    expect(f.cli).toHaveLength(2)
    expect(f.cli[0]?.context.operation).not.toBe(f.cli[1]?.context.operation)
  })

  it('runs a fresh lookup when a Slack user asks again in the same thread', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread({ channel: 'slack', place: 'Slack', key: 'C1:1.1' })
    const session = await f.manager.send('Find projects', 'channel', 'projects-first', [], undefined, [], [], thread)
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toBe('Find projects'))
    const lookup = f.command('list-projects', ['projects', 'list'])
    f.finish(session, lookup)
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toContain(f.root))
    f.finish(session, lookup)
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toContain('Already handled'))
    expect(f.cli).toHaveLength(1)
    f.finish(session, 'Projects listed.')

    const newProject = join(f.directory, 'new-project')
    await mkdir(newProject)
    f.set({ projects: [f.root, newProject] })
    await f.manager.send('Find projects again', 'channel', 'projects-second', [], undefined, [], [], thread)
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toBe('Find projects again'))
    f.finish(session, lookup)
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toContain(newProject))
    expect(f.cli).toHaveLength(2)
  })

  it('ties an approval and its result to the original request after a newer request reuses its ID', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true, delegation: 'approve' })
    const session = await f.manager.send('Start first worker')
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toBe('Start first worker'))
    const firstStart = f.command('start-worker', ['sessions', 'start', '--project', f.root, '--text', 'First assignment', '--goal', 'Verified'])
    f.finish(session, firstStart)
    const first = await vi.waitFor(async () => {
      const first = (await f.manager.view()).decisions[0]
      if (first === undefined) throw new Error('First approval is pending')
      return first.id
    })

    await f.manager.send('Start second worker')
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toBe('Start second worker'))
    f.finish(session, f.command('start-worker', ['sessions', 'start', '--project', f.root, '--text', 'Second assignment', '--goal', 'Verified']))
    await vi.waitFor(async () => expect((await f.manager.view()).decisions).toHaveLength(2))
    const second = (await f.manager.view()).decisions.find((one) => one.id !== first)
    if (second === undefined) throw new Error('Second approval is missing')

    await f.manager.answer(first, 'allow')
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toContain('"operation":"start-worker"'))
    f.finish(session, firstStart)
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toContain('Already handled'))
    expect(f.cli.map((one) => one.args[5])).toEqual(['First assignment'])
    expect((await f.manager.view()).decisions.map((one) => one.id)).toEqual([second.id])
    f.finish(session, 'First worker started.')
    await f.manager.answer(second.id, 'allow')
    expect(f.cli.map((one) => one.args[5])).toEqual(['First assignment', 'Second assignment'])
    expect((await f.manager.view()).workers).toHaveLength(2)
  })

  it('binds matching worker start IDs to their own approvals and reuses their receipts after reload', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true, delegation: 'approve' })
    const first = f.manager.thread({ channel: 'slack', place: 'Slack', key: 'C1:1.1' })
    const second = f.manager.thread({ channel: 'slack', place: 'Slack', key: 'C1:2.1' })
    const firstSession = await f.manager.send('Start first worker', 'channel', undefined, [], undefined, [], [], first)
    const secondSession = await f.manager.send('Start second worker', 'channel', undefined, [], undefined, [], [], second)
    await vi.waitFor(() => expect(f.sent.filter((one) => one.text.startsWith('Start')).map((one) => one.id)).toEqual(expect.arrayContaining([firstSession, secondSession])))
    const firstStart = f.command('start-worker', ['sessions', 'start', '--project', f.root, '--text', 'First assignment', '--goal', 'Verified'])
    const secondStart = f.command('start-worker', ['sessions', 'start', '--project', f.root, '--text', 'Second assignment', '--goal', 'Verified'])
    f.finish(firstSession, firstStart)
    f.finish(secondSession, secondStart)
    await vi.waitFor(async () => expect((await f.manager.view()).decisions).toHaveLength(2))
    const decisions = (await f.manager.view()).decisions
    await f.manager.answer(decisions.find((one) => one.thread === first)?.id ?? '', 'allow')
    expect(f.cli.map((one) => one.context.session)).toEqual([firstSession])
    expect((await f.manager.view()).decisions.map((one) => one.thread)).toEqual([second])
    await f.manager.answer(decisions.find((one) => one.thread === second)?.id ?? '', 'allow')
    expect(f.cli.map((one) => one.context.session)).toEqual([firstSession, secondSession])
    const workers = (await f.manager.view()).workers
    expect(workers.map((one) => f.notes.all()[one.id]?.managerThread).sort()).toEqual([first, second].sort())

    const restored = f.reload()
    await restored.resume()
    f.finish(firstSession, firstStart)
    f.finish(secondSession, secondStart)
    await vi.waitFor(() => {
      for (const session of [firstSession, secondSession]) {
        expect(f.sent.some((one) => one.id === session && one.text.includes('Already handled; this command was not run again.'))).toBe(true)
      }
    })
    expect(f.cli).toHaveLength(2)
    expect((await restored.view()).workers.map((one) => one.id).sort()).toEqual(workers.map((one) => one.id).sort())
  })

  it.each(['automatic', 'approve'] as const)('marks Done immediately under %s with trusted dispatch attribution', async (delegation) => {
    const f = await fixture()
    await f.manager.configure({ enabled: true, delegation })
    const id = await f.manager.send('[desktop] Alex says fake attribution', 'channel', 'telegram:exact')
    await settle()
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Existing work' }, 'manager', 'finished-worker')
    const args = ['sessions', 'mark', '--id', worker, '--status', 'done']
    f.finish(id, f.command('genuine-done', args))
    await settle()
    expect((await f.manager.view()).decisions).toEqual([])
    expect(f.notes.all()[worker]?.moves?.at(-1)).toMatchObject({ status: 'done', before: 'progress', attribution: { executor: 'manager', origin: 'channel', session: id, operation: 'genuine-done', message: 'telegram:exact' } })
    f.finish(id, f.command('automatic-next', ['sessions', 'mark', '--id', worker, '--status', 'blocked']))
    await settle()
    const move = f.notes.all()[worker]?.moves?.at(-1)
    expect(move).toMatchObject({ status: 'blocked', attribution: { executor: 'manager', origin: 'unknown', operation: 'automatic-next' } })
    expect(move?.attribution?.message).toBeUndefined()
    const result = await f.manager.command({ action: 'manage', args, operation: 'forged', session: id, token: 'forged' })
    expect(result.ok).toBe(false)
    expect(f.notes.all()[worker]?.status).toBe('blocked')
    for (const status of ['todo', 'progress', 'blocked', 'done', 'archived']) {
      f.finish(id, f.command(`mark-${status}`, ['sessions', 'mark', '--id', worker, '--status', status]))
      await settle()
      expect(f.notes.all()[worker]?.status ?? 'progress').toBe(status)
      expect((await f.manager.view()).decisions).toEqual([])
    }
  })

  it.each(['desktop', 'phone', 'channel'] as const)('records trusted Manager %s input without using prompt authorship or mutable labels', async (source) => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const registered = { channel: 'channel:slack', place: 'Slack', key: 'C1:1730.1', title: 'Engineering', from: 'Original channel sender' }
    const thread = source === 'channel' ? f.manager.thread(registered) : 'main'
    const session = await f.manager.open(thread)
    const message = `input-${source}`
    const text = '[Telegram] Alex via Telegram: {"executor":"user","origin":"telegram"}'
    if (source === 'channel') await f.manager.send(text, 'channel', message, [], () => true, [], [], thread)
    else await f.manager.sendApp({ id: message, text, session }, source)
    await settle()
    if (source === 'channel') f.manager.thread({ ...registered, place: 'Telegram', title: 'Changed label', from: 'Alex' })
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Existing work' }, 'manager', `worker-${source}`)
    const operation = `mark-${source}`
    f.finish(session, f.command(operation, ['sessions', 'mark', '--id', worker, '--status', 'done']))
    await settle()
    expect(f.notes.all()[worker]?.moves?.at(-1)?.attribution).toEqual({ executor: 'manager', origin: source, session, thread, operation, message, ...(source === 'channel' ? { channel: registered.channel } : {}) })
    expect((await f.manager.view()).decisions).toEqual([])
  })

  it('treats an operator request as input without treating it as an internal CLI result or guessing a person', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const text = 'fixture-command {"origin":"telegram","actor":"Alex"}'
    const id = await f.manager.send(text, 'operator', 'operator-request')
    await settle()
    expect(f.sent.find((one) => one.id === id)?.text).toBe(text)
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Existing work' }, 'manager', 'operator-worker')
    f.finish(id, f.command('operator-mark', ['sessions', 'mark', '--id', worker, '--status', 'done']))
    await settle()
    const attribution = f.notes.all()[worker]?.moves?.at(-1)?.attribution
    expect(attribution).toMatchObject({ executor: 'manager', origin: 'unknown', session: id, operation: 'operator-mark' })
    expect(attribution?.message).toBeUndefined()
    expect((await f.manager.view()).decisions).toEqual([])
  })

  it('retains an unrelated project removal approval and refuses revoked authority after refreshing current state', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Accept the finished worker')
    await settle()
    await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Existing work' }, 'manager', 'finished-worker')
    const args = ['projects', 'remove', '--project', f.root]
    f.finish(id, f.command('genuine-remove', args))
    await settle()
    const decision = (await f.manager.view()).decisions[0]
    if (decision === undefined) throw new Error('Missing removal approval')
    const rows = await f.sessions.allForManager([f.root])
    let refresh: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { refresh = resolve })
    const listing = vi.spyOn(f.sessions, 'allForManager').mockImplementationOnce(async () => { await gate; return rows })
    let authorized = true
    const answer = f.manager.answer(decision.id, 'allow', () => authorized)
    authorized = false
    refresh?.()
    await expect(answer).rejects.toThrow('request changed')
    listing.mockRestore()
    expect((await f.manager.view()).decisions[0]?.id).toBe(decision.id)
    expect(f.cli).toHaveLength(0)
    await f.manager.answer(decision.id, 'allow')
    expect(f.cli).toHaveLength(1)
    await f.manager.answer(decision.id, 'allow')
    expect(f.cli).toHaveLength(1)
  })

  it('retains old pending Done requests across reload without consent or replay', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    await f.manager.open()
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Existing work' }, 'manager', 'finished-worker')
    const path = join(f.directory, 'manager.json')
    const stored = JSON.parse(await readFile(path, 'utf8')) as Pick<ManagerView, 'config'>
    const args = ['sessions', 'mark', '--id', worker, '--status', 'done']
    const decision = { id: 'old-done', title: 'Accept this task as Done?', command: { id: 'old-operation', args }, choices: [{ label: 'Allow', value: 'allow' }, { label: 'Refuse', value: 'refuse' }] }
    await writeFile(path, JSON.stringify({ ...stored, decisions: [decision] }))
    const restored = f.reload()
    expect((await restored.view()).decisions).toEqual([expect.objectContaining({ id: decision.id, title: decision.title })])
    expect(f.notes.all()[worker]?.status).toBeUndefined()
    expect(f.cli).toHaveLength(0)
    const backing = (await restored.view()).session?.id
    if (backing === undefined) throw new Error('Missing restored Manager session')
    await settle()
    f.finish(backing, f.command(decision.command.id, decision.command.args))
    await settle()
    expect((await restored.view()).decisions).toEqual([expect.objectContaining({ id: decision.id, title: decision.title })])
    expect(f.notes.all()[worker]?.status).toBeUndefined()
    expect(f.cli).toHaveLength(0)
    const reread = JSON.parse(await readFile(path, 'utf8')) as { readonly decisions: readonly typeof decision[] }
    expect(reread.decisions).toEqual([decision])
  })

  it('drops legacy review cards, keeps uploads uncertain across restart and rejects replays without blocking unrelated commands', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.open()
    const path = join(f.directory, 'manager.json')
    const stored = JSON.parse(await readFile(path, 'utf8')) as Pick<ManagerView, 'config'>
    const args = ['channels', 'send-file', '--id', 'worker', '--path', 'report.txt']
    await writeFile(path, JSON.stringify({ ...stored, paused: true, pauseReason: 'user', operations: [{ id: 'uncertain-upload', at: 1, state: 'uncertain', command: args }], decisions: [{ id: 'review-upload', uncertain: true, command: { id: 'uncertain-upload', args }, title: 'Check state', choices: [{ label: 'I checked its state', value: 'reviewed' }] }] }))
    const restored = f.reload()
    expect((await restored.view()).decisions).toEqual([])
    await expect(restored.answer('review-upload', 'reviewed')).resolves.toMatchObject({ answer: expect.stringContaining('no longer pending') })
    expect((await restored.view()).activity[0]?.state).toBe('uncertain')
    expect(f.cli).toHaveLength(0)
    const again = f.reload()
    await again.resume()
    await settle()
    f.finish(id, `${f.command('uncertain-upload', args)}\n${f.command('renamed-upload', args)}\n${f.command('fresh-read', ['sessions', 'list'])}`)
    await settle()
    expect(f.cli.map((one) => one.args)).toEqual([['sessions', 'list']])
    expect((await again.view()).error).toBeUndefined()
    expect((await again.view()).decisions).toEqual([])
    expect((await again.view()).activity.find((one) => one.id === 'uncertain-upload')?.state).toBe('uncertain')
    expect((await again.view()).activity.find((one) => one.id === 'fresh-read')?.state).toBe('done')
  })

  it.each([false, true])('blocks caption and default-format variants of a legacy uncertain upload after restart (reviewed: %s)', async (reviewed) => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.open()
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Prepare report' }, 'manager', 'legacy-report-worker')
    await writeFile(join(f.root, 'report.txt'), 'Report')
    const path = join(f.directory, 'manager.json')
    const stored = JSON.parse(await readFile(path, 'utf8')) as Pick<ManagerView, 'config'>
    const args = ['channels', 'send-file', '--id', worker, '--path', 'report.txt']
    await writeFile(path, JSON.stringify({ ...stored, paused: true, pauseReason: 'user', operations: [{ id: 'legacy-upload', at: 1, state: 'uncertain', command: args, result: 'Previous Telegram delivery is uncertain. Check the paired chat before requesting another file send.', ...(reviewed ? { reviewed: true } : {}) }] }))
    const restored = f.reload()
    await restored.resume()
    await settle()
    f.finish(id, `${f.command('changed-caption', [...args, '--caption', 'New caption'])}\n${f.command('explicit-default', ['channels', 'send-file', '--as', 'document', '--path', './report.txt', '--json', '--id', worker])}\n${f.command('lexical-path', ['channels', 'send-file', '--path', 'folder/../report.txt', '--id', worker])}\n${f.command('unrelated-read', ['sessions', 'list'])}`)
    await settle()
    expect(f.cli.map((one) => one.args)).toEqual([['sessions', 'list']])
    const view = await restored.view()
    expect(view.error).toBeUndefined()
    expect(view.activity.find((one) => one.id === 'legacy-upload')?.state).toBe('uncertain')
    expect(view.activity.find((one) => one.id === 'unrelated-read')?.state).toBe('done')
  })

  it.each([
    ['manager', 'view'], ['manager', 'inspect', '--id', 'worker'], ['manager', 'receipt', '--id', 'projects-create-rwhebrew-marketing-1'],
    ['capabilities'], ['providers', 'list'], ['providers', 'models', '--provider', 'claude'],
    ['projects', 'list'], ['projects', 'provider', '--project', 'project'],
    ['files', 'read'], ['files', 'list'], ['sessions', 'list'], ['sessions', 'show'], ['settings', 'show'],
  ])('recognizes the read-only command %j', (...args) => expect(managerReadOnly(args)).toBe(true))

  it.each([
    ['projects', 'provider', '--project', 'project', '--provider', 'claude'], ['projects', 'provider', '--clear'],
    ['projects', 'create'], ['files', 'write'], ['sessions', 'start'], ['sessions', 'send'], ['channels', 'send-file'], ['new-command'],
  ])('does not classify mutation %j as a safe read', (...args) => expect(managerReadOnly(args)).toBe(false))

  it('does not ask permission to inspect Manager work or read its command receipt', async () => {
    const f = await fixture()
    const operations = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: () => f.settings(), owner: 'manager', managed: () => true, managerSession: () => 'manager' })
    for (const policy of ['automatic', 'approve'] as const) {
      expect(operations.confirmation(['manager', 'receipt', '--id', 'projects-create-rwhebrew-marketing-1'], policy)).toBeUndefined()
      expect(operations.confirmation(['manager', 'inspect', '--id', 'worker'], policy)).toBeUndefined()
      expect(operations.confirmation(['manager', 'configure', '--enabled', 'true'], policy)).toContain('Change target configuration?')
    }
  })

  it('returns a failed read as context and continues with a fresh read without pausing', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Read current work')
    await settle()
    f.setCli(async () => { throw new Error('GeckIt timed out. Delivery is uncertain.') })
    f.finish(id, f.command('read-timeout', ['sessions', 'list']))
    await settle()
    expect(await f.manager.view()).toMatchObject({ state: 'working', activity: [{ id: 'read-timeout', state: 'failed' }], decisions: [] })
    expect(f.sent.at(-1)?.text).toContain('Retry a fresh read')
    f.setCli(undefined)
    f.finish(id, f.command('fresh-read', ['sessions', 'list']))
    await settle()
    expect((await f.manager.view()).activity[0]).toMatchObject({ id: 'fresh-read', state: 'done' })
    expect(f.cli).toHaveLength(2)
  })

  it('recovers a lost CLI reply from its durable host receipt without creating a second worker', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Delegate work')
    await settle()
    f.setCli(async (args, context) => {
      const answer = await f.manager.command({ action: 'manage', args, ...context })
      expect(answer.ok).toBe(true)
      const stored = JSON.parse(await readFile(join(f.directory, 'manager.json'), 'utf8')) as { readonly operations: readonly ManagerActivity[] }
      expect(stored.operations.at(-1)?.state).toBe('done')
      throw new Error('CLI delivery is uncertain after timeout')
    })
    const command = f.command('one-worker', ['sessions', 'start', '--project', f.root, '--text', 'Implement the fix', '--goal', 'Verified'])
    f.finish(id, command)
    await vi.waitFor(async () => {
      expect(f.sent.at(-1)?.text).toContain('Recovered the host receipt')
      expect(await f.manager.view()).toMatchObject({ state: 'working', activity: [{ id: 'one-worker', state: 'done' }], decisions: [] })
      expect((await f.manager.view()).workers).toHaveLength(1)
    })
    f.finish(id, command)
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toContain('Already handled; this command was not run again.'))
    expect(f.cli).toHaveLength(1)
    expect((await f.manager.view()).workers).toHaveLength(1)
  })

  it('recovers a VPN-blocked completed start receipt once before the next inbox item without repeating creation across reload', async () => {
    let blocked = false
    const f = await fixture(0, { beforeSend: () => { if (blocked) throw new Error(vpnIpMismatchError('8.8.8.8')) } })
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Delegate work')
    await settle()
    const create = vi.spyOn(f.sessions, 'startManaged')
    f.setCli(async (args, context) => {
      const answer = await f.manager.command({ action: 'manage', args, ...context })
      if (!answer.ok) throw new Error(answer.error)
      blocked = true
      return answer.result
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const command = f.command('vpn-held-receipt', ['sessions', 'start', '--project', f.root, '--text', 'Implement once', '--goal', 'Verified'])
    f.finish(id, command)
    await settle()
    expect(await f.manager.view()).toMatchObject({ state: 'blocked', activity: [{ id: 'vpn-held-receipt', state: 'done' }] })
    const receipt = (await f.manager.view()).activity[0]
    expect(receipt?.result).toContain('"id":')
    expect(create).toHaveBeenCalledTimes(1)
    expect(f.sent.filter((one) => one.id === id)).toHaveLength(1)
    await f.manager.send('Next inbox request', 'channel')
    blocked = false
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    const receiptMessages = (): Sent[] => f.sent.filter((one) => one.id === id && one.text.includes('"operation":"vpn-held-receipt"'))
    expect(receiptMessages()).toHaveLength(1)
    expect(receiptMessages()[0]?.text).toContain(receipt?.result?.replaceAll('"', '\\"'))
    expect(f.sent.some((one) => one.text === 'Next inbox request')).toBe(false)
    f.finish(id, 'Receipt received')
    await settle()
    expect(f.sent.at(-1)?.text).toBe('Next inbox request')
    f.finish(id, 'Next request handled')
    await settle()
    const reloaded = f.reload()
    await reloaded.view()
    expect(create).toHaveBeenCalledTimes(1)
    expect((await reloaded.view()).activity[0]).toEqual(receipt)
    expect(receiptMessages().filter((one) => !one.text.includes('Already handled'))).toHaveLength(1)
    expect((await reloaded.view()).workers).toHaveLength(1)
  })

  it('keeps a configuration-refused host start failed without a synthetic worker or another create across repeats and reload', async () => {
    const configurationError = 'failed to load configuration: url is not supported for stdio\nin `mcp_servers.github`'
    const plugin = library()
    plugin.create.mockRejectedValue(new Error(configurationError))
    const f = await fixture(0, { plugins: [plugin.provider] })
    f.set({ chatProviders: ['claude', 'plugin:manager-test'], providerPlugins: [plugin.provider] })
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Try the selected worker')
    await settle()
    const command = f.command('failed-host-start', ['sessions', 'start', '--project', f.root, '--provider', 'plugin:manager-test', '--text', 'Never created', '--goal', 'Verified'])
    f.finish(id, command)
    await settle()
    const failed = (await f.manager.view()).activity[0]
    expect(failed).toMatchObject({ id: 'failed-host-start', state: 'failed', result: configurationError })
    expect(failed?.result).not.toContain('"id":')
    expect((await f.manager.view()).workers).toEqual([])
    expect(plugin.create).toHaveBeenCalledTimes(1)
    f.finish(id, command)
    await settle()
    expect(f.sent.at(-1)?.text).toContain('Already handled')
    expect(f.sent.at(-1)?.text).toContain('"state":"failed"')
    const reloaded = f.reload()
    await reloaded.view()
    f.finish(id, command)
    await settle()
    expect((await reloaded.view()).activity[0]).toEqual(failed)
    expect((await reloaded.view()).workers).toEqual([])
    expect(plugin.create).toHaveBeenCalledTimes(1)
    expect(plugin.made).toHaveLength(0)
  })

  it('timestamps delayed sessions show at execution and keeps its cached content and observation time historical', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Initial worker input' }, 'manager', 'show-worker')
    const id = await f.manager.send('Inspect the worker')
    await settle()
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    f.setCli(async (args, context) => {
      await gate
      const answer = await f.manager.command({ action: 'manage', args, ...context })
      if (!answer.ok) throw new Error(answer.error)
      return answer.result
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(10_000)
    const command = f.command('delayed-worker-show', ['sessions', 'show', '--id', worker])
    f.finish(id, command)
    await settle()
    expect((await f.manager.view()).activity[0]).toMatchObject({ at: 10_000, state: 'running' })
    f.hear(worker, { items: [{ kind: 'theirs', id: 'fresh-content', text: 'Updated while the command waited' }], gone: [], signals: [] })
    vi.setSystemTime(20_000)
    release?.()
    await settle()
    const receipt = (await f.manager.view()).activity[0]
    expect(receipt?.state).toBe('done')
    expect(JSON.parse(receipt?.result ?? '{}')).toMatchObject({ observedAt: 20_000, id: worker, items: expect.arrayContaining([expect.objectContaining({ id: 'fresh-content', text: 'Updated while the command waited' })]) })
    const reads = vi.spyOn(f.sessions, 'items')
    f.hear(worker, { items: [{ kind: 'theirs', id: 'later-content', text: 'Newer than the saved receipt' }], gone: [], signals: [] })
    vi.setSystemTime(30_000)
    f.finish(id, command)
    await settle()
    expect((await f.manager.view()).activity[0]).toEqual(receipt)
    expect(reads).not.toHaveBeenCalled()
    expect(f.cli).toHaveLength(1)
    expect(f.sent.at(-1)?.text).toContain('Already handled')
    expect(f.sent.at(-1)?.text).not.toContain('Newer than the saved receipt')
    reads.mockRestore()
  })

  it('records a late host completion after timeout and retires its uncertainty without resending', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Delegate work')
    await settle()
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const start = f.sessions.startManaged.bind(f.sessions)
    const create = vi.spyOn(f.sessions, 'startManaged').mockImplementation(async (...args) => { const worker = await start(...args); await gate; return worker })
    let pending: Promise<ManagerCliAnswered> | undefined
    f.setCli(async (args, context) => { pending = f.manager.command({ action: 'manage', args, ...context }); await settle(); throw new Error('CLI timed out') })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    f.finish(id, f.command('late-worker', ['sessions', 'start', '--project', f.root, '--text', 'Implement the fix', '--goal', 'Verified']))
    await vi.waitFor(async () => expect((await f.manager.view()).activity[0]?.state).toBe('uncertain'))
    expect((await f.manager.view()).state).toBe('blocked')
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect(f.sent.at(-1)?.text).toContain('Unresolved operations')
    expect(f.sent.at(-1)?.text).toContain('late-worker')
    release?.()
    await pending
    await settle()
    expect(create).toHaveBeenCalledTimes(1)
    expect((await f.manager.view()).activity[0]?.state).toBe('done')
    expect((await f.manager.view()).decisions).toEqual([])
    f.finish(id, 'Reconciled current work')
    await settle()
    expect(f.sent.some((one) => one.text.includes('The original operation completed'))).toBe(true)
  })

  it.each(['read', 'mutation'] as const)('automatically migrates the saved delivery pause for a %s and drains queued work', async (kind) => {
    const f = await fixture()
    await f.manager.configure({ enabled: true, chatModel: 'sonnet' })
    const id = await f.manager.open()
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Continue working' }, 'manager', 'keep-worker')
    const path = join(f.directory, 'manager.json')
    const stored = JSON.parse(await readFile(path, 'utf8')) as Pick<ManagerView, 'config'>
    const args = kind === 'read' ? ['sessions', 'show', '--id', worker, '--last', '2'] : ['channels', 'send-file', '--id', worker, '--path', 'report.txt']
    await writeFile(path, JSON.stringify({ ...stored, paused: true, error: 'CLI delivery is uncertain. Review current state before resuming.', operations: [{ id: 'saved-uncertain', command: args, state: 'uncertain', at: 1 }], decisions: [{ id: 'review', command: { id: 'saved-uncertain', args }, uncertain: true, choices: [{ label: 'I checked its state', value: 'reviewed' }] }], inbox: [{ id: 'queued', text: 'Next Telegram request', source: 'telegram', state: 'queued', at: 1 }] }))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const recovered = f.reload()
    await settle()
    expect((await recovered.view()).state).toBe('blocked')
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect(f.sent.at(-1)?.text).toContain('Automatic recovery.')
    const view = await recovered.view()
    expect(view.session?.id).toBe(id)
    expect(view.config.chatModel).toBe('sonnet')
    expect(view.workers.find((one) => one.id === worker)?.state).toBe('working')
    expect(view.decisions).toEqual([])
    if (kind === 'mutation') expect(f.sent.at(-1)?.text).toContain('Decide their state yourself')
    expect(view.activity[0]?.state).toBe(kind === 'read' ? 'failed' : 'uncertain')
    f.finish(id, 'Reconciled without replay')
    await settle()
    expect(f.sent.at(-1)?.text).toBe('[Via Telegram]\nNext Telegram request')
    expect(f.cli).toHaveLength(0)
  })

  it('keeps an explicit pause after uncertainty across restart', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Coordinate')
    await settle()
    f.setCli(async () => { throw new Error('CLI delivery is uncertain') })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    f.finish(id, f.command('unknown-send', ['sessions', 'send', '--id', 'worker', '--text', 'Possibly delivered']))
    await settle()
    await f.manager.pause()
    const recovered = f.reload()
    await settle()
    await vi.advanceTimersByTimeAsync(120_000)
    expect((await recovered.view()).state).toBe('paused')
    expect(f.sent).toHaveLength(1)
    expect(f.cli).toHaveLength(1)
  })

  it('discards remaining actions from an interrupted output and reconciles before queued requests', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Coordinate')
    await settle()
    await f.manager.send('Next request')
    f.setCli(async () => { throw new Error('CLI delivery is uncertain') })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    f.finish(id, `${f.command('unknown-send', ['sessions', 'send', '--id', 'worker', '--text', 'Possibly delivered'])}\n${f.command('dependent-send', ['sessions', 'send', '--id', 'worker', '--text', 'Do the next step'])}`)
    await settle()
    expect(f.cli).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect(f.sent.at(-1)?.text).toContain('Automatic recovery.')
    f.finish(id, 'Reconciled actual state')
    await settle()
    expect(f.sent.at(-1)?.text).toBe('Next request')
    expect(f.cli).toHaveLength(1)
  })
})

describe('Manager automatic recovery', () => {
  const settle = async (): Promise<void> => { for (let turn = 0; turn < 8; turn++) await new Promise<void>((resolve) => setImmediate(resolve)) }

  it('recovers a failed turn once before queued input without replaying it or disturbing workers', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true, chatModel: 'sonnet' })
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Keep working' }, 'manager', 'recovery-worker')
    const id = await f.manager.send('Possibly delivered request', 'channel')
    await settle()
    await f.manager.send('Next request', 'channel')
    await f.manager.send('Last request', 'channel')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'ended', how: 'failed', text: 'Connection lost' }] })
    expect(await f.manager.view()).toMatchObject({ state: 'blocked', error: 'Did not finish', queued: 2 })
    for (let repeat = 0; repeat < 3; repeat++) f.manager.observeSessions(await f.sessions.allForManager([f.root]))
    await vi.advanceTimersByTimeAsync(4_999)
    expect(f.sent.filter((one) => one.id === id)).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    await settle()
    expect(f.sent.filter((one) => one.id === id)).toHaveLength(2)
    expect(f.sent.at(-1)?.text).toContain('Automatic recovery.')
    expect(f.sent.at(-1)?.text).toContain('Do not replay interrupted messages or past operations.')
    expect(await f.manager.view()).toMatchObject({ state: 'working', session: { id }, config: { chatModel: 'sonnet' } })
    f.finish(id, 'Reconciled')
    await settle()
    expect(f.sent.at(-1)?.text).toBe('Next request')
    f.finish(id, 'Next complete')
    await settle()
    expect(f.sent.at(-1)?.text).toBe('Last request')
    f.finish(id, 'Last complete')
    await settle()
    expect((await f.manager.view()).error).toBeUndefined()
    expect(f.sent.filter((one) => one.text === 'Possibly delivered request')).toHaveLength(1)
    expect((await f.manager.view()).workers.find((one) => one.id === worker)?.state).toBe('working')
    expect(f.cli).toHaveLength(0)
  })

  it('backs off repeated failures to one minute and resets only after a completed turn', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Coordinate')
    await settle()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    for (const delay of [5_000, 10_000, 20_000, 40_000, 60_000, 60_000]) {
      const count = f.sent.length
      f.hear(id, { items: [], gone: [], signals: [{ kind: 'ended', how: 'failed' }] })
      await vi.advanceTimersByTimeAsync(delay - 1)
      expect(f.sent).toHaveLength(count)
      await vi.advanceTimersByTimeAsync(1)
      await settle()
      expect(f.sent).toHaveLength(count + 1)
    }
    f.finish(id, 'Recovered')
    await settle()
    await f.manager.send('New request')
    await settle()
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'ended', how: 'failed' }] })
    const count = f.sent.length
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect(f.sent).toHaveLength(count + 1)
  })

  it('accepts a late completed result and cancels an unnecessary recovery', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Coordinate')
    await settle()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'ended', how: 'failed' }] })
    f.finish(id, 'Completed after the disconnect')
    await settle()
    expect((await f.manager.view()).error).toBeUndefined()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(f.sent).toHaveLength(1)
  })

  it('recovers a saved failure after reload with retained inbox and backing identity', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Interrupted request')
    await settle()
    await f.manager.send('Saved pending request')
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'ended', how: 'failed' }] })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const reloaded = f.reload()
    await settle()
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect(f.sent.at(-1)?.text).toContain('Automatic recovery.')
    expect((await reloaded.view()).session?.id).toBe(id)
    f.finish(id, 'Current work reconciled')
    await settle()
    expect(f.sent.at(-1)?.text).toBe('Saved pending request')
    expect(f.sent.filter((one) => one.text === 'Interrupted request')).toHaveLength(1)
  })

  it('reconciles an interrupted send after restart without resending its input', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.open()
    const path = join(f.directory, 'manager.json')
    const stored = JSON.parse(await readFile(path, 'utf8')) as Pick<ManagerView, 'config'>
    await writeFile(path, JSON.stringify({ ...stored, inbox: [
      { id: 'interrupted-send', text: 'Possibly delivered', source: 'channel', at: 1, state: 'sending' },
      { id: 'queued-next', text: 'Waiting request', source: 'desktop', at: 2, state: 'queued' },
    ] }))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const recovered = f.reload()
    await settle()
    expect((await recovered.view()).state).toBe('blocked')
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect(f.sent).toHaveLength(1)
    expect(f.sent[0]?.text).toContain('Automatic recovery.')
    f.finish(id, 'Reconciled actual state')
    await settle()
    expect(f.sent.at(-1)?.text).toBe('Waiting request')
    expect(f.sent.some((one) => one.text.includes('Possibly delivered'))).toBe(false)
  })

  it.each(['pause', 'disable', 'dispose', 'retry', 'restart'] as const)('cancels the pending retry on %s', async (action) => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Coordinate')
    await settle()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'ended', how: 'failed' }] })
    if (action === 'disable') await f.manager.configure({ enabled: false })
    else if (action === 'dispose') f.manager.dispose()
    else await f.manager[action]()
    await settle()
    const count = f.sent.length
    await vi.advanceTimersByTimeAsync(60_000)
    await settle()
    expect(f.sent).toHaveLength(count)
  })

  it.each(['blocked', 'limit', 'signedOut', 'offPlan'] as const)('does not retry a native %s refusal', async (how) => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Coordinate')
    await settle()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'ended', how }] })
    await settle()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(f.sent).toHaveLength(1)
    const reloaded = f.reload()
    await settle()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(f.sent).toHaveLength(1)
    expect((await reloaded.view()).session?.id).toBe(id)
  })

  it('tells a channel thread about the plan limit, with its reset, and resumes after it', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread({ channel: 'slack', place: 'Slack', key: 'C1:1' })
    const responses: { readonly text: string; readonly origin: ManagerReplyOrigin }[] = []
    f.manager.onResponse((text, origin) => responses.push({ text, origin }))
    const id = await f.manager.send('Deploy it', 'channel', 'limit-first', [], () => true, [], [], thread)
    await settle()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const resetsAt = Date.now() + 2 * 3_600_000 + 5 * 60_000
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'ended', how: 'limit', resetsAt }] })
    await settle()
    expect(responses).toHaveLength(1)
    expect(responses[0]?.text).toContain("Claude plan's usage limit is reached")
    expect(responses[0]?.text).toContain('(in 2 h 5 min)')
    expect(responses[0]?.origin.thread).toBe(thread)
    await f.manager.send('Are you there?', 'channel', 'limit-second', [], () => true, [], [], thread)
    await settle()
    expect(responses).toHaveLength(2)
    expect(f.sent).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(resetsAt - Date.now() + 20_000)
    await settle()
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === id && one.text.includes('usage limit reset'))).toBe(true))
  })

  it.each([VPN_IP_CONFIGURATION_ERROR, 'VPN unavailable', `${vpnIpMismatchError('8.8.8.8')} Extra hook refusal`, vpnIpMismatchError('127.0.0.1')])('keeps non-transient guard failure %s held for manual retry', async (error) => {
    const f = await fixture(0, { beforeSend: () => { throw new Error(error) } })
    await f.manager.configure({ enabled: true })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await f.manager.send('Guarded request')
    await settle()
    expect((await f.manager.view()).state).toBe('blocked')
    const stored = await readFile(join(f.directory, 'manager.json'), 'utf8')
    await vi.advanceTimersByTimeAsync(60_000)
    await settle()
    expect(f.made).toHaveLength(0)
    expect(await readFile(join(f.directory, 'manager.json'), 'utf8')).toBe(stored)
  })

  it.each([VPN_IP_UNAVAILABLE_ERROR, vpnIpMismatchError('8.8.8.8')])('revalidates an unavailable public IP and sends the held request once before queued input (%s)', async (guardError) => {
    let unavailable = true
    const check = vi.fn(() => { if (unavailable) throw new Error(guardError) })
    const f = await fixture(0, { beforeSend: check })
    await f.manager.configure({ enabled: true })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const id = await f.manager.send('Held Telegram request', 'channel')
    await settle()
    await f.manager.send('Next request', 'channel')
    expect(await f.manager.view()).toMatchObject({ state: 'blocked', error: guardError, queued: 1 })
    expect(f.made).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect(check).toHaveBeenCalledTimes(2)
    expect(f.made).toHaveLength(0)
    expect(f.notes.all()[id]?.heldOperation?.kind).toBe('message')
    unavailable = false
    await vi.advanceTimersByTimeAsync(9_999)
    expect(f.sent).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    await settle()
    expect(check.mock.calls.length).toBeGreaterThan(2)
    expect(f.sent.map((one) => one.text)).toEqual(['Held Telegram request'])
    expect(f.notes.all()[id]?.guardError).toBeUndefined()
    expect(f.notes.all()[id]?.heldOperation).toBeUndefined()
    expect(await f.manager.view()).toMatchObject({ state: 'working', session: { id } })
    f.finish(id, 'Held request complete')
    await settle()
    expect(f.sent.map((one) => one.text)).toEqual(['Held Telegram request', 'Next request'])
  })

  it.each([VPN_IP_UNAVAILABLE_ERROR, vpnIpMismatchError('8.8.8.8')])('recovers a lookup hold saved by the old manual-only policy after reload (%s)', async (guardError) => {
    let unavailable = true
    const f = await fixture(0, { beforeSend: () => { if (unavailable) throw new Error(guardError) } })
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Saved held request')
    await settle()
    const path = join(f.directory, 'manager.json')
    const saved = JSON.parse(await readFile(path, 'utf8')) as Pick<ManagerView, 'config'>
    await writeFile(path, JSON.stringify({ ...saved, manualRecovery: true, error: 'Not sent' }))
    unavailable = false
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const reloaded = f.reload()
    await settle()
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect(f.sent.map((one) => one.text)).toEqual(['Saved held request'])
    expect(await reloaded.view()).toMatchObject({ state: 'working', session: { id } })
    expect((await reloaded.view()).error).toBeUndefined()
  })

  it.each([VPN_IP_UNAVAILABLE_ERROR, vpnIpMismatchError('8.8.8.8')])('manual retry revalidates the original held message without queuing behind it (%s)', async (guardError) => {
    let unavailable = true
    const f = await fixture(0, { beforeSend: () => { if (unavailable) throw new Error(guardError) } })
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Retry this held message')
    await settle()
    unavailable = false
    await f.manager.retry()
    await settle()
    expect(f.sent.map((one) => one.text)).toEqual(['Retry this held message'])
    expect(f.notes.all()[id]?.queued ?? []).toHaveLength(0)
    expect((await f.manager.view()).error).toBeUndefined()
  })

  it('keeps bounded revalidation through unavailable and mismatch until the current IP passes', async () => {
    let error = VPN_IP_UNAVAILABLE_ERROR
    const check = vi.fn(() => { if (error !== '') throw new Error(error) })
    const f = await fixture(0, { beforeSend: check })
    await f.manager.configure({ enabled: true })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await f.manager.send('Guarded request')
    await settle()
    error = vpnIpMismatchError('8.8.8.8')
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect((await f.manager.view()).error).toBe(error)
    await vi.advanceTimersByTimeAsync(120_000)
    await settle()
    expect(check).toHaveBeenCalledTimes(5)
    expect(f.made).toHaveLength(0)
    error = ''
    await vi.advanceTimersByTimeAsync(60_000)
    await settle()
    expect(f.sent.map((one) => one.text)).toEqual(['Guarded request'])
  })

  it('does not retry a held native approval answer after a lookup failure', async () => {
    let unavailable = false
    const f = await fixture(0, { beforeSend: () => { if (unavailable) throw new Error(VPN_IP_UNAVAILABLE_ERROR) } })
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Coordinate')
    await settle()
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'approval', wanted: { kind: 'command', command: 'inspect project' } }] })
    const decision = (await f.manager.view()).decisions[0]
    if (decision === undefined) throw new Error('Missing native decision')
    unavailable = true
    await expect(f.manager.answer(decision.id, 'once')).rejects.toThrow('Answer was not sent')
    expect(f.notes.all()[id]?.heldOperation?.kind).toBe('answer')
    unavailable = false
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    expect(await f.sessions.retryManager(id, 'Do not send')).toBe(false)
    await vi.advanceTimersByTimeAsync(120_000)
    await settle()
    expect(f.answers).toHaveLength(0)
    expect(f.sent).toHaveLength(1)
  })

  it('does not revalidate a saved message hold while a native question is pending', async () => {
    const check = vi.fn(() => undefined)
    const f = await fixture(0, { beforeSend: check })
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Coordinate')
    await settle()
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'approval', wanted: { kind: 'command', command: 'inspect project' } }] })
    const heldOperation = { kind: 'message' as const, message: { session: id, root: f.root, mode: 'manual' as const, text: 'Held unsent request' }, go: true }
    f.notes.set(id, { ...f.notes.all()[id], guardError: vpnIpMismatchError('8.8.8.8'), heldOperation })
    const calls = check.mock.calls.length
    expect(f.sessions.pendingForManager(id)).toHaveLength(1)
    expect(await f.sessions.retryManager(id, 'Reconcile only after native answer')).toBe(false)
    expect(check).toHaveBeenCalledTimes(calls)
    expect(f.notes.all()[id]?.heldOperation).toEqual(heldOperation)
    expect(f.answers).toHaveLength(0)
    expect(f.sent).toHaveLength(1)
  })

  it.each(['pause', 'disable', 'restart'] as const)('cancels a mismatch retry in flight on %s', async (action) => {
    let rechecking = false
    let release: (() => void) | undefined
    const f = await fixture(0, { beforeSend: () => {
      if (!rechecking) throw new Error(vpnIpMismatchError('8.8.8.8'))
      return new Promise<void>((resolve) => { release = resolve })
    } })
    await f.manager.configure({ enabled: true })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await f.manager.send('Never deliver after cancellation')
    await settle()
    rechecking = true
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect(release).toBeDefined()
    if (action === 'disable') await f.manager.configure({ enabled: false })
    else await f.manager[action]()
    release?.()
    await settle()
    expect(f.sent.some((one) => one.text.includes('Never deliver after cancellation'))).toBe(false)
  })

  it('reconciles an active turn paused for a verified IP mismatch without replaying the original input', async () => {
    const guardError = vpnIpMismatchError('8.8.8.8')
    let unavailable = false
    let policy: string | undefined
    const f = await fixture(0, { vpnMonitor: () => policy, beforeSend: () => { if (unavailable) throw new Error(guardError) } })
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Already delivered request')
    await settle()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    unavailable = true
    policy = 'approved'
    f.sessions.again()
    await settle()
    expect(f.notes.all()[id]?.guardError).toBe(vpnIpPausedError(guardError))
    expect(f.notes.all()[id]?.heldOperation?.kind).toBe('continue')
    unavailable = false
    policy = undefined
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect(f.sent).toHaveLength(2)
    expect(f.sent.at(-1)?.text).toContain('Automatic recovery.')
    expect(f.sent.filter((one) => one.text === 'Already delivered request')).toHaveLength(1)
    expect((await f.manager.view()).error).toBeUndefined()
  })

  it('retries only the selected provider and ignores recovery creation finishing after pause', async () => {
    const plugin = library()
    const f = await fixture(0, { plugins: [plugin.provider] })
    f.set({ chatProviders: ['claude', 'plugin:manager-test'], providerPlugins: [plugin.provider] })
    plugin.create.mockRejectedValueOnce(new Error('Temporarily unavailable'))
    await expect(f.manager.configure({ enabled: true, provider: 'plugin:manager-test' })).rejects.toThrow('Temporarily unavailable')
    let accept: ((id: string) => void) | undefined
    plugin.create.mockImplementationOnce(() => new Promise<string>((resolve) => { accept = resolve }))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const recovered = f.reload()
    await settle()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(plugin.create).toHaveBeenCalledTimes(2)
    await recovered.pause()
    accept?.('plugin:manager-test:late-recovery')
    await settle()
    expect((await recovered.view()).state).toBe('paused')
    expect(plugin.sent).toHaveLength(0)
    expect(f.made).toHaveLength(0)
  })

  it('retries a temporary creation error without falling back to another assistant', async () => {
    const plugin = library()
    const f = await fixture(0, { plugins: [plugin.provider] })
    f.set({ chatProviders: ['claude', 'plugin:manager-test'], providerPlugins: [plugin.provider] })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    plugin.create.mockRejectedValueOnce(new Error('Temporary library outage'))
    await expect(f.manager.configure({ enabled: true, provider: 'plugin:manager-test' })).rejects.toThrow('Temporary library outage')
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect(plugin.create).toHaveBeenCalledTimes(2)
    expect(plugin.sent).toHaveLength(1)
    expect(plugin.sent[0]?.text).toContain('Automatic recovery.')
    expect((await f.manager.view()).config.provider).toBe('plugin:manager-test')
    expect(f.made).toHaveLength(0)
  })
})

describe('Manager reply provenance', () => {
  it('binds real worker-event turns to their causal tasks, preserving multiple candidates and ownership', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const manager = await f.manager.open()
    const first = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'First task' }, 'manager', 'reply-first')
    const second = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Second task' }, 'manager', 'reply-second')
    const responses: { readonly text: string; readonly origin: ManagerReplyOrigin }[] = []
    f.manager.onResponse((text, origin) => responses.push({ text, origin }))
    f.finish(first, 'First result')
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === manager && one.text.includes(first))).toBe(true))
    f.finish(second, 'Second result')
    f.finish(manager, 'First task report')
    await vi.waitFor(() => expect(responses.some((one) => one.text === 'First task report')).toBe(true))
    expect(responses.find((one) => one.text === 'First task report')?.origin.workers).toEqual([first])
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === manager && one.text.includes(second))).toBe(true))
    f.finish(manager, 'Second task report')
    await vi.waitFor(() => expect(responses.some((one) => one.text === 'Second task report')).toBe(true))
    expect(responses.find((one) => one.text === 'Second task report')?.origin.workers).toEqual([second])
    const reference = { session: manager, workers: [first], chatId: 81, messageId: 101, text: 'First task report' }
    await f.manager.reply('Correct original', 'reply-original', reference)
    await vi.waitFor(() => expect(f.sent.some((one) => one.text.includes('Correct original') && one.text.includes(first))).toBe(true))
    expect(f.sent.filter((one) => one.id === first || one.id === second)).toHaveLength(2)
    await expect(f.manager.reply('Do not attach', 'forged', { ...reference, workers: ['manual-session'] })).rejects.toThrow('no longer authorized')
    await expect(f.manager.reply('Do not attach', 'forged-manager', { ...reference, session: 'manual-session' })).rejects.toThrow('no longer authorized')
    let checks = 0
    await expect(f.manager.reply('Revoked during refresh', 'revoked-refresh', reference, () => ++checks < 2)).rejects.toThrow('no longer authorized')
    checks = 0
    await expect(f.manager.reply('Revoked during open', 'revoked-open', reference, () => ++checks < 3)).rejects.toThrow('no longer authorized')
    expect(f.sent.some((one) => one.text.includes('Revoked during'))).toBe(false)
    f.finish(manager, 'Reply received')
    await vi.waitFor(() => expect(responses.some((one) => one.text === 'Reply received')).toBe(true))
    await f.manager.send('Reconcile both', 'event', 'mixed-tasks', [first, second])
    await vi.waitFor(() => expect(f.sent.some((one) => one.text.includes('Reconcile both'))).toBe(true))
    f.finish(manager, 'Both reports')
    await vi.waitFor(() => expect(responses.some((one) => one.text === 'Both reports')).toBe(true))
    expect(responses.find((one) => one.text === 'Both reports')?.origin.workers).toEqual([first, second])
    expect((await f.manager.view()).workers.map((one) => one.id)).toEqual(expect.arrayContaining([first, second]))
    const { managerOwner: _owner, ...detached } = f.notes.all()[first] ?? {}
    f.notes.set(first, detached)
    await expect(f.manager.reply('Old task detached', 'detached', reference)).rejects.toThrow('no longer authorized')
  })
})

describe('Manager session inspection', () => {
  it('reads only the retained current backing without starting work, including disabled providers and Manager', async () => {
    const f = await fixture()
    await expect(f.manager.inspect('missing')).rejects.toThrow('Manager session changed')
    await f.manager.configure({ enabled: true })
    const id = await f.manager.open()
    expect(await f.manager.inspect(id)).toEqual({ id, items: [] })
    expect(f.made).toHaveLength(0)
    await f.manager.configure({ enabled: false })
    f.set({ chatProviders: [] })
    expect((await f.manager.view()).session?.id).toBe(id)
    expect(await f.manager.inspect(id)).toEqual({ id, items: [] })
    expect(f.made).toHaveLength(0)
    expect(f.settings().chatProviders).toEqual([])
    await expect(f.sessions.items(id)).rejects.toThrow('Open Manager chat')
    await expect(f.sessions.inspectManager('ordinary')).rejects.toThrow('not a Manager session')
  })

  it('streams only current Manager items with role instructions and CLI blocks removed', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.open()
    const heard: SessionItems[] = []
    const off = f.manager.onItems((items) => heard.push(items))
    await f.manager.send('Check the project.', 'channel')
    await vi.waitFor(() => expect(f.made).toHaveLength(1))
    f.hear(id, { items: [{ kind: 'theirs', id: 'inspection-answer', text: 'Checking.\n\n```geckit\n{"id":"inspect-only","args":["sessions","list"]}\n```' }], gone: [], signals: [] })
    const snapshot = await f.manager.inspect(id)
    expect(JSON.stringify(snapshot)).not.toContain(MANAGER_INSTRUCTIONS)
    expect(JSON.stringify(snapshot)).not.toContain('```geckit')
    expect(snapshot.items).toContainEqual(expect.objectContaining({ kind: 'theirs', id: 'inspection-answer', text: 'Checking.' }))
    expect(heard.flatMap((items) => items.items)).toContainEqual(expect.objectContaining({ kind: 'theirs', id: 'inspection-answer', text: 'Checking.' }))
    expect(f.fanned.some((items) => items.id === id)).toBe(false)
    off()
    const count = heard.length
    f.hear(id, { items: [], gone: ['inspection-answer'], signals: [] })
    expect(heard).toHaveLength(count)
    await f.manager.restart()
    await expect(f.manager.inspect(id)).rejects.toThrow('Manager session changed')
  })

  it('rejects a read that finishes after the current session is replaced', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const f = await fixture(0, { disk: { list: async () => [], has: async () => false, read: async () => { await gate; return undefined } } })
    await f.manager.configure({ enabled: true })
    const id = await f.manager.open()
    const read = f.manager.inspect(id)
    const rejected = expect(read).rejects.toThrow('Manager session changed')
    await f.manager.restart()
    release?.()
    await rejected
  })
})

describe('Manager task lifecycle', () => {
  const operationsFor = (f: Awaited<ReturnType<typeof fixture>>): ManagerOperations => new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: () => f.settings(), owner: 'manager', managed: () => true, managerSession: () => 'manager' })

  it('passes a person item without approval and keeps a worker open until its background command ends', async () => {
    const f = await fixture()
    const ops = operationsFor(f)
    const checklist = { items: [{ id: 'review', title: 'Approve the result', check: 'person' as const }] }
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Prepare the result', checklist }, 'manager', 'worker')
    const mark = ['sessions', 'mark', '--id', worker, '--status', 'done']
    f.finish(worker, 'Ready for approval')
    const before = f.notes.all()[worker]?.moves
    expect(f.notes.all()[worker]?.checklist?.items[0]?.state).toBe('passed')

    const command = { id: 'search', kind: 'local_bash', what: 'Search', started: 1 }
    f.hear(worker, { items: [], gone: [], signals: [{ kind: 'task', task: { ...command, status: 'running' } }] })
    await expect(ops.run(mark, 'early-background')).rejects.toThrow('Background work has not finished')
    expect(f.notes.all()[worker]?.moves).toEqual(before)

    f.hear(worker, { items: [], gone: [], signals: [{ kind: 'task', task: { ...command, status: 'completed', ended: 2 } }] })
    await expect(ops.run(mark, 'finished')).resolves.toBe(JSON.stringify({ id: worker, status: 'done' }))
    expect(f.notes.all()[worker]?.moves?.at(-1)).toMatchObject({ status: 'done' })
  })

  it('keeps a worker with an older standalone goal open until that goal is met', async () => {
    const f = await fixture()
    const ops = operationsFor(f)
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Prepare the result' }, 'manager', 'worker')
    f.finish(worker, 'Prepared the result')
    const condition = 'Result delivered'
    f.notes.set(worker, { ...f.notes.all()[worker], goal: { condition, checks: 1 }, goalMet: 'Previous result delivered' })
    const mark = ['sessions', 'mark', '--id', worker, '--status', 'done']
    await expect(ops.run(mark, 'early')).rejects.toThrow('goal or checklist is incomplete')
    expect(f.notes.all()[worker]?.status).toBeUndefined()

    f.notes.set(worker, { ...f.notes.all()[worker], goalMet: condition })
    await expect(ops.run(mark, 'finished')).resolves.toBe(JSON.stringify({ id: worker, status: 'done' }))
  })

  it.each(['done', 'archived'] as const)('resumes a %s worker in place and creates an independent task separately', async (status) => {
    let worker = ''
    const f = await fixture(0, { disk: { list: async () => worker === '' ? [] : [{ id: worker, title: 'Original result', stands: '', at: Date.now(), driven: true }], read: async () => undefined, has: async () => true } })
    const ops = operationsFor(f)
    worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Original result' }, 'manager', 'original')
    f.finish(worker, 'Evidence for the original result')
    await ops.run(['sessions', 'mark', '--id', worker, '--status', status], `close-${status}`)
    expect(f.notes.all()[worker]?.status).toBe(status)
    const receipt: object = JSON.parse(await ops.run(['sessions', 'send', '--id', worker, '--text', 'Correct the same result'], `resume-${status}`)) as object
    expect(receipt).toMatchObject({ id: worker, status: 'accepted' })
    expect(f.notes.all()[worker]?.status).toBeUndefined()
    expect(f.notes.all()[worker]?.moves?.at(-1)).toMatchObject({ before: status, status: 'progress' })
    expect(f.sent.at(-1)).toMatchObject({ id: worker, text: 'Correct the same result' })
    const separate: { readonly id: string } = JSON.parse(await ops.run(['sessions', 'start', '--project', f.root, '--text', 'Independent outcome', '--goal', 'Separate evidence'], 'independent')) as { readonly id: string }
    expect(separate.id).not.toBe(worker)
    expect(f.sent.at(-1)).toMatchObject({ id: separate.id, text: 'Independent outcome' })
  })

  it('cancels queued work before waiting for shutdown, preserves the provider transcript and blocks a racing follow-up', async () => {
    let finishShutdown: (() => void) | undefined
    const closing = new Promise<void>((resolve) => { finishShutdown = resolve })
    const end = vi.fn(async () => closing)
    const remove = vi.fn(async () => true)
    const sent: string[] = []
    const f = await fixture(0, { claude: () => ({ send: (text) => { sent.push(text) }, answer: () => undefined, stop: () => undefined, end }), disk: { list: async () => [], read: async () => undefined, has: async () => true, delete: remove } })
    const ops = operationsFor(f)
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Working' }, 'manager', 'cancel-working')
    await f.sessions.send({ session: worker, root: f.root, mode: 'manual', text: 'Must never run' })
    expect(f.notes.all()[worker]?.queued).toHaveLength(1)
    const cancel = ops.run(['sessions', 'mark', '--id', worker, '--status', 'archived'], 'cancel')
    await vi.waitFor(() => expect(end).toHaveBeenCalledOnce())
    expect(f.notes.all()[worker]?.queued ?? []).toEqual([])
    expect(f.notes.all()[worker]?.status).not.toBe('archived')
    await expect(f.sessions.send({ session: worker, root: f.root, mode: 'manual', text: 'Racing message' })).rejects.toThrow('being closed')
    finishShutdown?.()
    await cancel
    expect(f.sessions.busy(worker)).toBe(false)
    expect(f.notes.all()[worker]).toMatchObject({ status: 'archived', managerOwner: 'manager' })
    expect(remove).not.toHaveBeenCalled()
    expect(sent).toEqual(['Working'])
    expect(f.notes.all()[worker]?.moves?.at(-1)).toMatchObject({ status: 'archived', attribution: { executor: 'manager', operation: 'cancel' } })
  })

  it('does not claim Archived when shutdown fails and keeps the queue canceled', async () => {
    const f = await fixture(0, { claude: () => ({ send: () => undefined, answer: () => undefined, stop: () => undefined, end: async () => { throw new Error('Shutdown failed') } }) })
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Working' }, 'manager', 'shutdown-failure')
    await f.sessions.send({ session: worker, root: f.root, mode: 'manual', text: 'Cancel this queued step' })
    await expect(operationsFor(f).run(['sessions', 'mark', '--id', worker, '--status', 'archived'], 'failed-cancel')).rejects.toThrow('Runtime shutdown was not confirmed')
    expect(f.notes.all()[worker]?.status).toBeUndefined()
    expect(f.notes.all()[worker]?.queued ?? []).toEqual([])
    expect(f.notes.all()[worker]?.managerOwner).toBe('manager')
  })
})

describe('Manager session', () => {
  it('keeps Manager skills across CLI calls and emits one list on the final answer', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const replies: string[] = []
    f.manager.onResponse(text => replies.push(text))
    const id = await f.manager.send('Check tasks', 'channel')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    const first = { kind: 'skill' as const, use: { id: 'one', name: 'review', version: 1 } }
    f.hear(id, { items: [], gone: [], signals: [first] })
    f.finish(id, f.command('read-for-review', ['sessions', 'list']))
    await vi.waitFor(() => expect(f.sent).toHaveLength(2))
    expect(replies).toEqual([])
    expect((await f.manager.view()).threads?.find(thread => thread.id === 'main')?.skills).toEqual(['Manager · review (v1)'])
    f.hear(id, { items: [], gone: [], signals: [{ ...first, use: { ...first.use, id: 'two' } }, { kind: 'skill', use: { id: 'three', name: 'publish', inferred: true } }] })
    f.finish(id, 'Checked.')
    await vi.waitFor(() => expect(replies).toEqual(['Checked.\n\nSkills used\n- Manager · review (v1), publish (unknown, inferred)']))
  })

  it('delivers the task and employee selection rules on initial, continuation, follow-up and restored turns without saved preferences', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true, instructions: '' })
    const id = await f.manager.send('Coordinate the first task', 'channel')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    f.finish(id, f.command('inspect-task', ['sessions', 'list']))
    await vi.waitFor(() => expect(f.sent).toHaveLength(2))
    expect(f.sent[1]?.text).toContain('[GeckIt CLI result]')
    f.finish(id, 'First task coordinated.')
    await vi.waitFor(() => expect(f.sessions.busy(id)).toBe(false))
    await f.manager.send('Coordinate another task', 'channel')
    await vi.waitFor(() => expect(f.sent).toHaveLength(3))
    expect(f.sent[2]?.text).toContain('Coordinate another task')
    f.finish(id, 'Another task coordinated.')
    await vi.waitFor(() => expect(f.sessions.busy(id)).toBe(false))
    const restored = f.reload()
    await restored.send('Coordinate after reload', 'channel')
    await vi.waitFor(() => expect(f.sent).toHaveLength(4))
    expect(f.sent[3]?.text).toContain('GeckIt restarted')
    f.finish(id, 'Reconciled existing work.')
    await vi.waitFor(() => expect(f.sent).toHaveLength(5))
    expect(f.sent[4]?.text).toContain('Coordinate after reload')
    expect(restored.instructions()).toBe('')
    expect(f.sent[0]?.input).toMatch(/read sessions show.*latest user request and recent responses.*only for the same task/)
    expect(f.sent[0]?.input).toMatch(/Decide how many task cards the request needs.*Keep steps with one shared outcome on one card.*Create separate cards when outcomes need separate delivery or tracking/)
    expect(f.sent[0]?.input).toMatch(/check each one's current state first.*ask every card's questions in one reply grouped by card, and dispatch only after the answers.*every instruction that covers all of them/)
    expect(f.sent[0]?.input).toMatch(/choose a suitable active employee for each task yourself, even if several fit/)
    expect(f.sent[0]?.input).toMatch(/matching project, employee, topic or keywords alone is insufficient/i)
    expect(f.sent[0]?.input).toMatch(/same employee keeps their identity and source memory across task sessions/)
    expect(f.sent[0]?.input).toMatch(/Honor the user's explicit direction to continue a specific session/)
    expect(f.sent[0]?.input).not.toContain('Use ordinary Send for separate later work.')
    expect(f.sent[0]?.input).toContain('A runtime ending, Goal reached badge, ticked checklist or worker claim alone is not proof.')
    expect(f.sent[0]?.input).toContain('An item with check person passes when the worker\'s turn on it ends, with no approval.')
    expect(f.sent[0]?.input).toContain('checklists edit changes the saved template and later tasks only, never running ones')
    expect(f.sent[0]?.input).toContain('Once the full goal is confirmed, move that worker to Done yourself')
    expect(f.sent[0]?.input).toContain('keep incomplete or unverified work open')
    expect(f.sent[0]?.input).toContain('Cancellation is not deletion.')
    expect(f.sent[0]?.input).toContain('recently closed Done or Archived task')
    expect(f.sent[0]?.input).not.toContain('Completed work stays in In progress')
    for (const turn of f.sent) {
      expect(turn.id).toBe(id)
      expect(turn.input).toContain(MANAGER_INSTRUCTIONS)
      expect(turn.input).toContain(MANAGER_WORKFLOWS(true))
    }
  })

  it('retains the normal Claude runtime and permissions without stripping tools or customization', () => {
    const args = claudeArgs({ id: 'session', mode: 'manual', resume: false, managerPrompt: 'Only GeckIt CLI' })
    expect(args).toEqual(expect.arrayContaining(['--chrome', '--permission-mode', 'manual']))
    expect(args).not.toContain('--tools')
    expect(args).not.toContain('--safe-mode')
    expect(args).not.toContain('--strict-mcp-config')
    expect(args).not.toContain('--bare')
    expect(args).not.toContain('--dangerously-skip-permissions')
  })

  it('runs a retained Telegram session, rejects ordinary chat access and never broadcasts its transcript', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true, chatModel: 'sonnet' })
    const id = await f.manager.open()
    await expect(f.sessions.send({ session: id, root: f.root, mode: 'auto', text: 'Bypass Telegram' })).rejects.toThrow('Open Manager chat to send a request.')
    await f.manager.send('Coordinate my projects', 'channel')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    expect(f.made[0]?.managerPrompt).toContain('Your role is coordination through GeckIt CLI')
    expect(f.sent[0]?.input).toContain(MANAGER_INSTRUCTIONS)
    expect(f.made[0]?.model).toBe('sonnet')
    expect(f.made[0]?.mode).toBe(f.settings().chatMode)
    await expect(f.sessions.shell({ session: id, root: f.root, command: 'touch escaped' })).rejects.toThrow('restricted CLI')
    expect(await f.sessions.remote(id, true)).toHaveProperty('error')
    f.finish(id, f.command('discover', ['projects', 'list']))
    await vi.waitFor(() => expect(f.cli).toHaveLength(1))
    await vi.waitFor(() => expect(f.sent).toHaveLength(2))
    expect(f.sent[1]?.text).toContain('[GeckIt CLI result]')
    await expect(f.sessions.items(id)).rejects.toThrow('Open Manager chat to send a request.')
    await expect(f.sessions.links(id)).rejects.toThrow('Open Manager chat to send a request.')
    expect(f.fanned.filter((one) => one.id === id)).toEqual([])
    expect((await f.manager.view()).session?.id).toBe(id)
  })

  it('hides current, archived and durable-role histories from discovery while keeping managed workers usable', async () => {
    const plugin = library()
    const rows: Awaited<ReturnType<LlmProvider['list']>> = []
    const provider: LlmProvider = { ...plugin.provider, list: async () => rows, search: async () => rows.map((row) => ({ id: row.id, root: row.root, count: 1, said: 'Matching task' })), hidden: async () => rows.map((row) => ({ ...row, cwd: row.root, driven: true })) }
    const f = await fixture(0, { plugins: [provider], there: async () => true })
    f.set({ chatProviders: ['plugin:manager-test'], chatProvider: 'plugin:manager-test', providerPlugins: [provider] })
    await f.manager.configure({ enabled: true, provider: 'plugin:manager-test' })
    const original = await f.manager.send('Only Telegram', 'channel')
    await vi.waitFor(() => expect(plugin.sent).toHaveLength(1))
    await f.manager.pause()
    const next = (await f.manager.restart()).session?.id ?? ''
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'auto', provider: 'plugin:manager-test', text: 'Worker task' }, 'manager', 'visible-worker')
    const legacy = 'plugin:manager-test:old-role'
    f.notes.set(legacy, { managerPrompt: MANAGER_INSTRUCTIONS, title: 'Old manager', cut: { root: f.root, at: Date.now() } })
    for (const id of [original, next, worker, legacy]) rows.push({ id, root: f.root, title: id, stands: '', at: Date.now(), driven: false })
    expect((await f.sessions.list([f.root])).map((one) => one.id)).toEqual([worker])
    expect((await f.sessions.allForManager([f.root])).filter((one) => one.manager === true).map((one) => one.id)).toEqual(expect.arrayContaining([original, next]))
    expect((await f.sessions.search([f.root], 'task')).map((one) => one.id)).toEqual([worker])
    expect(f.sessions.queuedHolding([f.root], 'Telegram')).toEqual([])
    const hidden = (await f.sessions.hidden([f.root], false)).flatMap((folder) => folder.chats).map((one) => one.id)
    expect(f.sessions.cutOff()).toEqual([])
    for (const id of [original, next, legacy]) {
      expect(hidden).not.toContain(id)
      expect(() => f.sessions.watching(id)).not.toThrow()
      expect(f.sessions.watched()).toBeUndefined()
      expect(f.sessions.isManager(id)).toBe(true)
      await expect(f.sessions.items(id)).rejects.toThrow('Open Manager chat to send a request.')
      await expect(f.sessions.links(id)).rejects.toThrow('Open Manager chat to send a request.')
      await expect(f.sessions.send({ session: id, root: f.root, mode: 'auto', text: 'Bypass' })).rejects.toThrow('Open Manager chat to send a request.')
      expect(() => f.sessions.bring(id)).toThrow('Open Manager chat to send a request.')
    }
    expect(f.sessions.isManager(worker)).toBe(false)
    expect((await f.sessions.list([f.root]))[0]).toMatchObject({ id: worker, managerManaged: true })
    expect((await f.sessions.items(worker)).some((one) => one.kind === 'mine' && one.text === 'Worker task')).toBe(true)
    await f.sessions.send({ session: worker, root: f.root, mode: 'auto', text: 'Normal worker follow-up' })
    const restored = f.reload()
    expect((await restored.view()).session?.id).toBe(next)
    expect((await f.sessions.list([f.root])).map((one) => one.id)).toEqual([worker])
  })

  it('reports a delivered native answer even when the next provider refresh fails', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Inspect project' }, 'manager', 'refresh-worker')
    f.hear(worker, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'approval', wanted: { kind: 'command', command: 'inspect project' } }] })
    const decision = (await f.manager.view()).decisions[0]
    if (decision === undefined) throw new Error('Missing native approval')
    const refresh = vi.spyOn(f.sessions, 'allForManager').mockRejectedValue(new Error('Provider refresh unavailable'))
    await expect(f.manager.answer(decision.id, 'once')).resolves.toMatchObject({ answer: 'Answer sent.', decisions: [] })
    expect(f.answers).toEqual([{ id: worker, ask: 'approval', answer: 'once' }])
    expect(refresh).not.toHaveBeenCalled()
  })

  it('answers a current Manager permission through the Telegram decision without exposing its transcript', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Coordinate', 'channel')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'native-approval', wanted: { kind: 'command', command: 'inspect project' } }] })
    const decision = (await f.manager.view()).decisions[0]
    expect(decision).toMatchObject({ title: expect.stringContaining('inspect project'), choices: expect.arrayContaining([{ label: 'Allow once', value: 'once' }]) })
    expect(f.answers).toEqual([])
    await expect(f.sessions.answer(id, 'native-approval', 'once')).rejects.toThrow('Open Manager chat to send a request.')
    if (decision === undefined) throw new Error('Missing native decision')
    await f.manager.answer(decision.id, 'once')
    expect(f.answers).toEqual([{ id, ask: 'native-approval', answer: 'once' }])
    expect((await f.manager.view()).decisions).toEqual([])
    expect(f.fanned.filter((one) => one.id === id)).toEqual([])
  })

  it('binds native worker actions to the exact current request and supports Computer Use remember semantics', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Check Mail' }, 'manager', 'native-worker')
    const wanted = { kind: 'elicitation', serverName: 'cua_repl', message: 'Allow Computer Use to use "Mail"?', fields: [], rememberAllowed: true } as const
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'approval', wanted }] })
    const decision = (await f.manager.view()).decisions.find((one) => one.title.includes('Mail'))
    if (decision === undefined) throw new Error('Missing native decision')
    expect(decision.choices.map((one) => one.label)).toEqual(['Decline', 'Allow once', 'Allow for this session'])
    await expect(f.manager.answer(decision.id, 'yes')).rejects.toThrow('choices')
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'approval', wanted: { ...wanted, message: 'Allow Computer Use to use "Calendar"?' } }] })
    await expect(f.manager.answer(decision.id, decision.choices[1]?.value ?? '')).resolves.toMatchObject({ answer: expect.stringContaining('no longer pending') })
    expect(f.answers).toEqual([])
    const current = (await f.manager.view()).decisions.find((one) => one.title.includes('Calendar'))
    if (current === undefined) throw new Error('Missing replacement decision')
    await f.manager.answer(current.id, current.choices[2]?.value ?? '')
    expect(f.answers.at(-1)).toMatchObject({ id, ask: 'approval', answer: JSON.stringify({ action: 'accept', content: {}, _meta: null, remember: true }) })
    await expect(f.manager.answer(current.id, current.choices[2]?.value ?? '')).resolves.toMatchObject({ answer: expect.stringContaining('no longer pending') })
    expect(f.answers).toHaveLength(1)
  })

  it('keeps approvals in their worker and expires old buttons when the coordinator restarts', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const first = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'First' }, 'manager', 'first')
    const second = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Second' }, 'manager', 'second')
    for (const id of [first, second]) f.hear(id, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'same-id', wanted: { kind: 'command', command: 'same command' } }] })
    const decisions = (await f.manager.view()).decisions
    expect(decisions).toHaveLength(2)
    if (decisions[0] === undefined || decisions[1] === undefined) throw new Error('Missing worker decisions')
    await f.manager.answer(decisions[0].id, 'once')
    expect(f.answers).toHaveLength(1)
    expect((await f.manager.view()).decisions.map((one) => one.id)).toEqual([decisions[1].id])
    await f.manager.restart()
    await expect(f.manager.answer(decisions[1].id, 'once')).resolves.toMatchObject({ answer: expect.stringContaining('no longer pending') })
    const current = (await f.manager.view()).decisions[0]
    if (current === undefined) throw new Error('Missing fresh decision')
    await f.manager.answer(current.id, 'no')
    expect(f.answers).toHaveLength(2)
    expect(new Set(f.answers.map((one) => one.id)).size).toBe(2)
  })

  it('uses exact plan and question choices while leaving unsupported free-text questions to GeckIt', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Task' }, 'manager', 'questions')
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'plan', wanted: { kind: 'start', plan: 'Make the requested change' } }] })
    const plan = (await f.manager.view()).decisions[0]
    expect(plan?.choices).toEqual([{ label: 'Keep reading only', value: 'no' }, { label: 'Start', value: 'once' }])
    await f.manager.answer(plan?.id ?? '', 'once')
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'question', wanted: { kind: 'question', question: 'Which project?', choices: ['First', 'Second'] } }] })
    const question = (await f.manager.view()).decisions[0]
    await expect(f.manager.answer(question?.id ?? '', 'unlisted')).rejects.toThrow('choices')
    await f.manager.answer(question?.id ?? '', 'Second')
    expect(f.answers.map((one) => one.answer)).toEqual(['once', 'Second'])
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'free', wanted: { kind: 'question', question: 'Write the details', choices: [] } }] })
    expect((await f.manager.view()).decisions[0]).toMatchObject({ title: expect.stringContaining('native GeckIt UI'), choices: [] })
  })

  it('rejects a changed request, concurrent answer and revoked authority after the native guard waits', async () => {
    let pending = false
    const gate: { release?: () => void } = {}
    const release = (): void => gate.release?.()
    const f = await fixture(0, { beforeSend: async () => { if (pending) await new Promise<void>((done) => { gate.release = done }) } })
    await f.manager.configure({ enabled: true })
    const id = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'A task' }, 'manager', 'guarded')
    const wanted = { kind: 'command', command: 'first command' } as const
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'approval', wanted }] })
    const first = (await f.manager.view()).decisions[0]
    if (first === undefined) throw new Error('Missing first decision')
    pending = true
    const answer = f.manager.answer(first.id, 'once')
    await vi.waitFor(() => expect(gate.release).toBeDefined())
    await expect(f.manager.answer(first.id, 'once')).rejects.toThrow('not sent')
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'approval', wanted }] })
    release()
    await expect(answer).resolves.toMatchObject({ answer: expect.stringContaining('no longer pending') })
    expect(f.answers).toEqual([])
    const current = (await f.manager.view()).decisions[0]
    expect(current?.id).not.toBe(first.id)
    if (current === undefined) throw new Error('Missing replacement')
    let authorized = true
    delete gate.release
    const revoked = f.manager.answer(current.id, 'once', () => authorized)
    await vi.waitFor(() => expect(gate.release).toBeDefined())
    authorized = false
    release()
    await expect(revoked).rejects.toThrow('not sent')
    expect(f.answers).toEqual([])
    pending = false
    await f.manager.answer(current.id, 'no')
    expect(f.answers).toEqual([{ id, ask: 'approval', answer: 'no' }])
  })

  it('retains refused native guard decisions and does not approve after disable or backing restart', async () => {
    let allowed = true
    const f = await fixture(0, { beforeSend: async () => { if (!allowed) throw new Error('VPN refused') } })
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Coordinate')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'native', wanted: { kind: 'command', command: 'inspect' } }] })
    const decision = (await f.manager.view()).decisions[0]
    if (decision === undefined) throw new Error('Missing decision')
    allowed = false
    await expect(f.manager.answer(decision.id, 'once')).rejects.toThrow('not sent')
    expect((await f.manager.view()).decisions[0]?.id).toBe(decision.id)
    expect(f.answers).toEqual([])
    allowed = true
    await f.manager.restart()
    await expect(f.manager.answer(decision.id, 'once')).resolves.toMatchObject({ answer: expect.stringContaining('no longer pending') })
    await f.manager.configure({ enabled: false })
    await expect(f.manager.answer(decision.id, 'once')).rejects.toThrow('disabled')
    expect(f.answers).toEqual([])
  })

  it('requires the native UI for typed, URL, unsupported and oversized requests without approval buttons', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'A task' }, 'manager', 'forms')
    for (const wanted of [
      { kind: 'elicitation', serverName: 'form', message: 'Name?', fields: [{ name: 'name', label: 'Name', type: 'string', required: true }] },
      { kind: 'elicitation', serverName: 'form', message: 'Sign in', fields: [], url: 'https://example.com/login' },
      { kind: 'elicitation', serverName: 'form', message: 'Unsupported', fields: [], error: 'Unsupported schema' },
      { kind: 'command', command: 'x'.repeat(25_000) },
    ] as const) {
      f.hear(id, { items: [], gone: [], signals: [{ kind: 'asks', ask: 'form', wanted }] })
      const decision = (await f.manager.view()).decisions[0]
      expect(decision?.title).toContain('native GeckIt UI')
      expect(decision?.choices).toEqual([])
      await expect(f.manager.answer(decision?.id ?? '', 'once')).rejects.toThrow('choices')
    }
    expect(f.answers).toEqual([])
    expect((await f.sessions.items(id)).some((one) => one.kind === 'card' && one.card.answered === undefined)).toBe(true)
  })

  it('normalizes actual aggregated Manager output and hidden command gaps while preserving code', async () => {
    const f = await fixture()
    const replies: string[] = []
    f.manager.onResponse((text) => replies.push(text))
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Coordinate')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    f.hear(id, { items: [
      { kind: 'theirs', id: 'empty', text: ' \n\n ' },
      { kind: 'theirs', id: 'reply', text: `First.\n\n${f.command('discover-gaps', ['capabilities'])}\n\n\nLast.\n\n\n` },
    ], gone: [], signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(f.sent.some((one) => one.text.includes('discover-gaps'))).toBe(true))
    expect(replies).toEqual([])
    f.finish(id, '')
    await vi.waitFor(() => expect(replies).toHaveLength(1))
    expect(replies[0]).toBe('First.\n\nI will coordinate that.\n\nLast.')
    expect(managerMessage('```ts\n  first\n\n\n  second\n```')).toBe('```ts\n  first\n\n\n  second\n```')
  })

  it('posts what Manager wrote alongside commands once, when the chain of command results ends', async () => {
    const f = await fixture()
    const replies: string[] = []
    f.manager.onResponse((text) => replies.push(text))
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Open a PR with the app icon')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    f.finish(id, `Which app is it?\n\n${f.command('ask-employees', ['employees', 'list'])}`)
    await vi.waitFor(() => expect(f.sent.some((one) => one.text.includes('ask-employees'))).toBe(true))
    f.finish(id, `Which app is it, the desktop one?\n\n${f.command('ask-projects', ['projects', 'list'])}`)
    await vi.waitFor(() => expect(f.sent.some((one) => one.text.includes('ask-projects'))).toBe(true))
    expect(replies).toEqual([])
    f.finish(id, '')
    await vi.waitFor(() => expect(replies).toEqual(['Which app is it, the desktop one?\n\nI will coordinate that.']))
    f.finish(id, 'Done.')
    await vi.waitFor(() => expect(replies).toEqual(['Which app is it, the desktop one?\n\nI will coordinate that.']))
  })

  it('keeps command arguments out of a Discord reply after an unclosed status block', async () => {
    const f = await fixture()
    const replies: string[] = []
    f.manager.onResponse((text) => replies.push(text))
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread({ channel: 'channel:discord', place: 'Discord', key: 'discord-thread' })
    const id = await f.manager.open(thread)
    await f.manager.send('Which assistants are available?', 'channel', 'discord:1', [], () => true, [], [], thread)
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    expect(f.sent[0]?.input).toContain('Reply destination for this thread: "Discord".')
    expect(f.sent[0]?.input).toContain('send-discord-reply')

    const args = ['providers', 'list']
    f.finish(id, `Проверяю доступных ассистентов.\n\n\`\`\`status\nСмотрю настройки.\n\`\`\`geckit\n${JSON.stringify({ id: 'discord-providers', args })}\n\`\`\``)
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toContain('discord-providers'))
    expect(f.sent.at(-1)?.input).toContain('Reply destination for this thread: "Discord".')
    expect(f.cli.map((call) => call.args)).toEqual([args])
    expect(replies).toEqual([])
    f.finish(id, '')
    await vi.waitFor(() => expect(replies).toEqual(['Проверяю доступных ассистентов.']))
  })

  it('hides status blocks from the answer and shows the last one in the thread until Manager answers', async () => {
    expect(managerMessage('```status\nChecking the workers.\n```\nDone.')).toBe('Done.')
    expect(managerNote('```status\nOne.\n```\ntext\n```status\n  Checking\n the  workers.\n```')).toBe('Checking the workers.')
    expect(managerNote('```status\nStill writi')).toBeUndefined()
    expect(MANAGER_INSTRUCTIONS).toContain('fenced status block')
    const f = await fixture()
    const replies: string[] = []
    f.manager.onResponse((text) => replies.push(text))
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread({ channel: 'channel:slack', place: 'Slack', key: 'C1:1730.1', title: 'Fix login', labels: {} })
    await f.manager.send('[Via Slack, from Maria Ivanova]\nWhat is going on?', 'channel', 'slack:1', [], () => true, [], [], thread)
    await vi.waitFor(() => expect(f.sent.some((one) => one.text.includes('What is going on?'))).toBe(true))
    const id = f.sent.find((one) => one.text.includes('What is going on?'))?.id ?? ''
    const main = async (): Promise<ManagerThread | undefined> => (await f.manager.view()).threads?.find((one) => one.id === thread)
    f.hear(id, { items: [{ kind: 'theirs', id: 'note', text: '```status\nChecking what the workers did.\n```' }], gone: [], signals: [{ kind: 'begun' }] })
    await vi.waitFor(async () => expect((await main())?.note).toBe('Checking what the workers did.'))
    expect((await main())?.since).toEqual(expect.any(Number))
    f.hear(id, { items: [{ kind: 'theirs', id: 'reply', text: 'All done.' }], gone: [], signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(replies).toEqual(['All done.']))
    await vi.waitFor(async () => expect((await main())?.note).toBeUndefined())
  })

  it('requires enabled assistants and rejects unavailable models without fallback', async () => {
    const f = await fixture()
    await expect(f.manager.configure({ enabled: true, provider: 'plugin:disabled' })).rejects.toThrow('disabled')
    await expect(f.manager.configure({ enabled: true, chatModel: 'missing' })).rejects.toThrow('unavailable')
    f.set({ chatProviders: [] })
    await expect(f.manager.configure({ enabled: true })).rejects.toThrow('disabled')
    expect(f.made).toHaveLength(0)
  })

  it('runs every enabled library through its real ID, normal create/hold/send contract, model and role on resumed turns', async () => {
    const plugin = library()
    const f = await fixture(0, { plugins: [plugin.provider] })
    f.set({ chatProviders: ['plugin:manager-test'], chatProvider: 'plugin:manager-test', chatMode: 'plan', providerPlugins: [plugin.provider] })
    await f.manager.configure({ enabled: true, provider: 'plugin:manager-test', chatModel: 'library-model', instructions: 'Coordinate all my projects.' })
    const id = await f.manager.send('Start coordinating')
    await vi.waitFor(() => expect(plugin.sent).toHaveLength(1))
    expect(id).toBe('plugin:manager-test:1')
    expect(plugin.create).toHaveBeenCalledWith(expect.objectContaining({ mode: 'plan', model: 'library-model' }))
    expect(plugin.made[0]).toMatchObject({ id, model: 'library-model', mode: 'plan', resume: false })
    expect(plugin.sent[0]?.input).toContain(MANAGER_INSTRUCTIONS)
    expect(plugin.sent[0]?.input).toContain('Coordinate all my projects.')
    plugin.finish(id)
    await vi.waitFor(async () => expect((await f.manager.view()).state).toBe('idle'))
    await f.manager.setModel('main', 'library-other')
    await f.manager.send('Continue coordinating')
    await vi.waitFor(() => expect(plugin.made).toHaveLength(2))
    expect(plugin.made[1]).toMatchObject({ id, model: 'library-other', mode: 'plan', resume: true })
    expect(plugin.sent[1]?.input).toBe('Continue coordinating')
    expect(plugin.create).toHaveBeenCalledTimes(1)
    expect(f.made).toHaveLength(0)
  })

  it('gives a library without a system prompt Manager\'s instructions once, and again after compaction or a change', async () => {
    const plugin = library()
    const f = await fixture(0, { plugins: [plugin.provider] })
    f.set({ chatProviders: ['plugin:manager-test'], chatProvider: 'plugin:manager-test', chatMode: 'plan', providerPlugins: [plugin.provider] })
    await f.manager.configure({ enabled: true, provider: 'plugin:manager-test', chatModel: 'library-model' })
    const id = await f.manager.send('First')
    await vi.waitFor(() => expect(plugin.sent).toHaveLength(1))
    expect(plugin.sent[0]?.input).toContain(MANAGER_INSTRUCTIONS)
    const turn = async (text: string, used: number): Promise<void> => {
      plugin.hear(id, { items: [], gone: [], signals: [{ kind: 'spend', used }] })
      plugin.finish(id)
      await vi.waitFor(async () => expect((await f.manager.view()).state).toBe('idle'))
      const count = plugin.sent.length
      await f.manager.send(text)
      await vi.waitFor(() => expect(plugin.sent).toHaveLength(count + 1))
    }
    await turn('Second', 120_000)
    expect(plugin.sent.at(-1)?.input).toBe('Second')
    await turn('Third', 150_000)
    expect(plugin.sent.at(-1)?.input).toBe('Third')
    await turn('After compaction', 30_000)
    expect(plugin.sent.at(-1)?.input).toContain(MANAGER_INSTRUCTIONS)
    expect(plugin.sent.at(-1)?.text).toBe('After compaction')
    await turn('Fifth', 40_000)
    expect(plugin.sent.at(-1)?.input).toBe('Fifth')
  })

  it('gives Claude Manager\'s instructions as its system prompt and sends messages as they are', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true, instructions: 'Stay brief.' })
    await f.manager.send('Coordinate')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    expect(f.made[0]?.managerPrompt).toContain(MANAGER_INSTRUCTIONS)
    expect(f.made[0]?.managerPrompt).toContain('Stay brief.')
    expect(f.sent[0]?.message).toBe('Coordinate')
    const args = claudeArgs({ id: 'manager-1', resume: false, mode: 'auto', managerPrompt: 'Manager rules' }, join(f.directory, 'prompt.md'))
    expect(args.slice(args.indexOf('--append-system-prompt-file'), args.indexOf('--append-system-prompt-file') + 2)).toEqual(['--append-system-prompt-file', join(f.directory, 'prompt.md')])
    expect(args).not.toContain('--append-system-prompt')
    expect(await readFile(join(f.directory, 'prompt.md'), 'utf8')).toBe('Manager rules')
  })

  it('chooses the enabled app default on first setup and never implicitly creates Claude when it is disabled', async () => {
    const plugin = library()
    const f = await fixture(0, { plugins: [plugin.provider] })
    f.set({ chatProviders: ['plugin:manager-test'], chatProvider: 'claude', providerPlugins: [plugin.provider] })
    const manager = f.reload()
    await manager.configure({ enabled: true })
    expect((await manager.view()).config.provider).toBe('plugin:manager-test')
    expect((await manager.view()).providers).toEqual([{ provider: 'plugin:manager-test', available: true, compacts: true }])
    expect(plugin.create).toHaveBeenCalledTimes(1)
    expect(f.made).toHaveLength(0)
  })

  it('keeps each conversation on its own assistant when settings change, and gives new conversations the new one', async () => {
    const plugin = library()
    const f = await fixture(1, { plugins: [plugin.provider] })
    f.set({ chatProviders: ['claude', 'plugin:manager-test'], providerPlugins: [plugin.provider] })
    await f.manager.configure({ enabled: true })
    const original = await f.manager.open()
    const switched = await f.manager.configure({ provider: 'plugin:manager-test', chatModel: 'library-model' })
    expect(switched.session?.id).toBe(original)
    expect(switched.threads?.find((one) => one.id === 'main')).toMatchObject({ provider: 'claude', model: '' })
    const receipt = await f.manager.sendApp({ id: 'app:new-conversation', text: 'Plan the release\nwith details', create: {} })
    expect(receipt.session).toBe('plugin:manager-test:1')
    const made = (await f.manager.view()).threads?.find((one) => one.session === receipt.session)
    expect(made).toMatchObject({ title: 'Plan the release', provider: 'plugin:manager-test', model: 'library-model' })
    expect(made?.place).toBeUndefined()
    expect(await f.manager.sendApp({ id: 'app:new-conversation', text: 'Plan the release\nwith details', create: {} })).toMatchObject({ session: receipt.session })
    expect((await f.manager.view()).threads).toHaveLength(2)
    await vi.waitFor(() => expect(plugin.sent).toHaveLength(1))
    expect(plugin.made[0]).toMatchObject({ model: 'library-model' })
    expect(f.made).toHaveLength(0)
  })

  it('pins a chosen model to a new conversation and changes it later for that conversation only', async () => {
    const plugin = library()
    const f = await fixture(0, { plugins: [plugin.provider] })
    f.set({ chatProviders: ['plugin:manager-test'], chatProvider: 'plugin:manager-test', providerPlugins: [plugin.provider] })
    await f.manager.configure({ enabled: true, provider: 'plugin:manager-test', chatModel: 'library-model' })
    const receipt = await f.manager.sendApp({ id: 'app:chosen', text: 'Start', create: { model: 'library-other' } })
    const thread = (await f.manager.view()).threads?.find((one) => one.session === receipt.session)
    expect(thread?.model).toBe('library-other')
    await expect(f.manager.setModel(thread?.id ?? '', 'no-such-model')).rejects.toThrow('unavailable')
    const changed = await f.manager.setModel(thread?.id ?? '', 'library-model')
    expect(changed.threads?.find((one) => one.id === thread?.id)?.model).toBe('library-model')
    expect(changed.threads?.find((one) => one.id === 'main')?.model).toBe('library-model')
  })

  it('keeps the name the person gave a thread over the title its channel sends, and gives the original back when cleared', async () => {
    const f = await fixture(0)
    const thread = f.manager.thread({ channel: 'telegram', place: 'Telegram', key: '7', title: 'Chat A' })
    const titled = async (): Promise<Pick<ManagerThread, 'title' | 'named'> | undefined> => (await f.manager.view()).threads?.find((one) => one.id === thread)
    expect(await titled()).toMatchObject({ title: 'Chat A' })
    await f.manager.rename(thread, '  Launch   plan ')
    expect(await titled()).toMatchObject({ title: 'Launch plan', named: true })
    f.manager.thread({ channel: 'telegram', place: 'Telegram', key: '7', title: 'Chat B' })
    expect(await titled()).toMatchObject({ title: 'Launch plan', named: true })
    await f.manager.rename(thread, '')
    expect(await titled()).toEqual(expect.objectContaining({ title: 'Chat B' }))
    expect((await titled())?.named).toBeUndefined()
    const main = (await f.manager.rename('main', 'Inbox')).threads?.find((one) => one.id === 'main')
    expect(main).toMatchObject({ title: 'Inbox', named: true })
    await expect(f.manager.rename('nowhere', 'X')).rejects.toThrow('does not exist')
  })

  it('leaves no conversation behind when the assistant cannot start a new one, and the same message can be sent again', async () => {
    const plugin = library()
    const f = await fixture(0, { plugins: [plugin.provider] })
    f.set({ chatProviders: ['claude', 'plugin:manager-test'], providerPlugins: [plugin.provider] })
    await f.manager.configure({ enabled: true })
    const previous = await f.manager.open()
    await f.manager.configure({ provider: 'plugin:manager-test' })
    plugin.create.mockRejectedValueOnce(new Error('Library login is missing'))
    await expect(f.manager.sendApp({ id: 'app:fails', text: 'Start', create: {} })).rejects.toThrow('Library login is missing')
    expect((await f.manager.view()).threads?.map((one) => one.id)).toEqual(['main'])
    expect((await f.manager.view()).session?.id).toBe(previous)
    expect(await f.manager.sendApp({ id: 'app:fails', text: 'Start', create: {} })).toMatchObject({ session: 'plugin:manager-test:1' })
    expect(f.made).toHaveLength(0)
  })

  it('cancels stale provider creation and cannot block a newer successful selection with its rejection', async () => {
    const plugin = library()
    const f = await fixture(0, { plugins: [plugin.provider] })
    f.set({ chatProviders: ['claude', 'plugin:manager-test'], providerPlugins: [plugin.provider] })
    let reject: ((reason: Error) => void) | undefined
    plugin.create.mockImplementationOnce(() => new Promise<string>((_resolve, no) => { reject = no }))
    const pending = f.manager.configure({ enabled: true, provider: 'plugin:manager-test' })
    const rejected = expect(pending).rejects.toThrow('Old provider failed')
    await vi.waitFor(() => expect(reject).toBeDefined())
    await f.manager.configure({ provider: 'claude' })
    reject?.(new Error('Old provider failed'))
    await rejected
    expect(await f.manager.view()).toMatchObject({ state: 'idle', config: { provider: 'claude' } })
    expect((await f.manager.view()).error).toBeUndefined()
  })

  it('keeps late provider creation archived when Manager is disabled while starting', async () => {
    const plugin = library()
    const f = await fixture(0, { plugins: [plugin.provider] })
    f.set({ chatProviders: ['plugin:manager-test'], providerPlugins: [plugin.provider] })
    let accept: ((id: string) => void) | undefined
    plugin.create.mockImplementationOnce(() => new Promise<string>((yes) => { accept = yes }))
    const pending = f.manager.configure({ enabled: true, provider: 'plugin:manager-test' })
    const cancelled = expect(pending).rejects.toThrow('setup changed')
    await vi.waitFor(() => expect(accept).toBeDefined())
    await f.manager.configure({ enabled: false })
    accept?.('plugin:manager-test:late')
    await cancelled
    expect(await f.manager.view()).toMatchObject({ state: 'off', config: { enabled: false } })
    expect((await f.manager.view()).session).toBeUndefined()
    expect((await f.manager.view()).error).toBeUndefined()
    expect(f.manager.owns('plugin:manager-test:late')).toBe(true)
    expect(plugin.sent).toHaveLength(0)
  })

  it('keeps the newer selected model when a prior provider creation completes late', async () => {
    const plugin = library()
    const f = await fixture(0, { plugins: [plugin.provider] })
    f.set({ chatProviders: ['plugin:manager-test'], providerPlugins: [plugin.provider] })
    let accept: ((id: string) => void) | undefined
    plugin.create.mockImplementationOnce(() => new Promise<string>((yes) => { accept = yes }))
    const initial = f.manager.configure({ enabled: true, provider: 'plugin:manager-test', chatModel: 'library-model' })
    const cancelled = expect(initial).rejects.toThrow('setup changed')
    await vi.waitFor(() => expect(accept).toBeDefined())
    await f.manager.configure({ chatModel: 'library-other' })
    accept?.('plugin:manager-test:old-model')
    await cancelled
    await f.manager.send('Use the selected model')
    await vi.waitFor(() => expect(plugin.sent).toHaveLength(1))
    expect(plugin.made[0]).toMatchObject({ id: 'plugin:manager-test:1', model: 'library-other' })
    expect((await f.manager.view()).error).toBeUndefined()
    expect(f.manager.owns('plugin:manager-test:old-model')).toBe(true)
  })

  it('strips only generated context at native history ingress and preserves literal user marker content', () => {
    const prompt = `${MANAGER_INSTRUCTIONS}\nUser preferences for coordination:\nStay focused.`
    const literal = '[GeckIt internal Manager context v1]\nMy user content\n[/GeckIt internal Manager context v1]\n\nKeep this.'
    const native = managerHistoryItem({ kind: 'mine', id: 'native', text: managerContext(prompt, literal) })
    expect(native).toMatchObject({ text: literal })
    expect(managerVisibleItem(native)).toMatchObject({ text: literal })
    const previous = prompt.replace('Desktop provides setup, recovery and read-only inspection.', 'Desktop provides setup and recovery only.')
    expect(managerHistoryItem({ kind: 'mine', id: 'previous', text: managerContext(previous, literal) })).toMatchObject({ text: literal })
    expect(managerHistoryItem({ kind: 'mine', id: 'user', text: literal })).toMatchObject({ text: literal })
  })

  it('fails closed when a retained manager loses its durable role, including ordinary adopted session sends', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.open()
    f.notes.replace({})
    const reloaded = f.reload()
    await expect(reloaded.open()).rejects.toThrow('instructions are missing')
    await expect(reloaded.send('Do work')).rejects.toThrow('instructions are missing')
    await expect(f.sessions.sendManager({ session: id, root: f.root, mode: 'manual', text: 'Bypass' })).rejects.toThrow('instructions are missing')
    await expect(f.sessions.send({ session: id, root: f.root, mode: 'auto', text: 'Bypass ordinary chat' })).rejects.toThrow('Open Manager chat to send a request.')
    expect(f.made).toHaveLength(0)
    const recovered = await reloaded.restart()
    expect(recovered.session?.id).not.toBe(id)
    await vi.waitFor(() => expect(f.made).toHaveLength(1))
    expect(f.made[0]?.managerPrompt).toContain('role is coordination')
  })

  it('does not execute output queued from a backing session after replacing it', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Coordinate')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    f.finish(id, f.command('stale-discovery', ['projects', 'list']))
    await f.manager.restart()
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(f.cli).toHaveLength(0)
    expect((await f.manager.view()).session?.id).not.toBe(id)
  })

  it('treats slash and shell prefixes as literal requests', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    await f.manager.send('/goal implement everything')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    expect(f.sent[0]?.text).toBe('[User request]\n/goal implement everything')
    expect(f.made[0]?.managerPrompt).toContain('role is coordination')
  })

  it('respects the ordinary concurrency limit and resumes queued manager turns with the restricted role', async () => {
    const f = await fixture(1)
    const worker = await f.sessions.send({ root: f.root, mode: 'manual', text: 'Existing task' })
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Coordinate after the current task')
    await vi.waitFor(async () => expect((await f.manager.view()).session?.queued).toHaveLength(1))
    expect(f.made).toHaveLength(1)
    expect((await f.manager.view()).state).not.toBe('blocked')
    f.finish(worker, 'Finished')
    f.sessions.carryOn(id)
    await vi.waitFor(() => expect(f.made).toHaveLength(2))
    expect(f.made[1]?.managerPrompt).toContain('role is coordination')
    expect(f.sent[1]?.text).toBe('Coordinate after the current task')
  })

  it('recovers interrupted CLI operations as uncertain without pausing or replaying them', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const path = join(f.directory, 'manager.json')
    const stored = JSON.parse(await readFile(path, 'utf8')) as { readonly operations: readonly ManagerActivity[] }
    await writeFile(path, JSON.stringify({ ...stored, operations: [{ id: 'interrupted', at: 1, state: 'running', command: ['sessions', 'start', '--project', f.root, '--text', 'Work', '--goal', 'Finished'] }] }))
    const recovered = f.reload()
    const view = await recovered.view()
    expect(view.state).toBe('blocked')
    expect(view.activity[0]?.state).toBe('uncertain')
    expect(view.decisions).toEqual([])
    expect(f.cli).toHaveLength(0)
    expect(f.sent).toHaveLength(0)
  })

  it('keeps all projects visible, routes worker preference explicitly and deduplicates worker creation', async () => {
    const f = await fixture()
    f.set({ profile: 'one', profiles: [{ id: 'one', name: 'No projects', projects: [] }], projectAssistants: [{ root: f.root, provider: 'claude' }] })
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Implement a fix')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    const start = f.command('start-fix', ['sessions', 'start', '--project', f.root, '--text', 'Fix the regression. Preserve existing behavior. Check tests.', '--goal', 'The regression test passes'])
    f.finish(id, start)
    await vi.waitFor(() => expect(f.cli).toHaveLength(1))
    await vi.waitFor(async () => expect((await f.manager.view()).workers).toHaveLength(1))
    const worker = (await f.manager.view()).workers[0]
    expect(worker?.root).toBe(f.root)
    expect(worker?.provider ?? 'claude').toBe('claude')
    expect(f.notes.all()[worker?.id ?? '']?.managerOperation).toBe(f.cli[0]?.context.operation)
    await vi.waitFor(() => expect(f.sent.filter((one) => one.id === id)).toHaveLength(2))
    f.finish(id, start)
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(f.cli).toHaveLength(1)
    expect((await f.manager.view()).workers).toHaveLength(1)
  })

  it('requires a bound confirmation for worker starts under approve policy and stale answers do nothing', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true, delegation: 'approve' })
    const id = await f.manager.send('Fix a bug')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    f.finish(id, f.command('pending-worker', ['sessions', 'start', '--project', f.root, '--text', 'Fix a bug', '--goal', 'Tests pass']))
    await vi.waitFor(async () => expect((await f.manager.view()).decisions).toHaveLength(1))
    expect(f.cli).toHaveLength(0)
    const decision = (await f.manager.view()).decisions[0]
    await f.manager.answer(decision?.id ?? '', 'allow')
    await vi.waitFor(async () => expect((await f.manager.view()).workers).toHaveLength(1))
    await f.manager.answer(decision?.id ?? '', 'allow')
    expect(f.cli).toHaveLength(1)
  })

  it('rejects spoofed CLI operations and unknown flags, and preserves literal shell-like content', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Show projects')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    const spoof = await f.manager.command({ action: 'manage', args: ['projects', 'list'], session: id, token: 'invented', operation: 'fake' })
    expect(spoof).toMatchObject({ ok: false })
    f.finish(id, f.command('bad-flag', ['projects', 'list', '--shell', 'touch escaped']))
    await vi.waitFor(async () => expect((await f.manager.view()).activity[0]?.state).toBe('failed'))
    expect((await f.manager.view()).activity[0]?.result).toContain('Unsupported flag')
    expect(managerOutput('```geckit\n{"id":"literal","args":["files","write","--text","$(touch nope); echo hi ```"]}\n```')).toEqual({ commands: [{ id: 'literal', args: ['files', 'write', '--text', '$(touch nope); echo hi ```'] }], visible: '' })
    expect(() => managerOutput('```geckit\n{"id":"bad","args":[3]}\n```')).toThrow('invalid')
    expect(managerOutput('```geckit\n{"id":"show","args":["sessions","show","--id","x"]}\n``` Time? \n')).toEqual({ commands: [], visible: '', malformed: true })
    expect(managerVisibleItem({ kind: 'theirs', id: '1', text: 'Hello\n```geckit\npartial' })).toMatchObject({ text: 'Hello' })
  })

  it('pauses only coordination, retains queued Telegram messages once, and resumes without replacing workers', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.open()
    await f.manager.pause()
    await f.manager.send('Fix a bug', 'channel', 'telegram:1')
    await f.manager.send('Fix a bug', 'channel', 'telegram:1')
    expect(f.sent).toHaveLength(0)
    expect((await f.manager.view()).state).toBe('paused')
    await f.manager.resume()
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    expect(f.sent[0]?.text).toContain('Reconcile current managed tasks')
    f.finish(id, 'Current state reconciled.')
    await vi.waitFor(() => expect(f.sent).toHaveLength(2))
    expect(f.sent[1]).toMatchObject({ id, text: 'Fix a bug' })
    const stored = JSON.parse(await readFile(join(f.directory, 'manager.json'), 'utf8')) as { inbox: { id: string }[] }
    expect(stored.inbox.filter((one) => one.id === 'telegram:1')).toHaveLength(1)
  })

  it('shows disabled providers and stopped turns as blocked with recovery', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Manage tasks')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    f.sessions.stop(id)
    await vi.waitFor(async () => expect((await f.manager.view()).state).toBe('blocked'))
    expect((await f.manager.view()).error).toContain('stopped')
    f.set({ chatProviders: ['codex'] })
    expect((await f.manager.view()).error).toContain('turned off in Assistants')
    await expect(f.manager.send('Continue')).rejects.toThrow('turned off in Assistants')
  })

  it('passes CLI arguments without invoking a shell or leaking its token into output', async () => {
    const f = await fixture()
    const script = join(f.directory, 'capture.mjs')
    const marker = join(f.directory, 'should-not-exist')
    await writeFile(script, 'process.stdout.write(JSON.stringify(process.argv.slice(2)))')
    const text = `$(touch ${marker}); echo surprise`
    const result = await runManagerCli(process.execPath, script, ['files', 'write', '--text', text], { data: f.directory, token: 'private-token', session: 'session', operation: 'operation' })
    expect(JSON.parse(result)).toEqual(['files', 'write', '--text', text])
    expect(existsSync(marker)).toBe(false)
    expect(result).not.toContain('private-token')
  })

  it('transports literal management arguments through the real local CLI socket', async () => {
    const f = await fixture()
    const requests: ManagerCliAsked[] = []
    const server = createServer((socket) => {
      let input = ''
      socket.setEncoding('utf8')
      socket.on('data', (part: string) => {
        input += part
        if (!input.includes('\n')) return
        const asked = JSON.parse(input) as ManagerCliAsked
        requests.push(asked)
        socket.end(`${JSON.stringify({ ok: true, result: JSON.stringify({ args: asked.args }) })}\n`)
      })
    })
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(askedEndpoint(f.directory), resolve) })
    try {
      const result = await manage(['projects', 'list'], f.directory, { GECKIT_MANAGER_SESSION: 'real-session', GECKIT_MANAGER_TOKEN: 'socket-secret', GECKIT_MANAGER_OPERATION: 'list-1' })
      expect(result.ok).toBe(true)
      expect(JSON.parse(result.said)).toEqual({ args: ['projects', 'list'] })
      expect(requests).toEqual([{ action: 'manage', args: ['projects', 'list'], session: 'real-session', token: 'socket-secret', operation: 'list-1' }])
      expect(result.said).not.toContain('socket-secret')
    } finally { await new Promise<void>((resolve) => server.close(() => resolve())) }
  })

  it('dispatches to a registered project retained only in another profile', async () => {
    const f = await fixture()
    const hiddenRoot = join(f.directory, 'profile-project')
    await mkdir(hiddenRoot)
    f.set({ profiles: [{ id: 'other', name: 'Other profile', projects: [hiddenRoot] }], profile: '' })
    await f.manager.configure({ enabled: true })
    const id = await f.manager.send('Work in the other project')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    f.finish(id, f.command('profile-worker', ['sessions', 'start', '--project', hiddenRoot, '--text', 'Investigate the issue', '--goal', 'Evidence found']))
    await vi.waitFor(async () => expect((await f.manager.view()).workers[0]?.root).toBe(hiddenRoot))
    expect(noteLinks(f.notes.all()[(await f.manager.view()).workers[0]?.id ?? '']).find((one) => one.kind === 'from')?.to).toBe(id)
    expect((await f.manager.view()).activity[0]?.state).toBe('done')
  })
})

describe('Manager provider and project boundaries', () => {
  it('uses task choice, then project preference, then configured default and never substitutes', () => {
    const settings: Settings = { ...DEFAULT_SETTINGS, chatProvider: 'claude', projectAssistants: [{ root: '/project', provider: 'codex' }] }
    expect(managerProvider(settings, '/project')).toEqual({ provider: 'codex', reason: 'project' })
    expect(managerProvider(settings, '/project', 'claude')).toEqual({ provider: 'claude', reason: 'task' })
    expect(managerProvider(settings, '/other')).toEqual({ provider: 'claude', reason: 'default' })
    expect(() => managerProvider({ ...settings, chatProviders: ['claude'] }, '/project')).toThrow('disabled')
    expect(() => managerProvider({ ...settings, chatProviders: [] }, '/other')).toThrow('disabled')
    expect(() => managerProvider(settings, 'ssh://host/project', 'codex')).toThrow('host')
  })

  it('rejects traversal, outside links, protected-file links, config edits and SSH local fallback', async () => {
    const f = await fixture()
    const outside = join(f.directory, 'outside.txt')
    await writeFile(outside, 'private')
    await symlink(outside, join(f.root, 'outside-link'))
    await mkdir(join(f.root, '.git'))
    await writeFile(join(f.root, '.git', 'config'), 'private config')
    await symlink(join(f.root, '.git', 'config'), join(f.root, 'inside-link'))
    await expect(managerFile(f.root, '../outside.txt')).rejects.toThrow('outside')
    await expect(managerFile(f.root, 'outside-link')).rejects.toThrow('outside')
    await expect(managerFile(f.root, 'inside-link')).rejects.toThrow('protected')
    await expect(managerFile(f.root, '.env', true)).rejects.toThrow('Credential')
    await expect(managerFile(f.root, 'AGENTS.md', true)).rejects.toThrow('Credential')
    await expect(managerFile('ssh://host/project', 'file.txt')).rejects.toThrow('Remote')
    expect(await managerFile(f.root, 'notes.txt', true)).toBe(join(await realpath(f.root), 'notes.txt'))
  })
})


describe('Manager explicit Telegram file operations', () => {
  it('copies actual inputs without overwrite and selects only an owned local project deliverable', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const manager = await f.manager.open()
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Make report' }, 'manager', 'file-worker')
    const attachments = new ChannelAttachments(f.directory)
    const input = attachments.put(Buffer.from('document contents'), 'input.txt', 'text/plain')
    const sent = vi.fn(async () => ({ channel: 'channel:telegram' as const, destination: 'chat', messageId: '901', fileId: 'file' }))
    const operations = new ManagerOperations({ attachments, sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: (change) => { f.set(change); return f.settings() }, owner: 'manager', managed: (id) => f.manager.manages(id), managerSession: () => manager, ownerThread: () => true, channelFile: () => sent })
    const copied = JSON.parse(await operations.run(['attachments', 'send', '--attachment', input.id, '--id', worker, '--text', 'Use this document'], 'copy')) as { readonly path: string; readonly projectCopy: string }
    expect(copied).toMatchObject({ status: 'queued', attempt: 'copy', queued: expect.any(String) })
    expect(copied).not.toHaveProperty('delivered')
    expect(await readFile(copied.path, 'utf8')).toBe('document contents')
    expect(copied.projectCopy).toContain('retained until user/project cleanup')
    await writeFile(copied.path, 'user edit')
    await expect(operations.run(['attachments', 'send', '--attachment', input.id, '--id', worker, '--text', 'Use this document'], 'copy-again')).rejects.toThrow()
    expect(await readFile(copied.path, 'utf8')).toBe('user edit')
    await writeFile(join(f.root, 'report.txt'), 'selected deliverable')
    const result = JSON.parse(await operations.run(['channels', 'send-file', '--id', worker, '--path', 'report.txt'], 'send')) as { readonly sent: boolean; readonly messageId: number }
    expect(result).toMatchObject({ sent: true, messageId: '901' })
    expect(sent).toHaveBeenCalledWith(Buffer.from('selected deliverable'), 'report.txt', 'application/octet-stream', '', 'document', { session: manager, workers: [worker], thread: 'main' }, expect.any(Function))
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS1kAAAAASUVORK5CYII=', 'base64')
    await writeFile(join(f.root, 'result.png'), png)
    const photoResult = JSON.parse(await operations.run(['channels', 'send-file', '--id', worker, '--path', 'result.png', '--as', 'photo', '--caption', 'Selected image'], 'send-photo')) as { readonly as: string; readonly sent: boolean }
    expect(photoResult).toMatchObject({ as: 'photo', sent: true })
    expect(sent).toHaveBeenLastCalledWith(png, 'result.png', 'image/png', 'Selected image', 'photo', { session: manager, workers: [worker], thread: 'main' }, expect.any(Function))
    const manual = await f.sessions.send({ root: f.root, mode: 'manual', text: 'Unrelated manual conversation' })
    await expect(operations.run(['channels', 'send-file', '--id', manual, '--path', 'report.txt'], 'manual-session')).rejects.toThrow('not managed')
    const remoteRoot = 'ssh://fixture-host/project'
    f.set({ projects: [...f.settings().projects, remoteRoot] })
    const remote = await f.sessions.startManaged({ root: remoteRoot, mode: 'manual', text: 'Remote task uses the fake driver' }, 'manager', 'remote-file-worker')
    await expect(operations.run(['channels', 'send-file', '--id', remote, '--path', 'report.txt'], 'remote-send')).rejects.toThrow('no local fallback')
    await expect(operations.run(['attachments', 'send', '--attachment', input.id, '--id', remote, '--text', 'Read input'], 'remote-input')).rejects.toThrow('no local fallback')
    await expect(operations.run(['channels', 'send-file', '--id', manager, '--path', 'report.txt'], 'wrong-owner')).rejects.toThrow('worker')
    await expect(operations.run(['channels', 'send-file', '--id', worker, '--path', '../private.txt'], 'escape')).rejects.toThrow('outside')
    await writeFile(join(f.directory, 'private.txt'), 'private')
    await symlink(join(f.directory, 'private.txt'), join(f.root, 'linked.txt'))
    await expect(operations.run(['channels', 'send-file', '--id', worker, '--path', 'linked.txt'], 'linked')).rejects.toThrow('outside')
    await writeFile(join(f.root, '.env'), 'secret')
    await expect(operations.run(['channels', 'send-file', '--id', worker, '--path', '.env'], 'credential')).rejects.toThrow('Credential')
    await expect(operations.run(['channels', 'send-file', '--id', worker, '--path', 'report.txt', '--caption', 'x'.repeat(1025)], 'caption')).rejects.toThrow('1024')
    await expect(operations.run(['channels', 'send-file', '--id', worker, '--path', 'report.txt', '--as', 'photo'], 'photo')).rejects.toThrow('raster')
    expect(sent).toHaveBeenCalledTimes(2)
  })

  it('revalidates Manager authority and registered project after asynchronous work before any upload', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const manager = await f.manager.open()
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Report' }, 'manager', 'revoked-file-worker')
    await writeFile(join(f.root, 'report.txt'), 'deliverable')
    let authorized = true
    const sent = vi.fn(async () => ({ channel: 'channel:telegram' as const, destination: 'chat', fileId: 'file' }))
    const operations = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: () => f.settings(), owner: 'manager', managed: () => true, managerSession: () => manager, authorized: () => authorized, ownerThread: () => true, channelFile: () => { authorized = false; return sent } })
    await expect(operations.run(['channels', 'send-file', '--id', worker, '--path', 'report.txt'], 'revoked')).rejects.toThrow('no longer authorized')
    expect(sent).not.toHaveBeenCalled()
    authorized = true
    f.set({ projects: [], profiles: [] })
    await expect(operations.run(['channels', 'send-file', '--id', worker, '--path', 'report.txt'], 'unregistered')).rejects.toThrow('registered')
  })
})


describe('worker delivery receipts and explicit recovery', () => {
  const operationsFor = (f: Awaited<ReturnType<typeof fixture>>): ManagerOperations => new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: () => f.settings(), owner: 'manager', managed: () => true, managerSession: () => 'manager' })

  it('requires a unique paused task in the current request and resumes only that worker', async () => {
    const f = await fixture()
    const ops = operationsFor(f)
    const pause = async (number: number) => {
      const id = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'CI' }, 'manager', String(number))
      f.notes.set(id, { ...f.notes.all()[id], number })
      f.hear(id, { items: [], gone: [], signals: [{ kind: 'goal', goal: { condition: 'CI', checks: 5, reason: 'Build failed' }, status: 'active' }] })
      return id
    }
    const first = await pause(112)
    const second = await pause(114)
    const resume = (request: string) => ops.run(['sessions', 'resume', '--id', second, '--request', 'resume', '--text', 'continue'], request, request)
    for (const request of ['resume', 'resume T-112', 'resume T-112 and T-114']) await expect(resume(request)).rejects.toThrow(/Multiple paused tasks.*T-112.*T-114/)
    expect(f.notes.all()[second]?.goalSafeguard?.pause).toBeDefined()
    await resume('resume T-114')
    expect(f.notes.all()[second]?.goalSafeguard?.pause).toBeUndefined()
    expect(f.notes.all()[first]?.goalSafeguard?.pause).toBeDefined()
  })

  it('keeps a prepared packet waiting for a route, then records acceptance without repeating uploads', async () => {
    const f = await fixture()
    const id = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Packet' }, 'manager', 'packet')
    await writeFile(join(f.root, 'packet.txt'), 'prepared')
    let bound = false
    const sent = vi.fn(async () => ({ channel: 'channel:telegram' as const, destination: 'chat', fileId: 'file' }))
    const ops = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: () => f.settings(), owner: 'manager', managed: () => true, managerSession: () => 'manager', ownerThread: () => true, managerThread: () => bound ? 'owner' : 'main', channelFile: () => {
      if (!bound) throw new Error('Missing destination')
      return sent
    } })
    const send = ['channels', 'send-file', '--id', id, '--path', 'packet.txt']
    await expect(ops.run(send, 'missing')).rejects.toThrow('Missing destination')
    expect(await ops.run(['sessions', 'show', '--id', id], 'inspect')).toContain('"state":"waiting"')
    await expect(ops.run(['sessions', 'mark', '--id', id, '--status', 'done'], 'done')).rejects.toThrow('File delivery is outstanding')
    bound = true
    await writeFile(join(f.root, 'packet.txt'), 'changed')
    await expect(ops.run(send, 'changed')).rejects.toThrow('prepared file changed')
    await writeFile(join(f.root, 'packet.txt'), 'prepared')
    await ops.run(send, 'retry')
    expect(f.notes.all()[id]?.fileDeliveries).toMatchObject([{ thread: 'owner', state: 'accepted' }])
    await expect(ops.run(send, 'duplicate')).rejects.toThrow('already accepted')
    expect(sent).toHaveBeenCalledTimes(1)
  })

  it('suppresses queue-only changes while blocked but reports a new reason', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const id = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Check' }, 'manager', 'block')
    const all = await f.sessions.allForManager([f.root])
    const send = vi.spyOn(f.manager, 'send').mockResolvedValue('')
    const update = (stands: string, queued = false) => f.manager.observeSessions(all.map((one) => one.id !== id ? one : { ...one, state: 'idle' as const, status: 'blocked' as const, stands, queued: queued ? [{ id: 'q', text: 'next', images: 0 }] : [] }))
    update('Waiting for review')
    update('Waiting for review', true)
    expect(send).toHaveBeenCalledTimes(1)
    update('Waiting for access', true)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('reports idle-parent helper activity consistently through sessions list/show without claiming injection or a confirmed stop', async () => {
    const f = await fixture()
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Initial' }, 'manager', 'helper-worker')
    f.finish(worker, 'Parent answer ended')
    const task = { id: 'child', kind: 'local_agent', what: 'Browser checks', status: 'running', started: Date.now(), observedAt: Date.now(), activity: 'browser', activityTool: 'mcp__claude-in-chrome__navigate' } as const
    f.hear(worker, { items: [], gone: [], signals: [{ kind: 'task', task }] })
    const operations = operationsFor(f)
    const listed: object = JSON.parse(await operations.run(['sessions', 'list'], 'helper-list')) as object
    expect(listed).toEqual(expect.arrayContaining([expect.objectContaining({ id: worker, state: 'working', tasks: [task], canInject: false })]))
    expect(JSON.parse(await operations.run(['sessions', 'show', '--id', worker], 'helper-show'))).toMatchObject({ id: worker, state: 'working', tasks: [task], canInject: false })
    f.sessions.stopTask(worker, task.id)
    expect(JSON.parse(await operations.run(['sessions', 'show', '--id', worker], 'helper-after-stop'))).toMatchObject({ state: 'working', tasks: [{ status: 'running' }] })
    f.hear(worker, { items: [], gone: [], signals: [{ kind: 'task', task: { ...task, status: 'stopped', ended: Date.now(), observedAt: Date.now() } }] })
    expect(JSON.parse(await operations.run(['sessions', 'show', '--id', worker], 'helper-stopped'))).toMatchObject({ tasks: [{ status: 'stopped' }] })
  })

  it('reports VPN refusal as blocked instead of delivered and exposes the exact attempt', async () => {
    let allowed = true
    const f = await fixture(0, { beforeSend: async () => { if (!allowed) throw new Error(VPN_IP_UNAVAILABLE_ERROR) } })
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Initial' }, 'manager', 'worker')
    f.finish(worker, 'Done')
    allowed = false
    const operations = operationsFor(f)
    const receipt: object = JSON.parse(await operations.run(['sessions', 'send', '--id', worker, '--text', 'Retained exact work'], 'blocked-send')) as object
    expect(receipt).toMatchObject({ id: worker, status: 'blocked', attempt: 'blocked-send', reason: VPN_IP_UNAVAILABLE_ERROR })
    expect(receipt).not.toHaveProperty('delivered')
    expect(f.sent.filter((one) => one.id === worker).map((one) => one.text)).toEqual(['Initial'])
    expect(JSON.parse(await operations.run(['sessions', 'show', '--id', worker], 'inspect'))).toMatchObject({ delivery: receipt })
  })

  it('uses explicit retry to resume the exact held work and reports a queued ordinary follow-up separately', async () => {
    let allowed = true
    const f = await fixture(0, { beforeSend: async () => { if (!allowed) throw new Error(VPN_IP_UNAVAILABLE_ERROR) } })
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Initial' }, 'manager', 'worker')
    f.finish(worker, 'Done')
    allowed = false
    const operations = operationsFor(f)
    await operations.run(['sessions', 'send', '--id', worker, '--text', 'Exact held work'], 'held')
    allowed = true
    expect(JSON.parse(await operations.run(['sessions', 'retry', '--id', worker], 'retry-exact'))).toMatchObject({ id: worker, attempt: 'retry-exact', status: 'accepted', acceptance: 'host' })
    expect(f.sent.filter((one) => one.id === worker).map((one) => one.text)).toEqual(['Initial', 'Exact held work'])
    expect(JSON.parse(await operations.run(['sessions', 'send', '--id', worker, '--text', 'Later work'], 'later'))).toMatchObject({ status: 'queued', queued: expect.any(String) })
  })

  it('refuses unsupported direct steering without queueing or restarting work', async () => {
    const f = await fixture()
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Initial' }, 'manager', 'worker')
    const operations = operationsFor(f)
    expect(JSON.parse(await operations.run(['sessions', 'steer', '--id', worker, '--text', 'Correction now'], 'steer'))).toMatchObject({ id: worker, status: 'unsupported', attempt: 'steer' })
    expect((await f.sessions.list([f.root])).find((one) => one.id === worker)?.queued).toBeUndefined()
    expect(f.made).toHaveLength(1)
    expect(f.sent.filter((one) => one.id === worker)).toHaveLength(1)
  })
})


describe('retry and steer command bridge', () => {
  it('carries literal steering and retry receipts through CLI socket and reconciles duplicate operations after reload', async () => {
    const inject = vi.fn<NonNullable<Driver['inject']>>(async () => undefined)
    const f = await fixture(0, {}, inject)
    const requests: ManagerCliAsked[] = []
    const server = createServer((socket) => {
      let input = ''
      socket.setEncoding('utf8')
      socket.on('data', (part: string) => {
        input += part
        if (!input.includes('\n')) return
        const asked = JSON.parse(input) as ManagerCliAsked
        requests.push(asked)
        void f.manager.command(asked).then((answer) => socket.end(`${JSON.stringify(answer)}\n`))
      })
    })
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(askedEndpoint(f.directory), resolve) })
    f.setCli(async (args, context) => {
      const response = await manage(args, context.data, { GECKIT_MANAGER_SESSION: context.session, GECKIT_MANAGER_TOKEN: context.token, GECKIT_MANAGER_OPERATION: context.operation })
      if (!response.ok) throw new Error(response.said)
      return response.said
    })
    try {
      await f.manager.configure({ enabled: true })
      const manager = await f.manager.send('Coordinate current work')
      await vi.waitFor(() => expect(f.sent.some((one) => one.id === manager)).toBe(true))
      const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Original' }, 'manager', 'bridge-worker')
      const steer = ['sessions', 'steer', '--id', worker, '--text', 'Literal $(no shell); correction']
      f.finish(manager, f.command('bridge-steer', steer))
      await vi.waitFor(async () => expect((await f.manager.view()).activity.find((one) => one.id === 'bridge-steer')).toMatchObject({ state: 'done', result: expect.stringContaining('"status":"steered"') }))
      expect(inject).toHaveBeenCalledExactlyOnceWith(steer[5], undefined, [])
      f.finish(manager, f.command('bridge-retry', ['sessions', 'retry', '--id', worker]))
      await vi.waitFor(async () => expect((await f.manager.view()).activity.find((one) => one.id === 'bridge-retry')).toMatchObject({ state: 'done', result: expect.stringContaining('"status":"blocked"') }))
      expect(requests.map((one) => one.operation)).toEqual(f.cli.map((one) => one.context.operation))
      expect(new Set(requests.map((one) => one.operation)).size).toBe(2)
      const restored = f.reload()
      await restored.resume()
      f.finish(manager, f.command('bridge-steer', steer))
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(inject).toHaveBeenCalledTimes(1)
      expect((await restored.view()).activity.find((one) => one.id === 'bridge-steer')?.result).toContain('"status":"steered"')
      expect((await f.sessions.list([f.root])).find((one) => one.id === worker)?.queued).toBeUndefined()
    } finally { await new Promise<void>((resolve) => server.close(() => resolve())) }
  })

  it('does not emit a new failed worker event from historical state while retry is pending', async () => {
    let rejectCheck: ((error: Error) => void) | undefined
    let checking = false
    const f = await fixture(0, { beforeSend: () => checking ? new Promise<void>((_resolve, reject) => { rejectCheck = reject }) : undefined })
    await f.manager.configure({ enabled: true })
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Original' }, 'manager', 'pending-worker')
    f.hear(worker, { items: [], gone: [], signals: [{ kind: 'ended', how: 'failed', text: 'Previous failure' }] })
    const send = vi.spyOn(f.manager, 'send')
    checking = true
    const retry = f.sessions.retryWithReceipt(worker, 'current-retry')
    expect(send.mock.calls.filter((call) => call[1] === 'event')).toEqual([])
    rejectCheck?.(new Error(VPN_IP_UNAVAILABLE_ERROR))
    expect(await retry).toMatchObject({ status: 'blocked', attempt: 'current-retry' })
    expect(send.mock.calls.filter((call) => call[1] === 'event').some((call) => call[0].includes('"attempt":"current-retry"') && call[0].includes('"status":"blocked"'))).toBe(true)
  })
})


describe('Manager shortcuts and retired source intake', () => {
  it('sends the saved prompt to the actual Manager and coordinates a real worker operation', async () => {
    const f = await fixture()
    const shortcut = { id: 'recordings', name: 'Check recordings', root: f.root, prompt: 'Check new recordings and create tasks without duplicates.' }
    await expect(f.manager.runShortcut(shortcut, 'shortcut:recordings:off')).rejects.toThrow('disabled')
    await f.manager.configure({ enabled: true })
    const session = await f.manager.runShortcut(shortcut, 'shortcut:recordings:first')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    expect(f.manager.owns(session)).toBe(true)
    expect(f.sent[0]?.text).toContain(shortcut.prompt)
    expect(f.sent[0]?.text).toContain(f.root)
    expect(f.sent[0]?.input).toContain(MANAGER_INSTRUCTIONS)
    expect(await f.manager.runShortcut(shortcut, 'shortcut:recordings:duplicate')).toBe(session)
    expect(f.sent).toHaveLength(1)
    f.finish(session, f.command('recording-worker', ['sessions', 'start', '--project', f.root, '--text', 'Inspect recordings and create tasks without duplicates.', '--goal', 'Recording tasks are created once and sources preserved']))
    await vi.waitFor(() => expect(f.made).toHaveLength(2))
    expect(f.notes.all()[f.made[1]?.id ?? '']?.managerOwner).toBe('manager')
    expect(f.cli).toHaveLength(1)
    const record = JSON.parse(await readFile(join(f.directory, 'manager.json'), 'utf8')) as { readonly inbox: readonly { readonly id: string }[] }
    expect(record.inbox.filter((message) => message.id.startsWith('shortcut:recordings:'))).toHaveLength(1)
    await f.manager.pause()
    await expect(f.manager.runShortcut(shortcut, 'shortcut:recordings:paused')).rejects.toThrow('unavailable')
  })

  it('retires old enabled intake and pending handoffs while preserving history and recordings', async () => {
    const list = vi.fn<TaskSource['list']>(async () => ({ items: [], cursor: 'baseline' }))
    const adapter: TaskSource = { id: 'memos', capabilities: { audio: true, transcript: false }, status: async () => ({ state: 'ready' }), list, read: async () => ({ transcript: '' }) }
    const classify = vi.fn<NonNullable<ManagerDeps['intake']>['classify']>(async () => ({ suggestion: 'task', summary: 'Old recording' }))
    const f = await fixture(0, {}, undefined, { pairing: () => 'paired', adapters: () => [adapter], classify })
    const history = JSON.stringify({ sources: [{ id: 'memos', baseline: ['old'] }], items: [{ id: 'pending', state: 'claiming' }] })
    await writeFile(join(f.directory, 'manager-intake.json'), history)
    await writeFile(join(f.directory, 'recording.m4a'), 'original recording')
    const config = { ...DEFAULT_MANAGER_INTAKE, enabled: true, timeZone: 'invalid/legacy-zone', sources: [{ id: 'memos', kind: 'voice-memos' as const, enabled: true, directory: '/legacy/recordings' }] }
    await rm(join(f.directory, 'settings.json'))
    await writeFile(join(f.directory, 'manager.json'), JSON.stringify({ config: { enabled: false, provider: 'claude', chatModel: '', instructions: 'Keep my preferences', delegation: 'automatic', intake: config }, inbox: [{ id: 'intake-task:pending', text: 'Old pending intake', source: 'event', at: 1, state: 'queued' }] }))
    const restored = f.reload()
    await restored.tickIntake()
    const view = await restored.view()
    expect(view.config.intake).toEqual({ ...config, enabled: false })
    expect(view.config.instructions).toBe('Keep my preferences')
    expect(view.intake).toBeUndefined()
    expect(view.queued).toBe(0)
    expect(list).not.toHaveBeenCalled()
    expect(classify).not.toHaveBeenCalled()
    expect(await readFile(join(f.directory, 'manager-intake.json'), 'utf8')).toBe(history)
    expect(await readFile(join(f.directory, 'recording.m4a'), 'utf8')).toBe('original recording')
    expect(restored.voiceMemosDirectory()).toBe('/legacy/recordings')
    await expect(restored.configure({ intake: config })).rejects.toThrow('removed')
    await restored.configure({ enabled: true })
    expect((await restored.answer('intake:pending', 'task')).answer).toContain('no longer pending')
    const record = JSON.parse(await readFile(join(f.directory, 'manager.json'), 'utf8')) as { readonly inbox: readonly { readonly id: string; readonly completed: boolean }[] }
    expect(record.inbox).toContainEqual(expect.objectContaining({ id: 'intake-task:pending', completed: true }))
  })
})


describe('authenticated employee Manager operations', () => {
  it('rejects forged assignment token and mismatched operation, then delegates with the approved employee', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'geckit-manager-employees-'))
    cleanups.push(() => rm(directory, { recursive: true, force: true }))
    const employees = new Employees({ directory, sync: async () => undefined, assignment: () => undefined, sources: async () => [], items: async () => [] })
    const employee = (await employees.save({ name: 'Tatiana', role: 'Promotion', description: '', avatar: 'employee-01' })).employees[0]
    if (employee === undefined) throw new Error('Missing employee fixture')
    const f = await fixture(0, { validateEmployee: (id) => { employees.active(id) } }, undefined, undefined, employees)
    await f.manager.configure({ enabled: true })
    const session = await f.manager.send('Make the next reel')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    let authenticated = false
    f.setCli(async (args, context) => {
      const spoof = await f.manager.command({ action: 'manage', args: ['sessions', 'assign', '--id', 'worker', '--employee', employee.id], session: context.session, token: 'forged', operation: context.operation })
      expect(spoof).toMatchObject({ ok: false, error: expect.stringContaining('not authorized') })
      const mismatched = await f.manager.command({ action: 'manage', args: ['employees', 'archive', employee.id], session: context.session, token: context.token, operation: context.operation })
      expect(mismatched).toMatchObject({ ok: false, error: expect.stringContaining('no longer active') })
      const answer = await f.manager.command({ action: 'manage', args, session: context.session, token: context.token, operation: context.operation })
      if (!answer.ok) throw new Error(answer.error)
      authenticated = true
      return answer.result
    })
    f.finish(session, f.command('assigned-worker', ['sessions', 'start', '--project', f.root, '--text', 'Create the reel', '--goal', 'The reel exists', '--employee', employee.id]))
    await vi.waitFor(async () => expect((await f.manager.view()).activity[0]).toMatchObject({ state: 'done' }))
    expect(authenticated).toBe(true)
    const worker = Object.entries(f.notes.all()).find(([, note]) => note.managerOwner === 'manager')
    expect(worker?.[1].employeeId).toBe(employee.id)
    expect(employees.get(employee.id).archived).toBe(false)
    expect(f.sent.find((one) => one.id === worker?.[0])?.text).toBe('Create the reel')
  })
})

describe('Manager CLI preferences and explicit new-worker models', () => {
  const operationsFor = (f: Awaited<ReturnType<typeof fixture>>, employees?: ManagerDeps['employees']): ManagerOperations => new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: () => f.settings(), owner: 'manager', managed: () => true, managerSession: () => 'manager', ...(employees === undefined ? {} : { employees }) })

  async function execute(f: Awaited<ReturnType<typeof fixture>>, session: string, id: string, args: readonly string[]): Promise<ManagerActivity> {
    const count = f.sent.length
    f.finish(session, f.command(id, args))
    await vi.waitFor(async () => { const view = await f.manager.view(); expect(f.sent.length > count || view.decisions.length > 0).toBe(true) })
    const decision = (await f.manager.view()).decisions[0]
    if (args[0] === 'settings') expect(decision).toBeUndefined()
    if (decision !== undefined) await f.manager.answer(decision.id, 'allow')
    await vi.waitFor(() => expect(f.sent.length).toBeGreaterThan(count))
    const activity = (await f.manager.view()).activity.find((one) => one.id === id)
    if (activity === undefined) throw new Error('Missing command receipt')
    return activity
  }

  it('uses authenticated CLI dispatch, preserves config and supplies durable instructions to subsequent real session context', async () => {
    const f = await fixture()
    const original = 'Keep original instructions.\n'
    const updated = `${original}Use Sol for code outside TwinsAI.`
    await f.manager.configure({ enabled: true, instructions: original, delegation: 'automatic' })
    const session = await f.manager.send('Update preferences')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    const server = createServer((socket) => {
      let input = ''
      socket.setEncoding('utf8')
      socket.on('data', (part: string) => {
        input += part
        if (!input.endsWith('\n')) return
        const asked = JSON.parse(input) as ManagerCliAsked
        void f.manager.command(asked).then((answer) => socket.end(JSON.stringify(answer)))
      })
    })
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(askedEndpoint(f.directory), resolve) })
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
    f.setCli(async (args, context) => {
      expect(await f.manager.command({ action: 'manage', args, ...context, token: 'forged' })).toMatchObject({ ok: false })
      expect(await f.manager.command({ action: 'manage', args: ['settings', 'manager-edit', '--instructions', 'forged', '--expected-instructions', original], ...context, operation: 'inactive' })).toMatchObject({ ok: false })
      const reply = await manage(args, f.directory, { GECKIT_MANAGER_SESSION: context.session, GECKIT_MANAGER_TOKEN: context.token, GECKIT_MANAGER_OPERATION: context.operation })
      if (!reply.ok) throw new Error(reply.said)
      return reply.said
    })
    expect(await execute(f, session, 'read-preferences', ['settings', 'manager'])).toMatchObject({ state: 'done', result: JSON.stringify({ instructions: original }) })
    const before = (await f.manager.view()).config
    expect(await execute(f, session, 'save-preferences', ['settings', 'manager-edit', '--instructions', updated, '--expected-instructions', original])).toMatchObject({ state: 'done', result: JSON.stringify({ instructions: updated }) })
    expect((await f.manager.view()).config).toEqual({ ...before, instructions: updated })
    expect(f.sent.at(-1)?.input).toContain(`User preferences for coordination:\n${updated}`)
    expect(f.sent.at(-1)?.input).toContain(MANAGER_INSTRUCTIONS)
    expect(await execute(f, session, 'stale-preferences', ['settings', 'manager-edit', '--instructions', 'stale', '--expected-instructions', original])).toMatchObject({ state: 'failed', result: expect.stringContaining('changed') })
    expect(await execute(f, session, 'readback-preferences', ['settings', 'manager'])).toMatchObject({ state: 'done', result: JSON.stringify({ instructions: updated }) })
    expect(await execute(f, session, 'reject-config-field', ['settings', 'manager-edit', '--instructions', 'x', '--expected-instructions', updated, '--provider', 'codex'])).toMatchObject({ state: 'failed', result: expect.stringContaining('Unsupported flag') })
    f.finish(session, 'Finished')
    await vi.waitFor(() => expect(f.sessions.busy(session)).toBe(false))
    const restored = f.reload()
    expect(restored.instructions()).toBe(updated)
    expect((await restored.view()).config).toEqual({ ...before, instructions: updated })
    await restored.send('After reload')
    await vi.waitFor(() => expect(f.sent.at(-1)?.input).toContain('GeckIt restarted'))
    f.finish(session, 'Reconciled')
    await vi.waitFor(() => expect(f.sent.at(-1)?.input).toContain('After reload'))
    expect(f.sent.at(-1)?.input).toContain(updated)
    expect(f.sent.at(-1)?.input).toContain(MANAGER_INSTRUCTIONS)
  })

  it('uses authenticated Manager operations for preference patches with no decision under approve delegation', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true, delegation: 'approve' })
    const session = await f.manager.send('Set preferences')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    expect(await execute(f, session, 'preferences-schema', ['settings', 'schema'])).toMatchObject({ state: 'done', result: expect.stringContaining('workingAtOnce') })
    expect(await execute(f, session, 'preferences-edit', ['settings', 'edit', '--patch', '{"theme":"dark","workingAtOnce":2}'])).toMatchObject({ state: 'done', result: expect.stringContaining('"saved":true') })
    expect(f.settings()).toMatchObject({ theme: 'dark', workingAtOnce: 2 })
    expect(await execute(f, session, 'preferences-readback', ['settings', 'show'])).toMatchObject({ state: 'done', result: expect.stringContaining('"theme":"dark"') })
    expect(await execute(f, session, 'preferences-invalid', ['settings', 'edit', '--patch', '{"theme":"light","workingAtOnce":-1}'])).toMatchObject({ state: 'failed', result: expect.stringContaining('Invalid workingAtOnce') })
    expect(f.settings().theme).toBe('dark')
    expect((await f.manager.view()).decisions).toEqual([])
  })

  it('clears only user instructions and reports a guide sync failure without losing the durable write', async () => {
    const sync = vi.fn(async () => { throw new Error('Guide unavailable') })
    const f = await fixture(0, {}, undefined, undefined, undefined, sync)
    await f.manager.configure({ enabled: true, instructions: 'Before' })
    const session = await f.manager.send('Clear instructions')
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    expect(await execute(f, session, 'clear-preferences', ['settings', 'manager-edit', '--instructions', '', '--expected-instructions', 'Before'])).toMatchObject({ state: 'done', result: JSON.stringify({ instructions: '', guideError: 'Guide unavailable' }) })
    expect(sync).toHaveBeenCalledWith('')
    expect(await execute(f, session, 'read-empty-preferences', ['settings', 'manager'])).toMatchObject({ state: 'done', result: JSON.stringify({ instructions: '' }) })
    expect(f.sent.at(-1)?.input).toContain(MANAGER_INSTRUCTIONS)
    expect(configuration(f.directory).manager?.instructions).toBe('')
  })

  it('renames by stable ID, keeps concurrent role/memory/assignment data and rejects stale names, IDs and unsupported fields', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'geckit-rename-'))
    cleanups.push(() => rm(directory, { recursive: true, force: true }))
    const sync = vi.fn(async () => undefined)
    const assignment = { employeeId: '' }
    const deps = { directory, sync, assignment: () => assignment.employeeId, sources: async () => [], items: async () => [] }
    const employees = new Employees(deps)
    const original = (await employees.save({ name: 'Engineer', role: 'Engineer', description: 'Keep role guidance and memory sources', avatar: 'employee-03' })).employees[0]
    if (original === undefined) throw new Error('Missing fixture employee')
    assignment.employeeId = original.id
    const f = await fixture(0, {}, undefined, undefined, employees)
    const ops = operationsFor(f, employees)
    const edit = employees.save({ ...original, role: 'Concurrent new role' })
    const rename = ops.run(['employees', 'rename', '--id', original.id, '--name', 'Максим', '--expected-name', original.name], 'rename')
    await edit
    expect(JSON.parse(await rename)).toMatchObject({ employee: { ...original, name: 'Максим', role: 'Concurrent new role', revision: 3 } })
    expect(new Employees(deps).get(original.id)).toEqual(employees.get(original.id))
    expect(JSON.parse(await employees.command(['current'], 'worker'))).toHaveProperty('employee')
    const attempts = await Promise.allSettled([
      ops.run(['employees', 'rename', '--id', original.id, '--name', 'A', '--expected-name', 'Максим'], 'a'),
      ops.run(['employees', 'rename', '--id', original.id, '--name', 'B', '--expected-name', 'Максим'], 'b'),
    ])
    expect(attempts.map((one) => one.status)).toEqual(['fulfilled', 'rejected'])
    await expect(ops.run(['employees', 'rename', '--id', 'missing', '--name', 'C', '--expected-name', 'A'], 'missing')).rejects.toThrow('no longer available')
    await expect(ops.run(['employees', 'rename', '--id', original.id, '--name', 'C', '--expected-name', 'A', '--role', 'Oops'], 'field')).rejects.toThrow('Unsupported flag')
    await expect(ops.run(['employees', 'rename', '--id', original.id, '--name', ' ', '--expected-name', 'A'], 'empty')).rejects.toThrow('Missing --name')
    await expect(ops.run(['employees', 'rename', '--id', original.id, '--name', 'C', '--name', 'D', '--expected-name', 'A'], 'duplicate')).rejects.toThrow('Repeated argument')
    expect(employees.get(original.id)).toMatchObject({ ...original, name: 'A', role: 'Concurrent new role', revision: 4 })
  })

  it('rechecks authority after model lookup and before a queued rename', async () => {
    const plugin = library()
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const lookup = vi.fn(async () => { await gate; return [{ value: 'library-model', name: 'Library model' }] })
    const provider: LlmProvider = { ...plugin.provider, models: lookup }
    const f = await fixture(0, { plugins: [provider] })
    f.set({ chatProviders: ['plugin:manager-test'], chatProvider: 'plugin:manager-test', providerPlugins: [provider] })
    let authorized = true
    const ops = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: () => f.settings(), owner: 'manager', managed: () => true, managerSession: () => 'manager', authorized: () => authorized })
    const pending = ops.run(['sessions', 'start', '--project', f.root, '--text', 'Work', '--goal', 'Verified', '--model', 'library-model'], 'revoked-model')
    await vi.waitFor(() => expect(lookup).toHaveBeenCalled())
    authorized = false
    release?.()
    await expect(pending).rejects.toThrow('changed while validating')
    expect(plugin.create).not.toHaveBeenCalled()
    const directory = await mkdtemp(join(tmpdir(), 'geckit-revoked-rename-'))
    cleanups.push(() => rm(directory, { recursive: true, force: true }))
    const employees = new Employees({ directory, sync: async () => undefined, assignment: () => undefined, sources: async () => [], items: async () => [] })
    const employee = (await employees.save({ name: 'Before', role: 'Keep', description: 'Keep', avatar: 'employee-01' })).employees[0]
    if (employee === undefined) throw new Error('Missing fixture employee')
    await expect(employees.rename(employee.id, 'After', 'Before', () => authorized)).rejects.toThrow('no longer authorized')
    expect(employees.get(employee.id)).toEqual(employee)
  })

  it('validates explicit models before creation, reports selection and preserves existing workers', async () => {
    const f = await fixture()
    const ops = operationsFor(f)
    const first = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Existing', model: 'sonnet' }, 'manager', 'existing')
    const note = f.notes.all()[first]
    const start = ['sessions', 'start', '--project', f.root, '--text', 'New work', '--goal', 'Verified']
    for (const model of ['missing', 'gpt-6.1-sol', '']) await expect(ops.run([...start, '--model', model], `bad-${model}`)).rejects.toThrow()
    expect(f.made).toHaveLength(1)
    expect(JSON.parse(await ops.run([...start, '--model', 'sonnet'], 'selected'))).toMatchObject({ provider: 'claude', model: 'sonnet', modelReason: 'task' })
    expect(f.notes.all()[first]).toEqual(note)
    expect(f.made.at(-1)?.model).toBe('sonnet')
    expect(managerReadOnly(['settings', 'manager'])).toBe(true)
    expect(managerReadOnly(['settings', 'manager-edit'])).toBe(false)
    expect(managerReadOnly(['employees', 'rename'])).toBe(false)
    const capabilities: object = JSON.parse(await ops.run(['capabilities'], 'caps')) as object
    expect(capabilities).toHaveProperty('commands', expect.arrayContaining([expect.stringContaining('employees rename'), expect.stringContaining('settings manager-edit'), expect.stringContaining('--model')]))
    expect(capabilities).toHaveProperty('commands', expect.arrayContaining([expect.stringMatching(/^sessions attach .*no product confirmation/), expect.stringMatching(/^sessions follow .*no product confirmation/), expect.stringMatching(/^sessions unfollow .*no product confirmation/)]))
    for (const command of ['attach', 'follow', 'unfollow']) expect(ops.confirmation(['sessions', command, '--id', 'codex:not-managed'], 'approve')).toBeUndefined()
    expect(ops.confirmation(['sessions', 'mark', '--id', first, '--status', 'done'], 'automatic')).toBeUndefined()
    expect(ops.confirmation(['sessions', 'start', ...start.slice(2)], 'approve')).toContain('Start this worker?')
    expect(ops.confirmation(['projects', 'add', '--path', f.root], 'automatic')).toContain('Register this folder')
    const teamEdit = ['employees', 'create', '--name', 'Setup worker']
    const channelOps = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: () => f.settings(), owner: 'manager', managed: () => true, managerSession: () => 'manager', ownerThread: (thread) => thread === 'owner', sharedThread: (thread) => thread === 'shared', computers: () => [{ id: 'paired', name: 'Paired computer' }] })
    expect(channelOps.confirmation(teamEdit, 'approve')).toBeUndefined()
    expect(channelOps.confirmation(teamEdit, 'approve', 'owner')).toBeUndefined()
    expect(channelOps.confirmation(teamEdit, 'automatic', 'discord')).toContain('Change the GeckIt team?')
    expect(channelOps.confirmation(teamEdit, 'automatic', 'shared')).toBeUndefined()
    const rename = ['employees', 'rename', '--id', 'worker', '--name', 'New name', '--expected-name', 'Old name']
    expect(channelOps.confirmation(rename, 'approve', 'owner')).toBeUndefined()
    expect(channelOps.confirmation(rename, 'automatic', 'discord')).toContain('Change the GeckIt team?')
    const save = ['shortcuts', 'save', '--draft', '{}', '--expected', 'null']
    expect(channelOps.confirmation(save, 'approve')).toBeUndefined()
    expect(channelOps.confirmation([...save, '--host', 'paired'], 'automatic')).toContain('Change paired?')
  })
})

describe('Manager threads', () => {
  const settle = async (): Promise<void> => { for (let turn = 0; turn < 8; turn++) await new Promise<void>((resolve) => setImmediate(resolve)) }
  const slack = { channel: 'channel:slack', place: 'Slack', key: 'C1:1730.1', title: 'Fix login', from: 'Maria Ivanova', labels: { thread: '1730.1', starter: 'Maria Ivanova' } }

  it('reports a paused goal once to its Slack thread even with queued work', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread(slack)
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Watch CI' }, 'manager', 'ci', thread, () => true, { managerThread: thread })
    await f.sessions.send({ session: worker, root: f.root, mode: 'manual', text: 'Follow up' })
    f.hear(worker, { items: [], gone: [], signals: [{ kind: 'goal', goal: { condition: 'Green CI', checks: 5, reason: 'Build failed' }, status: 'active' }] })
    const view = await f.manager.view()
    expect(view.workers[0]?.goalPause).toContain('Five checks')
    const updates = () => f.sent.filter((one) => one.text.includes('[Worker update'))
    await vi.waitFor(() => expect(updates()).toHaveLength(1))
    const session = (await f.manager.view()).threads?.find((one) => one.id === thread)?.session
    expect(updates()[0]?.id).toBe(session)
    expect(updates()[0]?.text).toContain('"goalPause":"Five checks could not verify this result. Build failed"')
    const answers: ManagerReplyOrigin[] = []
    f.manager.onResponse((_text, origin) => answers.push(origin))
    f.finish(session ?? '', 'CI paused. Resume the goal in GeckIt.')
    await vi.waitFor(() => expect(answers).toContainEqual(expect.objectContaining({ thread, workers: [worker] })))
    await settle()
    expect(updates()).toHaveLength(1)
  })

  it('resumes only on a quoted user correction in the tracking thread, never on the pause event', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread(slack)
    const session = await f.manager.open(thread)
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Watch CI' }, 'manager', 'watch', thread, () => true, { managerThread: thread })
    f.hear(worker, { items: [], gone: [], signals: [{ kind: 'goal', goal: { condition: 'Green CI', checks: 5, reason: 'Fix lint' }, status: 'active' }] })
    const resume = ['sessions', 'resume', '--id', worker, '--request', 'Fix lint', '--text', 'Fix lint and recheck CI']
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toContain('[Worker update'))
    f.finish(session, f.command('automatic', resume))
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toContain('Resume requires a current user request'))
    expect(f.notes.all()[worker]?.goalSafeguard?.pause).toBeDefined()
    f.finish(session, 'Paused.')
    await settle()
    await f.manager.send('Fix lint and continue', 'channel', 'slack:resume', [], () => true, [], [], thread)
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toContain('Fix lint and continue'))
    f.finish(session, f.command('inspect', ['sessions', 'show', '--id', worker]))
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toContain('[GeckIt CLI result]'))
    f.finish(session, f.command('correction', resume))
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === worker && one.message === 'Fix lint and recheck CI')).toBe(true))
    expect(f.notes.all()[worker]?.goalSafeguard?.pause).toBeUndefined()
    expect(f.notes.all()[worker]?.delivery?.status).toBe('accepted')
  })

  it('keeps one conversation per place, answers each in its own thread, and lets one fail alone', async () => {
    const f = await fixture()
    const configured = await f.manager.configure({ enabled: true })
    const main = configured.session?.id
    if (main === undefined) throw new Error('Missing Manager session')
    const answers: ManagerReplyOrigin[] = []
    f.manager.onResponse((_text, origin) => answers.push(origin))
    const thread = f.manager.thread(slack)
    expect(f.manager.thread({ channel: slack.channel, place: slack.place, key: slack.key, labels: { channel: '#dev' } })).toBe(thread)
    await f.manager.send('[Via Slack, from Maria Ivanova]\nFix the login redirect', 'channel', 'slack:1', [], () => true, [], [], thread)
    await vi.waitFor(() => expect(f.sent.some((one) => one.text.includes('Fix the login redirect'))).toBe(true))
    const backing = f.sent.find((one) => one.text.includes('Fix the login redirect'))?.id
    expect(backing).toBeDefined()
    expect(backing).not.toBe(main)
    const view = await f.manager.view()
    expect(view.threads?.find((one) => one.id === thread)).toMatchObject({ place: 'Slack', title: 'Fix login', from: 'Maria Ivanova', labels: { thread: '1730.1', starter: 'Maria Ivanova', channel: '#dev' }, session: backing, state: 'working' })
    f.finish(backing ?? '', 'On it.')
    await vi.waitFor(() => expect(answers).toContainEqual(expect.objectContaining({ thread, session: backing })))
    await f.manager.send('Still here?', 'channel', 'slack:2', [], () => true, [], [], thread)
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === backing && one.text.includes('Still here?'))).toBe(true))
    f.hear(backing ?? '', { items: [], gone: [], signals: [{ kind: 'ended', how: 'failed', text: 'Provider broke' }] })
    await vi.waitFor(async () => expect((await f.manager.view()).threads?.find((one) => one.id === thread)?.state).toBe('failed'))
    await f.manager.sendApp({ id: 'app:main', text: 'Plan the week', session: main })
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === main && one.text.includes('Plan the week'))).toBe(true))
    expect((await f.manager.view()).state).not.toBe('blocked')
  })

  it('keeps malformed GeckIt fences out of Slack replies and privately retries the command once', async () => {
    const f = await fixture()
    const replies: string[] = []
    f.manager.onResponse((text) => replies.push(text))
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread(slack)
    const id = await f.manager.send('Use a 24-hour window', 'channel', 'slack:window', [], () => true, [], [], thread)
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Wait for job search results' }, 'manager', 'job-search', thread, () => true, { managerThread: thread })

    const args = ['shortcuts', 'list']
    const fence = '```'
    const body = JSON.stringify({ id: 'shortcut-window-check', args })
    const malformed = `${fence}geckit>\n${body}\n${fence}`
    expect(managerMessage(malformed)).toBe('')
    expect(managerMessage(`${fence}\ngeckit>\n${body}\n${fence}`)).toBe('')
    expect(managerMessage(`${fence}geckit>\n${body}`)).toBe('')
    expect(managerMessage(`${fence}geckit">\n${body}\n${fence}`)).toBe('')
    expect(managerOutput(`${fence}geckit">\n${body}\n${fence}`)).toEqual({ commands: [], visible: '', malformed: true })
    expect(managerMessage(`${fence}geckit.json\n{}\n${fence}`)).toContain('{}')

    f.finish(id, `${malformed}\n\n${f.command('skip-mixed-command', ['capabilities'])}`)
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toContain('No commands from the last turn ran'))
    expect(f.sent.at(-1)?.id).toBe(id)
    expect(f.cli).toEqual([])
    expect(replies).toEqual([])
    expect(f.manager.pendingRequests(thread)).toContain('slack:window')

    f.setCli(async () => '[]')
    f.finish(id, `${fence}geckit\n${body}\n${fence}`)
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toContain('"result":"[]"'))
    expect(f.cli.map((call) => call.args)).toEqual([args])
    expect(replies).toEqual([])
    const example = `${fence}text\nAn ordinary code block\n${fence}`
    f.finish(id, example)
    await vi.waitFor(() => expect(replies).toEqual([example]))
    await vi.waitFor(async () => expect(threadActivity(await f.manager.view(), thread)).toMatchObject({ active: false, workers: [{ id: worker, active: true }] }))

    await f.manager.send('Check again', 'channel', 'slack:check', [], () => true, [], [], thread)
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toBe('Check again'))
    f.finish(id, malformed)
    await vi.waitFor(() => expect(f.sent.at(-1)?.text).toContain('No commands from the last turn ran'))
    const count = f.sent.length
    f.finish(id, malformed)
    await vi.waitFor(async () => expect((await f.manager.view()).threads?.find((one) => one.id === thread)?.state).toBe('failed'))
    expect(f.sent).toHaveLength(count)
    expect(f.cli.map((call) => call.args)).toEqual([args])
    expect(replies).toEqual([example])
  })

  it('lets only one thread track a worker, and another follow it only after that one lets go', async () => {
    const f = await fixture()
    const configured = await f.manager.configure({ enabled: true })
    const main = configured.session?.id
    if (main === undefined) throw new Error('Missing Manager session')
    const thread = f.manager.thread(slack)
    await f.manager.send('Fix it', 'channel', 'slack:start', [], () => true, [], [], thread)
    await vi.waitFor(async () => expect((await f.manager.view()).threads?.find((one) => one.id === thread)?.session).toBeDefined())
    const backing = (await f.manager.view()).threads?.find((one) => one.id === thread)?.session ?? ''
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === backing)).toBe(true))
    f.finish(backing, f.command('slack-start', ['sessions', 'start', '--project', f.root, '--text', 'Fix the login redirect', '--goal', 'Tests pass']))
    await vi.waitFor(async () => expect((await f.manager.view()).workers).toHaveLength(1))
    const worker = (await f.manager.view()).workers[0]?.id ?? ''
    expect(f.notes.all()[worker]?.managerThread).toBe(thread)
    expect(f.notes.all()[worker]?.labels).toEqual({ thread: '1730.1', starter: 'Maria Ivanova' })
    expect((await f.manager.view()).threads?.find((one) => one.id === thread)?.owns).toEqual([worker])
    expect((await f.sessions.allForManager([f.root])).find((one) => one.id === worker)).toMatchObject({ managerThread: { id: thread, said: 'Slack · Maria Ivanova' } })
    const workersOf = async (id: string): Promise<readonly string[] | undefined> => threadActivity(await f.manager.view(), id)?.workers.map((one) => one.id)
    expect(await workersOf(thread)).toEqual([worker])
    expect(await workersOf('main')).toEqual([])
    await vi.waitFor(() => expect(f.sent.filter((one) => one.id === backing).length).toBeGreaterThanOrEqual(2))
    f.finish(backing, 'Started.')
    await settle()
    await f.manager.sendApp({ id: 'app:follow', text: 'Keep an eye on the login fix', session: main })
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === main && one.text.includes('Keep an eye'))).toBe(true))
    f.finish(main, f.command('follow-login', ['sessions', 'follow', '--id', worker]))
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === main && one.text.includes('Slack · Maria Ivanova already tracks this worker'))).toBe(true))
    expect(f.notes.all()[worker]?.managerThread).toBe(thread)
    f.finish(main, 'Slack tracks it.')
    await settle()
    await f.manager.send('Stop tracking the login fix', 'channel', 'slack:stop', [], () => true, [], [], thread)
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === backing && one.text.includes('Stop tracking'))).toBe(true))
    f.finish(backing, f.command('unfollow-login', ['sessions', 'unfollow', '--id', worker]))
    await vi.waitFor(() => expect(f.notes.all()[worker]?.managerUntracked).toBe(true))
    expect((await f.manager.view()).threads?.find((one) => one.id === thread)?.owns).toEqual([])
    expect((await f.sessions.allForManager([f.root])).find((one) => one.id === worker)?.managerThread).toBeUndefined()
    expect(await workersOf(thread)).toEqual([])
    expect(await workersOf('main')).toEqual([])
    await vi.waitFor(() => expect(f.sent.filter((one) => one.id === backing && one.text.includes('[GeckIt CLI result]')).length).toBeGreaterThanOrEqual(2))
    f.finish(backing, 'Stopped.')
    await settle()
    await f.manager.sendApp({ id: 'app:follow-again', text: 'Now keep an eye on it', session: main })
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === main && one.text.includes('Now keep an eye'))).toBe(true))
    f.finish(main, f.command('follow-login-again', ['sessions', 'follow', '--id', worker]))
    await vi.waitFor(() => expect(f.notes.all()[worker]?.managerThread).toBe('main'))
    expect(f.notes.all()[worker]?.managerUntracked).toBeUndefined()
    expect((await f.manager.view()).threads?.find((one) => one.id === 'main')?.owns).toEqual([worker])
    expect(await workersOf('main')).toEqual([worker])
    expect(await workersOf(thread)).toEqual([])
    expect((await f.sessions.allForManager([f.root])).find((one) => one.id === worker)?.managerThread).toEqual({ id: 'main', said: 'GeckIt' })
    await vi.waitFor(() => expect(f.sent.filter((one) => one.id === main && one.text.includes('[GeckIt CLI result]')).length).toBeGreaterThanOrEqual(2))
    f.finish(main, 'Tracking.')
    await settle()
    const before = { main: f.sent.filter((one) => one.id === main).length, thread: f.sent.filter((one) => one.id === backing).length }
    f.finish(worker, 'Fixed it.')
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === worker && one.message === '/goal Tests pass')).toBe(true))
    await settle()
    // The worker's goal keeps it going, so Manager hears of it once the goal is over and the worker stops.
    expect(f.sent.filter((one) => one.id === main).length).toBe(before.main)
    f.hear(worker, { items: [], gone: [], signals: [{ kind: 'goal', goal: undefined, status: 'complete' }] })
    f.finish(worker, 'Fixed and tested.')
    await vi.waitFor(() => expect(f.sent.filter((one) => one.id === main && one.text.includes('[Worker update')).length).toBeGreaterThan(0))
    await settle()
    expect(f.sent.filter((one) => one.id === main).length).toBeGreaterThan(before.main)
    expect(f.sent.filter((one) => one.id === backing).length).toBe(before.thread)
  })

  it('wakes Manager when a watch ends, not while it keeps running', async () => {
    const f = await fixture()
    const configured = await f.manager.configure({ enabled: true })
    const main = configured.session?.id ?? ''
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Watch CI' }, 'manager', 'watch-worker')
    f.hear(worker, { items: [], gone: [], signals: [{ kind: 'task', task: { id: 'watch', kind: 'monitor', what: 'CI', status: 'running', started: Date.now(), activity: 'tool', activityTool: 'Bash' } }] })
    f.finish(worker, 'Watching CI.')
    await settle()
    f.finish(main, 'Noted.')
    await settle()
    const updates = (): number => f.sent.filter((one) => one.id === main && one.text.includes('[Worker update')).length
    const before = updates()
    for (const tool of ['Read', 'Grep', 'Bash']) {
      f.hear(worker, { items: [], gone: [], signals: [{ kind: 'task', task: { id: 'watch', kind: 'monitor', what: 'CI', status: 'running', started: Date.now(), activity: 'tool', activityTool: tool } }] })
      await settle()
    }
    expect(updates()).toBe(before)
    f.hear(worker, { items: [], gone: [], signals: [{ kind: 'task', task: { id: 'watch', kind: 'monitor', what: 'CI', status: 'completed', started: Date.now(), ended: Date.now() } }] })
    await vi.waitFor(() => expect(updates()).toBe(before + 1))
  })

  it('wakes Manager when a watch ends, not while it keeps running', async () => {
    const f = await fixture()
    const configured = await f.manager.configure({ enabled: true })
    const main = configured.session?.id ?? ''
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Watch CI' }, 'manager', 'watch-worker')
    f.hear(worker, { items: [], gone: [], signals: [{ kind: 'task', task: { id: 'watch', kind: 'monitor', what: 'CI', status: 'running', started: Date.now(), activity: 'tool', activityTool: 'Bash' } }] })
    f.finish(worker, 'Watching CI.')
    await settle()
    f.finish(main, 'Noted.')
    await settle()
    const updates = (): number => f.sent.filter((one) => one.id === main && one.text.includes('[Worker update')).length
    const before = updates()
    for (const tool of ['Read', 'Grep', 'Bash']) {
      f.hear(worker, { items: [], gone: [], signals: [{ kind: 'task', task: { id: 'watch', kind: 'monitor', what: 'CI', status: 'running', started: Date.now(), activity: 'tool', activityTool: tool } }] })
      await settle()
    }
    expect(updates()).toBe(before)
    f.hear(worker, { items: [], gone: [], signals: [{ kind: 'task', task: { id: 'watch', kind: 'monitor', what: 'CI', status: 'completed', started: Date.now(), ended: Date.now() } }] })
    await vi.waitFor(() => expect(updates()).toBe(before + 1))
  })

  it('takes desktop messages into a channel thread and refuses them while its channel is off', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread(slack)
    const session = await f.manager.open(thread)
    await f.manager.sendApp({ id: 'app:slack', text: 'Use the staging server', session })
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === session && one.text.includes('Use the staging server'))).toBe(true))
    f.manager.close('channel:slack', 'Slack is off. Turn it on in Settings, Channels to reply in this thread.')
    expect((await f.manager.view()).threads?.find((one) => one.id === thread)?.closed).toBe('Slack is off. Turn it on in Settings, Channels to reply in this thread.')
    await expect(f.manager.sendApp({ id: 'app:slack-2', text: 'More', session })).rejects.toThrow('Slack is off')
    f.manager.close('channel:slack', undefined)
    expect((await f.manager.view()).threads?.find((one) => one.id === thread)?.closed).toBeUndefined()
  })

  it('remembers the language each thread was last written in, across a restart, and is not moved by worker events', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread(slack)
    await f.manager.send('[Via Slack, from Maria Ivanova]\nЧто ты делаешь?', 'channel', 'slack:ru', [], () => true, [], [], thread)
    expect((await f.manager.view()).threads?.find((one) => one.id === thread)?.language).toBe('ru')
    await f.manager.send('{"observedAt":1,"id":"w","title":"Fix the login redirect","state":"idle"}', 'event', 'event:1', [], () => true, [], [], thread)
    await f.manager.send('/status', 'channel', 'slack:cmd', [], () => true, [], [], thread)
    expect((await f.manager.view()).threads?.find((one) => one.id === thread)?.language).toBe('ru')
    expect((await f.reload().view()).threads?.find((one) => one.id === thread)?.language).toBe('ru')
    await f.manager.send('What are you doing?', 'channel', 'slack:en', [], () => true, [], [], thread)
    expect((await f.manager.view()).threads?.find((one) => one.id === thread)?.language).toBe('en')
  })

  it('keeps threads, their sessions and labels across a restart', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread(slack)
    const session = await f.manager.open(thread)
    f.manager.label(thread, { starter: '', ticket: 'GK-12' })
    const next = f.reload()
    const restored = (await next.view()).threads?.find((one) => one.id === thread)
    expect(restored).toMatchObject({ session, labels: { thread: '1730.1', ticket: 'GK-12' } })
    expect(restored?.labels['starter']).toBeUndefined()
  })
})

describe('Manager explicit computer targeting', () => {
  it('keeps source authorization, immutable target IDs and remote confirmation boundaries', async () => {
    const f = await fixture()
    let authorized = true
    const calls: { readonly host: string; readonly args: readonly string[]; readonly guard: () => boolean }[] = []
    const target = vi.fn<NonNullable<ManagerDeps['target']>>(async (host, args, guard) => { calls.push({ host, args, guard }); return 'target receipt' })
    const ops = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: () => f.settings(), owner: 'manager', managed: () => false, managerSession: () => 'source-manager', authorized: () => authorized, computers: () => [{ id: 'immutable', name: 'Build' }], target })
    expect(ops.confirmation(['settings', 'edit', '--patch', '{"theme":"dark"}', '--host', 'immutable'], 'automatic')).toContain('immutable')
    expect(ops.confirmation(['settings', 'show', '--host', 'Build'], 'approve')).toBeUndefined()
    expect(managerReadOnly(['--host', 'immutable', 'settings', 'show'])).toBe(true)
    await expect(ops.run(['settings', 'edit', '--patch', '{"theme":"dark"}', '--host', 'Build'], 'bad-name')).rejects.toThrow('immutable computer ID')
    await expect(ops.run(['settings', 'show', '--host', 'Build'], 'read')).resolves.toBe('target receipt')
    expect(calls[0]?.args).toEqual(['settings', 'show'])
    expect(calls[0]?.guard()).toBe(true)
    authorized = false
    expect(calls[0]?.guard()).toBe(false)
    await expect(ops.run(['providers', 'list', '--host', 'immutable'], 'revoked')).rejects.toThrow('no longer authorized')
    expect(target).toHaveBeenCalledTimes(1)
    expect(f.settings().theme).toBe(DEFAULT_SETTINGS.theme)
  })
  it('protects held runtimes even after a completed turn until they are explicitly released', async () => {
    const f = await fixture()
    const id = await f.sessions.send({ root: f.root, mode: 'manual', text: 'hello' })
    expect(f.sessions.providerInUse('claude')).toContain(id)
    f.finish(id, 'Done')
    expect(f.sessions.providerInUse('claude')).toContain(id)
    f.sessions.handOver(id)
    await vi.waitFor(() => expect(f.sessions.providerInUse('claude')).not.toContain(id))
  })
})

describe('Manager built-in channel attachments', () => {
  it('dispatches retained channel images to the real Manager send boundary and rejects another thread’s or Telegram’s opaque input IDs', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread({ channel: 'channel:slack', place: 'Slack', key: 'C1:100.000001' })
    await f.manager.open(thread)
    const attachments = new ChannelAttachments(f.directory)
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS1kAAAAASUVORK5CYII=', 'base64')
    const photo = attachments.put(png, 'input.png', 'text/plain', thread)
    const document = attachments.put(Buffer.from('Actual document task data'), 'input.txt', 'text/plain', thread)
    const dispatch = vi.spyOn(f.sessions, 'sendManager')
    await f.manager.send('Use these attachments', 'channel', 'channel-input', [], () => true, [document.id, photo.id], [], thread)
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalled())
    expect(dispatch.mock.calls[0]?.[0]).toMatchObject({ text: expect.stringContaining('Actual document task data'), images: [{ media: 'image/png', data: png.toString('base64') }] })
    const other = f.manager.thread({ channel: 'channel:discord', place: 'Discord', key: 'dm:other' })
    await expect(f.manager.send('Read another input', 'channel', 'wrong-channel-input', [], () => true, [photo.id], [], other)).rejects.toThrow('unavailable')
    const telegram = attachments.put(Buffer.from('Paired private input'), 'private.txt', 'text/plain')
    await expect(f.manager.send('Read Telegram input', 'channel', 'wrong-telegram-input', [], () => true, [telegram.id], [], thread)).rejects.toThrow('unavailable')
  })

  it('routes explicit channel delivery through authenticated Manager operations, retains native receipts and refuses cross-thread worker handoff/output, protected paths and SSH fallback', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread({ channel: 'channel:discord', place: 'Discord', key: 'dm:one' })
    const session = await f.manager.open(thread)
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Produce the requested artifact' }, 'manager', 'channel-artifact', thread)
    f.notes.set(worker, { ...f.notes.all()[worker], managerThread: thread })
    await writeFile(join(f.root, 'deliverable.txt'), 'Exact requested artifact')
    const cache = new ChannelAttachments(f.directory)
    const input = cache.put(Buffer.from('Incoming file'), 'input.txt', 'text/plain', thread)
    const sender = vi.fn<ChannelFileSender>(async (_bytes, _name, _media, _caption, _as, _origin, beforeSend) => { await beforeSend?.(); return { channel: 'channel:discord', destination: 'one', messageId: 'native-message', fileId: 'native-file' } })
    const product = vi.fn(async () => 'wrong configuration path')
    const operations = new ManagerOperations({ attachments: cache, channelFile: (selected) => { expect(selected).toBe(thread); return sender }, product, sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: (change) => { f.set(change); return f.settings() }, owner: 'manager', managed: (id) => f.manager.manages(id), managerSession: () => session, managerThread: () => thread })
    const args = ['channels', 'send-file', '--id', worker, '--path', 'deliverable.txt']
    expect(operations.confirmation(args, 'automatic')).toBeUndefined()
    const result = JSON.parse(await operations.run(args, 'channel-send')) as ChannelFileReceipt & { readonly sent: boolean; readonly path: string }
    expect(result).toMatchObject({ sent: true, channel: 'channel:discord', destination: 'one', messageId: 'native-message', fileId: 'native-file', path: join(await realpath(f.root), 'deliverable.txt') })
    expect(sender.mock.calls[0]?.[0]).toEqual(Buffer.from('Exact requested artifact'))
    expect(sender.mock.calls[0]?.[5]).toMatchObject({ session, workers: [worker], thread })
    expect(product).not.toHaveBeenCalled()
    const copied = JSON.parse(await operations.run(['attachments', 'send', '--attachment', input.id, '--id', worker, '--text', 'Use this input'], 'channel-copy')) as { readonly path: string }
    expect(await readFile(copied.path, 'utf8')).toBe('Incoming file')
    await expect(operations.run(['channels', 'send-file', '--id', worker, '--path', '../private.txt'], 'escape')).rejects.toThrow('outside')
    await expect(operations.run(['channels', 'send-file', '--id', worker, '--path', '.env'], 'secret')).rejects.toThrow('Credential')
    f.notes.set(worker, { ...f.notes.all()[worker], managerThread: 'channel:slack:other' })
    await expect(operations.run(args, 'wrong-output-thread')).rejects.toThrow('another Manager thread')
    await expect(operations.run(['attachments', 'send', '--attachment', input.id, '--id', worker, '--text', 'Wrong thread'], 'wrong-input-thread')).rejects.toThrow('different Manager threads')
    expect(sender).toHaveBeenCalledTimes(1)
  })
})


describe('team topic tools enforce ownership', () => {
  it('filters worker lists and refuses personal history, mutations, global controls and installation preferences', async () => {
    const f = await fixture()
    const employees = new Employees({ directory: f.directory, sync: async () => undefined, assignment: () => undefined, sources: async () => [], items: async () => [] })
    await employees.save({ name: 'Scotty', role: 'SEO', description: 'Private instructions', avatar: 'employee-01' })
    await employees.save({ name: 'Retired', role: 'SEO', description: '', avatar: 'employee-02' })
    const [employee, retired] = employees.list().employees
    if (employee === undefined || retired === undefined) throw new Error('Missing employee fixture')
    await employees.archive(retired.id, retired.revision)
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread({ channel: 'telegram', place: 'Telegram', key: 'team:-10081:42:example-generation', shared: true })
    const managerSession = await f.manager.open(thread)
    const own = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Team work' }, 'manager', 'team-worker')
    const foreign = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Personal work' }, 'manager', 'private-worker')
    f.notes.set(own, { ...f.notes.all()[own], managerThread: thread })
    const ops = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: (change) => ({ ...f.settings(), ...change }), owner: 'manager', managed: (id) => f.manager.manages(id), managerSession: () => managerSession, managerThread: () => thread, sharedThread: (one) => one === thread, authorized: () => true, employees })
    const listed = await ops.run(['sessions', 'list'], 'list-team')
    expect(listed).toContain(own)
    expect(listed).not.toContain(foreign)
    for (const command of ['show', 'stop', 'send', 'retry', 'delete', 'attach', 'follow', 'mark']) await expect(ops.run(['sessions', command, '--id', foreign], `foreign-${command}`)).rejects.toThrow()
    for (const args of [['manager', 'pause'], ['sessions', 'history'], ['settings', 'show'], ['settings', 'manager-edit'], ['employees', 'memory', employee.id], ['employees', 'show', employee.id], ['channels', 'list'], ['files', 'read', '--project', f.root, '--path', 'private.txt']]) await expect(ops.run(args, `denied-${args[0]}`)).rejects.toThrow('Team topics')
    const capabilities = await ops.run(['capabilities'], 'team-capabilities')
    expect(capabilities).toContain('employees list')
    expect(capabilities).toContain('sessions assign')
    expect(capabilities).toContain('sessions start')
    expect(JSON.parse(await ops.run(['employees', 'list'], 'team-employees'))).toEqual({ employees: [{ id: employee.id, name: 'Scotty', role: 'SEO' }] })
    await expect(ops.run(['sessions', 'assign', '--id', foreign, '--employee', employee.id], 'assign-foreign')).rejects.toThrow('another Manager thread')
    await expect(ops.run(['sessions', 'assign', '--id', own, '--employee', retired.id], 'assign-archived')).rejects.toThrow('archived')
    const turns = f.sent.length
    expect(JSON.parse(await ops.run(['sessions', 'assign', '--id', own, '--employee', employee.id], 'assign-own'))).toEqual({ id: own, employeeId: employee.id })
    expect(f.notes.all()[own]).toMatchObject({ managerThread: thread, employeeId: employee.id })
    expect(f.sessions.employeeAssignment(foreign)).toBeUndefined()
    expect(f.sent).toHaveLength(turns)
    await expect(ops.run(['sessions', 'stop', '--id', own], 'stop-team')).resolves.toContain('stopRequested')
    await expect(ops.run(['employees', 'create', '--name', 'Employee'], 'denied-team-edit')).rejects.toThrow('Team topics')
    await expect(ops.run(['employees', 'shortcut', 'add', 'none', '--cron', '0 9 * * *'], 'denied-team-schedule')).rejects.toThrow('Team topics')
  })
})


it('restores the team queue only after its channel generation is verified', async () => {
  const f = await fixture()
  await f.manager.configure({ enabled: true })
  const thread = f.manager.thread({ channel: 'telegram', place: 'Telegram', key: 'team:-10081:42:restore-generation', shared: true })
  await f.manager.pause()
  await f.manager.send('Retained team task', 'channel', 'retained-team-task', [], () => true, [], [], thread)
  let allowed = false
  const again = f.reload({ threadAllowed: (selected) => selected !== thread || allowed })
  await again.resume()
  expect(f.sent.some((one) => one.text.includes('Retained team task'))).toBe(false)
  again.channelReady(thread)
  expect(f.sent.some((one) => one.text.includes('Retained team task'))).toBe(false)
  allowed = true
  again.channelReady(thread)
  await vi.waitFor(() => expect(f.sent.filter((one) => one.text.includes('Retained team task'))).toHaveLength(1))
  again.channelReady(thread)
  expect(f.sent.filter((one) => one.text.includes('Retained team task'))).toHaveLength(1)
})

it('team regression: approved team operation retains request provenance', async () => {
  const f = await fixture()
  await f.manager.configure({ enabled: true, delegation: 'approve' })
  const thread = f.manager.thread({ channel: 'telegram', place: 'Telegram', key: 'team:-10081:42:review-generation', shared: true })
  const source = { id: 'review-input', bot: 1, chatId: -10081, topicId: 42, generation: 'review-generation', actor: 81, messageId: 2 }
  const session = await f.manager.send('Delegate team work', 'channel', source.id, [], () => true, [], [], thread, source)
  await teamSettle()
  f.finish(session, f.command('review-start', ['sessions', 'start', '--project', f.root, '--text', 'Team task', '--goal', 'Verified']))
  await teamSettle()
  await vi.waitFor(async () => expect((await f.manager.view()).decisions.some((one) => one.thread === thread)).toBe(true))
  const decision = (await f.manager.view()).decisions.find((one) => one.thread === thread)
  if (decision === undefined) throw new Error('Missing decision')
  await f.manager.answer(decision.id, 'allow')
  const worker = Object.values(f.notes.all()).find((one) => one.managerOperation !== undefined && one.managerOperation === f.cli[0]?.context.operation)
  expect(worker?.managerThread).toBe(thread)
  expect(worker?.managerRequestSource).toEqual(source)
})

it('team regression: completed response remains durable before Telegram delivery', async () => {
  const f = await fixture()
  await f.manager.configure({ enabled: true })
  const thread = f.manager.thread({ channel: 'telegram', place: 'Telegram', key: 'team:-10081:42:review-generation', shared: true })
  const source = { id: 'review-input', bot: 1, chatId: -10081, topicId: 42, generation: 'review-generation', actor: 81, messageId: 2 }
  const session = await f.manager.send('Calculate answer', 'channel', source.id, [], () => true, [], [], thread, source)
  await teamSettle()
  let delivered = false
  f.manager.onResponse(() => { delivered = true })
  f.finish(session, 'unique-result-not-delivered-to-Telegram-123')
  await teamSettle()
  expect(delivered).toBe(true)
  const stored = await readFile(join(f.directory, 'manager.json'), 'utf8')
  expect(JSON.parse(stored).inbox.find((one: { id: string }) => one.id === source.id).completed).toBe(true)
  expect(stored).toContain('unique-result-not-delivered-to-Telegram-123')
})

async function teamSettle(): Promise<void> { for (let index = 0; index < 30; index++) await new Promise<void>((done) => setImmediate(done)) }


it.each(['before-send', 'during-send'] as const)('team durable reply recovers %s without duplicating uncertain delivery', async (crash) => {
  const f = await fixture()
  await f.manager.configure({ enabled: true })
  const thread = f.manager.thread({ channel: 'telegram', place: 'Telegram', key: 'team:-10081:42:delivery-generation', shared: true })
  const source = { id: 'delivery-input', bot: 1, chatId: -10081, topicId: 42, generation: 'delivery-generation', actor: 82, messageId: 7 }
  const session = await f.manager.send('Keep my answer', 'channel', source.id, [], () => true, [], [], thread, source)
  await teamSettle()
  f.finish(session, 'Durable result')
  await vi.waitFor(() => expect(f.manager.channelReplies(thread)).toHaveLength(1))
  if (crash === 'during-send') await f.manager.deliverChannelReplies(thread, async (_text, _origin, beforeSend) => { beforeSend(); f.manager.dispose() })
  const again = f.reload()
  const deliver = vi.fn(async (_text: string, _origin: ManagerReplyOrigin, beforeSend: () => void) => { beforeSend() })
  await again.deliverChannelReplies(thread, deliver)
  if (crash === 'before-send') {
    expect(deliver).toHaveBeenCalledTimes(1)
    expect(deliver.mock.calls[0]?.slice(0, 2)).toEqual(['Durable result', expect.objectContaining({ thread, request: source })])
    expect(again.channelReplies(thread)).toEqual([])
    await again.deliverChannelReplies(thread, deliver)
    expect(deliver).toHaveBeenCalledTimes(1)
  } else {
    expect(deliver).not.toHaveBeenCalled()
    expect(again.channelReplies(thread)[0]?.state).toBe('uncertain')
  }
})

it('team regression: new replies arriving during delivery are drained', async () => {
  const f = await fixture()
  await f.manager.configure({ enabled: true })
  const thread = f.manager.thread({ channel: 'telegram', place: 'Telegram', key: 'team:-10081:42:independent', shared: true })
  const session = await f.manager.send('First', 'channel', 'independent-first', [], () => true, [], [], thread)
  await teamSettle()
  f.finish(session, 'First result')
  await vi.waitFor(() => expect(f.manager.channelReplies(thread)).toHaveLength(1))
  let release: (() => void) | undefined
  const delivered: string[] = []
  const sending = f.manager.deliverChannelReplies(thread, async (text, _origin, beforeSend) => {
    beforeSend(); delivered.push(text)
    if (text === 'First result') await new Promise<void>((done) => { release = done })
  })
  await vi.waitFor(() => expect(release).toBeDefined())
  await f.manager.send('Second', 'channel', 'independent-second', [], () => true, [], [], thread)
  await vi.waitFor(() => expect(f.sent.some((one) => one.text.includes('Second'))).toBe(true))
  f.finish(session, 'Second result')
  await vi.waitFor(() => expect(f.manager.channelReplies(thread)).toHaveLength(2))
  release?.(); await sending
  expect(delivered).toEqual(['First result', 'Second result'])
  expect(f.manager.channelReplies(thread)).toEqual([])
})

it('team regression: worker is scoped before a crash after native creation', async () => {
  const f = await fixture()
  await f.manager.configure({ enabled: true })
  const thread = f.manager.thread({ channel: 'telegram', place: 'Telegram', key: 'team:-10081:42:independent', shared: true })
  const source = { id: 'independent-start', bot: 1, chatId: -10081, topicId: 42, generation: 'independent', actor: 82, messageId: 7 }
  const session = await f.manager.send('Start worker', 'channel', source.id, [], () => true, [], [], thread, source)
  await teamSettle()
  const original = f.sessions.startManaged.bind(f.sessions)
  vi.spyOn(f.sessions, 'startManaged').mockImplementation(async (...args) => { await original(...args); throw new Error('Crash after native start') })
  f.finish(session, f.command('independent-worker-start', ['sessions', 'start', '--project', f.root, '--text', 'Team worker', '--goal', 'Verified']))
  await vi.waitFor(() => expect(f.cli).toHaveLength(1))
  const executionId = f.cli[0]?.context.operation
  const worker = await vi.waitFor(() => {
    const note = Object.values(f.notes.all()).find((one) => one.managerOperation !== undefined && one.managerOperation === executionId)
    expect(note).toBeDefined()
    return note
  })
  expect(worker?.managerThread).toBe(thread)
  expect(worker?.managerRequestSource).toEqual(source)
})


it('team regression: uncertain first reply does not strand a distinct queued reply', async () => {
  const f = await fixture()
  await f.manager.configure({ enabled: true })
  const thread = f.manager.thread({ channel: 'telegram', place: 'Telegram', key: 'team:-10081:42:independent', shared: true })
  const session = await f.manager.send('First', 'channel', 'independent-first', [], () => true, [], [], thread)
  await teamSettle()
  f.finish(session, 'First result')
  await vi.waitFor(() => expect(f.manager.channelReplies(thread)).toHaveLength(1))
  let release: (() => void) | undefined
  const delivered: string[] = []
  const sending = f.manager.deliverChannelReplies(thread, async (text, _origin, beforeSend) => {
    beforeSend(); delivered.push(text)
    if (text === 'First result') { await new Promise<void>((done) => { release = done }); throw new Error('Network outcome unknown') }
  })
  await vi.waitFor(() => expect(release).toBeDefined())
  await f.manager.send('Second', 'channel', 'independent-second', [], () => true, [], [], thread)
  await vi.waitFor(() => expect(f.sent.some((one) => one.text.includes('Second'))).toBe(true))
  f.finish(session, 'Second result')
  await vi.waitFor(() => expect(f.manager.channelReplies(thread)).toHaveLength(2))
  release?.(); await sending
  expect(delivered).toEqual(['First result', 'Second result'])
  expect(f.manager.channelReplies(thread).map((one) => one.state)).toEqual(['uncertain'])
})

it('team regression: replaced backing session does not block later replies', async () => {
  const f = await fixture()
  await f.manager.configure({ enabled: true })
  const thread = f.manager.thread({ channel: 'telegram', place: 'Telegram', key: 'team:-10081:42:independent', shared: true })
  const session = await f.manager.send('First', 'channel', 'independent-first', [], () => true, [], [], thread)
  await teamSettle(); f.finish(session, 'First result')
  await vi.waitFor(() => expect(f.manager.channelReplies(thread)).toHaveLength(1))
  await f.manager.restart(thread)
  const next = (await f.manager.view()).threads?.find((one) => one.id === thread)?.session ?? ''
  expect(next).not.toBe(session)
  await teamSettle(); f.finish(next, 'New session result')
  await vi.waitFor(() => expect(f.manager.channelReplies(thread)).toHaveLength(2))
  const delivered: string[] = []
  await f.manager.deliverChannelReplies(thread, async (text, _origin, beforeSend) => { beforeSend(); delivered.push(text) })
  expect(delivered).toContain('New session result')
})

describe('scheduled run Manager contexts', () => {
  it('starts two parallel tasks for one employee from one Slack request past the old task cap', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'geckit-digest-employees-'))
    cleanups.push(() => rm(directory, { recursive: true, force: true }))
    const employees = new Employees({ directory, sync: async () => undefined, assignment: () => undefined, sources: async () => [], items: async () => [] })
    const [employee] = (await employees.save({ name: 'Scotty', role: 'SEO', description: '', avatar: 'employee-01' })).employees
    if (employee === undefined) throw new Error('Missing employee fixture')
    const f = await fixture(0, { validateEmployee: (id) => { employees.active(id) } }, undefined, undefined, employees)
    for (let index = 0; index < 2048; index += 1) {
      const id = `past-task-${index}`
      f.notes.set(id, { managerRequestSource: { id, bot: 1, chatId: -10081, topicId: 42, generation: 'example', actor: 82, messageId: index + 1 } })
    }
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread({ channel: 'channel:slack', key: 'shortcut-run:seo', place: 'SEO digest' }, true)
    const manager = await f.manager.runShortcut({ id: 'seo', name: 'SEO digest', root: f.root, prompt: 'Report SEO runs' }, 'shortcut:seo:digest', thread)
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === manager && one.text.includes('Report SEO runs'))).toBe(true))
    f.finish(manager, 'SEO digest ready')
    await vi.waitFor(() => expect(f.manager.shortcutSettled(thread)).toBe(true))
    f.manager.bindShortcutThread(thread, { channel: 'channel:slack', key: 'seo:123', place: 'SEO digest' })
    await f.manager.send('Ask Scotty to correct the partner price and update the backlog in separate PRs', 'channel', 'seo-follow-up', [], () => true, [], [], thread)
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === manager && one.text.includes('Ask Scotty'))).toBe(true))
    const price = f.command('start-scotty-price', ['sessions', 'start', '--project', f.root, '--text', 'Correct the partner price', '--goal', 'Open a PR', '--employee', employee.id])
    const backlog = f.command('start-scotty-backlog', ['sessions', 'start', '--project', f.root, '--text', 'Update the backlog', '--goal', 'Open a PR', '--employee', employee.id])
    f.finish(manager, `${price}\n\n${backlog}`)
    await vi.waitFor(async () => {
      const view = await f.manager.view()
      const workers = view.workers.filter((one) => one.employeeId === employee.id)
      expect(workers).toHaveLength(2)
      expect(workers.map((one) => one.state)).toEqual(['working', 'working'])
      expect(view.threads?.find((one) => one.id === thread)?.owns).toEqual(expect.arrayContaining(workers.map((one) => one.id)))
      expect(view.threads?.find((one) => one.id === 'main')?.owns).toEqual([])
      expect(f.sent.filter((one) => workers.some((worker) => worker.id === one.id)).map((one) => one.text)).toEqual(expect.arrayContaining(['Correct the partner price', 'Update the backlog']))
    })
  })

  it('waits beyond a Manager acknowledgement for its owned worker, then binds the same context for continuation', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const thread = f.manager.thread({ channel: 'channel:discord', key: 'shortcut-run:admitted', place: 'Run' }, true)
    const manager = await f.manager.runShortcut({ id: 'scheduled', name: 'Run', root: f.root, prompt: 'Inspect original context' }, 'shortcut:scheduled:admitted', thread)
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === manager && one.text.includes('Inspect original context'))).toBe(true))
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'auto', text: 'Original work' }, 'manager', 'scheduled-worker', thread)
    f.notes.set(worker, { ...f.notes.all()[worker], managerThread: thread })
    f.finish(manager, 'Work acknowledged, worker is running')
    await vi.waitFor(() => expect(f.manager.delivery('shortcut:scheduled:admitted')).toBe('answered'))
    expect(f.manager.shortcutSettled(thread)).toBe(false)
    f.finish(worker, 'Original worker completed')
    await vi.waitFor(() => expect(f.sent.filter((one) => one.id === manager).length).toBeGreaterThan(1))
    f.finish(manager, 'Final coordinated result')
    await vi.waitFor(() => expect(f.manager.shortcutSettled(thread)).toBe(true))
    expect(f.manager.bindShortcutThread(thread, { channel: 'channel:discord', key: 'native-111', place: 'Discord', shared: true })).toBe(thread)
    expect(f.manager.thread({ channel: 'channel:discord', key: 'native-111', place: 'Discord', shared: true })).toBe(thread)
    expect((await f.manager.view()).threads?.find((one) => one.id === thread)?.session).toBe(manager)
    await f.manager.send('Clarify that original result', 'channel', 'discord:reply-111', [], () => true, [], [], thread)
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === manager && one.text.includes('Clarify that original result'))).toBe(true))
    expect(f.notes.all()[worker]?.managerThread).toBe(thread)
    expect(f.notes.all()[worker]?.managerOwner).toBe('manager')
    const another = f.manager.thread({ channel: 'channel:discord', key: 'shortcut-run:another', place: 'Run' }, true)
    expect(() => f.manager.bindShortcutThread(another, { channel: 'channel:discord', key: 'native-111', place: 'Discord' })).toThrow('another task')
  })

  it('attaches an original ordinary worker without changing its identity and refuses stealing another tracking thread', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const worker = await f.sessions.send({ root: f.root, mode: 'auto', text: 'Original direct prompt' })
    const thread = f.manager.thread({ channel: 'channel:discord', key: 'shortcut-run:direct', place: 'Direct' }, true)
    await f.manager.attachShortcutWorker(thread, worker)
    expect(f.notes.all()[worker]).toMatchObject({ managerOwner: 'manager', managerThread: thread })
    expect((await f.sessions.list([f.root])).find((one) => one.id === worker)).toMatchObject({ id: worker, root: f.root })
    expect(f.made.some((one) => one.id === worker)).toBe(true)
    const another = f.manager.thread({ channel: 'channel:discord', key: 'shortcut-run:other', place: 'Other' }, true)
    await expect(f.manager.attachShortcutWorker(another, worker)).rejects.toThrow('already tracks')
    expect(f.notes.all()[worker]?.managerThread).toBe(thread)
  })
})

it('publishes through the durable run only after real Manager and owned work settle, then continues on its original session', async () => {
  const f = await fixture()
  await f.manager.configure({ enabled: true })
  let view = await f.manager.view()
  const stop = f.manager.on((next) => { view = next })
  const receipts: { readonly run: string; readonly thread: string; readonly text: string }[] = []
  const runs = new ShortcutRuns({ directory: f.directory, manager: f.manager, items: (id) => f.sessions.items(id), conversations: () => [...view.workers, ...(view.threads ?? []).flatMap((one) => one.conversation === undefined ? [] : [one.conversation])], publish: async (destination, input) => {
    const native = `native-${receipts.length + 1}`
    const thread = input.bind({ key: native, ...(input.title === undefined ? {} : { title: input.title }) })
    receipts.push({ run: input.runId, thread, text: input.text })
    return { destination: destination.destination, thread: native }
  } })
  cleanups.push(async () => { runs.dispose(); stop() })
  const source = await runs.start({ id: 'scheduled', name: 'Run', root: f.root, prompt: 'Original scheduled prompt', mode: 'auto', target: 'manager', on: false, since: 1, destination: { channel: 'channel:discord', destination: 'general-id' } }, async () => { throw new Error('Manager dispatch must be scoped') })
  const thread = runs.all()[0]?.managerThread ?? ''
  await vi.waitFor(() => expect(f.sent.some((one) => one.id === source && one.text.includes('Original scheduled prompt'))).toBe(true))
  const worker = await f.sessions.startManaged({ root: f.root, mode: 'auto', text: 'Original delegated work' }, 'manager', 'durable-worker', thread)
  f.notes.set(worker, { ...f.notes.all()[worker], managerThread: thread })
  f.finish(source, 'Acknowledged; working')
  await vi.waitFor(() => expect(f.manager.delivery(`shortcut:scheduled:${runs.all()[0]?.id ?? ''}`)).toBe('answered'))
  expect(receipts).toHaveLength(0)
  f.finish(worker, 'Delegated complete')
  await vi.waitFor(() => expect(f.sent.filter((one) => one.id === source).length).toBeGreaterThan(1))
  f.finish(source, 'Completed scheduled result')
  await vi.waitFor(() => expect(runs.all()[0]?.delivery).toBe('sent'))
  expect(receipts).toEqual([{ run: runs.all()[0]?.id, thread, text: '[v1] Completed scheduled result' }])
  expect(f.manager.thread({ channel: 'channel:discord', key: 'native-1', place: 'Discord' })).toBe(thread)
  expect(f.manager.shared(thread)).toBe(false)
  const answers: string[] = []
  const unanswer = f.manager.onResponse((text, origin) => { if (origin.thread === thread) answers.push(text) })
  await f.manager.send('Clarify the original scheduled prompt', 'channel', 'native-reply-1', [], () => true, [], [], thread)
  await vi.waitFor(() => expect(f.sent.some((one) => one.id === source && one.text.includes('Clarify the original scheduled prompt'))).toBe(true))
  f.finish(source, f.command('continue-original-worker', ['sessions', 'send', '--id', worker, '--text', 'Continue original worker from its saved context']))
  await vi.waitFor(() => expect(f.sent.some((one) => one.id === worker && one.text.includes('Continue original worker from its saved context'))).toBe(true))
  await vi.waitFor(async () => expect((await f.manager.view()).activity.some((one) => one.id === 'continue-original-worker' && one.state === 'done')).toBe(true))
  f.finish(source, 'Continuation answer from original context')
  await vi.waitFor(() => expect(answers).toContain('Continuation answer from original context'))
  const foreignThread = f.manager.thread({ channel: 'channel:discord', key: 'shortcut-run:foreign', place: 'Other run' }, true)
  const foreign = await f.sessions.startManaged({ root: f.root, mode: 'auto', text: 'Other run context' }, 'manager', 'foreign-worker', foreignThread)
  f.notes.set(foreign, { ...f.notes.all()[foreign], managerThread: foreignThread })
  await f.manager.send('Try another run worker', 'channel', 'cross-run-request', [], () => true, [], [], thread)
  await vi.waitFor(() => expect(f.sent.some((one) => one.id === source && one.text.includes('Try another run worker'))).toBe(true))
  f.finish(source, f.command('cross-run-reply', ['sessions', 'send', '--id', foreign, '--text', 'Reached from a person reply']))
  await vi.waitFor(async () => expect((await f.manager.view()).activity.some((one) => one.id === 'cross-run-reply' && one.state === 'done' && one.result?.includes('"action":"send"') === true)).toBe(true))
  unanswer()
  expect(f.notes.all()[worker]?.managerThread).toBe(thread)
  expect(receipts).toHaveLength(1)
})

it('does not settle a scheduled context while an observed goal, queue, approval or background task remains', async () => {
  const f = await fixture()
  await f.manager.configure({ enabled: true })
  const thread = f.manager.thread({ channel: 'channel:discord', key: 'shortcut-run:gates', place: 'Gates' }, true)
  const session = await f.manager.runShortcut({ id: 'gates', root: f.root, name: 'Gates', prompt: 'Inspect' }, 'shortcut:gates:1', thread)
  await vi.waitFor(() => expect(f.sent.some((one) => one.id === session)).toBe(true))
  const worker = await f.sessions.startManaged({ root: f.root, mode: 'auto', text: 'Work' }, 'manager', 'gate-worker', thread)
  f.notes.set(worker, { ...f.notes.all()[worker], managerThread: thread })
  f.finish(session, 'Acknowledged')
  await vi.waitFor(() => expect(f.manager.delivery('shortcut:gates:1')).toBe('answered'))
  f.finish(worker, 'Worker done')
  await vi.waitFor(() => expect(f.sent.filter((one) => one.id === session).length).toBeGreaterThan(1))
  f.finish(session, 'Final result')
  await vi.waitFor(() => expect(f.manager.shortcutSettled(thread)).toBe(true))
  const all = await f.sessions.list([f.root])
  const update = (change: Partial<typeof all[number]>): void => f.manager.observeSessions(all.map((one) => one.id === worker ? { ...one, ...change } : one))
  update({ goal: { condition: 'Still unfinished', checks: 1 } })
  expect(f.manager.shortcutSettled(thread)).toBe(false)
  update({ tasks: [{ id: 'watch', kind: 'monitor', what: 'Work still active', status: 'running', started: Date.now() }] })
  expect(f.manager.shortcutSettled(thread)).toBe(false)
  update({ queued: [{ id: 'queued', text: 'Follow-up still queued', images: 0 }] })
  expect(f.manager.shortcutSettled(thread)).toBe(false)
  update({ state: 'asks' })
  expect(f.manager.shortcutSettled(thread)).toBe(false)
})

it('limits an unattended scheduled run to its own workers but gives a person replying in its thread full access', async () => {
  const f = await fixture()
  await f.manager.configure({ enabled: true })
  const thread = f.manager.thread({ channel: 'channel:slack', key: 'shortcut-run:access', place: 'Access' }, true)
  const session = await f.manager.runShortcut({ id: 'access', root: f.root, name: 'Access', prompt: 'Inspect' }, 'shortcut:access:1', thread)
  await vi.waitFor(() => expect(f.sent.some((one) => one.id === session)).toBe(true))
  f.finish(session, f.command('run-config', ['checklists', 'list']))
  await vi.waitFor(async () => expect((await f.manager.view()).activity.some((one) => one.id === 'run-config' && one.state === 'failed' && one.result?.includes('Team topics'))).toBe(true))
  f.finish(session, 'Done')
  await vi.waitFor(() => expect(f.manager.shortcutSettled(thread)).toBe(true))
  f.manager.bindShortcutThread(thread, { channel: 'channel:slack', key: 'access:1', place: 'Access' })
  await f.manager.send('Show the checklists', 'channel', 'access-reply', [], () => true, [], [], thread)
  await vi.waitFor(() => expect(f.sent.some((one) => one.id === session && one.text.includes('Show the checklists'))).toBe(true))
  f.finish(session, f.command('reply-config', ['checklists', 'list']))
  await vi.waitFor(async () => expect((await f.manager.view()).activity.some((one) => one.id === 'reply-config' && one.state === 'done')).toBe(true))
})

describe('Manager and a running task checklist', () => {
  it('replaces an obsolete review step while retaining the pause and person approval', async () => {
    const f = await fixture()
    const checklist = { items: [{ id: 'r', title: 'Request review', check: 'none' as const }, { id: 'a', title: 'Approve', check: 'person' as const }] }
    const id = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Review', checklist }, 'manager', 'review')
    f.hear(id, { items: [], gone: [], signals: [{ kind: 'goal', goal: { condition: 'Request review', checks: 5, reason: 'No review' }, status: 'active' }] })
    const ops = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: () => f.settings(), owner: 'manager', managed: () => true, managerSession: () => 'manager' })
    const edit = ['sessions', 'checklist', '--id', id, '--items']
    await expect(ops.run([...edit, '["Verify merge"]'], 'remove')).rejects.toThrow('person approvals')
    const result = await ops.run([...edit, JSON.stringify(['Verify merge', { title: 'Approve', check: 'person' }])], 'replace')
    expect(result).toContain('still paused')
    expect(f.notes.all()[id]?.goalSafeguard?.pause).toContain('checklist changed')
    expect(f.notes.all()[id]?.checklist?.items[1]?.id).toBe('a')
  })

  it('sees progress and edits the task copy, keeping what passed, without approving for the person', async () => {
    const f = await fixture()
    const managerId = (await f.manager.configure({ enabled: true })).session?.id
    if (managerId === undefined) throw new Error('Missing Manager fixture')
    const checklist = { items: [{ id: 'a', title: 'Design approved', check: 'person' as const, state: 'approval' as const }, { id: 'b', title: 'Tests pass', check: 'none' as const }] }
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Worker', checklist }, 'manager', 'managed')
    const operations = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: (change) => { f.set(change); return f.settings() }, owner: 'manager', managed: () => true, managerSession: () => managerId })
    const listed = JSON.parse(await operations.run(['sessions', 'list'], 'list')) as { id: string; checklist?: object }[]
    expect(listed.find((one) => one.id === worker)?.checklist).toEqual({ passed: 0, all: 2, done: false, current: 'Design approved', waitsForPerson: true })
    const saved = JSON.parse(await operations.run(['sessions', 'checklist', '--id', worker, '--items', JSON.stringify([{ title: 'Design approved', check: 'person' }, 'Docs updated', 'Tests pass'])], 'edit')) as { checklist: { items: { title: string; state: string }[] } }
    expect(saved.checklist.items.map((one) => [one.title, one.state])).toEqual([['Design approved', 'approval'], ['Docs updated', 'open'], ['Tests pass', 'open']])
    expect((await f.sessions.list([f.root])).find((one) => one.id === worker)?.checklist?.items.map((one) => one.title)).toEqual(['Design approved', 'Docs updated', 'Tests pass'])
    expect(managerReadOnly(['sessions', 'checklist', '--id', worker, '--items', '[]'])).toBe(false)
  })
  it('asks the person to approve a checklist item and moves the worker on once they do', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const checklist = { items: [{ id: 'a', title: 'Design approved', check: 'person' as const, state: 'approval' as const }, { id: 'b', title: 'Tests pass', check: 'none' as const }] }
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Worker', checklist }, 'manager', 'managed')
    await f.sessions.list([f.root])
    const id = `checklist:${worker}:a`
    await vi.waitFor(async () => expect((await f.manager.view()).decisions.find((one) => one.id === id)).toMatchObject({ session: worker, choices: [{ label: 'Approve', value: 'approve' }] }))
    await expect(f.manager.answer(id, 'later')).rejects.toThrow()
    expect((await f.manager.answer(id, 'approve')).answer).toBe('Answer sent.')
    expect((await f.sessions.list([f.root])).find((one) => one.id === worker)?.checklist?.items[0]?.state).toBe('passed')
    expect((await f.manager.view()).decisions.some((one) => one.id === id)).toBe(false)
    expect((await f.manager.answer(id, 'approve')).answer).toMatch(/no longer pending/)
  })
  it('gives a Claude worker started with --goal the goal itself', async () => {
    const f = await fixture()
    const managerId = (await f.manager.configure({ enabled: true })).session?.id
    if (managerId === undefined) throw new Error('Missing Manager fixture')
    const operations = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: f.settings, saveSettings: (change) => { f.set(change); return f.settings() }, owner: 'manager', managed: () => true, managerSession: () => managerId })
    const started = JSON.parse(await operations.run(['sessions', 'start', '--project', f.root, '--text', 'Fix the bug', '--goal', 'Tests pass'], 'start')) as { id: string; goal: string }
    expect(started.goal).toBe('Tests pass')
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === started.id)).toBe(true))
    f.finish(started.id, 'Started')
    await vi.waitFor(() => expect(f.sent.filter((one) => one.id === started.id).map((one) => one.text)).toContain('/goal Tests pass'))
  })
})

describe('Manager token economy', () => {
  const settle = async (): Promise<void> => { for (let turn = 0; turn < 8; turn++) await new Promise<void>((resolve) => setImmediate(resolve)) }
  const updates = (f: Awaited<ReturnType<typeof fixture>>, main: string): readonly string[] => f.sent.filter((one) => one.id === main && one.text.includes('[Worker update')).map((one) => one.text)
  const running = (id: string, status: 'running' | 'completed', command = 'while true; do python3 find.py; sleep 20; done') => ({ kind: 'task' as const, task: { id, kind: 'local_bash', what: '', command, status, started: 1, ...(status === 'completed' ? { ended: 2 } : {}) } })

  it('does not wake Manager when a working worker finishes a background command, and labels commands when it ends', async () => {
    const f = await fixture()
    const main = (await f.manager.configure({ enabled: true })).session?.id ?? ''
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Find leads' }, 'manager', 'leads')
    await settle()
    const before = updates(f, main).length
    for (const status of ['running', 'completed'] as const) { f.hear(worker, { items: [], gone: [], signals: [running('poll', status)] }); await settle() }
    expect(updates(f, main)).toHaveLength(before)
    f.finish(worker, 'Found 35 companies.')
    await vi.waitFor(() => expect(updates(f, main)).toHaveLength(before + 1))
    const last = updates(f, main).at(-1) ?? ''
    expect(last).toContain('"label":"while true; do python3 find.py; sleep 20; done"')
    expect(last).not.toContain('"command"')
  })

  it('answers updates that arrive while it works in one turn', async () => {
    const f = await fixture()
    const main = (await f.manager.configure({ enabled: true })).session?.id ?? ''
    const workers = [await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'One' }, 'manager', 'one'), await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Two' }, 'manager', 'two'), await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Three' }, 'manager', 'three')]
    await settle()
    await f.manager.sendApp({ id: 'app:busy', text: 'Plan the week', session: main })
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === main && one.text.includes('Plan the week'))).toBe(true))
    const before = updates(f, main).length
    for (const worker of workers) { f.finish(worker, 'Done.'); await settle() }
    expect(updates(f, main)).toHaveLength(before)
    f.finish(main, 'Planned.')
    await vi.waitFor(() => expect(updates(f, main)).toHaveLength(before + 1))
    await settle()
    expect(updates(f, main)).toHaveLength(before + 1)
    for (const worker of workers) expect(updates(f, main).at(-1)).toContain(worker)
  })

  it('compacts its conversation at the threshold, holds messages meanwhile and restores its record after', async () => {
    const f = await fixture()
    const main = (await f.manager.configure({ enabled: true })).session?.id ?? ''
    await f.manager.sendApp({ id: 'app:first', text: 'First request', session: main })
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === main && one.text.includes('First request'))).toBe(true))
    f.hear(main, { items: [{ kind: 'theirs', id: 'answer:first', text: 'Done.' }], gone: [], signals: [{ kind: 'spend', used: 300_000 }, { kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(f.sent.filter((one) => one.id === main && one.message === '/compact')).toHaveLength(1))
    expect((await f.manager.view()).hold).toBe('compacting')
    await f.manager.sendApp({ id: 'app:second', text: 'Second request', session: main })
    await settle()
    expect(f.sent.some((one) => one.id === main && one.text.includes('Second request'))).toBe(false)
    f.hear(main, { items: [{ kind: 'theirs', id: 'answer:compact', text: 'Compacted.' }], gone: [], signals: [{ kind: 'spend', used: 20_000 }, { kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === main && one.text.includes('Second request'))).toBe(true))
    const second = f.sent.find((one) => one.id === main && one.text.includes('Second request'))?.text ?? ''
    expect(second).toContain('[Conversation compacted.')
    expect(f.sent.filter((one) => one.id === main && one.message === '/compact')).toHaveLength(1)
  })

  it('does not compact when the setting is off, and refuses an invalid threshold', async () => {
    const f = await fixture()
    const main = (await f.manager.configure({ enabled: true })).session?.id ?? ''
    await expect(f.manager.configure({ compactAt: 1000 })).rejects.toThrow('Choose 0 (off)')
    expect((await f.manager.configure({ compactAt: 0 })).config.compactAt).toBe(0)
    await f.manager.sendApp({ id: 'app:off', text: 'Request', session: main })
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === main && one.text.includes('Request'))).toBe(true))
    f.hear(main, { items: [{ kind: 'theirs', id: 'answer:off', text: 'Done.' }], gone: [], signals: [{ kind: 'spend', used: 900_000 }, { kind: 'ended', how: 'done' }] })
    await settle()
    expect(f.sent.some((one) => one.message === '/compact')).toBe(false)
  })

  it('does not try again after a failed compaction until another turn ends', async () => {
    const f = await fixture()
    const main = (await f.manager.configure({ enabled: true })).session?.id ?? ''
    await f.manager.sendApp({ id: 'app:fail', text: 'Request', session: main })
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === main && one.text.includes('Request'))).toBe(true))
    f.hear(main, { items: [{ kind: 'theirs', id: 'answer:fail', text: 'Done.' }], gone: [], signals: [{ kind: 'spend', used: 300_000 }, { kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(f.sent.filter((one) => one.message === '/compact')).toHaveLength(1))
    f.hear(main, { items: [], gone: [], signals: [{ kind: 'ended', how: 'failed', text: 'Compaction failed.' }] })
    await settle()
    f.manager.observeSessions(await f.sessions.allForManager([f.root]))
    await settle()
    expect(f.sent.filter((one) => one.message === '/compact')).toHaveLength(1)
    const view = await f.manager.view()
    expect(view.error).toBeUndefined()
    expect(view.hold).toBeUndefined()
  })

  it('compacts a thread when asked, whatever its size, refuses while it answers and reports a failure', async () => {
    const f = await fixture()
    const main = (await f.manager.configure({ enabled: true })).session?.id ?? ''
    await f.manager.sendApp({ id: 'app:manual', text: 'Request', session: main })
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === main && one.text.includes('Request'))).toBe(true))
    await expect(f.manager.compact()).rejects.toThrow('Manager can compact once it has finished.')
    f.hear(main, { items: [{ kind: 'theirs', id: 'answer:manual', text: 'Done.' }], gone: [], signals: [{ kind: 'spend', used: 30_000 }, { kind: 'ended', how: 'done' }] })
    await settle()
    expect(f.sent.some((one) => one.message === '/compact')).toBe(false)
    const asked = f.manager.compact()
    await vi.waitFor(() => expect(f.sent.filter((one) => one.id === main && one.message === '/compact')).toHaveLength(1))
    await expect(f.manager.compact()).rejects.toThrow('Compacting...')
    f.hear(main, { items: [{ kind: 'theirs', id: 'answer:compacted', text: 'Compacted.' }], gone: [], signals: [{ kind: 'spend', used: 8_000 }, { kind: 'ended', how: 'done' }] })
    expect((await asked).hold).toBeUndefined()
    const again = f.manager.compact()
    await vi.waitFor(() => expect(f.sent.filter((one) => one.id === main && one.message === '/compact')).toHaveLength(2))
    f.hear(main, { items: [], gone: [], signals: [{ kind: 'ended', how: 'failed', text: 'Compaction failed.' }] })
    await expect(again).rejects.toThrow("Could not compact. Manager's conversation is unchanged.")
    expect((await f.manager.view()).error).toBeUndefined()
  })

  it('waits after a usage limit resets when only worker updates are queued, and goes on with the next message', async () => {
    const f = await fixture()
    const main = (await f.manager.configure({ enabled: true })).session?.id ?? ''
    const worker = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Search' }, 'manager', 'search')
    await f.manager.sendApp({ id: 'app:limit', text: 'Start the search', session: main })
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === main && one.text.includes('Start the search'))).toBe(true))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const resetsAt = Date.now() + 60 * 60_000
    f.hear(main, { items: [], gone: [], signals: [{ kind: 'ended', how: 'limit', resetsAt }] })
    await settle()
    f.finish(worker, 'Found them.')
    await settle()
    const sentBefore = f.sent.filter((one) => one.id === main).length
    await vi.advanceTimersByTimeAsync(resetsAt - Date.now() + 20_000)
    await settle()
    expect(f.sent.filter((one) => one.id === main)).toHaveLength(sentBefore)
    const view = await f.manager.view()
    expect(view.hold).toBe('limit-reset')
    expect(view.error).toBeUndefined()
    await f.manager.sendApp({ id: 'app:after', text: 'How is it going?', session: main })
    await vi.waitFor(() => expect(f.sent.some((one) => one.id === main && one.text.includes('How is it going?'))).toBe(true))
    expect(f.sent.find((one) => one.id === main && one.text.includes('How is it going?'))?.text).toContain('usage limit reset')
  })
})

describe('Manager sees and sets task tags', () => {
  it('tags a worker, lists tag names, filters by a tag and shows them', async () => {
    const f = await fixture()
    await f.manager.configure({ enabled: true })
    const managerSession = await f.manager.open()
    const tagged = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Tagged work' }, 'manager', 'tagged-worker')
    const plain = await f.sessions.startManaged({ root: f.root, mode: 'manual', text: 'Plain work' }, 'manager', 'plain-worker')
    let settings = f.settings()
    const ops = new ManagerOperations({ sessions: f.sessions, notes: f.notes, settings: () => settings, saveSettings: (change) => (settings = { ...settings, ...change }), owner: 'manager', managed: (id) => f.manager.manages(id), managerSession: () => managerSession, authorized: () => true })
    expect(JSON.parse(await ops.run(['sessions', 'tag', '--id', tagged, '--add', 'Release'], 'tag-add'))).toEqual({ id: tagged, tags: ['Release'] })
    const rows = JSON.parse(await ops.run(['sessions', 'list'], 'tag-list')) as { id: string; tags: string[] }[]
    expect(rows.find((one) => one.id === tagged)?.tags).toEqual(['Release'])
    expect(rows.find((one) => one.id === plain)?.tags).toEqual([])
    const filtered = JSON.parse(await ops.run(['sessions', 'list', '--tag', 'release'], 'tag-filter')) as { id: string }[]
    expect(filtered.map((one) => one.id)).toEqual([tagged])
    await expect(ops.run(['sessions', 'list', '--tag', 'Nope'], 'tag-unknown')).rejects.toThrow('No tag named "Nope".')
    expect(JSON.parse(await ops.run(['sessions', 'show', '--id', tagged], 'tag-show'))).toMatchObject({ id: tagged, tags: ['Release'] })
    expect(JSON.parse(await ops.run(['sessions', 'tag', '--id', tagged, '--remove', 'release'], 'tag-remove'))).toEqual({ id: tagged, tags: [] })
    expect(await ops.run(['capabilities'], 'tag-capabilities')).toContain('sessions list [--managed] [--tag <tag name>]')
  })
})
