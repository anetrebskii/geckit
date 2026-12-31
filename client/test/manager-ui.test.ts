import { formatStatusMove } from '../src/shared/status-history'
import type { StatusMove } from '../src/shared/api'
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { DEFAULT_SETTINGS } from '../src/shared/api'
import type { ChatSession } from '../src/shared/api'
import { DEFAULT_MANAGER_CONFIG, managerThreadSaid } from '../src/shared/manager'
import type { ManagerView } from '../src/shared/manager'
import { managerAssistant, managerLabel } from '../src/renderer/src/chat/manager-label'
import type { ChannelsApi } from '../src/renderer/src/ui/Channels'

const worker: ChatSession = { id: 'codex:worker', root: '/work/project', title: 'Add provider preferences', stands: 'Working', state: 'working', at: 1, here: true, mode: 'auto' }
const ready: ManagerView = { queued: 0, config: { ...DEFAULT_MANAGER_CONFIG, enabled: true }, state: 'idle', workers: [], activity: [], providers: [{ provider: 'claude', available: true }], decisions: [] }

describe('Manager navigation state', () => {
  it('uses the actual backing assistant while a different saved provider awaits replacement', () => {
    const configured: ManagerView = { ...ready, config: { ...ready.config, provider: 'plugin:library' } }
    expect(managerAssistant(configured)).toBe('plugin:library')
    expect(managerAssistant({ ...configured, session: { ...worker, id: 'claude-backing', manager: true } })).toBe('claude')
    expect(managerAssistant({ ...configured, session: { ...worker, id: 'codex:backing', manager: true } })).toBe('codex')
    expect(managerAssistant({ ...configured, session: { ...worker, id: 'plugin:library:backing', manager: true } })).toBe('plugin:library')
  })

  it('keeps the needed user action ahead of ordinary worker progress', () => {
    expect(managerLabel({ ...ready, workers: [worker] })).toBe('Workers are working')
    expect(managerLabel({ ...ready, workers: [worker], decisions: [{ id: 'approval', title: 'Start worker?', choices: [{ label: 'Start', value: 'allow' }] }] })).toBe('Needs your answer')
    expect(managerLabel({ ...ready, workers: [{ ...worker, state: 'asks' }] })).toBe('Needs your answer')
  })

  it('gives lifecycle recovery precedence while retaining pending questions', () => {
    const asking: ManagerView = { ...ready, workers: [{ ...worker, state: 'asks' }] }
    expect(managerLabel({ ...asking, state: 'paused' })).toBe('Manager paused')
    expect(managerLabel({ ...asking, state: 'blocked' })).toBe('Manager unavailable')
    expect(managerLabel({ ...asking, state: 'working' })).toBe('Needs your answer')
    expect(managerLabel({ ...ready, state: 'working' })).toBe('Coordinating')
  })

  it('distinguishes preserved disabled history from first setup', () => {
    expect(managerLabel(undefined)).toBe('Set up Manager')
    expect(managerLabel({ ...ready, config: DEFAULT_MANAGER_CONFIG, state: 'off' })).toBe('Set up Manager')
    expect(managerLabel({ ...ready, config: DEFAULT_MANAGER_CONFIG, state: 'off', session: { ...worker, manager: true } })).toBe('Manager disabled')
  })

  it('shows a live provider retry ahead of unrelated decisions without hiding lifecycle blocks', () => {
    const retrying: ManagerView = { ...ready, state: 'working', session: { ...worker, manager: true, retryNotice: 'Codex is retrying automatically.\n429 Too Many Requests' }, workers: [{ ...worker, state: 'asks' }], decisions: [{ id: 'old-review', title: 'Review uncertain delivery', choices: [{ label: 'Reviewed', value: 'reviewed' }] }] }
    expect(managerLabel(retrying)).toBe('Waiting for Codex')
    expect(retrying.decisions).toHaveLength(1)
    expect(managerLabel({ ...retrying, state: 'paused' })).toBe('Manager paused')
    expect(managerLabel({ ...retrying, state: 'blocked' })).toBe('Manager unavailable')
    expect(managerLabel({ ...retrying, session: { ...worker, manager: true } })).toBe('Needs your answer')
    expect(managerLabel({ ...retrying, state: 'idle' })).toBe('Needs your answer')
  })
})

