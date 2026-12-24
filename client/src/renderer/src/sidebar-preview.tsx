import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { DEFAULT_SETTINGS } from '../../shared/api'
import type { ChatSession, Settings, Shortcut, TagChange, TaskTag } from '../../shared/api'
import { changedTags, cleanTagName, findTag } from '../../shared/tags'
import type { AccountView } from '../../shared/account'
import type { Here } from '../../shared/here'
import type { ChannelsView } from '../../shared/channels'
import type { HostView } from '../../shared/hosts'
import { DEFAULT_MANAGER_CONFIG, MANAGER_MAIN_THREAD } from '../../shared/manager'
import type { ManagerView } from '../../shared/manager'
import { createRendererApi } from '../../shared/renderer-api'
import type { RendererArgument } from '../../shared/renderer-api'
import type { SecretMetadata } from '../../shared/secrets'
import type { ConnectionStorage, SavedServer } from '../../shared/remote/storage'
import { activityFixture } from './activity-fixture'

// The real Chat window on a fake backend: every channel is answered from the fixtures below, and `window.preview` lets a test push changes.
const query = new URLSearchParams(location.search)
if (query.has('phone')) document.documentElement.classList.add('phone')
document.documentElement.dataset.theme = query.get('theme') === 'dark' ? 'dark' : 'light'

