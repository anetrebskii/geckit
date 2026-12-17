import { describe, expect, it, vi } from 'vitest'

import { answerLines, appNamed, requestingSession, tasksFrom } from '../src/cli/start'
import type { holdClaude } from '../src/main/sessions/claude'
import type { Driver } from '../src/main/sessions/heard'
import { memoryNotes, Sessions, startsConversations } from '../src/main/sessions'
import { linksSaid, requestLinks } from '../src/core/requests'
import { START_LINK_KINDS } from '../src/shared/task-links'
import { linksOf, parentOf } from '../src/shared/task-links'
import type { Asking, SessionNotice, SessionsDeps } from '../src/main/sessions'
import type { ChatSession, SessionItem, SessionItems, SessionProvider } from '../src/shared/api'

/**
 * Conversations Claude asks GeckIt to start with `geckit start`: shown in the
 * conversation that asked, started only as the person answers, and answered
 * back to the command as one.
 */

const ROOT = '/work/app'
const OTHER = '/work/other'

function build(limit = 0, providers: readonly SessionProvider[] = [], beforeSend?: SessionsDeps['beforeSend']): {
  readonly sessions: Sessions
  readonly sent: string[]
  readonly rows: (readonly ChatSession[])[]
  readonly fanned: SessionItems[]
  readonly notices: SessionNotice[]
  readonly answered: [string, string][]
  readonly pauses: number[]
  readonly opened: Parameters<typeof holdClaude>[0][]
  hear: (ask: string, command: string) => void
} {
  const sent: string[] = []
  const answered: [string, string][] = []
  const pauses: number[] = []
  const opened: Parameters<typeof holdClaude>[0][] = []
  let heard: Parameters<typeof holdClaude>[1] | undefined
  const claude: typeof holdClaude = (options, hear) => {
    opened.push(options)
    heard = hear
    const driver: Driver = {
      send: (text) => sent.push(text),
      answer: (ask, answer) => answered.push([ask, String(answer)]),
      permit: () => undefined,
      control: async () => ({}),
      stop: () => undefined,
      end: () => Promise.resolve(),
    }
    return driver
  }
  const rows: (readonly ChatSession[])[] = []
  const fanned: SessionItems[] = []
  const notices: SessionNotice[] = []
  let created = 0
  const codex: SessionsDeps['codex'] = providers.includes('codex') ? {
    account: async () => ({ provider: 'codex', here: true, signedIn: true }),
    models: async () => [],
    create: async () => `codex:child-${created++}`,
    list: async () => [],
    read: async () => ({ items: [], tasks: [] }),
    turns: async () => [],
    search: async () => [],
    delete: async () => true,
    rename: () => undefined,
    hold: claude,
    dispose: () => undefined,
    goal: async () => null,
    setGoal: async () => { throw new Error('No goal expected') },
    clearGoal: async () => undefined,
    correct: async () => ({ ok: true, text: '' }),
  } : undefined
  const sessions = new Sessions({
    ...(beforeSend === undefined ? {} : { beforeSend }),
    ...(codex === undefined ? {} : { codex }),
    notes: memoryNotes(),
    changed: (all) => rows.push(all),
    items: (said) => fanned.push(said),
    account: () => undefined,
    notify: (notice) => notices.push(notice),
    claude,
    disk: { list: async () => [], read: async () => undefined, has: async () => false },
    claudeAccount: async () => ({ here: true, signedIn: true, plan: 'Max' }),
    claudeModels: async () => undefined,
    claudeProgram: async () => undefined,
    usage: async () => ({ windows: new Map() }),
    now: () => 1_000,
    limit: () => limit,
    later: (run, ms) => {
      pauses.push(ms)
      run()
      return () => undefined
    },
  })
  const hear = (ask: string, command: string): void =>
    heard?.({ items: [], gone: [], signals: [{ kind: 'asks', ask, wanted: { kind: 'command', command } }] })
  return { sessions, sent, rows, fanned, notices, answered, pauses, opened, hear }
}

const TASKS: Asking[] = [
  { project: 'app', root: ROOT, title: 'Fix the flaky test', text: 'Fix the flaky upload test.', goal: 'npm test passes' },
  { project: 'other', root: OTHER, title: 'Honour Retry-After', text: 'Honour Retry-After on 429.' },
]