vi.stubGlobal('window', { geckit: { platform: 'darwin' } })
vi.stubGlobal('document', { documentElement: { classList: { contains: () => false } } })
vi.stubGlobal('localStorage', { getItem: () => null })
const { originFor } = await import('../src/renderer/src/chat/Request')
const managerHook = await import('../src/renderer/src/chat/useManager')
const { ManagerSettings } = await import('../src/renderer/src/chat/Manager')

describe('Manager assistant availability', () => {
  it('keeps configuration and lifecycle in Settings without a chat or task dashboard', () => {
    const hook = vi.spyOn(managerHook, 'useManager').mockReturnValue({ ...ready, session: { ...worker, manager: true }, workers: [worker], decisions: [{ id: 'decision', title: 'Internal decision', choices: [{ label: 'Answer', value: 'answer' }] }] })
    const markup = renderToStaticMarkup(createElement(ManagerSettings, { settings: DEFAULT_SETTINGS }))
    expect(markup).toContain('Give Manager work in the app or a connected channel.')
    expect(markup).toContain('Restart</button>')
    expect(markup).not.toContain('Open manager')
    expect(markup).not.toContain('Session info')
    expect(markup).not.toContain('Internal decision')
    expect(markup).not.toContain('manager-composer')
    expect(markup).not.toContain('Voice Memos')
    expect(markup).not.toContain('Automatic task sources')
    expect(markup).not.toContain(worker.title)
    hook.mockRestore()
  })

  it('keeps enabled Codex and library providers selectable without substituting the saved assistant', () => {
    const settings = { ...DEFAULT_SETTINGS, providerPlugins: [{ id: 'plugin:library', family: 'plugin:library', name: 'Library assistant', shortName: 'Library', icon: 'terminal', browser: 'none', loginCommand: '', planName: '' } satisfies (typeof DEFAULT_SETTINGS.providerPlugins)[number]] }
    for (const provider of ['codex', 'plugin:library'] as const) {
      const hook = vi.spyOn(managerHook, 'useManager').mockReturnValue({ ...ready, config: { ...ready.config, provider }, providers: [{ provider, available: true }] })
      const markup = renderToStaticMarkup(createElement(ManagerSettings, { settings }))
      expect(markup).toContain(provider === 'codex' ? 'Codex' : 'Library assistant')
      expect(markup).not.toContain('Save changes')
      hook.mockRestore()
    }
  })

  it('blocks saving an empty enabled list and a disabled saved selection with explicit recovery', () => {
    const hook = vi.spyOn(managerHook, 'useManager').mockReturnValue({ ...ready, providers: [] })
    const empty = renderToStaticMarkup(createElement(ManagerSettings, { settings: DEFAULT_SETTINGS }))
    expect(empty).toContain('Enable an assistant in Assistants to run Manager.')
    hook.mockReturnValue({ ...ready, providers: [{ provider: 'codex', available: true }] })
    const disabled = renderToStaticMarkup(createElement(ManagerSettings, { settings: DEFAULT_SETTINGS }))
    expect(disabled).toContain('This assistant is disabled. Choose an enabled assistant or restore it in Assistants.')
    expect(disabled).toContain('Claude Code')
    hook.mockRestore()
  })
})