const at = Date.now()
const roots = ['/work/geckit', '/work/site']
const number = (key: string, fallback: number): number => Number(query.get(key) ?? fallback)
const session = (id: string, title: string, state: ChatSession['state'], extra: Partial<ChatSession> = {}): ChatSession => ({ id: `claude:${id}`, root: roots[0] ?? '', title, stands: state === 'asks' ? 'Asks to run a command' : state === 'working' ? 'Working' : 'Done', state, at: at - 60_000, here: true, mode: 'auto', ...extra })
const waiting = Array.from({ length: number('waiting', 3) }, (_one, index) => session(`asks-${String(index)}`, `Waiting conversation ${String(index + 1)}`, 'asks'))
const questions = [
  session('question-1', 'What does the queue limit do?', query.has('unread') ? 'unread' : 'idle', { question: true }),
  session('question-2', 'Which model is cheaper for long runs?', query.has('questionAsks') ? 'asks' : 'idle', { question: true }),
]
let sessions: ChatSession[] = [...waiting, session('working', 'Build the sidebar', 'working'), session('done', 'Fix the board scroll', 'idle'), ...questions]
// With `account=out|waiting|late|expired|signed`, who is signed in here, and `photo` their picture; with `people`, tasks and a message from others.
const me = { name: 'Alex Example', email: 'alex@example.com' }
const dana = { name: 'Dana Whitfield-Montgomery', email: 'dana@example.com' }
const sam = { name: 'Sam Lee', email: 'sam@example.com' }
const face = ((): string => { const canvas = Object.assign(document.createElement('canvas'), { width: 96, height: 96 }); const paint = canvas.getContext('2d'); if (paint !== null) { paint.fillStyle = '#7aa7d9'; paint.fillRect(0, 0, 96, 96); paint.fillStyle = '#f2d3b8'; paint.beginPath(); paint.arc(48, 38, 18, 0, 7); paint.arc(48, 96, 34, 0, 7); paint.fill() } return canvas.toDataURL('image/jpeg') })()
const mine = { person: me, ...(query.has('photo') ? { photo: face } : {}) }
let account: AccountView = { state: (query.get('account') ?? 'out') as AccountView['state'], ...(['signed', 'expired'].includes(query.get('account') ?? '') ? mine : {}) }
if (query.has('people')) sessions = sessions.map((one, index) => index === 0 ? { ...one, by: dana, moves: [{ at: at - 60_000, status: 'progress', before: 'todo', attribution: { executor: 'user', origin: 'phone', person: sam } }] } : index === 1 ? { ...one, by: dana, assignee: sam } : index === 2 ? { ...one, by: { name: 'iPhone 3F2A9C', email: '' }, assignee: dana } : { ...one, by: me })
// With `cards`, a board as a team uses it: long titles, folders, hosts, links, tags, employees and people together.
if (query.has('cards')) {
  const hour = 3_600_000
  const pull = (label: string) => ({ label, url: `https://example.com/${label}`, says: `pull request ${label}` })
  const helper = { id: 'h1', kind: 'local_bash', what: 'npm run dev', status: 'running' as const, started: at - hour }
  const card = (key: string, title: string, state: ChatSession['state'], ago: number, extra: Partial<ChatSession>): ChatSession => session(key, title, state, { at: at - ago, ...extra })
  sessions = [
    card('c1', 'Let the phone reconnect by itself after the computer sleeps', 'asks', 120_000, { number: 1802, by: me, assignee: dana, stands: 'npm run test -- remote-access', project: '/work/geckit', root: '/work/geckit/client', tags: ['tag-0', 'tag-2'], employeeId: 'e2' }),
    card('c2', 'Fix sign-in', 'unread', 2 * hour, { number: 1799, by: dana, assignee: me, stands: 'Both redirect addresses work now. The old one stays for a week, then I can remove it.', workItems: [pull('#3914')], employeeId: 'e1' }),
    card('c3', 'Move the board to the new list protocol', 'working', 30_000, { number: 1804, by: sam, assignee: sam, stands: 'Working - Reading src/core/client-view.ts and comparing it with what the phone asks for', tags: ['tag-1'], tasks: [helper], queued: [{ id: 'q1', text: 'And the tests', images: 0 }], root: 'ssh://build-box/home/alex/app' }),
    card('c4', 'Prices page', 'working', 60_000, { number: 1805, by: me, stands: 'Working', root: '/work/site' }),
    card('c5', 'Check every screen of the settings in the dark theme and write down what cannot be read', 'idle', 5 * hour, { number: 1788, by: { name: 'iPhone 3F2A9C', email: '' }, stands: 'Eleven places listed, four of them fixed.', managerManaged: true, managerThread: { id: 'channel:slack:1', said: 'Slack · Maximiliana Konstantinopolskaya-Montgomery' }, checklist: { items: [{ id: 'i1', title: 'List the places', check: 'none', state: 'passed' }, { id: 'i2', title: 'Fix them', check: 'none', state: 'open' }] } as unknown as NonNullable<ChatSession['checklist']>, linked: [{ kind: 'after', way: 'out', id: 'claude:c3', number: 1804, title: 'Move the board to the new list protocol' }] }),
    card('c6', 'Write the release notes', 'idle', 26 * hour, { number: 1780, by: dana, assignee: dana, status: 'todo', stands: '', tags: ['tag-0', 'tag-1', 'tag-2', 'tag-3', 'tag-4'] }),
    card('c7', 'Rename a folder', 'idle', 30 * hour, { number: 1779, status: 'todo', stands: '' }),
    card('c10', 'Compare the three relays', 'idle', 50 * hour, { number: 1760, status: 'done', stands: 'The second one is the fastest from Europe, and costs the least at our traffic.', employeeId: 'e2' }),
    card('c8', 'Send the invoice template to the client', 'idle', 3 * hour, { number: 1801, by: me, assignee: sam, status: 'done', stands: 'Sent, and the template is in the shared folder.', moves: [{ at: at - hour, status: 'done', before: 'progress', attribution: { executor: 'user', origin: 'phone', person: sam } }], employeeId: 'e1' }),
    card('c9', 'Stop the nightly job', 'failed', 4 * hour, { number: 1790, by: sam, stands: 'The job answered 403 twice.', root: '/work/site' }),
    ...questions,
  ]
}
// With `tags`, a catalog of five and tasks carrying none, two and all five, so chips, "+N", the picker and Filters can be reviewed.
const taskTags: TaskTag[] = query.has('tags') || query.has('cards') ? ['Release', 'Client', 'Bug', 'Waiting on design review', 'Later'].map((name, color) => ({ id: `tag-${String(color)}`, name, color, used: at - color * 60_000 })) : []
if (query.has('tags')) sessions = sessions.map((one, index) => (one.question === true ? one : index % 3 === 0 ? { ...one, tags: ['tag-0', 'tag-1'] } : index % 3 === 1 ? { ...one, tags: taskTags.map((tag) => tag.id) } : one))
const hostNames = ['build-box', 'staging', 'mac-mini', 'gpu-runner', 'office', 'lab-1', 'lab-2', 'lab-3', 'lab-4', 'lab-5', 'lab-6', 'lab-7']
let hosts: HostView[] = hostNames.slice(0, number('hosts', 2)).map((name, index) => ({ id: name, name, address: `${name}.local`, user: 'alex', port: 22, auth: 'key', state: index === 0 ? 'up' : 'idle', remembered: false, canRemember: true }))
let settings: Settings = {
  ...DEFAULT_SETTINGS,
  projects: [...roots, ...(hosts[0] === undefined ? [] : [`ssh://${hosts[0].id}/home/alex/app`])],
  hosts: hosts.map(({ id, name, address, user, port, auth }) => ({ id, name, address, user, port, auth })),
  showGecko: !query.has('geckoHidden'),
  analyticsAsked: true,
  taskTags,
  people: query.has('people') || query.has('cards') ? [{ ...me, seen: at - 60_000 }, { ...dana, seen: at - 3 * 3_600_000 }, { ...sam, seen: at - 4 * 86_400_000 }] : [],
  theme: query.get('theme') === 'dark' ? 'dark' : 'light',
  ...(query.has('place') ? { chatPlace: query.get('place') ?? 'tasks' } : {}),
  ...(query.has('noNames') ? { navNames: false } : {}),
  checklists: query.has('checklists') ? [
    { id: 'release', name: 'Release', items: [{ id: 'r1', title: 'Tests pass', check: 'command' }, { id: 'r2', title: 'Changelog written', check: 'none' }, { id: 'r3', title: 'Alex approves', check: 'person' }] },
    { id: 'review', name: 'Code review', items: [{ id: 'c1', title: 'No open comments', check: 'review' }] },
    { id: 'site', name: 'Site deploy', root: roots[1] ?? '/work/site', isDefault: true, items: [{ id: 's1', title: 'Build succeeds', check: 'command' }, { id: 's2', title: 'Pages load', check: 'none' }] },
  ] : [],
  ...(query.has('prompts') ? { promptKindsVersion: 1 as const, calendarRecurrenceVersion: 1 as const, cronStartWindowVersion: 1 as const, managerShortcutsVersion: 1 as const, shortcutDestinationsVersion: 1 as const } : {}),
  shortcuts: query.has('prompts') ? promptFixtures() : Array.from({ length: number('shortcuts', 0) }, (_, index) => ({ id: `shortcut-${String(index)}`, name: `Daily review ${String(index + 1)}`, root: roots[index % roots.length] ?? '/work/geckit', prompt: 'Review what changed yesterday and list what needs attention.', mode: 'auto', on: true, since: Date.now(), ...(index % 2 === 0 ? { cron: '0 10 * * *' } : {}) })),
}
// With `prompts`, two employees and Repeating, Scheduled and Shortcuts around now: runs that need Alex, one that ran, a long name, a busy day.
function promptFixtures(): Shortcut[] {
  const hour = 3_600_000
  const day = 24 * hour
  const nine = new Date(at); nine.setHours(9, 0, 0, 0)
  const base = { mode: 'auto' as const, on: true, since: at - day, prompt: 'Look through what changed and list what needs attention first.' }
  return [
    { ...base, id: 'r1', name: 'Morning plan', root: roots[0] ?? '', cron: '0 9 * * 1-5', vary: true, employeeId: 'e1' },
    { ...base, id: 'r2', name: 'Weekly dependency check', root: roots[1] ?? '', cron: '0 10 * * 1', model: 'claude-opus-4-1', provider: 'claude' },
    { ...base, id: 'r3', name: 'Inbox triage', root: roots[0] ?? '', cron: '30 * * * *', on: false, target: 'manager' },
    { ...base, id: 's1', name: 'Draft the release notes', root: roots[0] ?? '', at: nine.getTime() + day + hour, vary: true, employeeId: 'e2' },
    { ...base, id: 's2', name: 'Draft the LinkedIn post about the queue feature and the new Scheduled place with a long name that wraps', root: roots[1] ?? '', at: nine.getTime() + 2 * day, model: 'claude-sonnet-4-5', employeeId: 'e1' },
    { ...base, id: 's3', name: 'Clean up old worktrees', root: roots[0] ?? '', at: nine.getTime() - 2 * day, outcome: { state: 'missed' }, provider: 'codex' },
    { ...base, id: 's4', name: 'Ask about the invoice', root: roots[1] ?? '', at: nine.getTime() + 4 * hour - day, outcome: { state: 'didnt-start', reason: "Claude isn't available" } },
    { ...base, id: 's5', name: 'Back up notes', root: roots[0] ?? '', at: at - 2 * hour, outcome: { state: 'ran', started: at - 2 * hour + 42 * 60_000, session: 'claude:done', lateMinutes: 42 } },
    ...[2, 3, 4, 5].map((index) => ({ ...base, id: `s1${String(index)}`, name: `Busy day run ${String(index)}`, root: roots[index % 2] ?? '', at: nine.getTime() + 3 * day + index * hour })),
    { ...base, id: 'b1', name: 'Code review', root: roots[0] ?? '', employeeId: 'e2' },
    { ...base, id: 'b2', name: 'Summarise yesterday', root: roots[1] ?? '' },
  ]
}
const employees = query.has('prompts') || query.has('cards') ? [
  { id: 'e1', name: 'Maya Chen', role: 'Release manager', description: '', avatar: '', archived: false, revision: 1 },
  { id: 'e2', name: 'Oleg Brandt', role: 'Reviewer', description: '', avatar: '', archived: false, revision: 1 },
] : []
// With `restart`, settings and hosts survive a reload the way the service keeps them across a restart.
const restart = query.has('restart')
const read = <Value,>(key: string): Value | undefined => { try { const kept = sessionStorage.getItem(key); return kept === null ? undefined : JSON.parse(kept) as Value } catch { return undefined } }
const keep = (): void => { if (restart) { try { sessionStorage.setItem('preview-settings', JSON.stringify(settings)); sessionStorage.setItem('preview-hosts', JSON.stringify(hosts)) } catch { /* the reload starts fresh */ } } }
if (restart) { settings = read<Settings>('preview-settings') ?? settings; hosts = read<HostView[]>('preview-hosts') ?? hosts }
const manager: ManagerView = { appChat: true, queued: 0, config: { ...DEFAULT_MANAGER_CONFIG, enabled: !query.has('managerOff') }, state: query.has('managerOff') ? 'off' : 'idle', workers: [], decisions: [], activity: [], providers: [{ provider: 'claude', available: true }], ...(query.has('managerOff') ? {} : { session: session('manager', 'Manager', 'idle', { manager: true }), threads: [
  { id: MANAGER_MAIN_THREAD, title: 'GeckIt', labels: {}, provider: 'claude', model: '', state: 'idle', at: at - 120_000, owns: [] },
  { id: 'telegram:42', place: 'Telegram', title: 'Release checklist', from: 'Alex', labels: {}, provider: 'claude', model: '', state: 'working', manager: 'working', at: at - 60_000, owns: ['claude:working'] },
] }) }
let channels: ChannelsView = { failures: [], channels: [
  { id: 'channel:telegram', name: 'Telegram', icon: 'telegram', state: 'connected', says: '@geckit_alex_bot', secrets: ['token'], conversations: 2, builtIn: true },
  { id: 'channel:slack', name: 'Slack', icon: 'slack', state: 'setup', secrets: [], conversations: 0, builtIn: true },
  { id: 'channel:discord', name: 'Discord', icon: 'discord', state: 'off', secrets: [], conversations: 0, builtIn: true },
] }
let secrets: SecretMetadata[] = [
  { name: 'github-token', kind: 'http', places: ['api.github.com'], lifetime: 'keep', cleaned: true, createdAt: at - 86_400_000 },
  { name: 'staging-password', kind: 'website', places: ['https://staging.example.com'], lifetime: 'keep', cleaned: true, createdAt: at - 3_600_000 },
]