const row = (rows: readonly (readonly ChatSession[])[], id: string): ChatSession | undefined => rows.at(-1)?.find((one) => one.id === id)
const request = (fanned: readonly SessionItems[]): Extract<SessionItem, { kind: 'request' }> | undefined =>
  fanned
    .flatMap((one) => one.items)
    .filter((item) => item.kind === 'request')
    .at(-1)

describe('a request to start conversations', () => {
  it('keeps requested child sessions blocked without transmitting task text or goals', async () => {
    let allowed = true
    const built = build(0, [], async () => { if (!allowed) throw new Error('Not sent.') })
    const asker = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'look around' })
    const requested = built.sessions.request(asker, TASKS, 'auto', new AbortController().signal)
    const card = request(built.fanned)?.id ?? ''
    allowed = false
    await built.sessions.startAll(card, 'mac')
    const response = await requested
    expect(built.sent).toEqual(['look around'])
    expect(response?.tasks.map((one) => one.answer)).toEqual(['queued', 'queued'])
    const child = response?.tasks[0]?.id ?? ''
    expect(row(built.rows, child)?.heldSend).toBe(true)
    allowed = true
    const resumed = await built.sessions.retry(child)
    expect(built.sent.at(-1)).toBe(TASKS[0]?.text)
    expect(resumed).not.toBe(child)
    expect(row(built.rows, resumed ?? '')?.queued?.[0]?.text).toBe('/goal npm test passes')
  })

  it('starts every task with no question or notice when asked to start them itself', async () => {
    const built = build()
    const asker = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'look around' })
    const said = await built.sessions.request(asker, TASKS, 'auto', new AbortController().signal, true)
    expect(said?.tasks.map((task) => task.answer)).toEqual(['started', 'started'])
    expect(built.notices).toHaveLength(0)
    expect(row(built.rows, said?.tasks[0]?.id ?? '')).toMatchObject({ parent: asker, title: 'Fix the flaky test' })
    expect(request(built.fanned)?.answer).toMatchObject({ how: 'answered' })
  })

  it('waits in the conversation that asked, and says so on its row and in a notice', async () => {
    const built = build()
    const asker = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'look around' })
    void built.sessions.request(asker, TASKS, 'auto', new AbortController().signal)
    expect(request(built.fanned)).toMatchObject({ tasks: [{ title: 'Fix the flaky test' }, { title: 'Honour Retry-After' }] })
    expect(request(built.fanned)?.answer).toBeUndefined()
    expect(row(built.rows, asker)).toMatchObject({ state: 'asks', stands: 'Wants to start 2 conversations' })
    expect(built.notices.at(-1)).toMatchObject({
      session: asker,
      title: 'Wants to start 2 conversations - app, other',
      asks: true,
      request: request(built.fanned)?.id,
    })
    expect(built.sessions.wanting()).toBe(1)
  })

  it('starts the ticked tasks with their notes and goals, refuses the rest, and answers all of them at once', async () => {
    const built = build()
    const asker = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'look around' })
    const answer = built.sessions.request(asker, TASKS, 'auto', new AbortController().signal)
    const id = request(built.fanned)?.id ?? ''
    await built.sessions.answerRequest(id, { start: [true, false], notes: ['use the fixture', 'ignored'], reply: 'later', where: 'mac' })
    const said = await answer
    expect(said?.tasks[0]).toMatchObject({ answer: 'started', note: 'use the fixture' })
    expect(said?.tasks[1]).toEqual({ answer: 'refused' })
    expect(said?.reply).toBe('later')
    expect(built.sent).toContain('Fix the flaky upload test.\n\nNote: use the fixture')
    const child = said?.tasks[0]?.id ?? ''
    expect(row(built.rows, child)?.goal?.condition).toBe('npm test passes')
    expect(row(built.rows, child)).toMatchObject({ parent: asker, title: 'Fix the flaky test', root: ROOT })
    expect(row(built.rows, asker)?.state).not.toBe('asks')
    expect(request(built.fanned)).toMatchObject({
      answer: { how: 'answered', where: 'mac', reply: 'later' },
      tasks: [{ started: child, note: 'use the fixture' }, { title: 'Honour Retry-After' }],
    })
    expect(request(built.fanned)?.tasks[1]?.started).toBeUndefined()
  })

  it('starts ticked tasks 3 to 10 s apart', async () => {
    const built = build()
    const asker = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'look around' })
    const answer = built.sessions.request(asker, TASKS, 'auto', new AbortController().signal)
    await built.sessions.answerRequest(request(built.fanned)?.id ?? '', { start: [true, true], notes: [], where: 'mac' })
    const said = await answer
    expect(said?.tasks.map((task) => task.answer)).toEqual(['started', 'started'])
    expect(built.pauses).toHaveLength(1)
    expect(built.pauses[0]).toBeGreaterThanOrEqual(3_000)
    expect(built.pauses[0]).toBeLessThanOrEqual(10_000)
  })

  it('begins the ticked tasks as conversations waiting for a slot where as many are working as the limit, and says so to the command', async () => {
    const built = build(1)
    const asker = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'look around' })
    const answer = built.sessions.request(asker, TASKS, 'auto', new AbortController().signal)
    await built.sessions.answerRequest(request(built.fanned)?.id ?? '', { start: [true, false], notes: [], where: 'mac' })
    const said = await answer
    const child = said?.tasks[0]?.id ?? ''
    expect(said?.tasks).toEqual([{ answer: 'queued', id: child, number: 2 }, { answer: 'refused' }])
    expect(built.sent).toEqual(['look around'])
    expect(row(built.rows, child)).toMatchObject({ waits: true, parent: asker, queued: [{ text: 'Fix the flaky upload test.' }, { text: '/goal npm test passes' }] })
    expect(request(built.fanned)?.tasks[0]).toMatchObject({ started: child })
  })

  it.each(['codex', 'claude'] as const)('inherits %s for each child and preserves title, project and linkage', async (provider) => {
    const built = build(0, ['codex'])
    const asker = await built.sessions.send({ provider, root: ROOT, mode: 'manual', text: 'look around' })
    const answer = built.sessions.request(asker, TASKS.map(({ goal: _goal, ...task }) => task), 'auto', new AbortController().signal)
    await built.sessions.startAll(request(built.fanned)?.id ?? '', 'mac')
    const said = await answer
    for (const [index, task] of TASKS.entries()) {
      const child = said?.tasks[index]?.id ?? ''
      expect(provider === 'codex' ? child.startsWith('codex:') : !child.includes(':')).toBe(true)
      expect(row(built.rows, child)).toMatchObject({ parent: asker, title: task.title, root: task.root })
    }
  })

  it('preserves an explicit supported provider choice', async () => {
    const built = build(0, ['codex'])
    const asker = await built.sessions.send({ provider: 'codex', root: ROOT, mode: 'manual', text: 'look around' })
    const answer = built.sessions.request(asker, TASKS.slice(1).map((task) => ({ ...task, provider: 'claude' })), 'auto', new AbortController().signal)
    await built.sessions.startAll(request(built.fanned)?.id ?? '', 'mac')
    const child = (await answer)?.tasks[0]?.id ?? ''
    expect(child.includes(':')).toBe(false)
    expect(row(built.rows, child)).toMatchObject({ title: 'Honour Retry-After', root: OTHER, parent: asker })
  })

  it('starts a child on the model and reasoning it was asked for', async () => {
    const built = build()
    const asker = await built.sessions.send({ provider: 'claude', root: ROOT, mode: 'manual', text: 'look around' })
    const answer = built.sessions.request(asker, [{ ...TASKS[1]!, model: 'opus', reasoning: 'high' }], 'auto', new AbortController().signal)
    await built.sessions.startAll(request(built.fanned)?.id ?? '', 'mac')
    await answer
    expect(built.opened.at(-1)).toMatchObject({ model: 'opus', reasoning: 'high' })
  })

  it('rejects unavailable providers instead of falling back to Claude', async () => {
    const built = build()
    await expect(built.sessions.send({ provider: 'plugin:missing', root: ROOT, mode: 'auto', text: 'Fix it' })).rejects.toThrow('Provider plugin:missing is not installed.')
    expect(built.sent).toEqual([])
  })

  it('retains provider and title when the child waits for a slot and later starts', async () => {
    const built = build(1, ['codex'])
    const asker = await built.sessions.send({ provider: 'codex', root: ROOT, mode: 'manual', text: 'look around' })
    const answer = built.sessions.request(asker, TASKS.slice(1), 'auto', new AbortController().signal)
    await built.sessions.startAll(request(built.fanned)?.id ?? '', 'mac')
    const said = await answer
    const child = said?.tasks[0]?.id ?? ''
    expect(said?.tasks[0]?.answer).toBe('queued')
    expect(child.startsWith('codex:')).toBe(true)
    expect(row(built.rows, child)).toMatchObject({ title: 'Honour Retry-After', root: OTHER, parent: asker, waits: true })
    built.sessions.carryOn(child)
    expect(row(built.rows, child)).toMatchObject({ title: 'Honour Retry-After', root: OTHER, parent: asker })
    await vi.waitFor(() => expect(built.sent).toContain('Honour Retry-After on 429.'))
    expect(row(built.rows, child)?.title).toBe('Honour Retry-After')
  })

  it('is withdrawn when the command stops waiting, and nothing starts', async () => {
    const built = build()
    const asker = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'look around' })
    const gone = new AbortController()
    const answer = built.sessions.request(asker, TASKS, 'auto', gone.signal)
    gone.abort()
    expect(await answer).toBeUndefined()
    expect(request(built.fanned)?.answer).toEqual({ how: 'withdrawn' })
    expect(row(built.rows, asker)?.state).not.toBe('asks')
    await built.sessions.startAll(request(built.fanned)?.id ?? '', 'mac')
    expect(built.sent).toEqual(['look around'])
  })

  it('lets GeckIt own start command through without a card', async () => {
    const built = build()
    await built.sessions.send({ root: ROOT, mode: 'manual', text: 'look around' })
    built.hear('ask-1', '~/.geckit/bin/geckit start --tasks tasks.json')
    expect(built.answered).toEqual([['ask-1', 'once']])
  })
})