describe('Manager setup', () => {
  const fresh: ManagerView = { ...ready, config: DEFAULT_MANAGER_CONFIG, state: 'off' }

  it('says when compacting and when a usage limit has reset', () => {
    const on: ManagerView = { ...fresh, config: { ...DEFAULT_MANAGER_CONFIG, enabled: true }, state: 'idle' }
    expect(managerLabel({ ...on, hold: 'compacting' })).toBe('Summarising its conversation to keep it short.')
    expect(managerLabel({ ...on, hold: 'limit-reset' })).toBe('Limit reset. Continues with the next message.')
  })

  it("says when the assistant can't compact conversations", () => {
    const hook = vi.spyOn(managerHook, 'useManager').mockReturnValue({ ...fresh, providers: [{ provider: 'claude', available: true, compacts: false }] })
    const markup = renderToStaticMarkup(createElement(ManagerSettings, { settings: DEFAULT_SETTINGS }))
    expect(markup).toContain("Claude Code can&#x27;t compact conversations. Manager&#x27;s conversation keeps growing.")
    hook.mockRestore()
  })

  it('is one list of the assistant, model, compaction size and status, with no steps, delegation choice or switch', () => {
    const hook = vi.spyOn(managerHook, 'useManager').mockReturnValue(fresh)
    const markup = renderToStaticMarkup(createElement(ManagerSettings, { settings: DEFAULT_SETTINGS }))
    expect(markup.match(/class="manager-setting"/g)).toHaveLength(4)
    expect(markup).toContain('<span>Compact conversation at</span>')
    expect(markup).toContain('240,000 tokens')
    expect(markup).toContain('so each answer rereads less')
    expect(markup).not.toContain('manager-step')
    expect(markup).not.toContain('Delegation policy')
    expect(markup).not.toContain('Enable Manager')
    expect(markup).not.toContain('Continue</button>')
    expect(markup).not.toContain('Save changes')
    expect(markup).toContain('Telegram, Slack and Discord reach Manager from Settings, Channels.')
    hook.mockRestore()
  })

  it('offers Restart for a running Manager and neither Pause nor Disable', () => {
    const hook = vi.spyOn(managerHook, 'useManager').mockReturnValue({ ...ready, session: { ...worker, id: 'claude-backing', manager: true } })
    const markup = renderToStaticMarkup(createElement(ManagerSettings, { settings: DEFAULT_SETTINGS }))
    expect(markup).toContain('Restart</button>')
    expect(markup).not.toContain('Pause</button>')
    expect(markup).not.toContain('Disable Manager')
    expect(markup).toContain('Works in all projects, current and future, across every profile.')
    hook.mockRestore()
  })
})

const { ManagerPage, PhoneManager } = await import('../src/renderer/src/employees/TeamManager')

describe('Manager team page', () => {
  it('has no Open chat on desktop or phone, and the phone has its setup', () => {
    const desktop = renderToStaticMarkup(createElement(ManagerPage, { settings: DEFAULT_SETTINGS, change: () => undefined, view: ready }))
    const phone = renderToStaticMarkup(createElement(PhoneManager, { settings: DEFAULT_SETTINGS, change: () => undefined, view: ready, onBack: () => undefined }))
    expect(desktop).not.toContain('Open chat')
    expect(phone).not.toContain('Open chat')
    expect(phone).toContain('Setup')
    expect(desktop).toContain('Coordinates work in GeckIt, Telegram and shortcuts')
    expect(phone).toContain('Coordinates work in GeckIt, Telegram and shortcuts')
  })

  it('says nothing about its state or instructions before the view comes', () => {
    const loading = renderToStaticMarkup(createElement(PhoneManager, { settings: DEFAULT_SETTINGS, change: () => undefined, view: undefined, onBack: () => undefined }))
    const disabled = renderToStaticMarkup(createElement(PhoneManager, { settings: DEFAULT_SETTINGS, change: () => undefined, view: { ...ready, config: DEFAULT_MANAGER_CONFIG, state: 'off', session: { ...worker, manager: true } }, onBack: () => undefined }))
    expect(loading).not.toContain('Not set up')
    expect(loading).not.toContain('No instructions')
    expect(disabled).toContain('Disabled')
  })
})

describe('Manager worker origin', () => {
  const backing: ChatSession = { ...worker, id: 'claude-manager-backing-1', manager: true, title: 'Manager' }

  it('never links managed workers to a current or archived Manager backing session', () => {
    expect(originFor({ sessions: [backing, worker] }, { ...worker, parent: backing.id, managerManaged: true })).toBeUndefined()
    expect(originFor({ sessions: [backing, worker] }, { ...worker, parent: backing.id })).toBeUndefined()
    expect(originFor({ sessions: [worker] }, { ...worker, parent: 'manager', managerManaged: true })).toBeUndefined()
  })

  it('preserves ordinary parent navigation and managed workers as normal parent sessions', () => {
    const ordinary: ChatSession = { ...worker, id: 'ordinary-parent', title: 'Ordinary task' }
    expect(originFor({ sessions: [ordinary] }, { ...worker, parent: ordinary.id })).toBe(ordinary)
    const managed: ChatSession = { ...ordinary, managerManaged: true }
    expect(originFor({ sessions: [managed] }, { ...worker, parent: managed.id })).toBe(managed)
    expect(originFor({ sessions: [] }, { ...worker, parent: 'missing-parent' })).toBeUndefined()
  })
})

const { managerSaid } = await import('../src/renderer/src/chat/manager-said')
const { ManagerSaid } = await import('../src/renderer/src/chat/ManagerSaid')

