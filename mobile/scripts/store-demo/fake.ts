import { DEFAULT_MANAGER_CONFIG, MANAGER_MAIN_THREAD } from '../../../client/src/shared/manager.ts'
import { DEFAULT_SETTINGS } from '../../../client/src/shared/api.ts'
const H = '/Users/demo'
const P = (n: string) => `${H}/Projects/${n}`
const now = Date.now()
const README = '# pinch\n\nShrink images from the command line. JPEG, PNG and WebP in, smaller files out.\n\n## Install\n\n```sh\nnpm install -g pinch\n```\n\n## Use\n\n```sh\npinch photos/*.jpg --quality 80 --out small/\n```\n\n## Options\n\n| Option | What it does |\n| --- | --- |\n| `--quality` | 1 to 100, 80 by default |\n| `--format` | `jpeg`, `png` or `webp` |\n| `--max-width` | Resize images wider than this, keeping the aspect ratio |\n| `--out` | Folder to write to |\n\nImages narrower than `--max-width` are left at their size.\n'
const min = 60_000
const log: string[] = ((window as any).__calls = [])
const settings = { ...DEFAULT_SETTINGS, projects: [P('trailmap'), P('pinch'), P('standup-bot')], analyticsAsked: true, analytics: false, sendErrors: false, theme: (new URLSearchParams(location.search).get('theme') ?? 'light') }
const S = (o: any) => ({ here: true, mode: 'auto', model: 'claude-opus-5-5', at: now, state: 'idle', ...o })
export const sessions: any[] = [
  S({ id: 's1', root: P('trailmap'), title: 'Trail difficulty ratings', stands: 'Wants to change prisma/schema.prisma', state: 'asks', at: now - 20_000, goal: { condition: 'The migration computes difficulty from gain and length', checks: 0 }, checklist: { from: { id: 'c1', name: 'Feature' }, items: [
    { id: 'i1', title: 'Trail model has a difficulty field', check: 'command', command: 'npx prisma validate', state: 'passed' },
    { id: 'i2', title: 'The migration computes difficulty from gain and length', description: 'Easy under 300 m gain and 8 km, hard over 900 m or 20 km', check: 'command', command: 'npm test -- difficulty' },
    { id: 'i3', title: 'Each trail card shows its badge', check: 'review' },
    { id: 'i4', title: 'Badge colours approved', check: 'person' },
    { id: 'i5', title: 'All tests pass', check: 'command', command: 'npm test', final: true },
  ] } }),
  S({ id: 's2', root: P('trailmap'), title: 'Offline trail pages', stands: 'Running npx lighthouse http://localhost:3000/trail/12', state: 'working', at: now - 5_000 }),
  S({ id: 's3', root: P('pinch'), title: 'Add --max-width flag', stands: 'Added --max-width and documented it in README.md.', state: 'unread', at: now - 25 * min }),
  S({ id: 's10', root: P('standup-bot'), title: 'Weekly summary to #team', stands: 'Waiting for a slot', state: 'idle', at: now - 40 * min, queued: [{ id: 'q1', text: 'Post a weekly summary every Friday at 16:00', images: 0 }], waits: true }),
  S({ id: 's4', root: P('standup-bot'), title: 'Retry failed Slack posts', stands: 'Needs a bot token with the chat:write scope in .env', state: 'idle', at: now - 70 * min }),
  S({ id: 's5', root: P('pinch'), title: 'WebP output', stands: 'pinch now writes WebP with --format webp.', state: 'idle', at: now - 5 * 60 * min, status: 'done' }),
  S({ id: 's6', root: P('trailmap'), title: 'Elevation chart on trail page', stands: 'The chart reads the GPX track and marks each climb.', state: 'idle', at: now - 26 * 60 * min, status: 'done' }),
  S({ id: 's7', root: P('standup-bot'), title: 'Post standup at 9:30 local time', stands: 'Each team member gets the prompt in their own time zone.', state: 'idle', at: now - 30 * 60 * min, status: 'done' }),
  S({ id: 's8', root: P('trailmap'), title: 'Dark map tiles', stands: 'Use the dark tile set when the system is dark', state: 'idle', at: now - 50 * 60 * min, status: 'todo' }),
  S({ id: 's9', root: P('pinch'), title: 'AVIF support', stands: 'Writing the AVIF encoder in src/formats/avif.ts', state: 'working', at: now - 60_000, checklist: { items: [{ id: 'v1', title: 'pinch --format avif writes a valid AVIF', check: 'command', command: 'npm test -- avif' }, { id: 'v2', title: 'README documents --format avif', check: 'review' }, { id: 'v3', title: 'All tests pass', check: 'command', command: 'npm test', final: true }] } }),
]
export const items: Record<string, any[]> = {
  s1: [
    { kind: 'mine', id: 'a1', text: 'Add difficulty ratings to trails: easy, moderate or hard, computed from elevation gain and length.', at: now - 9 * min },
    { kind: 'theirs', id: 'a2', text: 'I will add a `difficulty` field to the Trail model, compute it in a migration from elevation gain and length, and show it as a badge on the trail card.', at: now - 8 * min },
    { kind: 'did', id: 'a3', what: 'Read prisma/schema.prisma', path: 'prisma/schema.prisma' },
    { kind: 'did', id: 'a4', what: 'Read src/components/TrailCard.tsx', path: 'src/components/TrailCard.tsx' },
    { kind: 'card', id: 'a5', card: { kind: 'permission', title: 'Wants to change prisma/schema.prisma', detail: 'model Trail {\n  id         Int    @id\n  name       String\n  lengthKm   Float\n  gainM      Int\n+ difficulty Difficulty @default(MODERATE)\n}\n\n+enum Difficulty {\n+  EASY\n+  MODERATE\n+  HARD\n+}', where: 'in trailmap' } },
  ],
  s2: [
    { kind: 'mine', id: 'b1', text: 'Make trail pages work offline: cache the page, the map tiles and the photos.' },
    { kind: 'theirs', id: 'b2', text: 'Added a service worker in `public/sw.js` that caches the trail page, its map tiles and photos on first visit. Now checking the page with Lighthouse.' },
    { kind: 'wrote', id: 'b3', paths: ['public/sw.js', 'src/app/trail/[id]/page.tsx'] },
    { kind: 'did', id: 'b4', what: 'Ran npx lighthouse http://localhost:3000/trail/12 --preset=desktop', live: true },
  ],
  s3: [
    { kind: 'mine', id: 'c1', text: 'Add a --max-width flag that resizes images wider than it.' },
    { kind: 'theirs', id: 'c2', text: 'Added `--max-width` and documented it in `README.md`. Images wider than it are resized with their aspect ratio kept; narrower ones are left alone. All 42 tests pass.' },
  ],
  s4: [
    { kind: 'mine', id: 'd1', text: 'Retry Slack posts that fail with a 5xx, three times with backoff.' },
    { kind: 'theirs', id: 'd2', text: 'The retry is in `src/post.ts`. I need a bot token with the `chat:write` scope in `.env` before I can test it against the real workspace.' },
  ],
  s5: [{ kind: 'theirs', id: 'e1', text: 'Done: pinch now writes WebP with `--format webp`.' }],
}
const mgr = S({ id: 'mgr', root: H, title: 'Manager', stands: 'Started AVIF support in pinch.', manager: true, at: now - 2 * min })
items.mgr = [
  { kind: 'mine', id: 'm1', text: 'What needs me right now?', at: now - 6 * min },
  { kind: 'theirs', id: 'm2', text: 'Two things:\n\n1. **Trail difficulty ratings** (trailmap) wants to add a `difficulty` field to `prisma/schema.prisma`. The change matches the checklist, so Allow once is safe.\n2. **Retry failed Slack posts** (standup-bot) is blocked on a bot token with the `chat:write` scope in `.env`.\n\n**Offline trail pages** is running Lighthouse and needs nothing from you.', at: now - 6 * min },
  { kind: 'mine', id: 'm3', text: 'Start AVIF support in pinch with the Feature checklist, and tell me when it is done.', at: now - 3 * min },
  { kind: 'theirs', id: 'm4', text: 'Started **AVIF support** in pinch with the Feature checklist. I will follow it and write here when it is done.', at: now - 2 * min },
]
const threads = [
  { id: MANAGER_MAIN_THREAD, title: 'GeckIt', provider: 'claude', model: '', labels: {}, session: 'mgr', conversation: mgr, state: 'idle', owns: ['s9', 's1'], at: now - 2 * min },
  { id: 'slack:1', place: 'Slack', title: 'Release checklist for 2.4', provider: 'claude', model: '', labels: { From: 'Dana' }, from: 'Dana', session: 'mgr2', state: 'idle', owns: [], at: now - 50 * min },
  { id: 'tg:1', place: 'Telegram', title: 'Morning summary', provider: 'claude', model: '', labels: {}, session: 'mgr3', state: 'idle', owns: [], at: now - 9 * 60 * min },
]
const managerView: any = { appChat: true, config: { ...DEFAULT_MANAGER_CONFIG, enabled: true }, state: 'idle', session: mgr, workers: sessions.filter((one) => ['s1', 's2', 's9', 's3'].includes(one.id)), activity: [], providers: [], decisions: [], queued: 0, threads }
const listeners = new Set<(e: { name: string; args: unknown[] }) => void>()
export const emit = (name: string, ...args: unknown[]) => { for (const l of listeners) l({ name, args }) }
;(window as any).__emit = emit
;(window as any).__sessions = sessions
;(window as any).__items = items
const answers: Record<string, (...a: any[]) => unknown> = {
  'service:about': () => ({ platform: 'darwin', home: H, version: '1.289.0' }),
  'service:bootstrap': () => ({ platform: 'darwin', home: H, version: '1.289.0' }),
  'link:can': () => { throw new Error('Unknown GeckIt method.') },
  'settings:get': () => settings,
  'settings:set': (c: any) => Object.assign(settings, c),
  'chat:list': () => sessions,
  'chat:items': (id: string) => items[id] ?? [],
  'chat:turns': (id: string) => ({ items: items[id] ?? [], left: 0 }),
  'chat:exists': () => true,
  'chat:file': (_r: string, p: string) => ({ kind: 'markdown', text: README }),
  'chat:watching': () => undefined, 'chat:repo': () => undefined,
  'lineup:state': () => ({ working: 2, limit: 6 }),
  'employees:list': () => ({ employees: [] }),
  'manager:view': () => managerView,
  'channels:view': () => ({ channels: [], failures: [] }),
  'chat:plan': () => ({ fiveHour: { part: 0.23, resetsAt: now + 3 * 60 * min }, sevenDay: { part: 0.41, resetsAt: now + 2 * 24 * 60 * min } }),
  'chat:plans': () => [{ place: '', plan: 'Max', usage: { fiveHour: { part: 0.23, resetsAt: now + 3 * 60 * min }, sevenDay: { part: 0.41, resetsAt: now + 2 * 24 * 60 * min } } }],
  'chat:account': (p: string) => ({ here: true, signedIn: true, plan: 'Max', provider: p }),
  'speech:model': () => ({ state: 'ready', received: 1, total: 1 }),
  'chat:waiting': (id: string) => { const c = (items[id] ?? []).find((i) => i.kind === 'card' && !i.card.answered); return c && { ...c, card: { ...c.card, detail: undefined } } },
  'hosts:list': () => [], 'hosts:prompts': () => [], 'chat:listStatus': () => [],
}
export const fake = {
  call: async (name: string, ...args: unknown[]) => {
    const a = answers[name]
    log.push(name + ' ' + JSON.stringify(args).slice(0, 120) + (a ? '' : ' (default)'))
    if (a) return a(...args)
    return (window as any).__default?.(name, ...args)
  },
  on: (l: any) => { listeners.add(l); return () => listeners.delete(l) },
}