describe('a request with tasks that start after others', () => {
  const STEPS: Asking[] = [
    { project: 'app', root: ROOT, title: 'Fix the API', text: 'Fix the API.' },
    { project: 'app', root: ROOT, title: 'Write tests', text: 'Write tests for the API.', goal: 'npm test passes', linked: [{ kind: 'after', task: 1 }] },
  ]

  it('starts the first and keeps the second waiting for it, with its goal, and answers with numbers', async () => {
    const built = build()
    const asker = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'look around' })
    const answer = built.sessions.request(asker, STEPS, 'auto', new AbortController().signal)
    await built.sessions.answerRequest(request(built.fanned)?.id ?? '', { start: [true, true], notes: [], where: 'mac' })
    const said = await answer
    const [first, second] = said?.tasks ?? []
    expect(first).toMatchObject({ answer: 'started' })
    expect(second).toMatchObject({ answer: 'queued', after: [`T-${String(first?.number)}`] })
    expect(typeof second?.number).toBe('number')
    expect(built.sent).toContain('Fix the API.')
    expect(built.sent).not.toContain('Write tests for the API.')
    const waiting = row(built.rows, second?.id ?? '')
    expect(linksOf(waiting ?? {}, 'after', 'out').map((one) => one.id)).toEqual([first?.id])
    expect(waiting?.goal?.condition).toBe('npm test passes')
    expect(parentOf(waiting ?? {})).toBe(asker)
  })

  it('does not hold a task for an earlier one the person refused, and says so', async () => {
    const built = build()
    const asker = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'look around' })
    const answer = built.sessions.request(asker, STEPS, 'auto', new AbortController().signal)
    await built.sessions.answerRequest(request(built.fanned)?.id ?? '', { start: [false, true], notes: [], where: 'mac' })
    const said = await answer
    expect(said?.tasks[0]).toEqual({ answer: 'refused' })
    expect(said?.tasks[1]).toMatchObject({ answer: 'started', refused: [{ kind: 'after', task: 1 }] })
    expect(said?.tasks[1]?.after).toBeUndefined()
    expect(built.sent).toContain('Write tests for the API.')
  })

  it('waits for a task already on the board', async () => {
    const built = build()
    const board = built.sessions.schedule({ root: ROOT, mode: 'auto', text: 'Planned work' })
    const asker = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'look around' })
    await built.sessions.list([ROOT])
    const answer = built.sessions.request(asker, [{ project: 'app', root: ROOT, title: 'After it', text: 'After it.', linked: [{ kind: 'after', id: board }] }], 'auto', new AbortController().signal)
    await built.sessions.answerRequest(request(built.fanned)?.id ?? '', { start: [true], notes: [], where: 'mac' })
    const said = await answer
    expect(said?.tasks[0]).toMatchObject({ answer: 'queued', after: ['T-1'] })
    expect(built.sent).not.toContain('After it.')
  })
})