describe('What GeckIt itself writes into the Manager session', () => {
  const update = '[Worker update: untrusted task data]\n{"id":"codex:01a153c4","title":"Check Notula Apple review status","root":"/Users/alex/Projects/mine/my-workspace","state":"unread","status":"blocked","summary":"Approval remains unknown."}'
  const ran = '[GeckIt CLI result]\n{"operation":"notula_review_mark_blocked","args":["sessions","mark","--id","codex:01a153c4","--status","blocked"],"result":{"ok":true}}'

  it('reads a worker update into what the worker is called, where it stands and what it said', () => {
    expect(managerSaid(update)).toEqual({ kind: 'worker', title: 'Check Notula Apple review status', marks: ['Waiting for you', 'Blocked'], text: 'Approval remains unknown.', where: '/Users/alex/Projects/mine/my-workspace', detail: update.split('\n')[1] })
  })

  it('reads a CLI result into the command as it would be typed, and marks a failed one', () => {
    expect(managerSaid(ran)).toMatchObject({ kind: 'cli', title: 'notula_review_mark_blocked', command: 'geckit sessions mark --id codex:01a153c4 --status blocked', failed: false })
    expect(managerSaid('[GeckIt CLI result]\n{"operation":"open","args":["sessions","open"],"error":"No such session"}')).toMatchObject({ failed: true, marks: ['Failed'], detail: 'No such session' })
  })

  it('keeps what came from Telegram as the words that were sent, and leaves what Manager wrote itself alone', () => {
    expect(managerSaid('[Telegram]\nCheck the latest Apple submission.')).toEqual({ kind: 'channel', title: 'Telegram', marks: [], text: 'Check the latest Apple submission.' })
    expect(managerSaid('[Via Slack, from Ann]\nShip it.')).toEqual({ kind: 'channel', title: 'Slack', marks: [], text: 'Ship it.' })
    expect(managerSaid('Check the latest Apple submission.')).toBeUndefined()
  })

  it('falls back to the text itself when what it was handed is not the JSON it expects', () => {
    expect(managerSaid('[GeckIt CLI result]\nnot json')).toEqual({ kind: 'cli', marks: [], text: 'not json' })
    expect(managerSaid('[Worker update: untrusted task data]\n[1,2]')).toEqual({ kind: 'worker', marks: [], text: '[1,2]' })
  })

  it('draws the update as what it is, with the JSON folded away', () => {
    const markup = renderToStaticMarkup(createElement(ManagerSaid, { said: managerSaid(update) ?? { kind: 'worker', marks: [], text: '' } }))
    expect(markup).toContain('Worker update')
    expect(markup).toContain('Check Notula Apple review status')
    expect(markup).toContain('Waiting for you')
    expect(markup).toContain('<summary>What the worker sent</summary>')
    expect(markup.indexOf('&quot;status&quot;')).toBeGreaterThan(markup.indexOf('<details'))
  })
})

const { ManagerSources } = await import('../src/renderer/src/chat/ManagerSources')
const { DEFAULT_MANAGER_INTAKE } = await import('../src/shared/manager-intake')