// With `here` and `cards`, others in this GeckIt: `here=one|same|page|away|five`; `preview.here()` moves them.
const visitor = (id: string, person: Here['person'], place: Here['at'], since: number, away = false): Here => ({ id, person, device: 'MacBook Pro', at: place, away, since })
const onCard = (key: string): Here['at'] => ({ task: `claude:${key}` })
let here: readonly Here[] = ({
  one: [visitor('dana', dana, onCard('c2'), 1)],
  same: [visitor('dana', dana, onCard('c1'), 2), visitor('sam', sam, onCard('c1'), 1)],
  page: [visitor('dana', dana, { page: 'scheduled' }, 1)],
  away: [visitor('dana', dana, onCard('c2'), 1, true)],
  five: [visitor('dana', dana, onCard('c1'), 5), visitor('sam', sam, onCard('c1'), 4), visitor('kim', { name: 'Kim Park', email: 'kim@example.com' }, onCard('c1'), 3), visitor('phone', { name: 'iPhone 3F2A9C', email: '' }, onCard('c1'), 2), visitor('lee', { name: 'Lee Ray', email: 'lee@example.com' }, onCard('c3'), 1)],
} as Record<string, readonly Here[]>)[query.get('here') ?? ''] ?? []
let mySaid: Pick<Here, 'at' | 'away'> = { at: { page: 'tasks' }, away: false }
const everyoneHere = (): readonly Here[] => [{ id: 'me', person: me, device: 'This Mac', since: 0, ...mySaid }, ...here]
const listeners = new Map<string, Set<(value: unknown) => void>>()
const tell = (channel: string, value: unknown): void => { for (const one of listeners.get(channel) ?? []) one(value) }
const unknown = new Set<string>()
const calls = new Map<string, number>()
const answers: Record<string, (...args: readonly RendererArgument[]) => unknown> = {
  'settings:get': () => settings,
  'here:say': (said) => { mySaid = said as typeof mySaid; return { id: 'me', here: everyoneHere() } },
  'account:view': () => account,
  'account:signIn': () => { if (query.has('accountDown')) return Promise.reject(new Error('GeckIt could not reach the sign-in service. Check the connection and try again.')); account = { ...account, state: 'waiting' }; tell('account:changed', account); setTimeout(() => { if (account.state === 'waiting') { account = { state: 'signed', ...mine }; tell('account:changed', account) } }, number('signsIn', 4000)); return undefined },
  'account:cancel': () => { account = { state: 'out' }; tell('account:changed', account) },
  'account:signOut': () => { account = { state: 'out' }; tell('account:changed', account) },
  'account:remove': () => { if (query.has('accountDown')) return Promise.reject(new Error('GeckIt could not reach the sign-in service. Check the connection and try again.')); account = { state: 'out' }; tell('account:changed', account); return undefined },
  'time:activity': () => query.get('time') === 'error' ? Promise.reject(new Error('Cannot read activity.')) : query.get('time') === 'slow' ? new Promise(() => undefined) : activityFixture(query.get('time')),
  'time:today': () => activityFixture(query.get('time')).at(-1),
  'settings:set': (change) => { settings = { ...settings, ...(change as Partial<Settings>) }; keep(); tell('settings:changed', settings); return settings },
  'hosts:remove': (id) => { hosts = hosts.filter((one) => one.id !== id); settings = { ...settings, hosts: settings.hosts.filter((one) => one.id !== id) }; keep(); tell('hosts:changed', hosts); tell('settings:changed', settings) },
  'chat:list': () => sessions,
  'chat:send': (message) => {
    const asked = message as { root: string; text: string; tags?: readonly string[] }
    const made = session(`new-${String(Date.now())}`, asked.text, 'working', { root: asked.root, ...(asked.tags === undefined ? {} : { tags: asked.tags }) })
    sessions = [made, ...sessions]
    tell('chat:sessions', sessions)
    return made.id
  },
  'people:photos': () => ({ [me.email]: face, [dana.email]: face }),
  'people:names': () => ({ users: {}, clients: {} }),
  'people:remove': (email) => { settings = { ...settings, people: settings.people.filter((one) => one.email !== email) }; tell('settings:changed', settings) },
  'chat:assignPerson': (ids, email) => {
    const person = settings.people.find((one) => one.email === email)
    sessions = sessions.map((one) => { if (!(ids as string[]).includes(one.id)) return one; const { assignee: _was, ...kept } = one; return person === undefined ? kept : { ...kept, assignee: { name: person.name, email: person.email } } })
    tell('chat:sessions', sessions)
  },
  'chat:tag': (ids, change) => {
    const asked = change as TagChange
    const made = (asked.create ?? []).map((raw) => { const name = cleanTagName(raw); const found = findTag(settings.taskTags, name); if (found !== undefined) return found; const tag = { id: `tag-${String(Date.now())}-${name}`, name, color: settings.taskTags.length % 8, used: Date.now() }; settings = { ...settings, taskTags: [...settings.taskTags, tag] }; return tag })
    sessions = sessions.map((one) => ((ids as string[]).includes(one.id) ? { ...one, tags: changedTags(one.tags, [...(asked.add ?? []), ...made.map((tag) => tag.id)], asked.remove ?? []) } : one))
    tell('settings:changed', settings); tell('chat:sessions', sessions)
    return made
  },
  'tags:edit': (id, change) => {
    const asked = change as { name?: string; color?: number }
    const name = asked.name === undefined ? undefined : cleanTagName(asked.name)
    if (name !== undefined && settings.taskTags.some((one) => one.id !== id && one.name.toLowerCase() === name.toLowerCase())) return Promise.reject(new Error('A tag with this name exists'))
    settings = { ...settings, taskTags: settings.taskTags.map((one) => (one.id === id ? { ...one, ...(name === undefined ? {} : { name }), ...(asked.color === undefined ? {} : { color: asked.color }) } : one)) }
    tell('settings:changed', settings)
    return settings.taskTags.find((one) => one.id === id)
  },
  'tags:delete': (id) => {
    const removedFrom = sessions.filter((one) => one.tags?.includes(id as string) === true).length
    sessions = sessions.map((one) => ({ ...one, tags: (one.tags ?? []).filter((tag) => tag !== id) }))
    settings = { ...settings, taskTags: settings.taskTags.filter((one) => one.id !== id), tagFilter: settings.tagFilter.filter((one) => one !== id) }
    tell('settings:changed', settings); tell('chat:sessions', sessions)
    return { removedFrom }
  },
  'chat:listStatus': () => [],
  'lineup:state': () => ({ working: 1, limit: 6 }),
  'hosts:list': () => hosts,
  'hosts:folders': () => [],
  'hosts:prompts': () => [],
  'hosts:known': () => [],
  'chat:cutOff': () => [],
  'chat:waiting': (id) => (query.has('cards') && id === 'claude:c1' ? { kind: 'card', id: 'w1', at, card: { kind: 'permission', title: 'Wants to run a command', detail: 'npm run test -- remote-access --reporter=verbose' } } : undefined),
  'chat:links': (id) => (query.has('cards') && ['claude:c2', 'claude:c8'].includes(id as string) ? [{ url: 'https://example.com/a' }, { url: 'https://example.com/b' }] : []),
  'chat:search': () => [],
  'chat:repo': () => undefined,
  'errors:question': () => undefined,
  'employees:list': () => ({ employees }),
  'shortcuts:save': (draft) => { const one = { ...(draft as Shortcut), since: Date.now(), id: (draft as Shortcut).id ?? `p${String(Date.now())}` }; const { startWindowMinutes: _window, ...kept } = one as Shortcut & { startWindowMinutes?: number }; settings = { ...settings, shortcuts: settings.shortcuts.some((x) => x.id === kept.id) ? settings.shortcuts.map((x) => x.id === kept.id ? { ...x, ...kept } : x) : [...settings.shortcuts, kept] }; tell('settings:changed', settings); return kept },
  'shortcuts:postpone': (id, moment) => { settings = { ...settings, shortcuts: settings.shortcuts.map((x) => { if (x.id !== id) return x; const { outcome: _outcome, ...rest } = x; return { ...rest, at: moment as number, postponedFrom: x.postponedFrom ?? x.at ?? (moment as number) } }) }; tell('settings:changed', settings); return settings.shortcuts.find((x) => x.id === id) },
  'shortcuts:remove': (id) => { settings = { ...settings, shortcuts: settings.shortcuts.filter((x) => x.id !== id) }; tell('settings:changed', settings) },
  'shortcuts:run': () => 'claude:done',
  'shortcuts:hold': () => undefined,
  'manager:view': () => manager,
  'manager:inspect': (id) => ({ id, items: [{ kind: 'mine', id: 'm1', text: 'What is running now?' }, { kind: 'theirs', id: 'm2', text: 'One conversation is working: Build the sidebar.' }] }),
  'channels:view': () => channels,
  'channels:configure': (id, change) => { channels = { ...channels, channels: channels.channels.map((one) => one.id === id ? { ...one, state: (change as { enabled?: boolean }).enabled === true ? 'connected' : 'off' } : one) }; return channels },
  'secrets:list': () => secrets,
  'secrets:status': () => ({ store: 'Keychain' }),
  'secrets:history': () => [],
  'secrets:revoke': (name) => { secrets = secrets.filter((one) => one.name !== name); return 1 },
  'secrets:prepare': () => Promise.reject(new Error('Manage secrets on the computer.')),
  'chat:account': () => ({ provider: 'claude', here: true, signedIn: true, plan: 'Max' }),
  'chat:plans': () => [],
  'chat:turns': () => ({ items: [{ kind: 'mine', id: 'one', text: 'Make the sidebar fold below 884 px.', ...(query.has('people') ? { by: dana } : {}) }, { kind: 'theirs', id: 'two', text: 'Done. The sidebar shows icons only below 884 px.' }], left: 0 }),
  'chat:models': () => [],
  'chat:git': () => undefined,
  'browser:state': () => ({ on: true, profiles: [], testing: { supported: true, profiles: [] } }),
  'shortcuts:runs': () => [],
  'shortcuts:history': () => [],
  'shortcuts:destinations': () => [],
}
// With `live=<port>`, tags, the task list and settings go to a real service through a local bridge.
const LIVE = ['chat:list', 'chat:assignPerson', 'people:photos', 'people:names', 'people:remove', 'chat:tag', 'tags:edit', 'tags:delete', 'settings:get', 'settings:set', 'chat:send', 'chat:schedule', 'chat:link', 'chat:mark', 'chat:delete']
const live = query.get('live')
const toLive = async (channel: string, args: readonly RendererArgument[]): Promise<unknown> => {
  const answer = (await (await fetch(`http://localhost:${live ?? ''}/call`, { method: 'POST', body: JSON.stringify({ channel, args }) })).json()) as { result?: unknown; error?: string; sessions: ChatSession[]; settings: Settings }
  sessions = answer.sessions
  settings = { ...settings, ...answer.settings }
  tell('settings:changed', settings)
  tell('chat:sessions', sessions)
  if (answer.error !== undefined) throw new Error(answer.error)
  return answer.result
}
if (live !== null) await toLive('chat:list', [])
const transport = {
  invoke: <Result,>(channel: string, ...args: readonly RendererArgument[]): Promise<Result> => {
    calls.set(channel, (calls.get(channel) ?? 0) + 1)
    if (live !== null && LIVE.includes(channel)) return toLive(channel, args) as Promise<Result>
    const answer = answers[channel]
    if (answer === undefined && !unknown.has(channel)) { unknown.add(channel); console.warn('[preview] unanswered', channel) }
    return Promise.resolve(answer?.(...args) as Result)
  },
  send: (channel: string, ...args: readonly RendererArgument[]): void => { if (live !== null && LIVE.includes(channel)) void toLive(channel, args); else void answers[channel]?.(...args) },
  listen: <Value,>(channel: string, said: (value: Value) => void): (() => void) => {
    const set = listeners.get(channel) ?? new Set()
    set.add(said as (value: unknown) => void)
    listeners.set(channel, set)
    // The service pushes the full list as soon as a window listens; general questions only ever come this way.
    if (channel === 'chat:sessions') void Promise.resolve().then(() => (said as (value: unknown) => void)(sessions))
    return () => set.delete(said as (value: unknown) => void)
  },
}
// GeckIt computers this one has paired with; `remote` draws the window as the first one's workspace shows it.
const computerNames = ['Studio Mac', 'office-mini', 'Lab Linux', 'render-box', 'Mac Pro', 'nas', 'gpu-1', 'gpu-2', 'build-1', 'build-2', 'Home iMac', 'Travel Air']
const saved: SavedServer[] = computerNames.slice(0, number('computers', 2)).map((name, index) => ({ server: { id: `computer-${String(index)}`, name, publicKey: '' }, device: '', key: '', signal: '', projects: [], manager: true }))
const connectionStorage: ConnectionStorage = { publicKey: () => Promise.resolve(''), sign: () => Promise.resolve(''), list: () => Promise.resolve(saved), remember: () => Promise.resolve(), forget: () => Promise.resolve(), name: () => Promise.resolve() }
const first = saved[0]
if (query.has('remote') && first !== undefined) window.geckitRemoteComputer = { server: first.server, state: 'connected', choices: saved, onChoose: (id) => { console.warn('[preview] chose computer', id) } }
// With `screen`, the host's screen is a drawn picture and every control order is kept in `preview.orders()`.
const orders: unknown[] = []
if (query.has('screen')) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 1440, height: 900 })
  const paint = canvas.getContext('2d')
  const draw = (): void => { if (paint === null) return; paint.fillStyle = '#1e3a5f'; paint.fillRect(0, 0, 1440, 900); paint.fillStyle = '#fff'; paint.font = '64px sans-serif'; paint.fillText(new Date().toLocaleTimeString(), 80, 160) }
  draw(); setInterval(draw, 500)
  Object.assign(window, { geckitScreen: {
    start: () => query.has('screenLocked') ? Promise.reject(new Error('The host is locked, and a locked computer shows nobody its screen. Unlock it, then try again.')) : Promise.resolve(canvas.captureStream(5)),
    stop: () => undefined,
    control: (order: unknown) => { orders.push(order); return Promise.resolve({ x: 0.5, y: 0.5 }) },
  } })
}
Object.assign(window, {
  geckit: { ...createRendererApi(transport, { platform: 'darwin', home: '/Users/alex', pathFor: () => '' }), connectionStorage },
  preview: {
    unknown: () => [...unknown],
    sessions: (next: ChatSession[]) => { sessions = next; tell('chat:sessions', sessions) },
    settings: () => settings,
    said: () => mySaid,
    here: (next: readonly Here[]) => { here = next; tell('here:changed', everyoneHere()) },
    calls: () => Object.fromEntries(calls),
    orders: () => orders,
  },
})

await import('./styles.css')
const { Chat } = await import('./chat/Chat')
const { Tips } = await import('./ui/Tips')
createRoot(document.getElementById('root')!).render(<StrictMode><Chat /><Tips /></StrictMode>)