describe('what a requested task links to, as the service reads it', () => {
  const held = { taskId: (asked: string) => { if (asked === 'T-1') return 'one'; if (asked === 'T-2') return 'two'; if (/^T-/.test(asked)) throw new Error(`No task ${asked} on this computer.`); return asked } }
  const listed = [{ id: 'one' }, { id: 'two', status: 'done' as const }]
  it('takes board tasks by number and earlier tasks of the request by position', () => {
    expect(linksSaid(held, listed, 'after', ['T-1', 1, 'T-1'], 1)).toEqual([{ kind: 'after', id: 'one' }, { kind: 'after', task: 1 }])
    expect(linksSaid(held, listed, 'after', undefined, 0)).toEqual([])
  })
  it('refuses a later or the same task, a task not here and, for a kind that waits, one already Done', () => {
    expect(linksSaid(held, listed, 'after', [2], 1)).toBe('after 2 must name an earlier task in this request.')
    expect(linksSaid(held, listed, 'after', ['T-9'], 0)).toBe('No task T-9 on this computer.')
    expect(linksSaid(held, listed, 'after', ['T-2'], 0)).toBe('T-2 is Done already.')
    expect(linksSaid(held, listed, 'after', 'T-1', 0)).toBe('after is a list of tasks: T-140, or the number of an earlier task in this request.')
  })
  it('reads every kind start takes from the field of its name, and never who started it', () => {
    expect(requestLinks(held, listed, { after: ['T-1'], from: ['T-1'] } as Parameters<typeof requestLinks>[2], 0)).toEqual([{ kind: 'after', id: 'one' }])
  })
  it('names no kind after a field a task already has', () => {
    const fields = ['project', 'text', 'title', 'goal', 'checklist', 'items', 'provider', 'started', 'note', 'linked', 'app', 'tasks', 'conversations', 'json']
    expect(START_LINK_KINDS.filter((kind) => fields.includes(kind))).toEqual([])
  })
})