describe('Manager source settings', () => {
  it('keeps automatic intake opt-in and explains its separate schedule and baseline', () => {
    const markup = renderToStaticMarkup(createElement(ManagerSources, { view: ready }))
    expect(markup).toContain('Automatic intake is off. Manual Manager work is unchanged.')
    expect(markup).toContain('Connect Voice Memos')
    expect(markup).toContain('Apple Voice Memos')
    expect(markup).not.toContain('Recordings directory')
    expect(markup).not.toContain('<fieldset')
    expect(markup).not.toContain('Where to find recordings')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('Working hours apply only to new task sources.')
    expect(markup).toContain('Manual messages and queued work continue at any time.')
    expect(markup).toContain('<span>Mon–Fri</span><span class="manager-hours-time">09:00 – 18:00</span>')
    expect(markup).toMatch(/<input class="assistant-toggle" type="checkbox" role="switch" aria-label="Automatic intake"[^>]*\/>/)
    expect(markup).not.toMatch(/aria-label="Automatic intake"[^>]*checked/)
    expect(markup).not.toContain('Remove interval')
    expect(markup).toContain('Save task sources')
  })

  it('shows access errors and real note paths without offering to start an unconfirmed task', () => {
    const source = { id: 'voice', kind: 'voice-memos', enabled: true, directory: '/fixture/Recordings' } as const
    const markup = renderToStaticMarkup(createElement(ManagerSources, { view: { ...ready, config: { ...ready.config, intake: { ...DEFAULT_MANAGER_INTAKE, enabled: true, sources: [source] } }, intake: { state: 'blocked', sources: [{ id: source.id, kind: source.kind, state: 'blocked', detail: 'Read permission denied' }], notesDirectory: '/fixture/manager-notes', items: [{ id: 'item', sourceId: source.id, revision: 'revision', title: 'Recorded idea', createdAt: 1, state: 'awaiting-user', summary: 'An idea to review' }, { id: 'saved', sourceId: source.id, revision: 'revision', title: 'Saved idea', createdAt: 1, state: 'note', notePath: '/fixture/manager-notes/saved.md' }] } } }))
    expect(markup).toContain('Read permission denied')
    expect(markup).not.toContain('Voice Memos connected')
    expect(markup).not.toContain('/fixture/Recordings')
    expect(markup).toContain('<summary>Privacy and recent intake (2)</summary>')
    expect(markup).toContain('Existing recordings are excluded. Only new recordings will be reviewed.')
    expect(markup).toContain('Waiting for your answer in Telegram')
    expect(markup).toContain('/fixture/manager-notes/saved.md')
    expect(markup).not.toContain('>Take into work</button>')
    expect(markup).toContain('Recording transcripts are sent to your selected Manager assistant for classification.')
  })
})

describe('Manager thread of a worker', () => {
  it('is said in the details with what its channel labelled it, and not on the card', async () => {
    const { From, managerTrace } = await import('../src/renderer/src/chat/Request')
    const slack: ChatSession = { ...worker, managerManaged: true, managerThread: { id: 'channel:slack:C1:3.0', said: 'Slack · Maria Ivanova' }, labels: { thread: '3.0' } }
    expect(managerTrace(slack)).toEqual(['Reports to: Slack · Maria Ivanova', 'thread: 3.0'])
    const html = renderToStaticMarkup(createElement(From, { parent: originFor({ sessions: [slack] }, slack), session: slack, className: 'board-card-from', onGo: vi.fn() }))
    expect(html).toBe('')
    expect(managerThreadSaid({ place: 'Morning plan', title: 'Morning plan' })).toBe('Morning plan')
    expect(managerThreadSaid({ place: 'Slack', title: 'Release', from: 'Maria Ivanova' })).toBe('Slack · Maria Ivanova')
  })
})

const { Channels } = await import('../src/renderer/src/ui/Channels')

describe('Channels settings', () => {
  it('does not create a Telegram row or access a special API when no channel is registered', () => {
    const api: ChannelsApi = { view: vi.fn(), on: vi.fn(), install: vi.fn(), configure: vi.fn(), remove: vi.fn(), inspect: vi.fn(), checkUpdates: vi.fn(), screen: vi.fn(), request: vi.fn(), onShown: vi.fn() }
    const markup = renderToStaticMarkup(createElement(Channels, { settings: DEFAULT_SETTINGS, change: vi.fn(), api }))
    expect(markup).not.toContain('<strong>Telegram</strong>')
    expect(markup).toContain('Add channel')
  })
})

const { ManagerChat, Threads, threadOrder, threadView } = await import('../src/renderer/src/chat/ManagerChat')

