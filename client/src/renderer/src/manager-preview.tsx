import { createRoot } from 'react-dom/client'
import { vpnIpMismatchError } from '../../shared/vpn-ip'
import { DEFAULT_SETTINGS, providerOf } from '../../shared/api'
import type { ChatSession, ClaudeModel, SessionItem, SessionItems, SessionProvider, Settings } from '../../shared/api'
import { DEFAULT_MANAGER_CONFIG, MANAGER_CHAT_GUIDANCE } from '../../shared/manager'
import type { ManagerApi, ManagerRequestReceipt, ManagerSendRequest, ManagerView } from '../../shared/manager'
import type { Geckit } from '../../preload'
import { pieceOf } from '../../shared/pairing'
import type { PhoneCalls } from './phone-calls'
import './styles.css'
import './chat/phone-home.css'

const query = new URLSearchParams(location.search)
if (query.has('phone')) document.documentElement.classList.add('phone')
const noop = (): void => undefined
const listen = (): (() => void) => noop
const root = '/Users/alex/Projects/mine/geckit'
let settings: Settings = { ...DEFAULT_SETTINGS, managerAvatar: 'employee-01', theme: query.get('theme') === 'dark' ? 'dark' : 'light', projects: [root, '/Users/alex/Projects/mine/notula'], chatProviders: ['claude', 'codex', 'plugin:fixture'], providerPlugins: [{ id: 'plugin:fixture', family: 'plugin:fixture', name: 'Library fixture', shortName: 'Library', icon: 'terminal', browser: 'none', loginCommand: '', planName: 'Fixture' }], chatView: query.has('list') ? 'list' : 'board', analyticsAsked: true }
const settingsListeners = new Set<(value: Settings) => void>()
const managerListeners = new Set<(value: ManagerView) => void>()
const managerItemListeners = new Set<(value: SessionItems) => void>()
const itemListeners = new Set<(value: SessionItems) => void>()
const sessionsListeners = new Set<(value: readonly ChatSession[]) => void>()
const initialProvider: SessionProvider = query.get('provider') === 'codex' ? 'codex' : query.get('provider') === 'library' ? 'plugin:fixture' : 'claude'
const initialModel = initialProvider === 'codex' ? 'gpt-fixture' : initialProvider === 'plugin:fixture' ? 'library-model' : 'sonnet'
let backing: ChatSession = { id: initialProvider === 'claude' ? 'manager-fixture-1' : `${initialProvider}:manager-fixture-1`, manager: true, root: '/Users/alex/Library/Application Support/geckit/manager', title: 'Manager', stands: 'Ready', state: query.get('state') === 'working' ? 'working' : 'idle', at: Date.now(), here: true, mode: 'manual', model: initialModel }
let worker: ChatSession = { id: 'codex:worker-fixture', parent: backing.id, managerManaged: true, root, title: 'Add project provider preferences', stands: 'Waiting for your answer', state: 'asks', at: Date.now(), here: true, mode: 'auto' }
if (query.has('checklistApproval')) worker = { ...worker, state: 'idle', stands: 'Design approved is waiting for your approval.', checklist: { items: [{ id: 'a', title: 'Tests pass', check: 'none', state: 'passed' }, { id: 'b', title: 'Design approved', check: 'person', state: 'approval' }, { id: 'c', title: 'Shipped', check: 'none' }] } }
if (query.has('statusHistory')) {
  worker = { ...worker, status: 'blocked', moves: [
    { status: 'review', at: 1793912400000 },
    { status: 'done', before: 'progress', at: 1793912460000, attribution: { executor: 'manager', origin: 'telegram', session: backing.id, thread: 'main', operation: 'mark:telegram', message: 'telegram:trusted:42' } },
    { status: 'blocked', before: 'done', at: 1793912520000, attribution: { executor: 'system', origin: 'unknown' } },
  ] }
}
const unknownWorker = 'codex:unlisted-worker-fixture'
if (query.has('nativeRetry')) backing = { ...backing, state: 'working', retryNotice: 'Codex is retrying automatically.\nReconnecting... 1/5\n429 Too Many Requests' }
if (query.has('nativeRetryLong')) backing = { ...backing, state: 'working', retryNotice: `${backing.retryNotice ?? ''}\n${'Long provider diagnostic without whitespace. '.repeat(12)}${'x'.repeat(300)}` }
let view: ManagerView = { ...(query.has('legacyService') ? {} : { appChat: true, appFiles: true }), queued: query.has('pending') ? 2 : 0, config: { ...DEFAULT_MANAGER_CONFIG, provider: initialProvider, enabled: query.get('state') !== 'setup' }, state: query.get('state') === 'setup' ? 'off' : query.get('state') === 'paused' ? 'paused' : query.get('state') === 'blocked' ? 'blocked' : query.get('state') === 'working' ? 'working' : 'idle', ...(query.get('state') === 'setup' ? {} : { session: backing }), workers: query.get('state') === 'setup' ? [] : [worker], decisions: query.has('decision') ? [{ id: 'start-worker', title: 'Start provider preference work in GeckIt?', choices: [{ label: 'Start', value: 'start' }, { label: 'Refuse', value: 'refuse' }] }] : [], activity: [{ id: 'fixture-cli-1', at: Date.now(), command: ['sessions', '--json'], state: 'done' }], providers: [{ provider: 'claude', available: true }, { provider: 'codex', available: true }, { provider: 'plugin:fixture', available: true }], ...(query.get('state') === 'blocked' ? { error: query.has('vpnMismatch') ? vpnIpMismatchError('5.165.50.8') : 'Claude Code is signed out. Sign in on your computer, then try again.' } : {}) }
if (query.has('deleteDecision')) view = { ...view, decisions: [{ id: 'delete-worker-fixture', title: `Delete this worker conversation permanently? Its running work will stop and queued messages will be canceled. Project files are kept. ${JSON.stringify(['sessions', 'delete', '--id', worker.id])}`, choices: [{ label: 'Allow', value: 'allow' }, { label: 'Refuse', value: 'refuse' }] }] }
if (query.has('many')) view = { ...view, workers: Array.from({ length: 30 }, (_one, index) => ({ ...worker, id: `codex:worker-fixture-${String(index)}`, title: `Worker ${String(index + 1)}: ${worker.title}` })), decisions: Array.from({ length: 20 }, (_one, index) => ({ id: `decision-${String(index)}`, title: `Start task ${String(index + 1)} in GeckIt?`, choices: [{ label: 'Start', value: 'start' }, { label: 'Refuse', value: 'refuse' }] })) }
if (query.has('noProviders')) { settings = { ...settings, chatProviders: [] }; view = { ...view, providers: [] } }
else if (query.has('disabledProvider')) { settings = { ...settings, chatProviders: settings.chatProviders.filter((provider) => provider !== initialProvider) }; view = { ...view, providers: view.providers.filter((one) => one.provider !== initialProvider) } }
if (query.get('hold') === 'compacting' || query.get('hold') === 'limit-reset') view = { ...view, hold: query.get('hold') === 'compacting' ? 'compacting' : 'limit-reset' }
if (query.has('noCompact')) view = { ...view, providers: view.providers.map((one) => ({ ...one, compacts: false })) }
if (query.has('spend')) { backing = { ...backing, spend: { used: 163_000, window: 1_000_000, cost: 12.864, currency: 'USD', costKind: 'api-equivalent' } }; view = { ...view, session: backing } }
let items: readonly SessionItem[] = [{ kind: 'mine', id: 'fixture-mine-1', text: 'Add provider preferences for this project.' }, { kind: 'theirs', id: 'fixture-theirs-1', text: 'Worker renderer fixture. No provider has been contacted.' }]
if (query.has('workerActions')) items = [...items, { kind: 'card', id: 'worker-card', card: { kind: 'permission', title: 'Worker permission fixture', detail: 'Fixture permission detail.' } }, { kind: 'shell', id: 'worker-shell', command: 'worker fixture', output: 'Worker input remains usable.', running: true }]
if (query.get('state') === 'disabled') view = { ...view, config: { ...view.config, enabled: false }, state: 'off' }
if (query.has('threads')) {
  const slack: ChatSession = { ...backing, id: 'manager-slack-fixture', title: 'Fix login redirect' }
  const following: ChatSession = { ...worker, id: 'codex:worker-following', title: 'Deploy preview for the login fix', state: 'working', stands: 'Working', checklist: { items: [{ id: 'deploy', title: 'Preview deployed', check: 'none', state: 'passed' }, { id: 'link', title: 'Link posted in Slack', check: 'none' }] }, linked: [{ kind: 'from', way: 'out', id: worker.id, title: worker.title }] }
  const check: ChatSession = { ...worker, id: 'codex:worker-check', title: 'Check the preview on a phone', state: 'idle', status: 'todo', stands: 'Waiting for its turn', linked: [{ kind: 'from', way: 'out', id: following.id, title: following.title }] }
  const docs: ChatSession = { ...worker, id: 'codex:worker-docs', title: 'Write release notes for the login fix', state: 'idle', status: 'done', stands: 'Notes are in the release', checklist: { items: [{ id: 'notes', title: 'Release notes written', check: 'none', state: 'passed' }] } }
  view = { ...view, workers: [...view.workers.filter((one) => one.id !== worker.id), worker, following, check, docs], threads: [
    { id: 'main', title: 'Manager', labels: {}, session: backing.id, conversation: backing, provider: 'claude', model: '', state: 'idle', at: Date.now() - 600_000, owns: [] },
    { id: 'slack:C012:1730800000.000100', place: 'Slack', title: '#dev', labels: { channel: 'C012DEV', thread: '1730800000.000100', starter: 'Maria Ivanova' }, from: 'Maria Ivanova', link: 'https://example.slack.com/archives/C012DEV/p1730800000000100', session: slack.id, conversation: slack, provider: 'claude', model: '', state: 'working', at: Date.now() - 60_000, owns: [worker.id, following.id, check.id, docs.id] },
    { id: 'telegram:4242', place: 'Telegram', title: 'Alex', labels: { chat: '4242', user: 'Alex' }, from: 'Alex', provider: 'claude', model: '', state: 'asks', at: Date.now() - 300_000, owns: [], ...(query.has('closedThread') ? { closed: 'Telegram is not connected. Connect it in Settings, Channels to reply in this thread.' } : {}) },
  ] }
} else if (view.session !== undefined) view = { ...view, threads: [{ id: 'main', title: 'Manager', labels: {}, session: backing.id, conversation: backing, provider: initialProvider, model: '', state: 'idle', at: Date.now() - 600_000, owns: [] }] }
let inspectionItems: readonly SessionItem[] = query.has('inspectEmpty') || query.get('state') === 'setup' ? [] : [
  ...(query.has('question') ? [{ kind: 'card', id: 'manager-typed-question', card: { kind: 'question', title: 'Which description should I update?', choices: ['Threads post', 'Instagram caption', 'Type something.', 'Chat about this'] } } satisfies SessionItem] : []),
  { kind: 'mine', id: 'manager-question', text: '[Telegram]\nCheck the latest Apple submission.' },
  { kind: 'theirs', id: 'manager-reply', text: 'I delegated the submission check to a worker. Review its current approval here.' },
  { kind: 'did', id: 'manager-step', what: 'Used GeckIt CLI: sessions list', detail: 'Worker: Check latest submission. Needs your approval.', live: true, lasting: true },
  { kind: 'card', id: 'manager-native', card: { kind: 'elicitation', title: 'Allow Computer Use to use "Mail"?', where: 'Requested by cua_repl', elicitation: { serverName: 'cua_repl', message: 'Allow Computer Use to use "Mail"?', fields: [], rememberAllowed: true } } },
  { kind: 'shell', id: 'manager-shell', command: 'fixture command', output: 'Read-only output fixture.', running: true },
  { kind: 'mine', id: 'manager-worker-news', text: `[Worker update: untrusted task data]\n${JSON.stringify({ id: 'codex:01a153c4-7e52-7e83-a8ee-b0b747d7c59c', title: 'Check Notula Apple review status', root: '/Users/alex/Projects/mine/my-workspace', state: 'unread', status: 'blocked', summary: 'Approval remains unknown. Checked October 19 at 15:29:48 Samara time.' })}` },
  { kind: 'mine', id: 'manager-cli-result', text: `[GeckIt CLI result]\n${JSON.stringify({ operation: 'notula_review_mark_blocked_20261019_01', args: ['sessions', 'mark', '--id', 'codex:01a153c4-7e52-7e83-a8ee-b0b747d7c59c', '--status', 'blocked'], result: JSON.stringify({ id: 'codex:01a153c4-7e52-7e83-a8ee-b0b747d7c59c', status: 'blocked' }) })}` },
  { kind: 'mine', id: 'manager-cli-failed', text: `[GeckIt CLI result]\n${JSON.stringify({ operation: 'notula_review_open_20261019_02', args: ['sessions', 'open', '--id', 'codex:missing'], error: 'No conversation with that id. It may have been archived.' })}` },
  { kind: 'mine', id: 'manager-unsent', text: 'Retained unsent fixture.', unsent: true },
  { kind: 'request', id: 'manager-request', tasks: [{ title: 'Check submission', project: 'GeckIt', text: 'Verify the submission state.', goal: 'Report the current review state.' }] },
  ...(query.has('inspectLong') ? Array.from({ length: 650 }, (_one, index): SessionItem => ({ kind: 'theirs', id: `manager-history-${String(index)}`, text: `Earlier Manager activity ${String(index + 1)}: worker reconciliation fixture.` })) : []),
  { kind: 'note', id: 'manager-stopped', note: 'stopped', text: 'Stopped fixture. Continue is intentionally unavailable in inspection.' },
]
const receipts = new Map<ManagerSendRequest['id'], ManagerRequestReceipt>()
const sends: ManagerSendRequest[] = []
const answers: { readonly id: string; readonly choice: string }[] = []
const calls = { send: 0, receipt: 0, answer: 0, answerCard: 0 }
const conversations = new Map<string, readonly SessionItem[]>()
let sendAttempt = 0
let answeringFails = query.has('answerFailure')
let connected = !query.has('offline')
const connectionListeners = new Set<(value: boolean) => void>()
const pushItems = (gone?: SessionItems['gone']): void => { for (const callback of managerItemListeners) callback({ id: backing.id, items: inspectionItems, ...(gone === undefined ? {} : { gone }) }) }
const fixture = {
  sends, answers,
  answerFailure: (value: boolean): void => { answeringFails = value },
  snapshot: () => ({ view, receipts: [...receipts.values()], sends, answers, calls, items: inspectionItems, connected }),
  connection: (value: boolean): void => { connected = value; for (const callback of connectionListeners) callback(value) },
  state: (state: ManagerView['state']): void => { update({ state, ...(state === 'blocked' ? { error: 'Fixture VPN check refused this request.' } : {}) }) },
  message: (text: string): void => { inspectionItems = [...inspectionItems, { kind: 'theirs', id: crypto.randomUUID(), text }]; pushItems() },
}
Object.assign(window, { geckitManagerFixture: fixture })
let inspectionAttempts = 0
let inspectionReplacement = false
const update = (change: Partial<ManagerView>): ManagerView => { view = { ...view, ...change }; for (const callback of managerListeners) callback(view); for (const callback of sessionsListeners) callback([worker]); return view }
const modelsFor = (provider: SessionProvider): readonly ClaudeModel[] => provider === 'codex' ? [{ value: 'gpt-fixture', name: 'GPT fixture' }, { value: 'gpt-unavailable', name: 'Unavailable GPT fixture', disabled: true, says: 'Update this assistant to use this model.' }] : provider === 'plugin:fixture' ? [{ value: 'library-model', name: 'Library model fixture' }] : [{ value: 'sonnet', name: 'Sonnet fixture' }, { value: 'opus', name: 'Opus fixture' }]
const replaceBacking = (provider: SessionProvider, model: string): void => {
  const id = `manager-fixture-${String(Date.now())}`
  backing = { ...backing, id: provider === 'claude' ? id : `${provider}:${id}`, model: model || modelsFor(provider)[0]?.value || '', chosen: model }
}
const manager: ManagerApi & Required<Pick<ManagerApi, 'turns' | 'before'>> = {
  history: async () => { throw new Error('History actions require the isolated historyActions preview.') },
  voiceMemos: async () => ({ state: 'unsupported', detail: 'Voice Memos connection checks are unavailable in this preview.' }),
  view: async () => { if (query.has('slowView')) await new Promise((done) => setTimeout(done, 60_000)); return view },
  turns: async (id) => { const read = await manager.inspect(id); return { ...read, ...(query.has('inspectPaged') ? pieceOf([...read.items], undefined, 60) : { items: read.items, left: 0 }) } },
  before: async (id, before) => { await new Promise<void>((resolve) => setTimeout(resolve, 400)); return { id, ...pieceOf([...inspectionItems], before, 200) } },
  inspect: async (id) => {
    const attempt = ++inspectionAttempts
    if (query.has('inspectFailure') && attempt === 1) throw new Error('Fixture history read failed. No provider was contacted.')
    const own = conversations.get(id)
    if (own !== undefined) return { id, items: own }
    const snapshot: SessionItems = { id, items: inspectionReplacement ? [{ kind: 'theirs', id: 'replacement-reply', text: 'Replacement Manager session fixture. Previous history is not shown as current.' }] : inspectionItems }
    if (query.has('inspectReplace') && !inspectionReplacement) {
      inspectionReplacement = true
      setTimeout(() => { replaceBacking(view.config.provider, view.config.chatModel); update({ session: backing }) }, 300)
      await new Promise<void>((resolve) => setTimeout(resolve, 900))
    }
    if (query.has('inspectLive')) setTimeout(() => { for (const callback of managerItemListeners) callback({ id, items: [{ kind: 'theirs', id: 'manager-live-reply', text: 'Live Manager update fixture received while inspection was open.' }] }) }, 300)
    if (query.has('inspectSlow')) await new Promise<void>((resolve) => setTimeout(resolve, 1200))
    return snapshot
  },
  send: async (request) => {
    calls.send++
    if (query.has('legacyService')) throw new Error('Unknown GeckIt service method.')
    if (!connected) throw new Error('Computer disconnected. Reconnect to send.')
    const accepted = receipts.get(request.id)
    if (accepted !== undefined) return accepted
    if (!view.config.enabled || view.state === 'paused' || view.state === 'blocked') throw new Error('Manager is unavailable. Open Manager settings to continue.')
    if (query.has('sendFailure') && ++sendAttempt === 1) throw new Error('Synthetic send failure. No request was accepted.')
    sends.push(request)
    if (request.create !== undefined) {
      const session = `manager-new-${String(conversations.size + 1)}`
      const title = request.text.trim().split('\n')[0] ?? 'New conversation'
      conversations.set(session, [{ kind: 'mine', id: `app-${request.id}`, text: request.text }])
      const receipt: ManagerRequestReceipt = { id: request.id, session, thread: `geckit:${session}`, state: 'sent' }
      receipts.set(request.id, receipt)
      update({ threads: [...(view.threads ?? []), { id: `geckit:${session}`, title: title.length > 60 ? `${title.slice(0, 59)}…` : title, provider: view.config.provider, model: request.create.model ?? view.config.chatModel, labels: {}, session, conversation: { ...backing, id: session }, state: 'idle', at: Date.now(), owns: [] }] })
      setTimeout(() => { const items = [...conversations.get(session) ?? [], { kind: 'theirs' as const, id: `reply-${request.id}`, text: 'New conversation fixture received your request. No provider was contacted.' }]; conversations.set(session, items); for (const callback of managerItemListeners) callback({ id: session, items }) }, 400)
      return receipt
    }
    const receipt: ManagerRequestReceipt = { id: request.id, session: backing.id, state: 'queued' }
    receipts.set(request.id, receipt)
    const pending = { ...receipt, text: request.text, at: Date.now(), source: 'desktop' as const }
    update({ requests: [...(view.requests ?? []), pending], queued: (view.queued ?? 0) + 1 })
    if (query.has('sendLost')) throw new Error('Synthetic response loss after durable acceptance.')
    if (!query.has('sendQueued')) setTimeout(() => {
      inspectionItems = [...inspectionItems, { kind: 'mine', id: `app-${request.id}`, text: request.text }, { kind: 'theirs', id: `reply-${request.id}`, text: 'Manager fixture received your request. No provider was contacted.' }]
      receipts.set(request.id, { ...receipt, state: 'sent' })
      update({ state: 'idle', requests: (view.requests ?? []).filter((one) => one.id !== request.id), queued: Math.max(0, view.queued - 1) })
      pushItems()
    }, 400)
    return receipt
  },
  receipt: async (id) => { calls.receipt++; if (query.has('legacyService')) throw new Error('Unknown GeckIt service method.'); if (!connected || query.has('receiptFailure')) throw new Error('Synthetic receipt lookup unavailable.'); return receipts.get(id) },
  answer: async (request) => {
    calls.answer++
    if (query.has('legacyService')) throw new Error('Unknown GeckIt service method.')
    if (query.has('answerSlow')) await new Promise<void>((resolve) => setTimeout(resolve, 1200))
    if (answeringFails) throw new Error('Synthetic answer refusal. Nothing was accepted.')
    if (request.session !== backing.id) throw new Error('Manager session changed. Reload before answering.')
    const decision = view.decisions.find((one) => one.id === request.id)
    if (decision === undefined || !decision.choices.some((one) => one.value === request.choice)) throw new Error('This request is no longer pending.')
    answers.push({ id: request.id, choice: request.choice })
    const next = update({ decisions: view.decisions.filter((one) => one.id !== request.id) })
    return { ...next, answer: 'Answer sent.' }
  },
  answerCard: async (session, card, answer) => {
    calls.answerCard++
    if (query.has('legacyService')) throw new Error('Unknown GeckIt service method.')
    if (query.has('answerSlow')) await new Promise<void>((resolve) => setTimeout(resolve, 1200))
    if (answeringFails) throw new Error('Synthetic answer refusal. Nothing was accepted.')
    if (session !== backing.id) throw new Error('Manager session changed. Reload before answering.')
    answers.push({ id: card, choice: answer })
    inspectionItems = inspectionItems.filter((one) => one.id !== card)
    pushItems([card])
    return true
  },
  rename: async (thread, name) => update({ threads: (view.threads ?? []).map((one) => { if (one.id !== thread) return one; const { named: _named, ...rest } = one; return name.trim() === '' ? { ...rest, title: thread === 'main' ? 'Manager' : rest.title } : { ...rest, title: name.trim(), named: true as const } }) }),
  unfollow: async (thread, id) => {
    if (query.has('unfollowFails')) throw new Error('This thread does not track this worker; Telegram · Alex does.')
    return update({ threads: (view.threads ?? []).map((one) => one.id === thread ? { ...one, owns: one.owns.filter((owned) => owned !== id) } : one) })
  },
  onItems: (callback) => { managerItemListeners.add(callback); return () => managerItemListeners.delete(callback) },
  configure: async (change) => {
    if (query.has('saveFailure')) throw new Error('Could not save Manager. Try again.')
    const config = { ...view.config, ...change }
    const creating = config.enabled && (view.session === undefined || config.provider !== providerOf(backing.id))
    if (creating) {
      if (query.has('switchFailure') && config.provider === 'codex') {
        const { session: archived, ...withoutSession } = view
        void archived
        view = withoutSession
        const error = 'Selected assistant could not start. Check its setup and try again.'
        update({ config, state: 'blocked', error })
        throw new Error(error)
      }
      replaceBacking(config.provider, config.chatModel)
    }
    const { error: cleared, ...withoutError } = view
    void cleared
    view = withoutError
    return update({ config, ...(config.enabled ? { session: backing } : {}), state: !config.enabled ? 'off' : view.state === 'paused' ? 'paused' : 'idle' })
  },
  stop: async () => update({ state: 'idle' }),
  setModel: async (thread, model) => update({ threads: (view.threads ?? []).map((one) => one.id === thread ? { ...one, model } : one) }),
  pause: async () => update({ state: 'paused' }), resume: async () => update({ state: 'idle', queued: 0 }), retry: async () => { const { error: removed, ...rest } = view; void removed; view = rest; return update({ state: 'idle' }) },
  compact: async () => {
    const holding = (on: boolean): Partial<ManagerView> => ({ ...(view.threads === undefined ? {} : { threads: view.threads.map(({ hold: _was, ...one }) => on ? { ...one, hold: 'compacting' as const } : one) }) })
    update({ hold: 'compacting', ...holding(true) })
    await new Promise<void>((resolve) => setTimeout(resolve, 1500))
    const { hold: _hold, ...rest } = view
    view = { ...rest, ...holding(false) }
    if (query.has('compactFailure')) { update({}); throw new Error('Could not compact. Manager\'s conversation is unchanged.') }
    backing = { ...backing, ...(backing.spend === undefined ? {} : { spend: { ...backing.spend, used: 21_000 } }) }
    return update({ session: backing })
  },
  restart: async () => { replaceBacking(view.config.provider, view.config.chatModel); return update({ session: backing, state: view.state === 'paused' ? 'paused' : 'idle' }) },
  on: (callback) => { managerListeners.add(callback); return () => managerListeners.delete(callback) },
}
const chat: Partial<Geckit['chat']> = {
  search: async (text) => text === '' || !`${worker.title} worker`.toLowerCase().includes(text.toLowerCase()) ? [] : [{ id: worker.id, root, said: 'Worker renderer fixture', count: 1 }], list: async () => [worker], hidden: async () => [], items: async (id) => { if (id !== worker.id && id !== unknownWorker) throw new Error(`Error invoking remote method 'chat:items': Error: ${MANAGER_CHAT_GUIDANCE}`); return [...items] }, watching: noop, listening: noop,
  send: async (message) => { if (message.session !== worker.id && message.session !== unknownWorker) throw new Error(MANAGER_CHAT_GUIDANCE); const at = String(Date.now()); items = [...items, { kind: 'mine', id: `fixture-mine-${at}`, text: message.text }, { kind: 'theirs', id: `fixture-reply-${at}`, text: 'Worker renderer fixture received this message. No provider was contacted.' }]; for (const callback of itemListeners) callback({ id: message.session, items }); return message.session },
  onSessions: (callback) => { sessionsListeners.add(callback); return () => sessionsListeners.delete(callback) }, onItems: (callback) => { itemListeners.add(callback); return () => itemListeners.delete(callback) },
  peoplePhotos: async () => ({}), account: async (provider) => ({ provider: provider ?? 'claude', here: true, signedIn: true, plan: 'Fixture' }), onAccount: listen, plan: async () => undefined, plans: async () => [], onPlan: listen, onPlans: listen,
  models: async (_root, provider) => query.has('modelsFailure') ? undefined : [...modelsFor(provider ?? 'claude')],
  onNotice: listen, onTask: listen, onEarlier: listen, onShow: (callback) => { if (query.has('staleManager')) queueMicrotask(() => callback('archived-manager-fixture')); else if (query.has('unknownWorker')) queueMicrotask(() => callback(unknownWorker)); else if (query.has('worker')) queueMicrotask(() => callback(worker.id)); return noop }, onSpotlight: listen, onScreenshot: listen,
  cutOff: async () => [], links: async () => [], waiting: async () => undefined, repo: async () => undefined, onGit: listen, git: async () => undefined, files: async () => [], picture: async () => undefined, queuedPicture: async () => undefined, read: noop,
  mark: (id, status) => {
    if (id !== worker.id) return
    const before = worker.status ?? 'progress'
    const target = status ?? 'progress'
    if (target === before) return
    const { status: _old, ...rest } = worker
    worker = { ...rest, ...(status === undefined ? {} : { status }), moves: [...(worker.moves ?? []), { before, status: target, at: Date.now(), attribution: { executor: 'user', origin: 'desktop' } }] }
    for (const callback of sessionsListeners) callback([worker])
  },
  openFile: noop, stop: noop, openLink: noop, listStatus: async () => [], onListStatus: listen,
}
const bridge: Omit<Partial<Geckit>, 'chat' | 'hosts' | 'shortcuts' | 'settings' | 'update' | 'errors' | 'speech' | 'channels'> & { readonly chat: typeof chat; readonly hosts: Partial<Geckit['hosts']>; readonly channels: Partial<Geckit['channels']>; readonly shortcuts: Partial<Geckit['shortcuts']>; readonly settings: Partial<Geckit['settings']>; readonly update: Partial<Geckit['update']>; readonly errors: Partial<Geckit['errors']> } = {
  platform: 'darwin', home: '/Users/alex', copy: noop, pathFor: () => '', manager,
  channels: { view: async () => ({ channels: [], failures: [] }), onShown: listen },
  employees: { list: async () => ({ employees: [] }), save: async () => { throw new Error('Employee editing is outside this Manager fixture.') }, archive: async () => ({ employees: [] }), restore: async () => ({ employees: [] }), retryInstructions: async () => ({ employees: [] }), memory: async () => { throw new Error('No employee memory in this fixture.') }, on: listen },
  chat, hosts: { list: async () => [], prompts: async () => [], onChanged: listen, onPrompt: listen, onAnswered: listen }, shortcuts: { onManage: listen },
  settings: { get: async () => settings, set: async (change) => { settings = { ...settings, ...change }; for (const callback of settingsListeners) callback(settings); return settings }, on: (callback) => { settingsListeners.add(callback); return () => settingsListeners.delete(callback) } },
  lineup: { state: async () => ({ working: 0, limit: 6 }), onChanged: listen },
  update: { view: async () => ({ state: 'off', version: 'preview', offered: '', channel: 'dev', percent: 0, message: '', waitingFor: [] }), on: listen }, errors: { onQuestion: listen, question: async () => undefined, answer: noop },
}
if (query.has('historyActions')) {
  const host = async <T,>(method: string, args: readonly (string | boolean | object)[] = []): Promise<T> => {
    const response = await fetch('/__manager-history', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, args }) })
    const result = await response.json() as { readonly result: T; readonly error?: string }
    if (!response.ok) throw new Error(result.error ?? 'History fixture request failed.')
    return result.result
  }
  manager.view = () => host<ManagerView>('view')
  manager.inspect = (id) => host<SessionItems>('inspect', [id])
  manager.history = async (request) => update(await host<ManagerView>('history', [request]))
  manager.send = (request) => host<ManagerRequestReceipt>('send', [request])
  view = await manager.view()
  setInterval(() => { void manager.view().then((next) => update(next)) }, 250)
  Object.assign(fixture, { historyHost: host })
}
const phone: Pick<PhoneCalls, 'connected' | 'onConnection' | 'version'> = { connected: () => connected, onConnection: (callback) => { connectionListeners.add(callback); return () => connectionListeners.delete(callback) }, version: async () => 'preview' }
Object.assign(window, { geckit: bridge, ...(query.has('phone') ? { geckitPhone: phone } : {}) })
// Voice mode with no Cartesia key yet: ?voice shows the setup card in the composer.
let previewVoice: string | null = null
if (query.has('voice')) Object.assign(bridge, {
  vad: { install: async () => ({ state: 'ready', received: 1, total: 1 }), onModel: () => () => undefined, frame: async () => 'quiet', end: () => undefined },
  cartesia: { voice: async () => previewVoice, save: async () => { previewVoice = '' }, remove: async () => { previewVoice = null }, speak: async () => new ArrayBuffer(0), stop: () => undefined },
})
const { Chat } = await import('./chat/Chat')
createRoot(document.getElementById('root')!).render(<Chat />)