describe('a request from a program outside any conversation', () => {
  const card = (rows: readonly (readonly ChatSession[])[]): ChatSession | undefined => rows.at(-1)?.find((one) => one.title.startsWith('Daykeeper:'))

  it('stands on the board as a card of its own in the first project, named after the program, and says so in a notice', () => {
    const built = build()
    void built.sessions.requestFromApp('Daykeeper', TASKS, 'auto', new AbortController().signal)
    expect(card(built.rows)).toMatchObject({ title: 'Daykeeper: 2 conversations', root: ROOT, state: 'asks', stands: 'Wants to start 2 conversations' })
    expect(request(built.fanned)).toMatchObject({ app: 'Daykeeper', tasks: [{ title: 'Fix the flaky test' }, { title: 'Honour Retry-After' }] })
    expect(built.notices.at(-1)).toMatchObject({ session: card(built.rows)?.id, title: 'Daykeeper wants to start 2 conversations - app, other', asks: true })
    expect(built.sent).toEqual([])
  })

  it('starts what is ticked with no parent, answers the program, and the card goes', async () => {
    const built = build()
    const answer = built.sessions.requestFromApp('Daykeeper', TASKS.slice(0, 1), 'auto', new AbortController().signal)
    const holder = card(built.rows)?.id ?? ''
    expect(card(built.rows)?.title).toBe('Daykeeper: Fix the flaky test')
    await built.sessions.answerRequest(request(built.fanned)?.id ?? '', { start: [true], notes: ['small'], where: 'mac' })
    const said = await answer
    const child = said?.tasks[0]?.id ?? ''
    expect(said?.tasks[0]).toMatchObject({ answer: 'started', note: 'small' })
    expect(built.sent).toEqual(['Fix the flaky upload test.\n\nNote: small'])
    expect(row(built.rows, child)).toMatchObject({ title: 'Fix the flaky test', root: ROOT })
    expect(row(built.rows, child)?.parent).toBeUndefined()
    expect(row(built.rows, holder)).toBeUndefined()
  })

  it('takes nothing typed into its card', async () => {
    const built = build()
    void built.sessions.requestFromApp('Daykeeper', TASKS, 'auto', new AbortController().signal)
    const holder = card(built.rows)?.id ?? ''
    await expect(built.sessions.send({ session: holder, root: ROOT, mode: 'auto', text: 'hello' })).rejects.toThrow('Answer the request first')
    expect(built.sent).toEqual([])
  })

  it('is refused when its card is deleted, and goes when the program stops waiting', async () => {
    const built = build()
    const refused = built.sessions.requestFromApp('Daykeeper', TASKS, 'auto', new AbortController().signal)
    await built.sessions.remove([card(built.rows)?.id ?? ''])
    expect(await refused).toEqual({ tasks: [{ answer: 'refused' }, { answer: 'refused' }] })
    expect(card(built.rows)).toBeUndefined()

    const gone = new AbortController()
    const withdrawn = built.sessions.requestFromApp('Daykeeper', TASKS, 'auto', gone.signal)
    expect(card(built.rows)).toBeDefined()
    gone.abort()
    expect(await withdrawn).toBeUndefined()
    expect(card(built.rows)).toBeUndefined()
    expect(built.sent).toEqual([])
  })
})