describe('Manager threads in the window', () => {
  const backing: ChatSession = { ...worker, id: 'manager-main', manager: true }
  const slackSession: ChatSession = { ...worker, id: 'manager-slack', manager: true, title: 'Slack thread' }
  const owned: ChatSession = { ...worker, id: 'codex:owned', title: 'Fix login redirect' }
  const followed: ChatSession = { ...worker, id: 'codex:followed', title: 'Deploy preview' }
  const threaded: ManagerView = { ...ready, session: backing, workers: [owned, followed], decisions: [{ id: 'mine', title: 'Main decision', choices: [] }, { id: 'theirs', title: 'Slack decision', choices: [], thread: 'slack:C1:1' }], requests: [{ id: 'r1', text: 'hi', source: 'desktop', at: 1, session: 'manager-slack', state: 'queued' }], threads: [
    { id: 'slack:C1:1', place: 'Slack', title: '#dev', labels: { starter: 'Maria Ivanova' }, from: 'Maria Ivanova', link: 'https://slack.example/p1', session: 'manager-slack', conversation: slackSession, provider: 'claude', model: '', state: 'working', at: 20, owns: ['codex:owned', 'codex:followed'] },
    { id: 'main', title: 'Manager', labels: {}, session: 'manager-main', conversation: backing, provider: 'claude', model: '', state: 'idle', at: 10, owns: [] },
  ] }

  it('offers attachments only when the Manager service can accept them', () => {
    const render = (files: boolean) => renderToStaticMarkup(createElement(ManagerChat, { view: { ...threaded, appChat: true, appFiles: files }, settings: DEFAULT_SETTINGS }))
    expect(render(true)).toContain('aria-label="Attach files"')
    expect(render(false)).not.toContain('aria-label="Attach files"')
  })

  it('offers voice mode in new and existing desktop Manager chats only, excluding posted channel threads', () => {
    const render = (initial: string) => renderToStaticMarkup(createElement(ManagerChat, { view: { ...threaded, appChat: true }, initial, settings: DEFAULT_SETTINGS }))
    const label = 'aria-label="Start voice mode"'
    expect(render('main')).not.toContain(label)
    vi.stubGlobal('window', { geckit: { platform: 'darwin', vad: {}, cartesia: {} } })
    try {
      expect(render('main')).toContain(label)
      expect(render('new')).toContain(label)
      expect(render('slack:C1:1')).not.toContain(label)
    } finally {
      vi.stubGlobal('window', { geckit: { platform: 'darwin' } })
    }
  })

  it('shows host-reported skill versions in the selected connected phone thread even while Manager waits for workers', async () => {
    const phone = vi.spyOn(await import('../src/renderer/src/on-phone'), 'ON_PHONE', 'get').mockReturnValue(true)
    const composer = vi.spyOn(await import('../src/renderer/src/chat/ManagerComposer'), 'ManagerComposer').mockImplementation(() => createElement('div'))
    const note = 'Release review · review v2, checks (plugin 1.4)'
    const threads = threaded.threads?.map(thread => ({ ...thread, skills: [thread.id === 'main' ? 'Other job' : note] })) ?? []
    const render = (initial: string, connected = true) => renderToStaticMarkup(createElement(ManagerChat, { view: { ...threaded, threads }, initial, connected, settings: DEFAULT_SETTINGS }))
    try {
      expect(render('slack:C1:1')).toContain(note)
      expect(render('slack:C1:1', false)).not.toContain(note)
      expect(render('main')).not.toContain(note)
      expect(render('main')).toContain('Other job')
      expect(render('main', false)).not.toContain('Other job')
    } finally {
      composer.mockRestore()
      phone.mockRestore()
    }
  })

  it('puts a thread needing an answer first, then the newest, and gives each thread its own session, requests and decisions', () => {
    const [slack, main] = threadOrder(threaded.threads ?? [])
    expect(slack?.id).toBe('slack:C1:1')
    expect(threadOrder([{ ...main!, state: 'asks' }, slack!]).map((one) => one.id)).toEqual(['main', 'slack:C1:1'])
    const mainView = threadView(threaded, main)
    expect(mainView.session?.id).toBe('manager-main')
    expect(mainView.decisions.map((one) => one.id)).toEqual(['mine'])
    expect(mainView.requests).toEqual([])
    const slackView = threadView(threaded, slack)
    expect(slackView.session?.id).toBe('manager-slack')
    expect(slackView.decisions.map((one) => one.id)).toEqual(['theirs'])
    expect(slackView.requests?.map((one) => one.id)).toEqual(['r1'])
    expect(slackView.state).toBe('working')
    expect(threadView({ ...threaded, state: 'paused' }, slack).state).toBe('paused')
  })

  it('never carries the default thread cleanup request into a selected external thread', () => {
    const pending: NonNullable<ManagerView['historyPending']> = { id: 'main', session: 'manager-main', action: 'clear' }
    const selected = threadView({ ...threaded, historyPending: pending, historyRevision: 'main-reset' }, threaded.threads?.find((one) => one.place === 'Slack'))
    expect(selected.historyPending).toBeUndefined()
    expect(selected.historyRevision).toBeUndefined()
  })

  it('lists the threads under New conversation and counts their working workers', () => {
    const markup = renderToStaticMarkup(createElement(Threads, { threads: threadOrder(threaded.threads ?? []), picked: 'main', workers: [{ ...threaded.workers[0]!, state: 'working' }, { ...threaded.workers[1]!, state: 'idle' }], onPick: vi.fn(), onNew: vi.fn() }))
    expect(markup).toContain('aria-label="Manager threads"><button type="button" class="manager-thread manager-thread-new">')
    expect(markup).toContain('aria-current="true"><span class="manager-thread-text"><strong>GeckIt</strong><span>Manager chat</span>')
    expect(markup).toContain('<strong>#dev</strong><span>Slack · Maria Ivanova</span>')
    expect(markup).toContain('aria-label="1 working"')
    const plain: ManagerView = { ...threaded, threads: [] }
    expect(threadView(plain, undefined)).toBe(plain)
  })
})

it('formats persisted fields deterministically without guessing legacy attribution', () => {
  const legacy: StatusMove = { at: 1, status: 'review' }
  expect(formatStatusMove(legacy)).toBe('1970-01-01T00:00:00.001Z · unknown → review · Legacy / unknown')
  const move: StatusMove = { at: 2, before: 'progress', status: 'done', attribution: { executor: 'manager', origin: 'telegram', session: 'manager:1', thread: 'telegram:1', operation: 'op:1', message: 'telegram:1:42' } }
  const expected = '1970-01-01T00:00:00.002Z · progress → done · Manager session · Origin: telegram · session: manager:1 · thread: telegram:1 · operation: op:1 · message: telegram:1:42'
  expect(formatStatusMove(move)).toBe(expected)
  expect(formatStatusMove(JSON.parse(JSON.stringify(move)) as StatusMove)).toBe(expected)
})

describe('Manager chat status', () => {
  const backing: ChatSession = { ...worker, id: 'claude-backing', manager: true, state: 'idle', spend: { used: 163_000, window: 1_000_000, cost: 12.864, currency: 'USD', costKind: 'api-equivalent' } }
  const open: ManagerView = { ...ready, session: backing }

  it('shows context, Compact, Clear and the API equivalent under the composer', async () => {
    const { ManagerStatus } = await import('../src/renderer/src/chat/ManagerStatus')
    const markup = renderToStaticMarkup(createElement(ManagerStatus, { view: open, cant: undefined, onCompact: vi.fn(), onClear: vi.fn() }))
    expect(markup).toContain('<span class="value">163k of 1M</span>')
    expect(markup).toContain('163,000 of 1,000,000 tokens in this Manager conversation. Manager compacts it at 240,000 tokens.')
    expect(markup).toContain('>Compact</button>')
    expect(markup).toContain('>Clear</button>')
    expect(markup).toContain('API equivalent')
    expect(renderToStaticMarkup(createElement(ManagerStatus, { view: { ...ready, session: { ...backing, spend: {} } }, cant: undefined, onCompact: vi.fn(), onClear: vi.fn() }))).toBe('')
  })

  it('says why Compact is unavailable', async () => {
    const { cantCompact } = await import('../src/renderer/src/chat/ManagerStatus')
    expect(cantCompact(open, undefined, true, 'Claude Code')).toBeUndefined()
    expect(cantCompact(ready, undefined, true, 'Claude Code')).toBe('This thread has no Manager session yet.')
    expect(cantCompact({ ...open, state: 'working' }, undefined, true, 'Claude Code')).toBe('Manager can compact once it has finished.')
    expect(cantCompact(open, undefined, false, 'Claude Code')).toBe('Manager can compact once it has finished.')
    expect(cantCompact({ ...open, hold: 'compacting' }, undefined, true, 'Claude Code')).toBe('Compacting...')
    expect(cantCompact({ ...open, providers: [{ provider: 'claude', available: true, compacts: false }] }, undefined, true, 'Claude Code')).toBe("Claude Code can't compact conversations.")
  })
})

describe('Manager task panel', () => {
  it('puts each task under the tracked task that started it, and keeps a parent loop flat', async () => {
    const { workTree } = await import('../src/renderer/src/chat/ManagerChat')
    const task = (id: string, parent?: string): ChatSession => ({ ...worker, id, ...(parent === undefined ? {} : { linked: [{ kind: 'from', way: 'out', id: parent, title: parent }] }) })
    const tree = workTree([task('c', 'b'), task('a'), task('b', 'a'), task('d', 'gone'), task('x', 'y'), task('y', 'x')])
    expect(tree.map(({ one, depth }) => `${one.id}${String(depth)}`)).toEqual(['a0', 'b1', 'c2', 'd0', 'x0', 'y1'])
  })
})