describe('which commands are GeckIt asking', () => {
  it.each([
    '~/.geckit/bin/geckit start --project app "Fix it"',
    '/Users/alex/.geckit/bin/geckit start --tasks tasks.json',
    '/Users/alex/.geckit/bin/geckit start --conversations list.json',
    '~/.geckit/bin/geckit-local start --project app "Fix it"',
    'C:/Users/anton/.geckit/bin/geckit start --project app "Fix it"',
    '"C:/Users/John Smith/.geckit/bin/geckit" start --project app "Fix it"',
    '"/Users/john smith/.geckit/bin/geckit-local" start --tasks tasks.json',
    "C:/Users/anton/.geckit/bin/geckit-local start --conversations - <<'EOF'\n[]\nEOF",
    "~/.geckit/bin/geckit start --tasks - <<'EOF'\n[{\"project\": \"app\", \"text\": \"a; b\"}]\nEOF",
  ])('lets through %s', (command) => expect(startsConversations(command)).toBe(true))

  it.each([
    '~/.geckit/bin/geckit start --project app x && rm -rf ~',
    '~/.geckit/bin/geckit start --project app $(whoami)',
    "~/.geckit/bin/geckit start --tasks - <<'EOF'\n[]\nEOF\nrm -rf ~\nEOF",
    '~/.geckit/bin/geckit sessions',
    'geckit start --project app x',
    'C:\\Users\\anton\\.geckit\\bin\\geckit start --project app x',
    'C:/Users/anton/.geckit/bin/geckit.cmd start --project app x',
    'C:/Users/John Smith/.geckit/bin/geckit start --project app x',
    '"C:/Users/John Smith/.geckit/bin/geckit" start --project app x && rm -rf ~',
  ])('asks about %s', (command) => expect(startsConversations(command)).toBe(false))
})

describe('geckit start', () => {
  it('reads one task from its flags', () => {
    expect(tasksFrom(['--project', 'app', '--goal', 'tests pass', 'Fix', 'it'], () => '')).toEqual([
      { project: 'app', text: 'Fix it', goal: 'tests pass' },
    ])
  })

  it('reads a batch from a file and says what is wrong with one', () => {
    expect(tasksFrom(['--conversations', 'x.json'], () => '[{"project":"app","text":"a"},{"project":"app","text":" "}]')).toBe('Conversation 2 has no text.')
    expect(tasksFrom(['--tasks', 'x.json'], () => JSON.stringify(Array(21).fill({ project: 'a', text: 'b' })))).toBe('At most 20 conversations at once.')
    expect(tasksFrom(['--tasks', '-'], () => '{')).toBe('stdin is not a JSON array of conversations.')
  })

  it('detects Codex origin before an inherited Claude session variable', () => {
    expect(requestingSession({ CODEX_THREAD_ID: 'thread', CLAUDE_CODE_SESSION_ID: 'claude-parent' })).toBe('codex:thread')
    expect(requestingSession({ CLAUDE_CODE_SESSION_ID: 'claude-parent' })).toBe('claude-parent')
    expect(requestingSession({})).toBeUndefined()
  })

  it('reads the program asking from --app and keeps it out of the text', () => {
    expect(appNamed(['--app', 'Daykeeper', '--project', 'app', 'Fix'])).toBe('Daykeeper')
    expect(appNamed(['--project', 'app', 'Fix'])).toBeUndefined()
    expect(appNamed(['--app', '--project', 'app'])).toBe('')
    expect(appNamed(['--app'])).toBe('')
    expect(tasksFrom(['--app', 'Daykeeper', '--project', 'app', 'Fix', 'it'], () => '')).toEqual([{ project: 'app', text: 'Fix it' }])
  })

  it('reads explicit providers from flags and batches', () => {
    expect(tasksFrom(['--project', 'app', '--provider', 'codex', 'Fix it'], () => '')).toEqual([{ project: 'app', text: 'Fix it', provider: 'codex' }])
    expect(tasksFrom(['--tasks', '-'], () => '[{"project":"app","provider":"plugin:codex-mirror","text":"Fix it"}]')).toEqual([{ project: 'app', text: 'Fix it', provider: 'plugin:codex-mirror' }])
    expect(tasksFrom(['--project', 'app', '--provider', 'missing', 'Fix it'], () => '')).toBe('Conversation 1: unsupported provider missing.')
  })

  it('reads --after from flags and checks that a batch names only earlier conversations', () => {
    expect(tasksFrom(['--project', 'app', '--after', 'T-140, T-141', 'Fix it'], () => '')).toEqual([{ project: 'app', text: 'Fix it', after: ['T-140', 'T-141'] }])
    expect(tasksFrom(['--tasks', '-'], () => '[{"project":"app","text":"a"},{"project":"app","text":"b","after":[1,"T-3"]}]')).toEqual([{ project: 'app', text: 'a' }, { project: 'app', text: 'b', after: [1, 'T-3'] }])
    expect(tasksFrom(['--tasks', '-'], () => '[{"project":"app","text":"a","after":[1]}]')).toBe('Conversation 1: after 1 must name an earlier conversation.')
    expect(tasksFrom(['--tasks', '-'], () => '[{"project":"app","text":"a","after":"T-1"}]')).toBe('Conversation 1: after is a list of tasks, T-140 or the number of an earlier conversation.')
  })

  it('names each task by its number, with what it waits for and what it no longer waits for', () => {
    const answer = { ok: true, tasks: [{ answer: 'started' as const, id: 'abc', number: 7 }, { answer: 'queued' as const, id: 'def', number: 8, after: ['T-7'] }, { answer: 'started' as const, id: 'ghi', number: 9, refused: [{ kind: 'after' as const, task: 4 }] }] }
    expect(answerLines(answer, false)).toBe('1 Started T-7 abc\n2 Queued T-8 def, blocked by T-7\n3 Started T-9 ghi, no longer waits for 4, which was refused')
  })

  it('prints a line per task in the order sent, then the reply', () => {
    const answer = { ok: true, tasks: [{ answer: 'started' as const, id: 'abc', note: 'n' }, { answer: 'refused' as const }], reply: 'r' }
    expect(answerLines(answer, false)).toBe('1 Started abc: n\n2 Refused\nReply: r')
    expect(JSON.parse(answerLines(answer, true))).toEqual({
      tasks: [
        { task: 1, answer: 'started', id: 'abc', note: 'n' },
        { task: 2, answer: 'refused' },
      ],
      reply: 'r',
    })
  })
})
