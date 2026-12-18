import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { holdClaude } from '../src/main/sessions/claude'
import { llmProvider } from '../src/main/sessions/provider'
import type { LlmProvider } from '../src/main/sessions/provider'
import { claudeState, goalOf, readClaude } from '../src/main/sessions/claude-read'
import type { GoalRead } from '../src/main/sessions/claude-read'
import type { Found } from '../src/main/sessions/disk'
import type { Ran, runShell } from '../src/main/sessions/shell'
import type { Driver, Heard, Signal } from '../src/main/sessions/heard'
import { memoryNotes, Sessions, withMoves } from '../src/main/sessions'
import type { SessionNotice, SessionsDeps } from '../src/main/sessions'
import type { BackgroundTask, ChatSession, ClaudeAccount, SessionItem, SessionItems, SessionMode, SessionProvider } from '../src/shared/api'
import { letsGo } from '../src/shared/api'
import { providerChange } from '../src/main/provider-changes'
import { VPN_IP_UNAVAILABLE_ERROR, vpnIpMismatchError } from '../src/shared/vpn-ip'

vi.mock('../src/main/sessions/account', () => ({
  claudeAccount: async (): Promise<ClaudeAccount> => ({ here: true, signedIn: true, plan: 'Max' }),
  claudeProgram: async () => undefined,
}))

/**
 * What a conversation does, with nothing of the tool in it.
 *
 * `Sessions` takes the outside world as dependencies for this reason: the
 * process, the disk and the account are all replaced here, so what is being
 * checked is the rule about when something is asked, what a row says while it
 * waits, and what happens to a card once it is answered.
 */

const ROOT = '/work/app'

interface Fake {
  readonly made: { root: string; id: string; resume: boolean; mode: SessionMode; model?: string }[]
  readonly sent: { text: string; images?: readonly unknown[]; before?: readonly string[] }[]
  readonly answered: [string, string][]
  readonly permitted: [string, readonly string[]][]
  /** Requests on the control channel, and what the tool says back to each kind. */
  readonly controls: Readonly<Record<string, unknown>>[]
  readonly answers: Record<string, Readonly<Record<string, unknown>>>
  stopped: number
  ended: number
  closing: Promise<void>
  hear(heard: Partial<Heard>): void
}

function fakeClaude(inject?: Driver['inject']): { claude: typeof holdClaude; fake: Fake } {
  let heard: ((heard: Heard) => void) | undefined
  const fake: Fake = {
    made: [],
    sent: [],
    answered: [],
    permitted: [],
    controls: [],
    answers: {},
    stopped: 0,
    ended: 0,
    closing: Promise.resolve(),
    hear: (said) => heard?.({ items: [], gone: [], signals: [], ...said }),
  }
  const claude: typeof holdClaude = (options, hear) => {
    fake.made.push({ ...options })
    heard = hear
    const driver: Driver = {
      ...(inject === undefined ? {} : { inject }),
      send: (text, images, before) =>
        fake.sent.push({
          text,
          ...(images === undefined ? {} : { images }),
          ...(before === undefined || before.length === 0 ? {} : { before }),
        }),
      answer: (ask, answer) => fake.answered.push([ask, String(answer)]),
      permit: (mode, again) => fake.permitted.push([mode, again]),
      control: async (request) => {
        fake.controls.push(request)
        return fake.answers[String(request['subtype'])] ?? {}
      },
      stop: () => (fake.stopped += 1),
      end: () => {
        fake.ended += 1
        return fake.closing
      },
    }
    return driver
  }
  return { claude, fake }
}

function heldCodex(id: string, over: Partial<NonNullable<SessionsDeps['codex']>> = {}): { codex: NonNullable<SessionsDeps['codex']>; fake: Fake } {
  const held = fakeClaude()
  return {
    fake: held.fake,
    codex: fakeCodex({
      create: async () => id,
      list: async () => [{ id, root: ROOT, title: 'Reviewed task', stands: '', at: 1_000, driven: true }],
      read: async () => ({ items: [], tasks: [] }),
      hold: held.claude,
      ...over,
    }),
  }
}

interface Built {
  readonly sessions: Sessions
  readonly fake: Fake
  readonly rows: (readonly ChatSession[])[]
  readonly fanned: SessionItems[]
  readonly notes: SessionNotice[]
}

function build(over: Partial<SessionsDeps> = {}, inject?: Driver['inject']): Built {
  const { claude, fake } = fakeClaude(inject)
  const rows: (readonly ChatSession[])[] = []
  const fanned: SessionItems[] = []
  const notes: SessionNotice[] = []
  const sessions = new Sessions({
    notes: memoryNotes(),
    changed: (all) => rows.push(all),
    items: (said) => fanned.push(said),
    account: () => undefined,
    notify: (notice) => notes.push(notice),
    claude,
    disk: { list: async () => [], read: async () => undefined, has: async () => false },
    claudeAccount: async () => ({ here: true, signedIn: true, plan: 'Max' }),
    claudeModels: async () => undefined,
    claudeProgram: async () => undefined,
    usage: async () => ({ windows: new Map() }),
    now: () => 1_000,
    ...over,
  })
  return { sessions, fake, rows, fanned, notes }
}

function fakeCodex(over: Partial<NonNullable<SessionsDeps['codex']>>): NonNullable<SessionsDeps['codex']> {
  return {
    account: async () => ({ provider: 'codex', here: true, signedIn: true }),
    models: async () => undefined,
    create: vi.fn<NonNullable<SessionsDeps['codex']>['create']>(),
    list: async () => [],
    read: async () => undefined,
    turns: async () => [],
    search: async () => [],
    delete: async () => false,
    rename: () => undefined,
    hold: fakeClaude().claude,
    dispose: () => undefined,
    goal: async () => null,
    setGoal: vi.fn<NonNullable<SessionsDeps['codex']>['setGoal']>(),
    clearGoal: async () => undefined,
    correct: async () => ({ ok: true, text: '' }),
    ...over,
  }
}

const last = <T>(all: readonly T[]): T | undefined => all.at(-1)
const of = (all: readonly (readonly ChatSession[])[], id: string): ChatSession | undefined =>
  last(all)?.find((one) => one.id === id)

describe('per-task goal safeguards', () => {
  const condition = 'Verify the requested result.'

  async function goalTask(built: Built): Promise<string> {
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'Do the work' })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: `/goal ${condition}` })
    return id
  }

  it('warns once, stops only on the fifth goal check, and leaves later work parked until Resume', async () => {
    const built = build()
    const id = await goalTask(built)
    const held = (reason: string, hook = condition) => built.fake.hear({ signals: [{ kind: 'held', hook, reason }] })
    held('Waiting for the user')
    held('One ordinary hook failed', 'lint')
    held('The login page is still open')
    held('The account is not signed in')
    expect(of(built.rows, id)?.goalWarning).toContain('Three checks')
    expect(built.fake.stopped).toBe(0)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Queued work' })
    held('Still awaiting the person')
    held('The page still asks for a login')
    expect(of(built.rows, id)?.goalPause).toContain('Five checks')
    expect(built.notes.filter((notice) => notice.title.startsWith('Goal may be stuck'))).toHaveLength(1)
    expect(built.fake.stopped).toBe(1)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'stopped' }] })
    built.sessions.carryOn(id)
    expect(await built.sessions.retryWithReceipt(id)).toMatchObject({ status: 'blocked' })
    expect(of(built.rows, id)?.queued?.map((one) => one.text)).toEqual(['Queued work'])
    await built.sessions.resumeGoalSafeguard(id)
    expect(built.fake.sent.at(-1)?.text).toBe('continue')
    expect(of(built.rows, id)?.goalPause).toBeUndefined()
    held('The first check after resuming')
    expect(of(built.rows, id)?.goalWarning).toBeUndefined()
    built.sessions.dispose()
  })

  it('ignores old CI history, then counts five fresh failures on the current head', async () => {
    const entry = { type: 'attachment', timestamp: new Date(500).toISOString(), attachment: { type: 'goal_status', condition, met: false, reason: 'Verify Pull Request fails at https://github.com/org/project/actions/runs/1/job/2' } }
    const read = goalOf([{ ...entry, attachment: { ...entry.attachment, sentinel: true } }, entry, entry, entry, entry, entry])
    const built = build({ disk: { list: async () => [], read: async () => undefined, has: async () => false, goal: async () => read } })
    const id = await goalTask(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(of(built.rows, id)?.goal?.checks).toBe(5))
    expect(of(built.rows, id)?.goalPause).toBeUndefined()
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Check the new head' })
    built.fake.hear({ signals: [{ kind: 'task', task: { id: 'ci', kind: 'monitor', what: 'PR CI checks on d7aae8462', status: 'running', started: 1000 } }] })
    const check = (reason: string) => built.fake.hear({ signals: [{ kind: 'said', text: reason }, { kind: 'held', hook: condition, reason }] })
    for (let i = 0; i < 5; i++) check(entry.attachment.reason)
    for (let i = 0; i < 6; i++) check('The build job is still running')
    for (let i = 0; i < 5; i++) check('CI failed on commit 9c7a6b417')
    expect(of(built.rows, id)?.goalWarning).toBeUndefined()
    expect(of(built.rows, id)?.goalPause).toBeUndefined()
    for (let i = 1; i <= 4; i++) check(`CI failed on commit d7aae8462, attempt ${String(i)}`)
    expect(of(built.rows, id)?.goalPause).toBeUndefined()
    check('CI failed on commit d7aae8462, attempt 5')
    expect(of(built.rows, id)?.goalPause).toContain('Five checks')
    built.sessions.dispose()
  })

  it('pauses on consecutive identical replies to distinct failed goal checks', async () => {
    const built = build()
    const id = await goalTask(built)
    const reply = { kind: 'said' as const, text: 'Waiting for your answer.' }
    const check = (checks: number): Signal => ({ kind: 'goal', goal: { condition, checks } })
    built.fake.hear({ signals: [reply, check(1), check(1)] })
    expect(built.fake.stopped).toBe(0)
    built.fake.hear({ signals: [reply, check(2)] })
    expect(of(built.rows, id)?.goalPause).toContain('repeated')
    expect(built.fake.stopped).toBe(1)
    built.sessions.dispose()
  })

  it('takes a message the person types into a paused goal as Resume, keeping automatic work queued', async () => {
    const built = build()
    const id = await goalTask(built)
    for (let check = 0; check < 5; check++) built.fake.hear({ signals: [{ kind: 'held', hook: condition, reason: 'The login page is still open' }] })
    expect(of(built.rows, id)?.goalPause).toContain('Five checks')
    const typed = { session: id, root: ROOT, mode: 'manual' as const, text: 'Skip the sign-in step and finish the rest.' }
    const sent = built.fake.sent.length
    const resume = built.sessions.resumeGoalSafeguard(id, typed)
    expect(built.fake.sent).toHaveLength(sent)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'stopped' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Queued work' }).catch(() => undefined)
    built.sessions.linkCompleted(id, 'GeckIt: Browser tab returned.')
    await resume
    expect(built.fake.sent.slice(sent).map((one) => one.text)).toEqual([typed.text])
    expect(of(built.rows, id)?.goalPause).toBeUndefined()
    expect(of(built.rows, id)?.queued?.map((one) => one.text)).toEqual(['GeckIt: Browser tab returned.'])
    built.sessions.dispose()
  })

  it('sends the reply once after the stop timeout if the driver never acknowledges Stop', async () => {
    vi.useFakeTimers()
    const built = build()
    try {
      const id = await goalTask(built)
      for (let check = 0; check < 5; check++) built.fake.hear({ signals: [{ kind: 'held', hook: condition, reason: 'Pending' }] })
      const sent = built.fake.sent.length
      const resume = built.sessions.resumeGoalSafeguard(id, { session: id, root: ROOT, mode: 'manual', text: 'Change direction' })
      await vi.advanceTimersByTimeAsync(4_999)
      expect(built.fake.sent).toHaveLength(sent)
      await vi.advanceTimersByTimeAsync(1)
      await resume
      expect(built.fake.sent.slice(sent).map((one) => one.text)).toEqual(['Change direction'])
    } finally {
      built.sessions.dispose()
      vi.useRealTimers()
    }
  })

  it('keeps a browser handoff paused across restart and queues returned context until Resume', async () => {
    const saved = memoryNotes()
    const built = build({ notes: saved })
    const id = await goalTask(built)
    const link = 'https://example.test/'
    expect(built.sessions.goalBrowserSignIn(id, 'work', 12, { link, expires: 10_000 })).toBe(true)
    expect(built.sessions.goalSignInLink(id)).toBe(link)
    expect(JSON.stringify(saved.all())).not.toContain(link)
    expect(of(built.rows, id)?.goalPause).toContain('browser tab 12')
    built.fake.hear({ signals: [{ kind: 'ended', how: 'stopped' }] })
    const returned = 'GeckIt: Browser tab returned: tab 12 in geckit:work.'
    built.sessions.linkCompleted(id, returned)
    expect(built.sessions.goalSignInLink(id)).toBeUndefined()
    expect(built.fake.sent.at(-1)?.text).toContain('/goal')
    built.sessions.dispose()

    const restarted = build({ notes: saved, disk: {
      list: async () => [{ id, title: 'Result', stands: '', at: 1_000, driven: false }],
      read: async () => undefined,
      has: async () => true,
    } })
    const listed = await restarted.sessions.list([ROOT])
    restarted.sessions.carryOn(id)
    expect(restarted.fake.sent).toHaveLength(0)
    expect(listed.find((one) => one.id === id)?.goalPause).toContain('Browser tab returned')
    await restarted.sessions.resumeGoalSafeguard(id)
    expect(restarted.fake.sent).toEqual([{ text: returned }])
    expect(of(restarted.rows, id)?.queued).toBeUndefined()
    restarted.sessions.dispose()
  })

  it('pauses Codex natively at the time limit and only reactivates it on Resume', async () => {
    vi.useFakeTimers({ now: 1_000 })
    const id = 'codex:safeguard'
    const pauseGoal = vi.fn(async () => undefined)
    const resumeGoal = vi.fn(async () => undefined)
    const active = { threadId: 'safeguard', objective: condition, status: 'active' as const, tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 1, updatedAt: 1 }
    const { codex, fake } = heldCodex(id, { pauseGoal, resumeGoal, setGoal: async () => active, goal: async () => active })
    const built = build({ codex, goalWorkMinutes: () => 1, now: Date.now })
    try {
      await built.sessions.send({ root: ROOT, provider: 'codex', mode: 'manual', text: 'Do the work', goal: condition })
      await vi.advanceTimersByTimeAsync(60_000)
      expect(pauseGoal).toHaveBeenCalledWith(id)
      expect(fake.stopped).toBe(1)
      fake.hear({ signals: [{ kind: 'ended', how: 'stopped' }] })
      expect(resumeGoal).not.toHaveBeenCalled()
      await built.sessions.resumeGoalSafeguard(id)
      expect(resumeGoal).toHaveBeenCalledExactlyOnceWith(id)
      expect(fake.sent.at(-1)?.text).toBe('continue')
    } finally {
      built.sessions.dispose()
      vi.useRealTimers()
    }
  })

  it('counts work across turns and suspends the allowance at a native question', async () => {
    vi.useFakeTimers({ now: 1_000 })
    const built = build({
      goalWorkMinutes: () => 1,
      now: Date.now,
      disk: { list: async () => [], read: async () => undefined, has: async () => false, goal: async () => ({ goal: { condition, checks: 0 } }) },
    })
    try {
      const id = await goalTask(built)
      await vi.advanceTimersByTimeAsync(25_000)
      built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await vi.advanceTimersByTimeAsync(60_000)
      await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Continue' })
      await vi.advanceTimersByTimeAsync(15_000)
      built.fake.hear({ signals: [{ kind: 'asks', ask: 'q1', wanted: { kind: 'question', question: 'Which account?', choices: ['Work'] } }] })
      await vi.advanceTimersByTimeAsync(120_000)
      expect(of(built.rows, id)?.state).toBe('asks')
      expect(built.fake.stopped).toBe(0)
      built.fake.hear({ signals: [{ kind: 'resolved', ask: 'q1' }] })
      await vi.advanceTimersByTimeAsync(20_000)
      expect(of(built.rows, id)?.goalPause).toContain('active goal limit')
      expect(built.fake.stopped).toBe(1)
    } finally {
      built.sessions.dispose()
      vi.useRealTimers()
    }
  })
})

describe('link completion', () => {
  it('continues the issuing conversation after its current turn', async () => {
    const { sessions, fake, rows } = build()
    const id = await sessions.send({ root: ROOT, mode: 'manual', text: 'Open the sign-in link.' })
    const text = 'GeckIt: Browser tab returned.'
    sessions.linkCompleted('missing-conversation', text)
    sessions.linkCompleted(id, text)
    expect(of(rows, id)?.queued?.map((entry) => entry.text)).toEqual([text])
    expect(fake.sent.map((entry) => entry.text)).toEqual(['Open the sign-in link.'])
    fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(fake.sent.map((entry) => entry.text)).toEqual(['Open the sign-in link.', text]))
    expect(fake.made).toHaveLength(1)
    sessions.dispose()
  })

  it('does not reopen a conversation marked Done while its completion was queued', async () => {
    const { sessions, fake, rows } = build()
    const id = await sessions.send({ root: ROOT, mode: 'manual', text: 'Request a key.' })
    sessions.linkCompleted(id, 'GeckIt: Secret ready: test-key.')
    sessions.mark(id, 'done')
    sessions.linkCompleted(id, 'GeckIt: Secret ready: another-key.')
    expect(of(rows, id)?.queued).toHaveLength(1)
    fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(of(rows, id)?.queued ?? []).toHaveLength(0))
    expect(fake.sent.map((entry) => entry.text)).toEqual(['Request a key.'])
    expect(of(rows, id)?.status).toBe('done')
    sessions.dispose()
  })
})

describe('the list a client is answered with', () => {
  it('reads the disk once, then answers from what it holds and reads again behind the answer only after 30 s', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
    try {
      let reads = 0
      let title = 'First title'
      const built = build({ disk: { list: async () => { reads++; return [{ id: 'kept', title, at: 1, stands: '', driven: false }] }, read: async () => undefined, has: async () => true } })
      try {
        expect((await built.sessions.kept([ROOT])).map((one) => one.title)).toEqual(['First title'])
        expect(reads).toBe(1)
        title = 'Renamed on disk'
        expect((await built.sessions.kept([ROOT])).map((one) => one.title)).toEqual(['First title'])
        expect(reads).toBe(1)
        vi.setSystemTime(Date.now() + 31_000)
        expect((await built.sessions.kept([ROOT])).map((one) => one.title)).toEqual(['First title'])
        await vi.runAllTimersAsync()
        expect(reads).toBe(2)
        expect(of(built.rows, 'kept')?.title).toBe('Renamed on disk')
        expect((await built.sessions.kept([ROOT])).map((one) => one.title)).toEqual(['Renamed on disk'])
      } finally { built.sessions.dispose() }
    } finally { vi.useRealTimers() }
  })
})

describe('work links on session cards', () => {
  const task = 'https://acme.atlassian.net/browse/OPS-12'
  const mr = 'https://code.example.org/team/app/-/merge_requests/42'

  it('keeps saved badges when history cannot be read before a follow-up is sent', async () => {
    const id = 'codex:unavailable-history'
    const held = heldCodex(id, { read: async () => { throw new Error('Temporarily unavailable') } })
    const notes = memoryNotes()
    notes.set(id, { shown: true, workItems: [{ label: 'OPS-12', url: task, says: 'OPS-12' }] })
    const built = build({ notes, codex: held.codex })
    try {
      await built.sessions.list([ROOT])
      await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Continue checking' })
      expect(of(built.rows, id)?.work?.label).toBe('OPS-12')
      expect(notes.all()[id]?.workItems?.[0]?.url).toBe(task)
      held.fake.hear({ items: [{ kind: 'theirs', id: 'a', text: mr }] })
      expect(of(built.rows, id)?.workItems?.map((one) => one.label)).toEqual(['OPS-12', '!42'])
    } finally { built.sessions.dispose() }
  })

  it('uses live Codex history even when its listed row has no work metadata', async () => {
    const id = 'codex:existing-work'
    const held = heldCodex(id, { read: async () => ({ items: [{ kind: 'mine', id: 'original', text: task }], tasks: [] }) })
    const notes = memoryNotes()
    notes.set(id, { shown: true })
    const built = build({ notes, codex: held.codex })
    try {
      await built.sessions.list([ROOT])
      await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Continue the check' })
      expect(of(built.rows, id)?.work?.label).toBe('OPS-12')
      held.fake.hear({ items: [{ kind: 'theirs', id: 'a', text: mr }] })
      expect(of(built.rows, id)?.workItems?.map((one) => one.label)).toEqual(['OPS-12', '!42'])
    } finally { built.sessions.dispose() }
  })

  it('updates during a turn with a disk row present and retains discovered links on restore', async () => {
    const notes = memoryNotes()
    const built = build({ notes })
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: `Check ${task}` })
    await built.sessions.list([ROOT])
    built.fake.hear({ items: [{ kind: 'theirs', id: 'answer', text: `Created ${mr}` }] })
    expect(of(built.rows, id)?.workItems?.map((one) => one.label)).toEqual(['OPS-12', '!42'])
    expect(notes.all()[id]?.workItems?.map((one) => one.label)).toEqual(['OPS-12', '!42'])
    const restoredNotes = memoryNotes()
    restoredNotes.replace(JSON.parse(JSON.stringify(notes.all())))
    const restored = build({ notes: restoredNotes, disk: { list: async () => [{ id, title: 'Renamed', stands: '', at: 1, driven: false }], read: async () => undefined, has: async () => true } })
    try {
      expect((await restored.sessions.list([ROOT])).find((one) => one.id === id)?.workItems?.map((one) => one.label)).toEqual(['OPS-12', '!42'])
      const before = built.rows.length
      built.fake.hear({ items: [{ kind: 'theirs', id: 'answer', text: `Created ${mr}; all checks passed` }] })
      expect(built.rows).toHaveLength(before)
      built.fake.hear({ signals: [{ kind: 'started', session: 'new-session', model: 'model', key: false }] })
      expect(of(built.rows, 'new-session')?.workItems).toBeUndefined()
      expect(notes.all()[id]?.workItems?.map((one) => one.label)).toEqual(['OPS-12', '!42'])
    } finally { built.sessions.dispose(); restored.sessions.dispose() }
  })

  it('reads old history and clears stale discovered metadata on an empty reread', async () => {
    const id = 'old-session'
    const notes = memoryNotes()
    notes.set(id, { shown: true })
    let items: SessionItem[] = [{ kind: 'mine', id: 'm', text: task }, { kind: 'theirs', id: 'a', text: mr }]
    const built = build({ notes, disk: { list: async () => [{ id, title: 'Old', stands: '', at: 1, driven: false }], read: async () => ({ items, tasks: [] }), has: async () => true } })
    try {
      await built.sessions.list([ROOT])
      await built.sessions.items(id)
      expect(of(built.rows, id)?.workItems?.map((one) => one.label)).toEqual(['OPS-12', '!42'])
      items = []
      await built.sessions.items(id)
      expect(of(built.rows, id)?.workItems).toBeUndefined()
      expect(notes.all()[id]?.workItems).toEqual([])
    } finally { built.sessions.dispose() }
  })
})

describe('injecting a queued message', () => {
  const more = (id: string, text: string, mode: SessionMode = 'manual'): Parameters<Sessions['send']>[0] => ({ session: id, root: ROOT, mode, text })

  it('accepts guidance that starts with an absolute path', async () => {
    const inject = vi.fn<NonNullable<Driver['inject']>>(async () => undefined)
    const built = build({}, inject)
    const id = await started(built)
    await built.sessions.send(more(id, '/Users/alex/project/file.ts needs fixing'))
    const selected = of(built.rows, id)?.queued?.[0]
    expect(selected?.command).toBeUndefined()
    await built.sessions.injectQueued(id, selected?.id ?? '')
    expect(inject).toHaveBeenCalledWith('/Users/alex/project/file.ts needs fixing', undefined, [])
  })
  it('delivers only the selected message and images, keeping it persisted until accepted', async () => {
    let accept: (() => void) | undefined
    const notes = memoryNotes()
    const inject = vi.fn<NonNullable<Driver['inject']>>(() => new Promise<void>((resolve) => { accept = resolve }))
    const built = build({ notes }, inject)
    const id = await started(built)
    await built.sessions.send(more(id, 'first'))
    await built.sessions.send({ ...more(id, 'selected'), images: [{ media: 'image/png', data: 'AAAA' }] })
    const [first, selected] = of(built.rows, id)?.queued ?? []
    expect(of(built.rows, id)?.canInject).toBe(true)
    const delivery = built.sessions.injectQueued(id, selected?.id ?? '')
    expect(of(built.rows, id)?.injecting).toBe(selected?.id)
    expect(notes.all()[id]?.queued).toHaveLength(2)
    expect(inject).toHaveBeenCalledWith('selected', [{ media: 'image/png', data: 'AAAA' }], [])
    accept?.()
    await delivery
    expect(of(built.rows, id)?.queued).toEqual([first])
    expect(notes.all()[id]?.queued).toHaveLength(1)
    expect(of(built.rows, id)?.injecting).toBeUndefined()
    expect(built.fake.sent).toHaveLength(1)
    expect(built.fake.stopped).toBe(0)
    expect(built.fake.ended).toBe(0)
    const mine = built.fanned.flatMap((one) => one.items).filter((item) => item.kind === 'mine' && item.text === 'selected')
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ images: [{ media: 'image/png', data: 'AAAA' }] })
  })

  it('locks duplicate submission, edits, cancellation, reordering, delegation and draining', async () => {
    let accept: (() => void) | undefined
    const inject = vi.fn<NonNullable<Driver['inject']>>(() => new Promise<void>((resolve) => { accept = resolve }))
    const built = build({}, inject)
    const id = await started(built)
    await built.sessions.send(more(id, 'first'))
    await built.sessions.send(more(id, 'second'))
    const [first, second] = of(built.rows, id)?.queued ?? []
    const queued = first?.id ?? ''
    const delivery = built.sessions.injectQueued(id, queued)
    await built.sessions.injectQueued(id, queued)
    expect(built.sessions.unqueue(id, queued)).toBeUndefined()
    built.sessions.requeue(id, queued, 'changed')
    built.sessions.reorderQueued(id, queued, second?.id ?? '', true)
    expect(await built.sessions.delegate(id, queued)).toBeUndefined()
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.carryOn(id)
    expect(built.fake.sent).toHaveLength(1)
    expect(of(built.rows, id)?.queued).toEqual([first, second])
    accept?.()
    await delivery
    expect(inject).toHaveBeenCalledTimes(1)
    expect(of(built.rows, id)?.queued).toEqual([second])
  })

  it('retains original queue and reports rejection even if work finishes while sending', async () => {
    let refuse: ((error: Error) => void) | undefined
    const notes = memoryNotes()
    const built = build({ notes }, () => new Promise<void>((_resolve, reject) => { refuse = reject }))
    const id = await started(built)
    await built.sessions.send(more(id, 'first'))
    await built.sessions.send(more(id, 'second'))
    const queued = of(built.rows, id)?.queued ?? []
    const delivery = built.sessions.injectQueued(id, queued[1]?.id ?? '')
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    refuse?.(new Error('Turn changed'))
    await expect(delivery).rejects.toThrow('Turn changed')
    expect(of(built.rows, id)?.queued).toEqual(queued)
    expect(notes.all()[id]?.queued).toHaveLength(2)
    expect(of(built.rows, id)?.injecting).toBeUndefined()
    expect(of(built.rows, id)?.waits).toBeUndefined()
    expect(built.fanned.flatMap((one) => one.items).some((item) => item.kind === 'mine' && item.text === 'second')).toBe(false)
  })

  it('renders one message when a supporting library echoes before and after acceptance', async () => {
    let accept: (() => void) | undefined
    const built = build({}, () => new Promise<void>((resolve) => { accept = resolve }))
    const id = await started(built)
    await built.sessions.send(more(id, 'guidance'))
    const queued = of(built.rows, id)?.queued?.[0]?.id ?? ''
    const delivery = built.sessions.injectQueued(id, queued)
    const echo: SessionItem = { kind: 'mine', id: 'native-guidance', text: 'guidance' }
    built.fake.hear({ items: [echo] })
    accept?.()
    await delivery
    built.fake.hear({ items: [echo] })
    expect(built.fanned.flatMap((one) => one.items).filter((item) => item.kind === 'mine' && item.text === 'guidance')).toHaveLength(1)
  })

  it('keeps legacy drivers usable without advertising delivery', async () => {
    const built = build()
    const id = await started(built)
    await built.sessions.send(more(id, 'guidance'))
    expect(of(built.rows, id)?.canInject).toBeUndefined()
    await expect(built.sessions.injectQueued(id, of(built.rows, id)?.queued?.[0]?.id ?? '')).rejects.toThrow('This assistant cannot receive a message while working.')
    expect(of(built.rows, id)?.queued).toHaveLength(1)
  })

  it('resumes normal draining after a rejected injection succeeds on retry', async () => {
    let dispatch: (() => void) | undefined
    const inject = vi.fn<NonNullable<Driver['inject']>>().mockRejectedValueOnce(new Error('Try again')).mockResolvedValue(undefined)
    const built = build({ later: (run) => { dispatch = run; return () => undefined } }, inject)
    const id = await started(built)
    await built.sessions.send(more(id, 'guidance'))
    await built.sessions.send(more(id, 'next turn'))
    const queued = of(built.rows, id)?.queued?.[0]?.id ?? ''
    await expect(built.sessions.injectQueued(id, queued)).rejects.toThrow('Try again')
    await built.sessions.injectQueued(id, queued)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    dispatch?.()
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(built.fake.sent.at(-1)?.text).toBe('next turn')
    expect(of(built.rows, id)?.queued).toBeUndefined()
  })

  it('does not inject an entry already being delegated asynchronously', async () => {
    let finishFork: ((id: string) => void) | undefined
    const inject = vi.fn<NonNullable<Driver['inject']>>(async () => undefined)
    const built = build({ disk: { list: async () => [], read: async () => ({ items: [], tasks: [] }), has: async () => false, forkPoint: () => new Promise<string>((resolve) => { finishFork = resolve }) } }, inject)
    const id = await started(built)
    await built.sessions.send(more(id, 'guidance'))
    const queued = of(built.rows, id)?.queued?.[0]?.id ?? ''
    const delegation = built.sessions.delegate(id, queued, true)
    await built.sessions.injectQueued(id, queued)
    expect(inject).not.toHaveBeenCalled()
    await new Promise<void>((resolve) => setImmediate(resolve))
    finishFork?.('last-message')
    await delegation
    expect(built.fake.sent.filter((one) => one.text === 'guidance')).toHaveLength(1)
    expect(of(built.rows, id)?.queued).toBeUndefined()
  })

  it('refuses approvals, commands, attached goals, stopping and idle work', async () => {
    const inject = vi.fn<NonNullable<Driver['inject']>>(async () => undefined)
    const built = build({}, inject)
    const id = await started(built)
    await built.sessions.send(more(id, '/compact'))
    await built.sessions.send({ ...more(id, 'goal message'), goal: 'Finish this' })
    await built.sessions.send(more(id, 'guidance'))
    const [command, goal, guidance] = of(built.rows, id)?.queued ?? []
    expect(command?.command).toBe(true)
    expect(goal?.command).toBe(true)
    await expect(built.sessions.injectQueued(id, command?.id ?? '')).rejects.toThrow('Commands and goals')
    await expect(built.sessions.injectQueued(id, goal?.id ?? '')).rejects.toThrow('Commands and goals')
    built.fake.hear({ signals: [{ kind: 'asks', ask: 'approval', wanted: { kind: 'command', command: 'ls' } }] })
    expect(of(built.rows, id)?.canInject).toBeUndefined()
    await expect(built.sessions.injectQueued(id, guidance?.id ?? '')).rejects.toThrow()
    built.sessions.answer(id, 'card:approval', 'yes')
    built.sessions.stop(id)
    expect(of(built.rows, id)?.canInject).toBeUndefined()
    await expect(built.sessions.injectQueued(id, guidance?.id ?? '')).rejects.toThrow('no longer working')
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await expect(built.sessions.injectQueued(id, guidance?.id ?? '')).rejects.toThrow('no longer working')
    expect(inject).not.toHaveBeenCalled()
  })
})
/** The cards that were drawn, one per card however many times it was sent again. */
const cards = (fanned: readonly SessionItems[]): SessionItem[] => [
  ...new Map(
    fanned
      .flatMap((one) => one.items)
      .filter((item) => item.kind === 'card')
      .map((item) => [item.id, item]),
  ).values(),
]

async function started(built: Built, mode: SessionMode = 'manual'): Promise<string> {
  const id = await built.sessions.send({ root: ROOT, mode, text: 'do the thing' })
  built.fake.hear({ signals: [{ kind: 'started', session: id, key: false }] })
  return id
}

describe('conversation snapshots', () => {
  it('captures complete active history without changing source work, queue or goal', async () => {
    const notes = memoryNotes()
    const built = build({ notes })
    const id = await started(built)
    const entries: SessionItem[] = Array.from({ length: 300 }, (_, index) => ({ kind: 'theirs', id: `entry-${String(index)}`, text: `Complete output ${String(index)}` }))
    built.fake.hear({ items: entries })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Keep this queued' })
    notes.set(id, { ...notes.all()[id], goal: { condition: 'Keep the original goal', checks: 0 } })
    const before = JSON.stringify(notes.all()[id])
    const snapshot = await built.sessions.snapshot(id)
    expect(snapshot.at).toBe(1_000)
    expect(snapshot.items.filter((item) => item.kind === 'theirs')).toMatchObject(entries)
    expect(snapshot.items.length).toBeGreaterThanOrEqual(300)
    expect(snapshot.session).toMatchObject({ id, state: 'working', goal: { condition: 'Keep the original goal' }, queued: [{ text: 'Keep this queued' }] })
    expect(JSON.stringify(notes.all()[id])).toBe(before)
    expect(built.fake.sent).toHaveLength(1)
    expect(built.fake.stopped).toBe(0)
    expect(built.fake.ended).toBe(0)
  })

  it('refuses a missing source instead of exporting an empty file', async () => {
    const built = build()
    await expect(built.sessions.snapshot('missing')).rejects.toThrow('no longer available')
  })

  it('reads complete saved history from the provider and rejects an empty history', async () => {
    const entries: SessionItem[] = Array.from({ length: 250 }, (_, index) => ({ kind: 'theirs', id: `saved-${String(index)}`, text: `Saved output ${String(index)}` }))
    const built = build({ disk: { list: async () => [{ id: 'saved', title: 'Saved chat', stands: '', at: 1_000, driven: false }], read: async () => ({ items: entries, tasks: [] }), has: async () => true } })
    await built.sessions.list([ROOT])
    expect((await built.sessions.snapshot('saved')).items).toEqual(entries)
    const empty = build({ disk: { list: async () => [{ id: 'empty', title: 'Empty chat', stands: '', at: 1_000, driven: false }], read: async () => ({ items: [], tasks: [] }), has: async () => true } })
    await empty.sessions.list([ROOT])
    await expect(empty.sessions.snapshot('empty')).rejects.toThrow('no available history')
  })
})

describe('prepared conversation copies', () => {
  it('lists and reopens a prepared Codex copy without creating, reading, holding, queuing or starting work', async () => {
    const notes = memoryNotes()
    const create = vi.fn<NonNullable<SessionsDeps['codex']>['create']>()
    const read = vi.fn<NonNullable<SessionsDeps['codex']>['read']>()
    const goal = vi.fn<NonNullable<SessionsDeps['codex']>['goal']>()
    const hold = vi.fn<NonNullable<SessionsDeps['codex']>['hold']>()
    const remove = vi.fn<NonNullable<SessionsDeps['codex']>['delete']>()
    const rename = vi.fn<NonNullable<SessionsDeps['codex']>['rename']>()
    const codex = fakeCodex({ create, read, goal, hold, delete: remove, rename })
    const first = build({ notes, codex })
    const id = first.sessions.prepare({ provider: 'codex', root: ROOT, mode: 'plan', model: 'target', text: 'Overview and /export.md' })
    expect(id).toMatch(/^codex:copy-/)
    expect(first.sessions.preparedDraft(id)).toBe('Overview and /export.md')
    const rows = first.rows.length
    first.sessions.savePreparedDraft(id, { text: '' })
    expect(first.rows).toHaveLength(rows)
    first.sessions.savePreparedDraft(id, { model: 'edited-model', reasoning: 'high' })
    first.sessions.dispose()
    const restored = build({ notes, codex })
    expect(await restored.sessions.list([ROOT])).toMatchObject([{ id, prepared: true, mode: 'plan', chosen: 'edited-model', reasoning: 'high', stands: 'Ready to send' }])
    expect(restored.sessions.preparedDraft(id)).toBe('')
    expect(await restored.sessions.items(id)).toEqual([])
    expect(await restored.sessions.links(id)).toEqual([])
    restored.sessions.watching(id)
    restored.sessions.rename(id, 'My copy')
    await restored.sessions.resumeQueues()
    expect(notes.all()[id]?.queued).toBeUndefined()
    expect(create).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
    expect(goal).not.toHaveBeenCalled()
    expect(hold).not.toHaveBeenCalled()
    expect(rename).not.toHaveBeenCalled()
    expect(await restored.sessions.remove([id])).toEqual([id])
    expect(remove).not.toHaveBeenCalled()
    restored.sessions.dispose()
    const deleted = build({ notes, codex })
    expect(await deleted.sessions.list([ROOT])).toEqual([])
    deleted.sessions.dispose()
  })

  it('sends edited text once into a new real conversation and preserves source draft metadata', async () => {
    const notes = memoryNotes()
    notes.set('source', { title: 'Original', goal: { condition: 'Original goal', checks: 1 } })
    const source = JSON.stringify(notes.all().source)
    const built = build({ notes })
    const id = built.sessions.prepare({ root: ROOT, mode: 'manual', model: 'target', text: 'Full prepared overview' })
    built.sessions.savePreparedDraft(id, { text: 'Edited context and /export.md', model: 'edited' })
    expect(built.fake.made).toEqual([])
    expect(built.fake.sent).toEqual([])
    const real = await built.sessions.send({ session: id, root: ROOT, mode: 'manual', model: 'edited', text: 'Edited context and /export.md' })
    expect(real).not.toBe(id)
    expect(built.fake.made).toHaveLength(1)
    expect(built.fake.made[0]).toMatchObject({ id: real, resume: false, model: 'edited' })
    expect(built.fake.sent).toEqual([{ text: 'Edited context and /export.md' }])
    expect(notes.all()[id]?.hidden).toBe(true)
    expect(notes.all()[id]?.prepared).toBeUndefined()
    await expect(built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Stale second send' })).rejects.toThrow('already sent')
    expect(built.fake.sent).toHaveLength(1)
    expect(JSON.stringify(notes.all().source)).toBe(source)
    expect((await built.sessions.list([ROOT])).some((one) => one.id === id)).toBe(false)
    built.sessions.dispose()
  })

  it('plans a task in To do with nothing sent, and its first message starts it in progress with its goal', async () => {
    const notes = memoryNotes()
    const built = build({ notes })
    const id = built.sessions.schedule({ root: ROOT, mode: 'manual', text: 'Fix the spinner', goal: 'the spinner stops' })
    expect(built.fake.made).toEqual([])
    expect((await built.sessions.list([ROOT])).find((one) => one.id === id)).toMatchObject({ status: 'todo', prepared: true, goal: { condition: 'the spinner stops', checks: 0 }, stands: 'Planned' })
    expect(built.sessions.preparedDraft(id)).toBe('Fix the spinner')
    const real = await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Fix the spinner' })
    expect(real).not.toBe(id)
    expect(of(built.rows, real)?.status).toBeUndefined()
    expect(of(built.rows, real)?.checklist?.items).toEqual([{ id: 'goal', title: 'the spinner stops', check: 'none' }])
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(built.fake.sent).toEqual([{ text: 'Fix the spinner' }, { text: '/goal the spinner stops' }]))
    built.sessions.dispose()
  })

  it('does not restore a planned goal after the checklist was removed', async () => {
    const built = build()
    try {
      const id = built.sessions.schedule({ root: ROOT, mode: 'manual', text: 'Fix the spinner', goal: 'the spinner stops' })
      built.sessions.setChecklist(id, { items: [] })
      expect(of(built.rows, id)?.goal).toBeUndefined()
      const real = await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Fix the spinner' })
      expect(of(built.rows, real)?.checklist).toBeUndefined()
      expect(built.fake.sent).toEqual([{ text: 'Fix the spinner' }])
    } finally { built.sessions.dispose() }
  })

  it('keeps the draft after provider creation failure and prevents concurrent first sends', async () => {
    let finish: ((id: string) => void) | undefined
    const create = vi.fn<NonNullable<SessionsDeps['codex']>['create']>(() => new Promise((resolve) => { finish = resolve }))
    const held = fakeClaude()
    const built = build({ codex: fakeCodex({ create, hold: held.claude }) })
    const id = built.sessions.prepare({ provider: 'codex', root: ROOT, mode: 'manual', text: 'Keep draft' })
    const first = built.sessions.send({ session: id, provider: 'codex', root: ROOT, mode: 'manual', text: 'Keep draft' })
    await expect(built.sessions.send({ session: id, provider: 'codex', root: ROOT, mode: 'manual', text: 'Keep draft' })).rejects.toThrow('already being sent')
    finish?.('codex:real')
    expect(await first).toBe('codex:real')
    expect(create).toHaveBeenCalledTimes(1)
    expect(held.fake.sent).toEqual([{ text: 'Keep draft' }])
    built.sessions.dispose()
    const failed = build({ codex: fakeCodex({ create: async () => { throw new Error('Offline') } }) })
    const copy = failed.sessions.prepare({ provider: 'codex', root: ROOT, mode: 'manual', text: 'Recover me' })
    await expect(failed.sessions.send({ session: copy, provider: 'codex', root: ROOT, mode: 'manual', text: 'Recover me' })).rejects.toThrow('Offline')
    expect(failed.sessions.preparedDraft(copy)).toBe('Recover me')
    expect(await failed.sessions.list([ROOT])).toMatchObject([{ id: copy, prepared: true }])
    failed.sessions.dispose()
  })

  it('retries a guarded first send with a real Codex ID and no duplicate context', async () => {
    const notes = memoryNotes()
    let allowed = false
    const held = fakeClaude()
    const create = vi.fn<NonNullable<SessionsDeps['codex']>['create']>(async () => 'codex:real-copy')
    const built = build({ notes, codex: fakeCodex({ create, hold: held.claude }), beforeSend: () => { if (!allowed) throw new Error(VPN_IP_UNAVAILABLE_ERROR) } })
    const id = built.sessions.prepare({ provider: 'codex', root: ROOT, mode: 'manual', model: 'target', text: 'Draft with /export.md' })
    expect(await built.sessions.send({ session: id, provider: 'codex', root: ROOT, mode: 'manual', model: 'target', text: 'Edited /export.md' })).toBe(id)
    expect(create).not.toHaveBeenCalled()
    expect(notes.all()[id]?.heldOperation?.kind).toBe('message')
    expect(built.sessions.preparedDraft(id)).toBe('Edited /export.md')
    built.sessions.dispose()
    allowed = true
    const restarted = build({ notes, codex: fakeCodex({ create, hold: held.claude }), beforeSend: () => { if (!allowed) throw new Error(VPN_IP_UNAVAILABLE_ERROR) } })
    expect(await restarted.sessions.list([ROOT])).toMatchObject([{ id, prepared: true, state: 'failed', stands: 'Not sent' }])
    expect(create).not.toHaveBeenCalled()
    expect(await restarted.sessions.retry(id)).toBe('codex:real-copy')
    expect(create).toHaveBeenCalledTimes(1)
    expect(held.fake.made[0]).toMatchObject({ id: 'codex:real-copy', resume: false })
    expect(held.fake.sent).toEqual([{ text: 'Edited /export.md' }])
    expect(notes.all()[id]?.hidden).toBe(true)
    expect(notes.all()[id]?.prepared).toBeUndefined()
    restarted.sessions.dispose()
  })
})

describe('holding a conversation', () => {
  it.each(['claude', 'plugin:claude-tmux'] as const)('saves %s effort and applies a change when resuming the conversation', async (family) => {
    const terminal = fakeClaude()
    const plugins: LlmProvider[] = family === 'claude' ? [] : [{
      ...llmProvider({ claude: terminal.claude }, 'claude'),
      id: family, family, name: 'Claude Code tmux',
      create: async () => 'plugin:claude-tmux:effort',
    }]
    const notes = memoryNotes()
    const { sessions, rows } = build({ claude: terminal.claude, plugins, notes })
    try {
      const id = await sessions.send({ provider: family, root: ROOT, mode: 'manual', text: 'First', reasoning: 'high' })
      expect(terminal.fake.made[0]).toMatchObject({ id, resume: false, reasoning: 'high' })
      terminal.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      expect(of(rows, id)?.reasoning).toBe('high')
      expect(notes.all()[id]?.reasoning).toBe('high')
      await sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Second', reasoning: '' })
      expect(terminal.fake.made[1]).toMatchObject({ id, resume: true, reasoning: '' })
      expect(terminal.fake.ended).toBe(1)
    } finally {
      sessions.dispose()
    }
  })

  it('names an external provider when it fails without native goals', async () => {
    const held = fakeClaude()
    const provider: LlmProvider = {
      ...llmProvider({ claude: held.claude }, 'claude'),
      id: 'plugin:other', family: 'plugin:other', name: 'Other AI',
      create: async () => 'plugin:other:session',
    }
    const built = build({ plugins: [provider] })
    await built.sessions.send({ provider: 'plugin:other', root: ROOT, mode: 'manual', text: 'Work' })
    held.fake.hear({ signals: [{ kind: 'ended', how: 'failed' }] })
    expect(built.fanned.flatMap((one) => one.items).find((item) => item.kind === 'note' && item.note === 'failed')).toMatchObject({ text: 'Other AI stopped before it finished.' })
  })

  it('uses an installed Codex library under its own assistant identity', async () => {
    const calls: string[] = []
    const original = llmProvider({}, 'codex')
    const plugin = {
      ...original,
      id: 'plugin:codex-mirror' as const,
      family: 'plugin:codex-mirror' as const,
      name: 'Codex Mirror',
      available: true,
      account: async () => ({ provider: 'plugin:codex-mirror' as const, here: true, signedIn: true }),
      create: async () => { calls.push('create'); return 'plugin:codex-mirror:test-session' },
      hold: () => {
        calls.push('hold')
        return { send: () => { calls.push('send') }, answer: () => undefined, stop: () => undefined, end: async () => undefined }
      },
    }
    const built = build({ plugins: [plugin] })
    expect(await built.sessions.account('plugin:codex-mirror')).toMatchObject({ provider: 'plugin:codex-mirror', here: true, signedIn: true })
    const id = await built.sessions.send({ provider: 'plugin:codex-mirror', root: ROOT, mode: 'manual', text: 'test plugin' })
    expect(id).toBe('plugin:codex-mirror:test-session')
    expect(calls).toEqual(['create', 'hold', 'send'])
  })

  it('keeps every provider visible while another provider is being reread', async () => {
    const pluginRow = { id: 'plugin:other:saved', root: ROOT, title: 'Plugin task', stands: '', at: 1_000, driven: false }
    const codexRow = { ...pluginRow, id: 'codex:saved', title: 'Codex task' }
    let releaseCodex = (): void => undefined
    let releasePlugin = (): void => undefined
    const codexRead = new Promise<typeof codexRow[]>((resolve) => { releaseCodex = () => resolve([codexRow]) })
    const pluginRead = new Promise<typeof pluginRow[]>((resolve) => { releasePlugin = () => resolve([pluginRow]) })
    const codexList = vi.fn<NonNullable<SessionsDeps['codex']>['list']>().mockResolvedValueOnce([codexRow]).mockReturnValue(codexRead)
    const pluginList = vi.fn<LlmProvider['list']>().mockResolvedValueOnce([pluginRow]).mockReturnValue(pluginRead)
    const provider: LlmProvider = { ...llmProvider({}, 'claude'), id: 'plugin:other', family: 'plugin:other', name: 'Other AI', list: pluginList }
    const built = build({ codex: fakeCodex({ list: codexList }), plugins: [provider] })
    expect(await built.sessions.list([ROOT])).toHaveLength(2)
    const refreshing = built.sessions.list([ROOT])
    const duplicate = built.sessions.list([ROOT])
    await vi.waitFor(() => expect(codexList).toHaveBeenCalledTimes(2))
    built.sessions.mark(pluginRow.id, 'done')
    expect(last(built.rows)?.map((one) => one.id)).toEqual(expect.arrayContaining([pluginRow.id, codexRow.id]))
    expect(built.sessions.listStatus()).toContainEqual({ provider: 'codex', roots: [ROOT], state: 'loading' })
    releaseCodex()
    await vi.waitFor(() => expect(pluginList).toHaveBeenCalledTimes(2))
    built.sessions.mark(codexRow.id, 'done')
    expect(last(built.rows)?.map((one) => one.id)).toEqual(expect.arrayContaining([pluginRow.id, codexRow.id]))
    releasePlugin()
    expect(await refreshing).toHaveLength(2)
    expect(await duplicate).toHaveLength(2)
    expect(pluginList).toHaveBeenCalledTimes(2)
    expect(built.sessions.listStatus()).toEqual([])
    built.sessions.dispose()
  })

  it.each(['claude', 'codex', 'plugin:other'] as const)('restores %s before a cold read completes and retries failures without replay', async (family) => {
    vi.useFakeTimers()
    const notes = memoryNotes()
    const id = family === 'claude' ? 'saved' : `${family}:saved`
    const row = { id, root: ROOT, title: 'Saved', stands: 'Private preview', at: 123, driven: false }
    const list = vi.fn<LlmProvider['list']>().mockResolvedValueOnce([row]).mockRejectedValueOnce(new Error('Offline')).mockRejectedValueOnce(new Error('Offline')).mockResolvedValue([{ ...row, title: 'Recovered' }])
    const deps: SessionsDeps['disk'] = { list: (root) => list([root]), read: async () => undefined, has: async () => true }
    const open = () => build({ notes, enabled: () => [family], ...(family === 'claude' ? { disk: deps } : family === 'codex' ? { codex: fakeCodex({ list: (roots) => list(roots) }) } : { plugins: [{ ...llmProvider({}, 'claude'), id: family, family, name: 'Other AI', list }] }) })
    const first = open()
    try {
      await first.sessions.list([ROOT])
      first.sessions.dispose()
      expect(notes.all()[id]?.boardRow).toEqual({ root: ROOT, title: 'Saved', at: 123, driven: false })
      const restarted = open()
      try {
        expect(await restarted.sessions.kept([ROOT])).toMatchObject([{ id, title: 'Saved' }])
        await vi.advanceTimersByTimeAsync(0)
        expect(restarted.sessions.listStatus()).toMatchObject([{ state: 'failed' }])
        expect(last(restarted.rows)).toMatchObject([{ id, title: 'Saved' }])
        await vi.advanceTimersByTimeAsync(14_999)
        expect(list).toHaveBeenCalledTimes(3)
        await vi.advanceTimersByTimeAsync(1)
        expect(last(restarted.rows)).toMatchObject([{ id, title: 'Recovered' }])
        expect(restarted.sessions.listStatus()).toEqual([])
        expect(restarted.fake.sent).toEqual([])
      } finally { restarted.sessions.dispose() }
    } finally { vi.useRealTimers() }
  })

  it('shows scoped saved cards while a provider hangs and never restores a deleted card', async () => {
    const notes = memoryNotes()
    const row = { id: 'plugin:other:saved', root: ROOT, title: 'Saved', stands: '', at: 123, driven: false }
    const other = { ...row, id: 'plugin:other:other', root: '/other' }
    let release = (): void => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    const list = vi.fn<LlmProvider['list']>().mockResolvedValueOnce([row, other]).mockImplementationOnce(async () => {
      await held
      return [row]
    }).mockRejectedValue(new Error('Offline'))
    const provider: LlmProvider = { ...llmProvider({}, 'claude'), id: 'plugin:other', family: 'plugin:other', name: 'Other AI', list, delete: async () => true }
    const open = () => build({ notes, plugins: [provider] }).sessions
    const first = open()
    await first.list([ROOT, other.root])
    first.dispose()
    const second = open()
    expect(await second.kept([ROOT])).toMatchObject([{ id: row.id }])
    expect(second.listStatus()).toContainEqual({ provider: provider.family, roots: [ROOT], state: 'loading' })
    expect(await second.remove([row.id])).toEqual([row.id])
    release()
    expect(await second.list([ROOT])).toEqual([])
    second.dispose()
    const third = open()
    expect(await third.list([ROOT])).toEqual([])
    expect(notes.all()[row.id]?.boardRow).toBeUndefined()
    expect(notes.all()[other.id]?.boardRow).toBeDefined()
    third.dispose()
  })

  it('merges partial history, verifies empty projects independently and cancels retries on shutdown', async () => {
    vi.useFakeTimers()
    const notes = memoryNotes()
    const row = { id: 'plugin:other:saved', root: ROOT, title: 'Saved', stands: '', at: 123, driven: false }
    const other = { ...row, id: 'plugin:other:other', root: '/other' }
    const list = vi.fn<LlmProvider['list']>().mockResolvedValueOnce([row, other]).mockImplementationOnce(async (_roots, _include, partial) => {
      partial?.()
      return [{ ...other, title: 'Updated' }]
    }).mockResolvedValue([other])
    const provider: LlmProvider = { ...llmProvider({}, 'claude'), id: 'plugin:other', family: 'plugin:other', name: 'Other AI', list }
    const built = build({ notes, plugins: [provider] })
    const roots = [ROOT, other.root]
    try {
      await built.sessions.list(roots)
      expect(await built.sessions.list(roots)).toEqual(expect.arrayContaining([expect.objectContaining({ title: 'Updated' }), expect.objectContaining({ id: row.id })]))
      await vi.advanceTimersByTimeAsync(5_000)
      expect(last(built.rows)).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(last(built.rows)).toMatchObject([{ id: other.id }])
      expect(notes.all()[row.id]?.boardRow).toBeUndefined()
      list.mockRejectedValue(new Error('Offline'))
      await built.sessions.list(roots)
      built.sessions.dispose()
      await vi.advanceTimersByTimeAsync(300_000)
      expect(list).toHaveBeenCalledTimes(5)
    } finally { vi.useRealTimers() }
  })

  it('retains a failed provider snapshot, reports its error, and accepts a successful empty retry', async () => {
    const row = { id: 'plugin:other:saved', root: ROOT, title: 'Saved task', stands: '', at: 1_000, driven: false }
    const list = vi.fn<LlmProvider['list']>().mockResolvedValueOnce([row]).mockRejectedValueOnce(new Error('Provider disconnected')).mockResolvedValue([])
    const statuses: ReturnType<Sessions['listStatus']>[] = []
    const provider: LlmProvider = { ...llmProvider({}, 'claude'), id: 'plugin:other', family: 'plugin:other', name: 'Other AI', list }
    const built = build({ plugins: [provider], listStatus: (status) => statuses.push(status) })
    expect(await built.sessions.list([ROOT])).toMatchObject([{ id: row.id }])
    expect(await built.sessions.list([ROOT])).toMatchObject([{ id: row.id }])
    expect(built.sessions.listStatus()).toEqual([{ provider: 'plugin:other', roots: [ROOT], state: 'failed', problem: 'Provider disconnected' }])
    expect(await built.sessions.list([ROOT])).toMatchObject([{ id: row.id }])
    expect(built.sessions.listStatus()).toMatchObject([{ state: 'failed' }])
    vi.useFakeTimers()
    try {
      vi.setSystemTime(Date.now() + 30_001)
      expect(await built.sessions.list([ROOT])).toEqual([])
    } finally { vi.useRealTimers() }
    expect(built.sessions.listStatus()).toEqual([])
    expect(statuses.some((status) => status.some((one) => one.provider === 'plugin:other' && one.state === 'loading'))).toBe(true)
    built.sessions.dispose()
  })

  it('keeps card links unavailable during a provider outage and reads them again after recovery', async () => {
    const row = { id: 'plugin:other:saved', root: ROOT, title: 'Saved task', stands: '', at: 1_000, driven: false }
    const found = [{ url: 'https://example.com/report', text: 'Report' }]
    const failure = new Error('MCode control process exited.')
    const links = vi.fn<LlmProvider['links']>()
      .mockResolvedValueOnce(found)
      .mockRejectedValueOnce(failure)
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(found)
      .mockResolvedValueOnce([])
    const provider: LlmProvider = { ...llmProvider({}, 'claude'), id: 'plugin:other', family: 'plugin:other', name: 'Other AI', list: async () => [row], links }
    const built = build({ plugins: [provider] })
    await built.sessions.list([ROOT])

    await expect(built.sessions.links(row.id, 'card')).resolves.toEqual(found)
    await expect(built.sessions.links(row.id, 'card')).resolves.toBeNull()
    await expect(built.sessions.links(row.id)).rejects.toBe(failure)
    await expect(built.sessions.links(row.id, 'card')).resolves.toEqual(found)
    await expect(built.sessions.links(row.id, 'card')).resolves.toEqual([])
    built.sessions.dispose()
  })

  it('retains Codex history on errors and removes it only after a successful empty list', async () => {
    const row = { id: 'codex:saved', root: ROOT, title: 'Saved task', stands: '', at: 1_000, driven: false }
    const list = vi.fn<NonNullable<SessionsDeps['codex']>['list']>().mockResolvedValueOnce([row]).mockRejectedValueOnce(new Error('Codex unavailable')).mockResolvedValue([])
    const built = build({ codex: fakeCodex({ list }) })
    expect(await built.sessions.list([ROOT])).toMatchObject([{ id: row.id }])
    expect(await built.sessions.list([ROOT])).toMatchObject([{ id: row.id }])
    expect(built.sessions.listStatus()).toEqual([{ provider: 'codex', roots: [ROOT], state: 'failed', problem: 'Codex unavailable' }])
    expect(await built.sessions.kept([ROOT])).toMatchObject([{ id: row.id }])
    expect(list).toHaveBeenCalledTimes(3)
    expect(built.sessions.listStatus()).toMatchObject([{ state: 'failed' }])
    vi.useFakeTimers()
    try {
      vi.setSystemTime(Date.now() + 30_001)
      expect(await built.sessions.list([ROOT])).toEqual([])
    } finally { vi.useRealTimers() }
    built.sessions.dispose()
  })

  it('reads no Codex list while only Claude is turned on, and drops its old failure', async () => {
    const list = vi.fn<NonNullable<SessionsDeps['codex']>['list']>().mockRejectedValue(new Error('spawn codex ENOENT'))
    let enabled: readonly SessionProvider[] = ['claude', 'codex']
    const built = build({ codex: fakeCodex({ list }), enabled: () => enabled, disk: { list: async () => [{ id: 'saved', title: 'Saved chat', stands: '', at: 1_000, driven: false }], read: async () => undefined, has: async () => true } })
    await built.sessions.list([ROOT])
    expect(built.sessions.listStatus()).toEqual([{ provider: 'codex', roots: [ROOT], state: 'failed', problem: 'spawn codex ENOENT' }])
    enabled = ['claude']
    expect(await built.sessions.list([ROOT])).toMatchObject([{ id: 'saved' }])
    expect(list).toHaveBeenCalledTimes(1)
    expect(built.sessions.listStatus()).toEqual([])
    built.sessions.dispose()
  })

  it('reads no Claude list while only Codex is turned on', async () => {
    const claudeList = vi.fn(async () => [{ id: 'saved', title: 'Saved chat', stands: '', at: 1_000, driven: false }])
    const row = { id: 'codex:saved', root: ROOT, title: 'Saved task', stands: '', at: 1_000, driven: false }
    const built = build({ codex: fakeCodex({ list: async () => [row] }), enabled: () => ['codex'], disk: { list: claudeList, read: async () => undefined, has: async () => true } })
    expect(await built.sessions.list([ROOT])).toMatchObject([{ id: row.id }])
    expect(claudeList).not.toHaveBeenCalled()
    expect(built.sessions.listStatus()).toEqual([])
    built.sessions.dispose()
  })

  it('clears a provider failure only for the folders successfully retried', async () => {
    const list = vi.fn<LlmProvider['list']>().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue([])
    const provider: LlmProvider = { ...llmProvider({}, 'claude'), id: 'plugin:other', family: 'plugin:other', name: 'Other AI', list }
    const built = build({ plugins: [provider] })
    await built.sessions.list([ROOT, '/work/another'])
    await built.sessions.list([ROOT])
    expect(built.sessions.listStatus()).toEqual([{ provider: 'plugin:other', roots: ['/work/another'], state: 'failed', problem: 'Offline' }])
    await built.sessions.list(['/work/another'])
    expect(built.sessions.listStatus()).toEqual([])
    built.sessions.dispose()
  })

  it('starts one and hands the message over', async () => {
    const built = build()
    const id = await started(built)
    expect(built.fake.made).toEqual([{ root: ROOT, id, resume: false, mode: 'manual' }])
    expect(built.fake.sent).toEqual([{ text: 'do the thing' }])
    expect(of(built.rows, id)?.state).toBe('working')
    expect(built.fanned[0]?.items[0]).toMatchObject({ kind: 'mine', text: 'do the thing', at: 1_000 })
  })

  it('carries pictures to the tool and into the transcript', async () => {
    const built = build()
    const images = [{ media: 'image/png', data: 'AAAA' }]
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'what is this', images })
    expect(built.fake.sent).toEqual([{ text: 'what is this', images }])
    expect(built.fanned[0]?.items[0]).toMatchObject({ kind: 'mine', images })
    expect(id).not.toBe('')
  })

  it('runs in the tool own mode, and starts again in another when the mode changes', async () => {
    const built = build()
    const id = await started(built, 'plan')
    expect(built.fake.made[0]?.mode).toBe('plan')
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'auto', text: 'go on' })
    expect(built.fake.ended).toBe(1)
    expect(built.fake.made.at(-1)?.mode).toBe('auto')
  })

  it('uses a Claude tmux library as its own assistant', async () => {
    const terminal = fakeClaude()
    const provider: LlmProvider = {
      ...llmProvider({ claude: terminal.claude }, 'claude'),
      id: 'plugin:claude-tmux', family: 'plugin:claude-tmux', name: 'Claude Code tmux',
      create: async () => 'plugin:claude-tmux:session',
    }
    const built = build({ plugins: [provider] })
    const id = await built.sessions.send({ provider: 'plugin:claude-tmux', root: ROOT, mode: 'manual', text: 'Use tmux' })
    expect(id).toBe('plugin:claude-tmux:session')
    expect(of(built.rows, id)).toMatchObject({ provider: 'plugin:claude-tmux', state: 'working' })
    expect(terminal.fake.sent).toEqual([{ text: 'Use tmux' }])
  })

  it('finds a Claude tmux conversation by the Claude session id its commands carry, whatever instructions it keeps', async () => {
    const terminal = fakeClaude()
    const provider: LlmProvider = {
      ...llmProvider({ claude: terminal.claude }, 'claude'),
      id: 'plugin:claude-tmux', family: 'plugin:claude-tmux', name: 'Claude Code tmux', instructions: 'own',
      create: async () => 'plugin:claude-tmux:3bf458e7',
    }
    const built = build({ plugins: [provider] })
    const id = await built.sessions.send({ provider: 'plugin:claude-tmux', root: ROOT, mode: 'manual', text: 'Use tmux' })
    expect(built.sessions.requestOrigin('3bf458e7')).toBe(id)
    expect(built.sessions.requestOrigin('codex:3bf458e7')).toBe('codex:3bf458e7')
  })

  it('moves a running Claude Code into auto without starting it again, and hands back what was waiting', async () => {
    const built = build()
    const id = await started(built, 'manual')
    built.fake.hear({ signals: [{ kind: 'asks', ask: 'a1', wanted: { kind: 'command', command: 'grep -rn limits' } }] })
    expect(of(built.rows, id)?.state).toBe('asks')

    built.sessions.mode(id, 'auto')
    expect(built.fake.permitted).toEqual([['auto', ['a1']]])
    expect(last(built.fanned)?.gone).toEqual(['card:a1'])
    expect(of(built.rows, id)).toMatchObject({ state: 'working', stands: 'Working', mode: 'auto' })

    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'auto', text: 'go on' })
    expect(built.fake.ended).toBe(0)
    expect(built.fake.made).toHaveLength(1)

    built.sessions.mode(id, 'manual')
    expect(built.fake.permitted.at(-1)).toEqual(['manual', []])
  })

  it('leaves a question up when the session goes into auto, and plan for the next message', async () => {
    const built = build()
    const id = await started(built, 'manual')
    built.fake.hear({ signals: [{ kind: 'asks', ask: 'q1', wanted: { kind: 'question', question: 'Which table?', choices: ['A', 'B'] } }] })

    built.sessions.mode(id, 'auto')
    expect(built.fake.permitted).toEqual([['auto', []]])
    expect(of(built.rows, id)?.state).toBe('asks')

    built.sessions.mode(id, 'plan')
    expect(built.fake.permitted).toHaveLength(1)
  })

  it('is not moved up the list by what a turn says as it goes, so two at work keep their places', async () => {
    const hears = new Map<string, (heard: Heard) => void>()
    let now = 1_000
    const quiet: Driver = {
      send: () => undefined,
      answer: () => undefined,
      permit: () => undefined,
      control: async () => ({}),
      stop: () => undefined,
      end: () => Promise.resolve(),
    }
    const built = build({
      now: () => now,
      claude: (options, hear) => {
        hears.set(options.id, hear)
        return quiet
      },
    })
    const order = async (): Promise<string[]> => (await built.sessions.list([ROOT])).map((one) => one.id)

    const first = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'one' })
    now = 2_000
    const second = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'two' })
    expect(await order()).toEqual([second, first])

    now = 3_000
    hears.get(first)?.({ items: [{ kind: 'did', id: 'd1', what: 'Running npm test', live: true }], gone: [], signals: [] })
    expect(await order()).toEqual([second, first])

    hears.get(first)?.({ items: [], gone: [], signals: [{ kind: 'ended', how: 'done' }] })
    expect(await order()).toEqual([first, second])
  })

  it('follows `/clear` into the conversation it starts, and keeps the one it left in the list', async () => {
    const show = vi.fn()
    const built = build({ show })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })

    built.fake.hear({ signals: [{ kind: 'started', session: 'cleared', key: false }] })
    expect(show).toHaveBeenCalledExactlyOnceWith('cleared', id)
    expect(await built.sessions.items('cleared')).toEqual([])
    expect(of(built.rows, 'cleared')).toMatchObject({ root: ROOT, title: '', here: true })
    expect(of(built.rows, id)).toMatchObject({ root: ROOT, title: 'do the thing' })

    await built.sessions.send({ session: 'cleared', root: ROOT, mode: 'manual', text: 'start again' })
    expect(of(built.rows, 'cleared')?.title).toBe('start again')
  })

  it('will not run on a key, and offers the message back', async () => {
    const built = build()
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'hello' })
    built.fake.hear({ signals: [{ kind: 'started', session: id, key: true }] })
    expect(built.fake.ended).toBe(1)
    expect(last(built.fanned)?.items.some((item) => item.kind === 'mine' && item.unsent === true)).toBe(true)
    expect(of(built.rows, id)?.stands).toBe('Not sent')
  })
})

describe('what it may do unasked', () => {
  const read: Signal = { kind: 'asks', ask: 'a1', wanted: { kind: 'read', path: `${ROOT}/src/a.ts` } }

  it('asks about everything the tool sends while the mode is manual', async () => {
    const built = build()
    const id = await started(built, 'manual')
    built.fake.hear({ signals: [read] })
    expect(built.fake.answered).toEqual([])
    expect(cards(built.fanned)).toHaveLength(1)
    expect(of(built.rows, id)?.state).toBe('asks')
  })

  it('says so, and shows Manual, when Claude Code does not take up auto mode', async () => {
    const built = build()
    const id = await built.sessions.send({ root: ROOT, mode: 'auto', text: 'hi' })
    built.fake.hear({ signals: [{ kind: 'started', session: id, key: false, model: 'claude-haiku-4-5-20251001', mode: 'default' }] })
    expect(of(built.rows, id)?.mode).toBe('manual')
    expect(last(built.fanned)?.items[0]).toMatchObject({ kind: 'note', note: 'mode', text: expect.stringContaining('Haiku 4.5') })
  })

  it('says so too when Claude Code gives up auto mode after starting in it', async () => {
    const built = build()
    const id = await built.sessions.send({ root: ROOT, mode: 'auto', text: 'hi' })
    built.fake.hear({ signals: [{ kind: 'started', session: id, key: false, model: 'claude-haiku-4-5-20251001', mode: 'auto' }] })
    expect(of(built.rows, id)?.mode).toBe('auto')
    built.fake.hear({ signals: [{ kind: 'mode', mode: 'default' }] })
    expect(of(built.rows, id)?.mode).toBe('manual')
    expect(last(built.fanned)?.items[0]).toMatchObject({ kind: 'note', note: 'mode', text: expect.stringContaining('Haiku 4.5') })
  })

  it.each(['started', 'mode'] as const)('names the active library when Auto becomes Manual on %s', async (event) => {
    const held = fakeClaude()
    const provider: LlmProvider = {
      ...llmProvider({ claude: held.claude }, 'claude'),
      id: 'plugin:opencode-llama', family: 'plugin:opencode-llama', name: 'OpenCode + Ollama',
      create: async () => 'plugin:opencode-llama:session',
    }
    const built = build({ plugins: [provider] })
    const id = await built.sessions.send({ provider: provider.family, root: ROOT, mode: 'auto', text: 'hi' })
    held.fake.hear({ signals: [{ kind: 'started', session: id, key: false, model: 'ollama/qwen3.5:0.8b', mode: event === 'started' ? 'default' : 'auto' }] })
    if (event === 'mode') held.fake.hear({ signals: [{ kind: 'mode', mode: 'default' }] })
    expect(of(built.rows, id)?.mode).toBe('manual')
    expect(last(built.fanned)?.items[0]).toMatchObject({
      kind: 'note', note: 'mode',
      text: 'OpenCode + Ollama has no auto mode for ollama/qwen3.5:0.8b, so this conversation asks first, as in Manual.',
    })
  })

  it('leaves Auto to a library that runs it', async () => {
    const held = fakeClaude()
    const provider: LlmProvider = {
      ...llmProvider({ claude: held.claude }, 'claude'),
      id: 'plugin:opencode-llama', family: 'plugin:opencode-llama', name: 'OpenCode + Ollama',
      create: async () => 'plugin:opencode-llama:session',
    }
    const built = build({ plugins: [provider] })
    const id = await built.sessions.send({ provider: provider.family, root: ROOT, mode: 'auto', text: 'hi' })
    held.fake.hear({ signals: [{ kind: 'started', session: id, key: false, model: 'ollama/qwen3.5:0.8b', mode: 'auto' }] })
    expect(of(built.rows, id)?.mode).toBe('auto')
    expect(last(built.fanned)?.items.some((item) => item.kind === 'note' && item.note === 'mode')).toBe(false)
  })

  it('leaves auto to Claude Code, and asks about whatever it still sends', async () => {
    const built = build()
    await started(built, 'auto')
    expect(built.fake.made[0]?.mode).toBe('auto')
    built.fake.hear({ signals: [read] })
    expect(built.fake.answered).toEqual([])
    expect(cards(built.fanned)).toHaveLength(1)
  })

  it('says so when something is waiting and the window is elsewhere', async () => {
    const built = build()
    await started(built, 'manual')
    built.fake.hear({ signals: [{ kind: 'asks', ask: 'a3', wanted: { kind: 'command', command: 'npm test' } }] })
    expect(built.notes[0]).toMatchObject({ title: 'Needs an answer - app', body: 'Wants to run a command', asks: true })
  })

  it('still emits the question for other clients when the desktop is watching', async () => {
    const built = build()
    const id = await started(built, 'manual')
    built.sessions.watching(id)
    built.fake.hear({ signals: [{ kind: 'asks', ask: 'a4', wanted: { kind: 'command', command: 'npm test' } }] })
    expect(built.notes.at(-1)).toMatchObject({ session: id, asks: true })
  })
})

describe('answering a card', () => {
  const wanted: Signal = { kind: 'asks', ask: 'c1', wanted: { kind: 'command', command: 'npm test' } }

  it('folds it, says what was answered, and tells the tool', async () => {
    const built = build()
    const id = await started(built, 'manual')
    built.fake.hear({ signals: [wanted] })
    built.sessions.answer(id, 'card:c1', 'once')
    expect(built.fake.answered).toEqual([['c1', 'once']])
    const folded = cards(built.fanned).at(-1)
    expect(folded?.kind === 'card' ? folded.card.answered : '').not.toBe(undefined)
    expect(of(built.rows, id)?.state).toBe('working')
  })

  it('does not ask twice about the same thing once it is allowed for the session', async () => {
    const built = build()
    const id = await started(built, 'manual')
    built.fake.hear({ signals: [wanted] })
    built.sessions.answer(id, 'card:c1', 'session')
    built.fake.hear({ signals: [{ ...wanted, ask: 'c2' }] })
    expect(built.fake.answered).toEqual([
      ['c1', 'session'],
      ['c2', 'once'],
    ])
    expect(cards(built.fanned)).toHaveLength(1)
  })

  it('never says it is asking about something already allowed for the session', async () => {
    const built = build()
    const id = await started(built, 'manual')
    built.fake.hear({ signals: [wanted] })
    built.sessions.answer(id, 'card:c1', 'session')
    const before = built.rows.length
    built.fake.hear({ signals: [{ ...wanted, ask: 'c2' }] })
    await vi.waitFor(() => expect(built.fake.answered).toHaveLength(2))
    const states = built.rows.slice(before).map((all) => all.find((one) => one.id === id)?.state)
    expect(states).not.toContain('asks')
    expect(of(built.rows, id)?.state).toBe('working')
    expect(cards(built.fanned)).toHaveLength(1)
  })

  it('never says it is asking about a tool a library already allowed for the session', async () => {
    // A library that names its tools rather than their commands, as OpenCode does.
    const tool: Signal = { kind: 'asks', ask: 't1', wanted: { kind: 'other', tool: 'shell', detail: 'echo hello' } }
    const built = build()
    const id = await started(built, 'manual')
    built.fake.hear({ signals: [tool] })
    built.sessions.answer(id, 'card:t1', 'session')
    const before = built.rows.length
    built.fake.hear({ signals: [{ kind: 'asks', ask: 't2', wanted: { kind: 'other', tool: 'shell', detail: 'echo goodbye' } }] })
    await vi.waitFor(() => expect(built.fake.answered).toHaveLength(2))
    const states = built.rows.slice(before).map((all) => all.find((one) => one.id === id)?.state)
    expect(states).not.toContain('asks')
    expect(built.fake.answered).toEqual([['t1', 'session'], ['t2', 'once']])
    expect(of(built.rows, id)?.state).toBe('working')
  })

  it('asks again about the same thing when it was only allowed once', async () => {
    const built = build()
    const id = await started(built, 'manual')
    built.fake.hear({ signals: [wanted] })
    built.sessions.answer(id, 'card:c1', 'once')
    built.fake.hear({ signals: [{ ...wanted, ask: 'c2' }] })
    expect(cards(built.fanned)).toHaveLength(2)
  })

  it('puts the line back under the answer only when it was allowed', async () => {
    const allowed = build()
    const one = await started(allowed, 'manual')
    allowed.fake.hear({
      items: [{ kind: 'did', id: 'd1', what: 'Running npm test', live: true }],
      signals: [{ ...wanted, line: 'd1' }],
    })
    allowed.sessions.answer(one, 'card:c1', 'once')
    expect(last(allowed.fanned)?.items.some((item) => item.id === 'd1')).toBe(true)

    const refused = build()
    const other = await started(refused, 'manual')
    refused.fake.hear({
      items: [{ kind: 'did', id: 'd1', what: 'Running npm test', live: true }],
      signals: [{ ...wanted, line: 'd1' }],
    })
    refused.sessions.answer(other, 'card:c1', 'no')
    expect(last(refused.fanned)?.items.some((item) => item.id === 'd1')).toBe(false)
  })

  it('ignores an answer to a card that is not up', async () => {
    const built = build()
    const id = await started(built, 'manual')
    built.sessions.answer(id, 'card:nothing', 'once')
    expect(built.fake.answered).toEqual([])
  })
})

describe('when a turn ends', () => {
  it('marks it unread and says so, until the window looks at it', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'said', text: 'Here is the answer' }, { kind: 'ended', how: 'done' }] })
    expect(of(built.rows, id)?.state).toBe('unread')
    expect(of(built.rows, id)?.stands).toBe('Here is the answer')
    expect(built.notes.at(-1)).toMatchObject({ title: 'Finished - app', body: 'Here is the answer', asks: false })
    expect(built.sessions.wanting()).toBe(1)

    built.sessions.watching(id)
    expect(of(built.rows, id)?.state).toBe('idle')
    expect(built.sessions.wanting()).toBe(0)
  })

  it('dates an answer by when it first arrived, since the stream does not say', async () => {
    let now = 1_000
    const built = build({ now: () => now })
    await started(built)
    now = 5_000
    built.fake.hear({ items: [{ kind: 'theirs', id: 'growing:1', text: 'Hel' }] })
    now = 9_000
    built.fake.hear({ items: [{ kind: 'theirs', id: 'growing:1', text: 'Hello' }] })
    expect(built.fanned.at(-1)?.items[0]).toMatchObject({ text: 'Hello', at: 5_000 })
  })

  it('says so when it stops with an error or at the limit', async () => {
    const built = build()
    await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'failed', text: 'Error: spawn claude ENOENT\nat line 2' }] })
    expect(built.notes.at(-1)).toMatchObject({ title: 'Stopped with an error - app', body: 'Error: spawn claude ENOENT' })

    const again = build()
    await started(again)
    again.fake.hear({ signals: [{ kind: 'ended', how: 'limit' }] })
    expect(again.notes.at(-1)?.title).toBe('Plan limit reached - app')
  })

  it('keeps a watched answer read on desktop while announcing it to other clients', async () => {
    const built = build()
    const id = await started(built)
    built.sessions.watching(id)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    expect(built.notes.at(-1)).toMatchObject({ session: id, asks: false })
    expect(of(built.rows, id)).toMatchObject({ state: 'idle', answeredAt: expect.any(Number) })
  })

  it('leaves a note when the limit is reached', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'limit' }] })
    expect(of(built.rows, id)?.state).toBe('limit')
    expect(last(built.fanned)?.items.some((item) => item.kind === 'note' && item.note === 'limit')).toBe(true)
  })
})

describe('a task checklist', () => {
  const soon = (run: () => void, ms: number): (() => void) => { const timer = ms <= 10_000 ? setTimeout(run, 0) : undefined; return () => clearTimeout(timer) }
  const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5))
  const metNote = (condition: string): GoalRead => ({ ended: { kind: 'note', id: '', note: 'goal', text: `Goal met: ${condition}` }, met: true })

  it('sets each item as the goal in turn, ticks it when met, and passes the person item once its turn ends', async () => {
    let read: GoalRead = {}
    const built = build({
      later: soon,
      disk: { list: async () => [], read: async () => undefined, has: async () => false, goal: async () => read },
    })
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'do the thing', checklist: { items: [
      { id: 'a', title: 'Tests pass', check: 'none' },
      { id: 'b', title: 'Lint clean', check: 'person' },
      { id: 'c', title: 'Docs updated', check: 'none' },
    ] } })
    built.fake.hear({ signals: [{ kind: 'started', session: id, key: false }] })
    expect(built.fake.sent[0]?.text).toBe('do the thing')
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toEqual({ text: '/goal Tests pass' }))

    read = { goal: { condition: 'Tests pass', checks: 0 } }
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(of(built.rows, id)?.goal?.condition).toBe('Tests pass'))
    await settled()
    read = metNote('Tests pass')
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(built.fake.sent.at(-1)?.text).toMatch(/^Next on the checklist: Lint clean\. Work on it until it is ready, then stop and say what is ready\. Do not ask the person to approve it/))
    expect(built.fake.sent.some((one) => one.text.startsWith('/goal Lint clean'))).toBe(false)
    expect(of(built.rows, id)?.checklist?.items.map((one) => one.state)).toEqual(['passed', undefined, undefined])

    read = {}
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(of(built.rows, id)?.checklist?.items.map((one) => one.state)).toEqual(['passed', 'passed', undefined]))
    expect(built.notes.some((one) => one.title.includes('Waiting for your approval'))).toBe(false)
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toEqual({ text: '/goal Docs updated' }))
  })

  it('updates a typed goal as one item, preserving its exact condition', async () => {
    let read: GoalRead = {}
    const built = build({ disk: { list: async () => [], read: async () => undefined, has: async () => false, goal: async () => read } })
    try {
      const id = await started(built)
      built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      const sendGoal = (condition: string): Promise<string> => built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: `/goal ${condition}` })
      await sendGoal('Page loads')
      expect(of(built.rows, id)?.checklist?.items).toEqual([{ id: 'goal', title: 'Page loads', check: 'none' }])
      read = { goal: { condition: 'Page loads', checks: 0 } }
      built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      const condition = 'Page loads.\nThe preview is visible.'
      await sendGoal(condition)
      expect(of(built.rows, id)?.checklist?.items).toEqual([{ id: 'goal', title: condition, check: 'none' }])
      read = metNote(condition)
      built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await vi.waitFor(() => expect(of(built.rows, id)).toMatchObject({ status: 'done', checklist: { items: [{ title: condition, state: 'passed' }] } }))
    } finally { built.sessions.dispose() }
  })

  it('preserves a multi-item checklist when a different goal is typed', async () => {
    const built = build({ later: soon })
    try {
      const id = await started(built)
      const checklist = { items: [{ id: 'one', title: 'Page loads', check: 'none' }, { id: 'two', title: 'Preview is visible', check: 'none' }] } as const
      built.sessions.setChecklist(id, checklist, true)
      await expect(built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: '/goal Something else' })).rejects.toThrow('Edit the goal in the task’s checklist.')
      expect(of(built.rows, id)?.checklist).toEqual(checklist)
    } finally { built.sessions.dispose() }
  })

  it('starts the next item at the end of a later turn when the handoff after a tick was lost', async () => {
    let read: GoalRead = {}
    const timers: Array<() => void> = []
    const built = build({
      later: (run) => { timers.push(run); return () => undefined },
      disk: { list: async () => [], read: async () => undefined, has: async () => false, goal: async () => read },
    })
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'do the thing', checklist: { items: [
      { id: 'a', title: 'Pushed', check: 'none' },
      { id: 'b', title: 'Deployed to development', check: 'none' },
    ] } })
    built.fake.hear({ signals: [{ kind: 'started', session: id, key: false }] })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    for (const run of timers.splice(0)) run()
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toEqual({ text: '/goal Pushed' }))
    read = { goal: { condition: 'Pushed', checks: 0 } }
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(of(built.rows, id)?.goal?.condition).toBe('Pushed'))
    await settled()
    for (const run of timers.splice(0)) run()
    read = metNote('Pushed')
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(of(built.rows, id)?.checklist?.items.map((one) => one.state)).toEqual(['passed', undefined]))
    timers.length = 0
    await settled()
    expect(built.fake.sent.some((one) => one.text === '/goal Deployed to development')).toBe(false)

    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'push to main' })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toEqual({ text: '/goal Deployed to development' }))
    read = { goal: { condition: 'Deployed to development', checks: 0 } }
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await settled()
    expect(built.fake.sent.filter((one) => one.text === '/goal Deployed to development')).toHaveLength(1)
  })

  it('starts a saved Codex checklist with no first goal after a normal turn', async () => {
    const id = 'codex:checklist-first-goal-lost'
    const objective = 'Development build is published'
    const notes = memoryNotes()
    const setGoal = vi.fn<NonNullable<SessionsDeps['codex']>['setGoal']>().mockResolvedValue({ threadId: id, objective, status: 'active', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 1_000, updatedAt: 1_000 })
    const held = heldCodex(id, { setGoal })
    const built = build({ later: soon, codex: held.codex, notes })
    try {
      await built.sessions.send({ root: ROOT, mode: 'manual', provider: 'codex', text: 'Check the working tree' })
      held.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await settled()
      notes.set(id, { ...notes.all()[id], checklist: { items: [{ id: 'a', title: objective, check: 'none' }, { id: 'b', title: 'Release notes are ready', check: 'none' }] } })

      await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'continue' })
      expect(setGoal).not.toHaveBeenCalled()
      held.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await vi.waitFor(() => expect(setGoal).toHaveBeenCalledExactlyOnceWith(id, objective))
      expect(held.fake.sent.at(-1)?.text).toBe('continue')
      expect(of(built.rows, id)?.goal?.condition).toBe(objective)
      expect(of(built.rows, id)?.checklist?.items.map((one) => one.state)).toEqual([undefined, undefined])
    } finally { built.sessions.dispose() }
  })

  it('moves the goal to an edited current item once the conversation rests', async () => {
    const built = build({ later: soon })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.setChecklist(id, { items: [{ id: 'a', title: 'Page loads', check: 'none' }] })
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toEqual({ text: '/goal Page loads' }))
  })

  it('moves the card to Done only once every item is passed', async () => {
    const built = build({ later: soon })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    const items = [{ id: 'a', title: 'Page loads', check: 'none' }, { id: 'b', title: 'Tests pass', check: 'none' }] as const
    built.sessions.setChecklist(id, { items: [{ ...items[0], state: 'passed' }, items[1]] })
    expect(of(built.rows, id)?.status).toBeUndefined()
    built.sessions.setChecklist(id, { items: items.map((one) => ({ ...one, state: 'passed' as const })) })
    expect(of(built.rows, id)?.status).toBe('done')
  })

  it('starts the latest edit of an idle Codex checklist immediately when requested', async () => {
    const id = 'codex:checklist-start-now'
    const objective = 'Development build is published'
    const setGoal = vi.fn<NonNullable<SessionsDeps['codex']>['setGoal']>().mockResolvedValue({ threadId: id, objective, status: 'active', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 1_000, updatedAt: 1_000 })
    const held = heldCodex(id, { setGoal })
    const built = build({ later: soon, codex: held.codex })
    try {
      await built.sessions.send({ root: ROOT, mode: 'manual', provider: 'codex', text: 'Check the build' })
      held.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await settled()
      built.sessions.setChecklist(id, { items: [{ id: 'a', title: 'Development build', check: 'none' }] }, true)
      await settled()
      expect(setGoal).not.toHaveBeenCalled()

      const checklist = { items: [{ id: 'a', title: objective, check: 'none' as const }] }
      built.sessions.setChecklist(id, checklist, 'start')
      await vi.waitFor(() => expect(setGoal).toHaveBeenCalledExactlyOnceWith(id, objective))
      expect(of(built.rows, id)).toMatchObject({ goal: { condition: objective }, checklist })
      expect(held.fake.sent).toEqual([{ text: 'Check the build' }])
    } finally { built.sessions.dispose() }
  })

  it('starts a Codex checklist added during a working turn after that turn finishes', async () => {
    const id = 'codex:checklist-added-while-working'
    const setGoal = vi.fn<NonNullable<SessionsDeps['codex']>['setGoal']>().mockResolvedValue({ threadId: id, objective: 'Deployed to development', status: 'active', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 1_000, updatedAt: 1_000 })
    const held = heldCodex(id, { setGoal })
    const built = build({ later: soon, codex: held.codex })
    try {
      await built.sessions.send({ root: ROOT, mode: 'manual', provider: 'codex', text: 'Finish the redesign' })
      built.sessions.setChecklist(id, { items: [{ id: 'a', title: 'Deployed to development', check: 'none' }] })
      await settled()
      expect(setGoal).not.toHaveBeenCalled()
      held.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await vi.waitFor(() => expect(setGoal).toHaveBeenCalledWith(id, 'Deployed to development'))
      expect(held.fake.sent).toEqual([{ text: 'Finish the redesign' }])
      expect(setGoal).toHaveBeenCalledTimes(1)
    } finally { built.sessions.dispose() }
  })

  it('waits for queued messages before starting an edit that settled during work', async () => {
    const built = build({ later: soon })
    try {
      const id = await started(built)
      await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Keep this correction first' })
      built.sessions.setChecklist(id, { items: [{ id: 'a', title: 'Page loads', check: 'none' }] })
      await settled()
      built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await vi.waitFor(() => expect(built.fake.sent.at(-1)?.text).toBe('Keep this correction first'))
      expect(built.fake.sent.some((one) => one.text === '/goal Page loads')).toBe(false)
      built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await vi.waitFor(() => expect(built.fake.sent.at(-1)?.text).toBe('/goal Page loads'))
      expect(built.fake.sent.filter((one) => one.text === '/goal Page loads')).toHaveLength(1)
    } finally { built.sessions.dispose() }
  })

  it.each(['stopped', 'failed', 'limit'] as const)('does not start a deferred checklist after the turn is %s', async (how) => {
    const built = build({ later: soon })
    try {
      const id = await started(built)
      built.sessions.setChecklist(id, { items: [{ id: 'a', title: 'Page loads', check: 'none' }] })
      await settled()
      const before = built.fake.sent.length
      built.fake.hear({ signals: [{ kind: 'ended', how }] })
      await settled()
      expect(built.fake.sent).toHaveLength(before)
    } finally { built.sessions.dispose() }
  })

  it.each(['done', 'archived'] as const)('sets no next goal while a task is %s, and starts it again back in progress', async (status) => {
    const built = build({ later: soon })
    try {
      const id = await started(built)
      built.sessions.setChecklist(id, { items: [{ id: 'a', title: 'Page loads', check: 'none' }] })
      await settled()
      built.sessions.mark(id, status)
      built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await settled()
      expect(built.fake.sent.some((one) => one.text.startsWith('/goal'))).toBe(false)

      built.sessions.mark(id, undefined)
      await vi.waitFor(() => expect(built.fake.sent.at(-1)?.text).toBe('/goal Page loads'))
    } finally { built.sessions.dispose() }
  })

  it.each(['done', 'archived'] as const)('clears the goal when a task is moved to %s, and keeps it there', async (status) => {
    const built = build({ later: soon, disk: { list: async () => [], read: async () => undefined, has: async () => false, goal: async () => ({ goal: { condition: 'Page loads', checks: 0 } }) } })
    try {
      const id = await started(built)
      built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: '/goal Page loads' })
      built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await settled()
      built.sessions.mark(id, status)
      await vi.waitFor(() => expect(built.fake.sent.at(-1)?.text).toBe('/goal clear'))
      expect(of(built.rows, id)?.status).toBe(status)
    } finally { built.sessions.dispose() }
  })

  it('uses the latest settled edit when the working turn finishes', async () => {
    const built = build({ later: soon })
    try {
      const id = await started(built)
      built.sessions.setChecklist(id, { items: [{ id: 'a', title: 'Page loads', check: 'none' }] })
      await settled()
      built.sessions.setChecklist(id, { items: [{ id: 'a', title: 'Page loads fast', check: 'none' }] })
      await settled()
      built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await vi.waitFor(() => expect(built.fake.sent.at(-1)?.text).toBe('/goal Page loads fast'))
      expect(built.fake.sent.filter((one) => one.text.startsWith('/goal'))).toEqual([{ text: '/goal Page loads fast' }])
    } finally { built.sessions.dispose() }
  })

  it('does not start a checklist cleared while the working turn finishes', async () => {
    const built = build({ later: soon })
    try {
      const id = await started(built)
      built.sessions.setChecklist(id, { items: [{ id: 'a', title: 'Page loads', check: 'none' }] })
      await settled()
      built.sessions.setChecklist(id, { items: [] })
      await settled()
      const before = built.fake.sent.length
      built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await settled()
      expect(built.fake.sent).toHaveLength(before)
    } finally { built.sessions.dispose() }
  })

  it('sets one goal for edits made one after another, from the last of them', async () => {
    const built = build({ later: soon })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    const before = built.fake.sent.length
    for (const title of ['Pa', 'Page', 'Page loads fast']) built.sessions.setChecklist(id, { items: [{ id: 'a', title, check: 'none' }] })
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toEqual({ text: '/goal Page loads fast' }))
    expect(built.fake.sent.slice(before).filter((one) => one.text.startsWith('/goal'))).toHaveLength(1)
  })

  it('takes a message to a task waiting for approval as more work on the item, which passes when that turn ends', async () => {
    const built = build({ later: soon })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.setChecklist(id, { items: [{ id: 'a', title: 'Tests pass', check: 'none', state: 'passed' }, { id: 'b', title: 'Report ready', check: 'person', state: 'approval' }] })
    await settled()
    const before = built.fake.sent.length
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: '/compact' })
    expect(of(built.rows, id)?.checklist?.items[1]?.state).toBe('approval')
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Split the table by person' })
    expect(of(built.rows, id)?.checklist?.items[1]?.state).toBeUndefined()
    expect(built.notes.at(-1)).toMatchObject({ session: id, asks: false })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await settled()
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await settled()
    await vi.waitFor(() => expect(of(built.rows, id)?.checklist?.items[1]?.state).toBe('passed'))
    expect(built.fake.sent.slice(before).map((one) => one.text)).toEqual(['/compact', 'Split the table by person'])
  })

  it('ends a goal left on a person item by an earlier version: the item passes and the goal is cleared', async () => {
    const built = build({ later: soon })
    const id = await started(built)
    built.sessions.setChecklist(id, { items: [{ id: 'a', title: 'Tests pass', check: 'none', state: 'passed' }, { id: 'b', title: 'Report ready', check: 'person' }] })
    const condition = 'Report ready - check: stop and ask the person to approve before going on'
    built.fake.hear({ signals: [{ kind: 'goal', goal: { condition, checks: 3 }, status: 'active' }] })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'stopped' }] })
    await vi.waitFor(() => expect(of(built.rows, id)?.checklist?.items[1]?.state).toBe('passed'))
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toEqual({ text: '/goal clear' }))
  })

  it('keeps the goal while an item is still being typed and sets it once the typing ends', async () => {
    const built = build({ later: soon })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    const before = built.fake.sent.length
    for (const title of ['Pa', 'Page lo']) built.sessions.setChecklist(id, { items: [{ id: 'a', title, check: 'none' }] }, true)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(built.fake.sent.slice(before).filter((one) => one.text.startsWith('/goal'))).toHaveLength(0)
    built.sessions.setChecklist(id, { items: [{ id: 'a', title: 'Page loads fast', check: 'none' }] })
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toEqual({ text: '/goal Page loads fast' }))
    expect(built.fake.sent.slice(before).filter((one) => one.text.startsWith('/goal'))).toHaveLength(1)
  })
})

describe('a goal', () => {
  const condition = 'the tests pass'
  const met: GoalRead['ended'] = { kind: 'note', id: '', note: 'goal', text: `Goal met: ${condition}`, detail: 'All 12 pass.' }

  it.each([
    { name: 'met', read: { ended: met, met: true }, status: 'done' },
    { name: 'given up', read: { ended: met, met: false }, status: 'blocked' },
    { name: 'cleared in the terminal', read: {}, status: undefined },
  ] satisfies readonly { name: string; read: GoalRead; status: ChatSession['status'] }[])(
    'removes a saved Claude tmux goal when it is $name, including after reopening',
    async ({ read, status }) => {
      const id = 'plugin:claude-tmux:session'
      const notes = memoryNotes()
      notes.set(id, { goal: { condition, checks: 0 }, here: true })
      const terminal = fakeClaude()
      let current: GoalRead = { goal: { condition, checks: 0 } }
      const provider: LlmProvider = {
        ...llmProvider({ claude: terminal.claude }, 'claude'),
        id: 'plugin:claude-tmux', family: 'plugin:claude-tmux', name: 'Claude Code tmux',
        list: async () => [{ id, root: ROOT, title: 'Goal task', stands: '', at: 1_000, driven: true }],
        read: async () => ({ items: [], tasks: [], ...current.goal === undefined ? {} : { goal: current.goal } }),
        goal: async () => current,
      }
      const built = build({ notes, plugins: [provider] })
      await built.sessions.list([ROOT])
      await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Finish the goal' })
      expect(of(built.rows, id)?.goal).toEqual({ condition, checks: 0 })

      current = read
      terminal.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await vi.waitFor(() => expect(of(built.rows, id)?.goal).toBeUndefined())
      expect(notes.all()[id]?.goal).toBeUndefined()
      expect(of(built.rows, id)?.status).toBe(status)

      const reopened = build({ notes, plugins: [provider] })
      expect((await reopened.sessions.list([ROOT])).find((row) => row.id === id)?.goal).toBeUndefined()
    },
  )

  it('shows on the row as soon as it is sent, and goes when it is cleared', async () => {
    const built = build({
      disk: { list: async () => [], read: async () => undefined, has: async () => false, goal: async () => ({ goal: { condition, checks: 0 } }) },
    })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: `/goal ${condition}` })
    expect(of(built.rows, id)?.goal).toEqual({ condition, checks: 0 })
    expect(built.fake.sent.at(-1)).toEqual({ text: `/goal ${condition}` })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'stopped' }] })
    await vi.waitFor(() => expect(of(built.rows, id)?.state).not.toBe('working'))
    expect(of(built.rows, id)?.goal).toEqual({ condition, checks: 0 })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: '/goal clear' })
    expect(of(built.rows, id)?.goal).toBeUndefined()
  })

  it('stands on the row while it waits its turn behind the message that started the work', async () => {
    const built = build()
    const id = await started(built)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: `/goal ${condition}` })
    expect(built.fake.sent).toEqual([{ text: 'do the thing' }])
    expect(of(built.rows, id)?.goal).toEqual({ condition, checks: 0 })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toEqual({ text: `/goal ${condition}` }))
  })

  it('counts the checks that send it back to work while the turn goes on, and no other Stop hook', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: `/goal ${condition}` })
    built.fake.hear({ signals: [{ kind: 'held', hook: condition, reason: 'Two still fail.' }] })
    built.fake.hear({ signals: [{ kind: 'held', hook: 'npm run lint', reason: 'Lint fails.' }] })
    built.fake.hear({ signals: [{ kind: 'held', hook: condition, reason: 'One still fails.' }] })
    expect(of(built.rows, id)?.goal).toEqual({ condition, checks: 2, reason: 'One still fails.' })
  })

  it('stops the turn to clear it, since a goal keeps the turn going, and tells the tool once it has stopped', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: `/goal ${condition}` })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: '/goal clear' })
    expect(built.fake.stopped).toBe(1)
    expect(of(built.rows, id)?.goal).toBeUndefined()
    expect(of(built.rows, id)?.checklist).toBeUndefined()
    expect(built.fake.sent.at(-1)).toEqual({ text: `/goal ${condition}` })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'stopped' }] })
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toEqual({ text: '/goal clear' }))
  })

  it('reads how the check went at the end of each turn, and says so once it is met', async () => {
    let read: GoalRead = { goal: { condition, checks: 1, reason: 'Two still fail.' } }
    const built = build({
      disk: { list: async () => [], read: async () => undefined, has: async () => false, goal: async () => read },
    })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: `/goal ${condition}` })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(of(built.rows, id)?.goal).toEqual({ condition, checks: 1, reason: 'Two still fail.' }))

    read = { ended: met }
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(of(built.rows, id)?.goal).toBeUndefined())
    expect(last(built.fanned)?.items).toEqual([expect.objectContaining({ note: 'goal', text: `Goal met: ${condition}`, detail: 'All 12 pass.' })])
  })

  it('marks a single-goal task Done once it holds, and blocked where it was given up on', async () => {
    const ended = async (read: GoalRead): Promise<string | undefined> => {
      const built = build({
        disk: { list: async () => [], read: async () => undefined, has: async () => false, goal: async () => read },
      })
      const id = await started(built)
      built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: `/goal ${condition}` })
      built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await vi.waitFor(() => expect(of(built.rows, id)?.goal).toBeUndefined())
      return of(built.rows, id)?.status ?? of(built.rows, id)?.goalMet
    }
    expect(await ended({ ended: met, met: true })).toBe('done')
    expect(await ended({ ended: met })).toBe('blocked')
  })

  it('takes up a goal set anywhere else, and draws no ending for one it never followed', async () => {
    let read: GoalRead = { ended: met, met: true }
    const built = build({
      disk: { list: async () => [], read: async () => undefined, has: async () => false, goal: async () => read },
    })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(built.fake.sent.length).toBeGreaterThan(0))
    expect(of(built.rows, id)?.status).toBeUndefined()

    read = { goal: { condition, checks: 0 } }
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(of(built.rows, id)?.goal).toEqual({ condition, checks: 0 }))

    read = { ended: met, met: true }
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(of(built.rows, id)).toMatchObject({ goalMet: condition, status: 'done' }))
  })

  it('leaves a mark made by hand alone, since that one says what the person decided', async () => {
    let read: GoalRead = { goal: { condition, checks: 0 } }
    const built = build({
      disk: { list: async () => [], read: async () => undefined, has: async () => false, goal: async () => read },
    })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: `/goal ${condition}` })
    built.sessions.mark(id, 'blocked')

    read = { ended: met, met: true }
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(of(built.rows, id)).toMatchObject({
      status: 'blocked',
      checklist: { items: [{ title: condition, state: 'passed' }] },
    }))
  })
})

describe('a message sent while it works', () => {
  const more = (id: string, text: string, mode: SessionMode = 'manual') =>
    ({ session: id, root: ROOT, mode, text }) as const

  it('waits its turn, and each goes once the one before is answered, in the mode chosen by then', async () => {
    const built = build()
    const id = await started(built)
    await built.sessions.send(more(id, 'and the tests'))
    await built.sessions.send(more(id, 'then commit'))
    expect(built.fake.sent).toEqual([{ text: 'do the thing' }])
    expect(of(built.rows, id)?.queued).toEqual([
      { id: expect.any(String), text: 'and the tests', images: 0 },
      { id: expect.any(String), text: 'then commit', images: 0 },
    ])

    built.sessions.mode(id, 'auto')
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toEqual({ text: 'and the tests' }))
    expect(of(built.rows, id)).toMatchObject({ state: 'working', mode: 'auto', queued: [{ text: 'then commit' }] })

    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toEqual({ text: 'then commit' }))
    expect(of(built.rows, id)?.queued).toBeUndefined()
  })

  it('goes when the turn before it is stopped, one message and then the next', async () => {
    const built = build()
    const id = await started(built)
    await built.sessions.send(more(id, 'and the tests'))
    await built.sessions.send(more(id, 'then commit'))

    built.fake.hear({ signals: [{ kind: 'ended', how: 'stopped' }] })
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toEqual({ text: 'and the tests' }))
    expect(of(built.rows, id)?.queued).toEqual([{ id: expect.any(String), text: 'then commit', images: 0 }])

    built.fake.hear({ signals: [{ kind: 'ended', how: 'stopped' }] })
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toEqual({ text: 'then commit' }))
    expect(of(built.rows, id)?.queued).toBeUndefined()
  })

  it('stays in the queue where the turn ended on its own, for the window to put back in the field', async () => {
    const built = build()
    const id = await started(built)
    await built.sessions.send(more(id, 'and the tests'))

    built.fake.hear({ signals: [{ kind: 'ended', how: 'failed' }] })
    await vi.waitFor(() => expect(of(built.rows, id)?.state).toBe('failed'))
    expect(built.fake.sent).toEqual([{ text: 'do the thing' }])
    expect(of(built.rows, id)?.queued).toEqual([{ id: expect.any(String), text: 'and the tests', images: 0 }])
  })

  it('can be cancelled before it goes, and is given back whole', async () => {
    const built = build()
    const id = await started(built)
    const picture = { media: 'image/png', data: 'AAAA' } as const
    await built.sessions.send({ ...more(id, 'look at this'), images: [picture] })
    const queued = of(built.rows, id)?.queued?.[0]
    expect(queued).toMatchObject({ text: 'look at this', images: 1 })
    expect(built.sessions.unqueue(id, queued?.id ?? '')).toMatchObject({ text: 'look at this', images: [picture] })
    expect(built.sessions.unqueue(id, queued?.id ?? '')).toBeUndefined()
    expect(of(built.rows, id)?.queued).toBeUndefined()

    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(of(built.rows, id)?.state).not.toBe('working'))
    expect(built.fake.sent).toEqual([{ text: 'do the thing' }])
  })

  it('can be said again in other words, keeping its place in the queue and its pictures', async () => {
    const built = build()
    const id = await started(built)
    const picture = { media: 'image/png', data: 'AAAA' } as const
    await built.sessions.send({ ...more(id, 'look at this'), images: [picture] })
    await built.sessions.send(more(id, 'then commit'))
    const first = of(built.rows, id)?.queued?.[0]

    built.sessions.requeue(id, first?.id ?? '', '  look at this instead  ')
    expect(of(built.rows, id)?.queued).toMatchObject([
      { id: first?.id, text: 'look at this instead', images: 1 },
      { text: 'then commit' },
    ])

    built.sessions.requeue(id, first?.id ?? '', '   ')
    expect(of(built.rows, id)?.queued?.[0]).toMatchObject({ text: 'look at this instead' })

    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toMatchObject({ text: 'look at this instead', images: [picture] }))
  })

  it('sends queued messages in their reordered order and keeps pictures with their message', async () => {
    const built = build()
    const id = await started(built)
    const picture = { media: 'image/png', data: 'AAAA' } as const
    await built.sessions.send(more(id, 'first'))
    await built.sessions.send({ ...more(id, 'second'), images: [picture] })
    await built.sessions.send(more(id, 'third'))
    const queued = of(built.rows, id)?.queued ?? []

    built.sessions.reorderQueued(id, queued[1]?.id ?? '', queued[0]?.id ?? '', false)
    expect(of(built.rows, id)?.queued?.map((one) => one.text)).toEqual(['second', 'first', 'third'])
    built.sessions.reorderQueued(id, queued[0]?.id ?? '', queued[2]?.id ?? '', true)
    expect(of(built.rows, id)?.queued?.map((one) => one.text)).toEqual(['second', 'third', 'first'])
    built.sessions.reorderQueued(id, queued[1]?.id ?? '', 'missing', false)
    expect(of(built.rows, id)?.queued?.map((one) => one.text)).toEqual(['second', 'third', 'first'])

    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(built.fake.sent.at(-1)).toMatchObject({ text: 'second', images: [picture] }))
  })

  it('can be started as a conversation of its own instead, in the same project and mode', async () => {
    const built = build()
    const id = await started(built)
    await built.sessions.send(more(id, 'and separately, look at the logs'))
    built.sessions.mode(id, 'auto')
    const queued = of(built.rows, id)?.queued?.[0]?.id ?? ''
    const other = await built.sessions.delegate(id, queued)
    expect(other).toBeDefined()
    expect(other).not.toBe(id)
    expect(built.fake.made.at(-1)).toMatchObject({ root: ROOT, id: other, resume: false, mode: 'auto' })
    expect(built.fake.sent.at(-1)).toEqual({ text: 'and separately, look at the logs' })
    expect(of(built.rows, id)).toMatchObject({ state: 'working' })
    expect(of(built.rows, id)?.queued).toBeUndefined()
    expect(await built.sessions.delegate(id, queued)).toBeUndefined()
  })

  it('can be started as a copy of this conversation as it stood when it was queued', async () => {
    let from = ''
    const built = build({
      disk: {
        list: async () => [],
        read: async (_root, which) => which !== from ? undefined : ({
          items: [
            { kind: 'mine', id: 'a', text: 'do the thing', at: 500 },
            { kind: 'theirs', id: 'b', text: 'done', at: 900 },
            { kind: 'theirs', id: 'c', text: 'said later', at: 2_000 },
          ],
          tasks: [],
        }),
        has: async () => false,
        forkPoint: async (_root, _id, at) => (at === 1_000 ? 'uuid-b' : undefined),
      },
    })
    const id = await started(built)
    from = id
    await built.sessions.send(more(id, 'and separately, look at the logs'))
    const queued = of(built.rows, id)?.queued?.[0]?.id ?? ''
    const other = await built.sessions.delegate(id, queued, true)
    expect(built.fake.made.at(-1)).toMatchObject({ id: other, resume: false, fork: { from: id, at: 'uuid-b' } })
    expect(built.fake.sent.at(-1)).toEqual({ text: 'and separately, look at the logs' })
    expect((await built.sessions.items(other ?? '')).map((item) => item.id)).toEqual(['a', 'b', expect.stringMatching(/^mine:/)])
  })

  it('does not queue /goal clear, which stops the turn instead', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await built.sessions.send(more(id, '/goal the tests pass'))
    await built.sessions.send(more(id, '/goal clear'))
    expect(built.fake.stopped).toBe(1)
    expect(of(built.rows, id)?.queued).toBeUndefined()
  })
})

describe('stopping', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('asks the tool first', async () => {
    const built = build()
    const id = await started(built)
    built.sessions.stop(id)
    expect(built.fake.stopped).toBe(1)
    expect(of(built.rows, id)?.state).toBe('working')
  })

  it('takes the process down when the tool does not answer', async () => {
    const built = build()
    const id = await started(built)
    built.sessions.stop(id)
    vi.advanceTimersByTime(5_000)
    expect(built.fake.ended).toBe(1)
    expect(of(built.rows, id)?.state).toBe('idle')
    expect(of(built.rows, id)?.stands).toBe('Stopped')
  })

  it('does nothing to a conversation that is not running', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.stop(id)
    expect(built.fake.stopped).toBe(0)
  })

  it('does not delay stopping when Stop is pressed again', async () => {
    const built = build()
    const id = await started(built)
    built.sessions.stop(id)
    vi.advanceTimersByTime(4_000)
    built.sessions.stop(id)
    vi.advanceTimersByTime(1_000)
    expect(built.fake.ended).toBe(1)
    expect(of(built.rows, id)?.state).toBe('idle')
    expect(of(built.rows, id)?.stands).toBe('Stopped')
  })

  it('still forces Stop on the next turn after an acknowledged interruption', async () => {
    const built = build()
    const id = await started(built)
    built.sessions.stop(id)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'stopped' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Continue' })
    built.sessions.stop(id)
    vi.advanceTimersByTime(5_000)
    expect(built.fake.ended).toBe(1)
    expect(of(built.rows, id)?.state).toBe('idle')
  })
})

describe('task usage', () => {
  const query = { from: 0, to: 1_000, take: 10, skip: 0 }

  it('returns null for an older provider without the task usage method', async () => {
    const { taskUsage: _taskUsage, ...driver } = llmProvider({}, 'claude')
    const plugin: LlmProvider = { ...driver, id: 'plugin:old', family: 'plugin:old' }
    const { sessions } = build({ plugins: [plugin] })

    expect(await sessions.taskUsage(plugin.family, [ROOT], query)).toBeNull()
  })

  it('asks Claude tmux only for its own sessions and validates the page size', async () => {
    const notes = memoryNotes()
    const id = 'plugin:claude-tmux:owned'
    notes.set(id, { here: true })
    const taskUsage: NonNullable<LlmProvider['taskUsage']> = async (roots, asked, include) => {
      expect(roots).toEqual([ROOT])
      expect(asked).toBe(query)
      expect(include?.(id)).toBe(true)
      expect(include?.('plugin:claude-tmux:external')).toBe(false)
      return { items: [], hasMore: false }
    }
    const plugin: LlmProvider = { ...llmProvider({}, 'claude'), id: 'plugin:claude-tmux', family: 'plugin:claude-tmux', taskUsage }
    const { sessions } = build({ plugins: [plugin], notes })

    expect(await sessions.taskUsage(plugin.family, [ROOT], query)).toEqual({ items: [], hasMore: false })
    await expect(sessions.taskUsage(plugin.family, [ROOT], { ...query, take: 101 })).rejects.toThrow('take between 1 and 100')
  })
})

describe('the list', () => {
  it('excludes unrelated Claude history from tmux cards, search and Hidden after reopening', async () => {
    const ids = ['external', 'native-owned', 'incidental', 'created', 'shown', 'hidden']
    const notes = memoryNotes()
    notes.set('native-owned', { here: true })
    notes.set('plugin:claude-tmux:incidental', { title: 'Looked at before', seen: 500, hidden: true })
    notes.set('plugin:claude-tmux:created', { here: true })
    notes.set('plugin:claude-tmux:shown', { shown: true })
    notes.set('plugin:claude-tmux:hidden', { here: true, hidden: true })
    const rows: Awaited<ReturnType<LlmProvider['list']>> = ids.map((id) => ({ id, root: ROOT, cwd: ROOT, title: id, stands: '', at: 500, driven: false }))
    const tmuxRows = rows.map((row) => ({ ...row, id: `plugin:claude-tmux:${row.id}` }))
    const plugin: LlmProvider = {
      ...llmProvider({}, 'claude'),
      id: 'plugin:claude-tmux', family: 'plugin:claude-tmux', name: 'Claude Code tmux',
      list: async () => tmuxRows,
      search: async () => tmuxRows.map((row) => ({ id: row.id, root: row.root, said: row.title, count: 1 })),
      hidden: async (_from, _to, include) => tmuxRows.filter((row) => include(row.id)),
    }
    const deps: Partial<SessionsDeps> = {
      notes, plugins: [plugin], there: async () => true,
      disk: { list: async () => rows, read: async () => undefined, has: async () => false, every: async () => [] },
      search: async () => rows.map((row) => ({ id: row.id, root: row.root, said: row.title, count: 1 })),
    }
    for (const built of [build(deps), build(deps)]) {
      expect((await built.sessions.list([ROOT])).map((row) => row.id).sort()).toEqual([
        ...ids.filter((id) => id !== 'created' && id !== 'hidden'), 'plugin:claude-tmux:created', 'plugin:claude-tmux:shown',
      ].sort())
      expect((await built.sessions.search([ROOT], 'task')).map((row) => row.id).sort()).toEqual([
        ...ids, 'plugin:claude-tmux:created', 'plugin:claude-tmux:shown', 'plugin:claude-tmux:hidden',
      ].sort())
      expect((await built.sessions.hidden([ROOT], false)).flatMap((folder) => folder.chats.map((row) => row.id))).toEqual(['plugin:claude-tmux:hidden'])
      expect(await built.sessions.items('plugin:claude-tmux:external')).toEqual([])
      built.sessions.again()
      expect(of(built.rows, 'plugin:claude-tmux:external')).toBeUndefined()
    }
  })

  it('keeps newly created and forked tmux conversations before disk catches up and after reopening', async () => {
    const notes = memoryNotes()
    const held = fakeClaude()
    const created = 'plugin:claude-tmux:created'
    const forked = 'plugin:claude-tmux:forked'
    const plugin: LlmProvider = {
      ...llmProvider({}, 'claude'),
      id: 'plugin:claude-tmux', family: 'plugin:claude-tmux', name: 'Claude Code tmux',
      create: async () => created,
      fork: async () => ({ id: forked, begun: true, items: [] }),
      hold: held.claude,
      list: async () => [created, forked].map((id) => ({ id, root: ROOT, title: id, stands: '', at: 500, driven: true })),
    }
    const built = build({ notes, plugins: [plugin] })
    await built.sessions.send({ provider: 'plugin:claude-tmux', root: ROOT, mode: 'manual', text: 'Start here' })
    expect(of(built.rows, created)).toMatchObject({ here: true, state: 'working' })
    await built.sessions.send({ session: created, root: ROOT, mode: 'manual', text: 'Fork this task' })
    const queued = of(built.rows, created)?.queued?.[0]?.id ?? ''
    expect(await built.sessions.delegate(created, queued, true)).toBe(forked)
    expect(of(built.rows, forked)).toMatchObject({ here: true, state: 'working' })
    expect((await build({ notes, plugins: [plugin] }).sessions.list([ROOT])).map((row) => row.id).sort()).toEqual([created, forked].sort())
  })

  it('keeps unborn tmux conversations waiting for a slot visible after reopening', async () => {
    const notes = memoryNotes()
    const created = 'plugin:claude-tmux:waiting'
    const plugin: LlmProvider = {
      ...llmProvider({}, 'claude'),
      id: 'plugin:claude-tmux', family: 'plugin:claude-tmux', name: 'Claude Code tmux',
      create: async () => created,
      list: async () => [],
    }
    const built = build({ notes, plugins: [plugin], limit: () => 1 })
    await started(built)
    await built.sessions.send({ provider: 'plugin:claude-tmux', root: ROOT, mode: 'manual', text: 'Wait for a slot' })
    expect(of(built.rows, created)).toMatchObject({ waits: true, queued: [{ text: 'Wait for a slot' }] })
    expect(notes.all()[created]?.here).toBeUndefined()
    expect((await build({ notes, plugins: [plugin] }).sessions.list([ROOT])).find((row) => row.id === created)).toMatchObject({ waits: true })
  })

  it('keeps removed-library notes without crashing the list or watching', async () => {
    const notes = memoryNotes()
    const id = 'plugin:removed:session'
    notes.set(id, { unborn: ROOT, queued: [{ id: 'queued', message: { root: ROOT, mode: 'manual', text: 'Continue' } }] })
    const built = build({ notes })
    expect(await built.sessions.list([ROOT])).toEqual([])
    expect(() => built.sessions.watching(id)).not.toThrow()
    expect(notes.all()[id]?.queued?.[0]?.message.text).toBe('Continue')
    await expect(built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Continue' })).rejects.toThrow('Provider plugin:removed is not installed.')
  })

  it('keeps a new conversation visible when it starts while another goal is being read', async () => {
    const notes = memoryNotes()
    const existing = 'plugin:list-codex:existing'
    const created = 'plugin:list-codex:created-on-phone'
    notes.set(existing, { here: true, goal: { condition: 'Finish it', checks: 0 } })
    let finish: ((goal: Awaited<ReturnType<LlmProvider['goal']>>) => void) | undefined
    const goal = vi.fn<LlmProvider['goal']>(() => new Promise((resolve) => { finish = resolve }))
    const codex = fakeClaude()
    const provider: LlmProvider = {
      ...llmProvider({}, 'codex'),
      id: 'plugin:list-codex',
      family: 'plugin:list-codex',
      available: true,
      account: async () => ({ provider: 'plugin:list-codex', here: true, signedIn: true }),
      create: async () => created,
      list: async () => [existing, created].map((id) => ({ id, root: ROOT, title: '', stands: '', at: 1_000, driven: true })),
      goal,
      hold: codex.claude,
    }
    const built = build({ notes, plugins: [provider] })
    const listing = built.sessions.list([ROOT])
    await vi.waitFor(() => expect(goal).toHaveBeenCalledOnce())
    expect(await built.sessions.send({ provider: 'plugin:list-codex', root: ROOT, mode: 'manual', text: 'Start from the phone' })).toBe(created)
    finish?.({ status: 'complete' })

    expect((await listing).find((row) => row.id === created)).toMatchObject({ here: true, title: 'Start from the phone' })
    expect(notes.all()[created]).toMatchObject({ here: true, title: 'Start from the phone' })
    const reopened = build({ notes, plugins: [provider] })
    expect((await reopened.sessions.list([ROOT])).find((row) => row.id === created)).toMatchObject({ here: true, title: 'Start from the phone' })
  })

  it.each(['hide', 'bring'] as const)('keeps %s and other note changes made while its goal is being read', async (action) => {
    const notes = memoryNotes()
    const id = 'plugin:list-codex:pending-goal'
    notes.set(id, { here: true, hidden: action === 'bring', goal: { condition: 'Finish it', checks: 0 } })
    let finish: ((goal: Awaited<ReturnType<LlmProvider['goal']>>) => void) | undefined
    const goal = vi.fn<LlmProvider['goal']>(() => new Promise((resolve) => { finish = resolve }))
    const provider: LlmProvider = {
      ...llmProvider({}, 'codex'),
      id: 'plugin:list-codex',
      family: 'plugin:list-codex',
      list: async () => [{ id, root: ROOT, title: '', stands: '', at: 1_000, driven: true }],
      goal,
    }
    const built = build({ notes, plugins: [provider] })
    const listing = built.sessions.list([ROOT])
    await vi.waitFor(() => expect(goal).toHaveBeenCalledOnce())
    built.sessions[action](id)
    built.sessions.rename(id, 'Renamed while reading')
    built.sessions.mark(id, 'blocked')
    finish?.({ status: 'complete' })

    const rows = await listing
    expect(notes.all()[id]).toMatchObject({ hidden: action === 'hide', title: 'Renamed while reading', status: 'blocked' })
    expect(notes.all()[id]?.goal).toBeUndefined()
    expect(rows.some((row) => row.id === id)).toBe(action === 'bring')
  })

  it('renames without touching the conversation', async () => {
    const built = build()
    const id = await started(built)
    built.sessions.rename(id, '  The renamed one  ')
    expect(of(built.rows, id)?.title).toBe('The renamed one')
    built.sessions.rename(id, '   ')
    expect(of(built.rows, id)?.title).toBe('The renamed one')
  })

  it('takes a hidden one out and lets its process go', async () => {
    const built = build()
    const id = await started(built)
    built.sessions.hide(id)
    expect(built.fake.ended).toBe(1)
    expect(of(built.rows, id)).toBeUndefined()
  })

  it('shows what is on disk beside what is being held', async () => {
    const built = build({
      disk: {
        list: async () => [
          { id: 'from-a-terminal', title: 'Written elsewhere', stands: 'Did a thing', at: 500, driven: false },
        ],
        read: async () => undefined,
        has: async () => false,
      },
    })
    const id = await started(built)
    const all = await built.sessions.list([ROOT])
    expect(all.map((one) => one.id)).toEqual([id, 'from-a-terminal'])
    expect(all.every((one) => one.root === ROOT)).toBe(true)
  })

  it('lists one started in a folder below a project under that project, and runs it where it was started', async () => {
    const built = build({
      disk: {
        list: async () => [
          { id: 'below', title: 'In the client', stands: '', at: 500, driven: false, below: `${ROOT}/client` },
        ],
        read: async () => undefined,
        has: async () => false,
      },
    })
    const all = await built.sessions.list([ROOT])
    expect(all[0]).toMatchObject({ id: 'below', root: `${ROOT}/client`, project: ROOT })
  })

  it('gives back every id whose root matches, held or only listed, for a host going for good to let favorites of it go too', async () => {
    const built = build({
      disk: {
        list: async () => [{ id: 'from-a-terminal', title: 'Written elsewhere', stands: '', at: 500, driven: false }],
        read: async () => undefined,
        has: async () => false,
      },
    })
    const live = await started(built)
    await built.sessions.list([ROOT])
    expect(built.sessions.ids((root) => root === ROOT).sort()).toEqual(['from-a-terminal', live].sort())
    expect(built.sessions.ids((root) => root === '/somewhere/else')).toEqual([])
  })

  it('keeps one below two projects under the nearer', async () => {
    const outer = '/work'
    const built = build({
      disk: {
        list: async (root) => [
          root === outer
            ? { id: 'deep', title: 'Deep', stands: '', at: 500, driven: false, below: ROOT }
            : { id: 'deep', title: 'Deep', stands: '', at: 500, driven: false },
        ],
        read: async () => undefined,
        has: async () => false,
      },
    })
    const all = await built.sessions.list([ROOT, outer])
    expect(all[0]).toMatchObject({ id: 'deep', root: ROOT })
    expect(all[0]?.project).toBeUndefined()
  })

  it('lists what a program started once it is brought onto the board, and one hidden by hand again', async () => {
    const built = build({
      disk: {
        list: async () => [
          { id: 'driven', title: 'A nightly check', stands: '', at: 500, driven: true },
          { id: 'hid', title: 'Put away', stands: '', at: 400, driven: false },
        ],
        read: async () => undefined,
        has: async () => false,
      },
    })
    await built.sessions.list([ROOT])
    built.sessions.hide('hid')
    expect((await built.sessions.list([ROOT])).map((one) => one.id)).toEqual([])
    built.sessions.bring('driven')
    built.sessions.bring('hid')
    expect((await built.sessions.list([ROOT])).map((one) => one.id)).toEqual(['driven', 'hid'])
  })

  it('finds what no board lists, by folder, and why', async () => {
    const kept = (id: string, cwd: string, driven: boolean, at: number): Found => ({ id, title: id, stands: '', at, driven, cwd })
    const built = build({
      disk: {
        list: async () => [
          { id: 'listed', title: 'On the board', stands: '', at: 900, driven: false },
          { id: 'hid', title: 'Put away', stands: '', at: 800, driven: false },
        ],
        read: async () => undefined,
        has: async () => false,
        every: async (_from, _to, wanted) =>
          [
            kept('listed', ROOT, false, 900),
            kept('hid', ROOT, false, 800),
            kept('nightly', ROOT, true, 700),
            kept('notes', '/work/notes', false, 600),
            kept('elsewhere', '/work/other-profile', false, 500),
            kept('gone', '/work/gone', false, 400),
          ].filter((one) => wanted(one.id)),
      },
      there: async (path) => path !== '/work/gone',
    })
    await built.sessions.list([ROOT])
    built.sessions.hide('hid')
    const folders = await built.sessions.hidden([ROOT, '/work/other-profile'], false)
    expect(folders).toEqual([
      {
        path: ROOT,
        project: ROOT,
        chats: [
          { id: 'hid', title: 'hid', stands: '', at: 800, reason: 'hidden' },
          { id: 'nightly', title: 'nightly', stands: '', at: 700, reason: 'driven' },
        ],
      },
      { path: '/work/notes', chats: [{ id: 'notes', title: 'notes', stands: '', at: 600, reason: 'terminal' }] },
    ])
  })

  it('asks whether a folder is there only once, however many rows of it are found', async () => {
    const kept = (id: string, cwd: string, at: number): Found => ({ id, title: id, stands: '', at, driven: false, cwd })
    const asked: string[] = []
    const built = build({
      disk: {
        list: async () => [],
        read: async () => undefined,
        has: async () => false,
        every: async () => [kept('one', '/work/notes', 900), kept('two', '/work/notes', 800), kept('three', '/work/notes', 700)],
      },
      there: async (path) => {
        asked.push(path)
        return true
      },
    })
    const folders = await built.sessions.hidden([ROOT], false)
    expect(asked).toEqual(['/work/notes'])
    expect(folders[0]?.chats.map((one) => one.id)).toEqual(['one', 'two', 'three'])
  })

  it('lists several projects at once, newest first', async () => {
    const other = '/work/another'
    const built = build({
      disk: {
        list: async (root) => [
          root === ROOT
            ? { id: 'here', title: 'About this one', stands: '', at: 100, driven: false }
            : { id: 'there', title: 'About the other', stands: '', at: 900, driven: false },
        ],
        read: async () => undefined,
        has: async () => false,
      },
    })
    const all = await built.sessions.list([ROOT, other])
    expect(all.map((one) => one.id)).toEqual(['there', 'here'])
    expect(await built.sessions.list([other])).toHaveLength(1)
  })

  it('deletes the file the tool keeps a conversation in', async () => {
    const thrown: string[] = []
    const built = build({
      disk: {
        list: async () => [{ id: 'old', title: 'An old one', stands: '', at: 1, driven: false }],
        read: async () => undefined,
        has: async () => false,
        delete: async (_root, id) => {
          thrown.push(id)
          return true
        },
      },
    })
    await built.sessions.list([ROOT])
    expect(await built.sessions.remove(['old'])).toEqual(['old'])
    expect(thrown).toEqual(['old'])
    expect(of(built.rows, 'old')).toBeUndefined()
    expect(await built.sessions.remove(['never-there'])).toEqual([])
  })

  it('stops the process of a conversation it deletes', async () => {
    const built = build({ disk: { list: async () => [], read: async () => undefined, has: async () => true } })
    const id = await started(built)
    expect(await built.sessions.remove([id])).toEqual([])
    expect(built.fake.ended).toBe(1)
    expect(of(built.rows, id)?.id).toBe(id)
  })

  it('deletes the file once the process has gone, since it writes to it as it exits', async () => {
    const order: string[] = []
    const built = build({
      disk: {
        list: async () => [],
        read: async () => undefined,
        has: async () => false,
        delete: async () => {
          order.push('deleted')
          return true
        },
      },
    })
    const id = await started(built)
    built.fake.closing = new Promise((resolve) =>
      setTimeout(() => {
        order.push('gone')
        resolve()
      }, 5),
    )
    expect(await built.sessions.remove([id])).toEqual([id])
    expect(order).toEqual(['gone', 'deleted'])
  })

  it('deletes a conversation whose provider kept no transcript, though it says nothing was deleted', async () => {
    const built = build({ disk: { list: async () => [], read: async () => undefined, has: async () => false, delete: async () => false } })
    const id = await started(built)
    expect(await built.sessions.remove([id])).toEqual([id])
  })

  it('deletes many at once and sends the list once', async () => {
    const built = build({
      disk: {
        list: async () => ['a', 'b', 'c'].map((id, at) => ({ id, title: id, stands: '', at, driven: false })),
        read: async () => undefined,
        has: async () => true,
        delete: async (_root, id) => id !== 'b',
      },
    })
    await built.sessions.list([ROOT])
    const sent = built.rows.length
    expect(await built.sessions.remove(['a', 'b', 'c'])).toEqual(['a', 'c'])
    expect(built.rows.length).toBe(sent + 1)
    expect(built.rows.at(-1)?.map((one) => one.id)).toEqual(['b'])
  })

  it.each(['false', 'throw'] as const)('retains failed deletion visibly, cancels queues and keeps Manager subscriptions: %s', async (failure) => {
    const notes = memoryNotes()
    const remove = vi.fn<NonNullable<NonNullable<SessionsDeps['disk']>['delete']>>(async () => {
      if (failure === 'throw') throw new Error('Provider unavailable')
      return false
    })
    const built = build({ notes, disk: { list: async () => [], read: async () => undefined, has: async () => true, delete: remove } })
    const id = await started(built)
    notes.set(id, { ...notes.all()[id], managerOwner: 'manager', managerUntracked: true })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Never send this' })
    expect(notes.all()[id]?.queued).toHaveLength(1)
    expect(await built.sessions.remove([id])).toEqual([])
    expect(notes.all()[id]).toMatchObject({ managerOwner: 'manager', managerUntracked: true })
    expect(notes.all()[id]?.queued).toBeUndefined()
    expect(notes.all()[id]?.hidden).not.toBe(true)
    expect(of(built.rows, id)).toBeDefined()
    built.sessions.carryOn(id)
    expect(built.fake.sent).toHaveLength(1)
  })

  it('cancels a queued unborn worker without asking a provider to delete a nonexistent transcript', async () => {
    const notes = memoryNotes()
    const remove = vi.fn<NonNullable<NonNullable<SessionsDeps['disk']>['delete']>>(async () => false)
    const built = build({ notes, limit: () => 1, disk: { list: async () => [], read: async () => undefined, has: async () => false, delete: remove } })
    const running = await started(built)
    const worker = await built.sessions.startManaged({ root: ROOT, mode: 'manual', text: 'Queued first turn' }, 'manager', 'queued-first')
    notes.set(worker, { ...notes.all()[worker], managerUntracked: true })
    expect(notes.all()[worker]?.unborn).toBe(ROOT)
    expect(await built.sessions.remove([worker])).toEqual([worker])
    expect(remove).not.toHaveBeenCalled()
    expect(notes.all()[worker]).toMatchObject({ hidden: true })
    expect(notes.all()[worker]?.queued).toBeUndefined()
    expect(notes.all()[worker]?.unborn).toBeUndefined()
    expect(notes.all()[worker]?.managerOwner).toBeUndefined()
    expect(notes.all()[worker]?.managerUntracked).toBeUndefined()
    const restored = build({ notes })
    expect((await restored.sessions.list([ROOT])).map((one) => one.id)).toEqual([running])
    restored.sessions.dispose()
  })

  it('keeps a failed unborn deletion visible after restart without recreating its canceled first turn', async () => {
    const notes = memoryNotes()
    let unavailable = false
    const disk: NonNullable<SessionsDeps['disk']> = { list: async () => [], read: async () => undefined, has: async () => { if (unavailable) throw new Error('Offline'); return false }, delete: async () => false }
    const built = build({ notes, limit: () => 1, disk })
    await started(built)
    const id = await built.sessions.startManaged({ root: ROOT, mode: 'manual', text: 'Queued first turn' }, 'manager', 'unborn-failed')
    unavailable = true
    expect(await built.sessions.remove([id])).toEqual([])
    expect(notes.all()[id]?.queued).toBeUndefined()
    expect(notes.all()[id]?.shown).toBe(true)
    built.sessions.dispose()
    const restored = build({ notes, disk })
    expect((await restored.sessions.list([ROOT])).map((one) => one.id)).toContain(id)
    restored.sessions.carryOn(id)
    expect(restored.fake.made).toEqual([])
    expect(restored.fake.sent).toEqual([])
    restored.sessions.dispose()
  })

  it('waits for pending handover and rejects sends during deletion', async () => {
    const remove = vi.fn<NonNullable<NonNullable<SessionsDeps['disk']>['delete']>>(async () => true)
    const built = build({ disk: { list: async () => [], read: async () => undefined, has: async () => false, delete: remove } })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    let close: (() => void) | undefined
    built.fake.closing = new Promise<void>((resolve) => { close = resolve })
    built.sessions.handOver(id)
    const deleting = built.sessions.remove([id])
    await expect(built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Late send' })).rejects.toThrow('being closed')
    built.sessions.carryOn(id)
    expect(remove).not.toHaveBeenCalled()
    close?.()
    expect(await deleting).toEqual([id])
    expect(remove).toHaveBeenCalledOnce()
  })

  it('reports confirmed provider deletion separately when its tombstone cannot be saved', async () => {
    const notes = memoryNotes()
    const remove = vi.fn<NonNullable<NonNullable<SessionsDeps['disk']>['delete']>>(async () => true)
    const built = build({ notes, disk: { list: async () => [], read: async () => undefined, has: async () => false, delete: remove } })
    const id = await started(built)
    const set = notes.set.bind(notes)
    vi.spyOn(notes, 'set').mockImplementation((session, note, attribution) => { if (session === id && note.hidden === true) throw new Error('Disk unavailable'); set(session, note, attribution) })
    await expect(built.sessions.remove([id])).rejects.toThrow('provider confirmed deletion, but local cleanup could not be saved. Do not repeat deletion')
    expect(remove).toHaveBeenCalledOnce()
    expect(built.fake.ended).toBe(1)
    expect(of(built.rows, id)).toBeUndefined()
  })

  it('does not delete a transcript when runtime shutdown fails', async () => {
    const notes = memoryNotes()
    const remove = vi.fn<NonNullable<NonNullable<SessionsDeps['disk']>['delete']>>(async () => true)
    const built = build({ notes, disk: { list: async () => [], read: async () => undefined, has: async () => false, delete: remove } })
    const id = await started(built)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Queued' })
    built.fake.closing = Promise.reject(new Error('Shutdown failed'))
    await expect(built.sessions.remove([id])).rejects.toThrow('Runtime shutdown was not confirmed')
    expect(remove).not.toHaveBeenCalled()
    expect(of(built.rows, id)).toBeDefined()
    expect(notes.all()[id]?.queued).toBeUndefined()
  })

  it('waits for a replaced runtime that is still closing before deleting its transcript', async () => {
    let release: (() => void) | undefined
    const closing = new Promise<void>((resolve) => { release = resolve })
    let generation = 0
    let hear: ((heard: Heard) => void) | undefined
    const remove = vi.fn<NonNullable<NonNullable<SessionsDeps['disk']>['delete']>>(async () => true)
    const built = build({ claude: (_options, hearing) => {
      const current = ++generation
      hear = hearing
      return { send: () => undefined, answer: () => undefined, stop: () => undefined, end: () => current === 1 ? closing : Promise.resolve() }
    }, disk: { list: async () => [], read: async () => undefined, has: async () => false, delete: remove } })
    const id = await started(built)
    hear?.({ items: [], gone: [], signals: [{ kind: 'ended', how: 'done' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Use another model', model: 'replacement' })
    expect(generation).toBe(2)
    const deleting = built.sessions.remove([id])
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(remove).not.toHaveBeenCalled()
    release?.()
    expect(await deleting).toEqual([id])
    expect(remove).toHaveBeenCalledOnce()
  })

  it('cancels a native goal command whose account check finishes after deletion', async () => {
    const notes = memoryNotes()
    let checking = false
    let release: (() => void) | undefined
    const setGoal = vi.fn<NonNullable<SessionsDeps['codex']>['setGoal']>()
    const codex = fakeCodex({ create: async () => 'codex:goal-race', delete: async () => true, setGoal, account: async () => {
      if (checking) await new Promise<void>((resolve) => { release = resolve })
      return { provider: 'codex', here: true, signedIn: true }
    } })
    const built = build({ notes, codex })
    const id = await built.sessions.send({ root: ROOT, provider: 'codex', mode: 'manual', text: 'First turn' })
    checking = true
    const setting = built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: '/goal Do this later' })
    const rejected = expect(setting).rejects.toThrow('released before dispatch')
    await vi.waitFor(() => expect(release).toBeDefined())
    expect(await built.sessions.remove([id])).toEqual([id])
    release?.()
    await rejected
    expect(setGoal).not.toHaveBeenCalled()
    expect(notes.all()[id]?.hidden).toBe(true)
  })

  it('discards an allocated worker when its originating Manager request was reset during creation', async () => {
    let release: ((id: string) => void) | undefined
    let authorized = true
    const remove = vi.fn<NonNullable<SessionsDeps['codex']>['delete']>(async () => true)
    const built = build({ codex: fakeCodex({ create: () => new Promise<string>((resolve) => { release = resolve }), delete: remove }) })
    const starting = built.sessions.startManaged({ root: ROOT, provider: 'codex', mode: 'manual', text: 'Private old request' }, 'manager', 'old-operation', 'manager', () => authorized)
    const failed = expect(starting).rejects.toThrow('originating request changed')
    await vi.waitFor(() => expect(release).toBeDefined())
    authorized = false
    release?.('codex:abandoned-worker')
    await failed
    expect(remove).toHaveBeenCalledWith('codex:abandoned-worker')
    expect(built.fake.sent).toEqual([])
    expect(built.rows.flat().some((row) => row.id === 'codex:abandoned-worker')).toBe(false)
  })

  it('does not start a runtime after deletion overtakes its first provider lookup', async () => {
    const notes = memoryNotes()
    let release: (() => void) | undefined
    const has = vi.fn<NonNullable<SessionsDeps['disk']>['has']>(() => new Promise<boolean>((resolve) => { release = () => resolve(false) }))
    const remove = vi.fn<NonNullable<NonNullable<SessionsDeps['disk']>['delete']>>(async () => true)
    const built = build({ notes, disk: { list: async () => [], read: async () => undefined, has, delete: remove } })
    const starting = built.sessions.startManaged({ root: ROOT, mode: 'manual', text: 'First turn' }, 'manager', 'first-turn-race')
    const failed = expect(starting).rejects.toThrow('released before dispatch')
    await vi.waitFor(() => expect(has).toHaveBeenCalled())
    const id = Object.keys(notes.all())[0]
    if (id === undefined) throw new Error('Missing pending worker')
    expect(await built.sessions.remove([id])).toEqual([id])
    release?.()
    await failed
    expect(remove).toHaveBeenCalledOnce()
    expect(built.fake.made).toEqual([])
    expect(notes.all()[id]?.hidden).toBe(true)
    expect(notes.all()[id]?.managerOwner).toBeUndefined()
  })

  it('does not resurrect a send canceled while its public IP check is pending', async () => {
    const notes = memoryNotes()
    let release: (() => void) | undefined
    let blocked = false
    const built = build({ notes, beforeSend: () => blocked ? new Promise<void>((resolve) => { release = resolve }) : undefined, disk: { list: async () => [], read: async () => undefined, has: async () => false, delete: async () => true } })
    const id = await started(built)
    blocked = true
    const sending = built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Late check' })
    const result = expect(sending).rejects.toThrow('released before dispatch')
    expect(await built.sessions.remove([id])).toEqual([id])
    release?.()
    await result
    expect(notes.all()[id]?.heldOperation).toBeUndefined()
    expect(notes.all()[id]?.queued).toBeUndefined()
    expect(notes.all()[id]?.hidden).toBe(true)
    expect(built.fake.sent).toHaveLength(1)
  })

  it('lets go of one about to be continued in a terminal', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.handOver(id)
    expect(built.fake.ended).toBe(1)
  })

  it('will not let go of one in the middle of a turn', async () => {
    const built = build()
    const id = await started(built)
    built.sessions.handOver(id)
    expect(built.fake.ended).toBe(0)
  })

  it('keeps a quiet process supporting a background task', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'task', task: { id: 'b1', kind: 'local_bash', what: 'npm run dev', status: 'running', started: 1 } }, { kind: 'ended', how: 'done' }] })
    const row = of(built.rows, id)
    if (row === undefined) throw new Error('Missing session')
    expect(letsGo(row)).toBe(false)
    built.sessions.handOver(id)
    expect(built.fake.ended).toBe(0)
    expect(of(built.rows, id)?.held).toBe(true)
  })

  it('keeps a quiet process supporting Remote Control', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.fake.answers['remote_control'] = { session_url: 'https://claude.ai/code/session_remote' }
    await built.sessions.remote(id, true)
    const row = of(built.rows, id)
    if (row === undefined) throw new Error('Missing session')
    expect(letsGo(row)).toBe(false)
    built.sessions.handOver(id)
    expect(built.fake.ended).toBe(0)
  })

  it('waits for a released process to close before resuming from disk', async () => {
    const read = vi.fn(async () => undefined)
    const built = build({ disk: { list: async () => [], read, has: async () => true } })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    let close: (() => void) | undefined
    built.fake.closing = new Promise<void>((resolve) => { close = resolve })
    built.sessions.handOver(id)
    built.sessions.handOver(id)
    expect(built.fake.ended).toBe(1)
    const resumed = built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'continue' })
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(built.fake.made).toHaveLength(1)
    expect(read).not.toHaveBeenCalled()
    close?.()
    await resumed
    expect(read).toHaveBeenCalledOnce()
    expect(built.fake.made).toHaveLength(2)
    expect(built.fake.made[1]?.resume).toBe(true)
  })

  it('says a process holds it, and no longer once let go', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    expect(of(built.rows, id)?.held).toBe(true)
    built.sessions.handOver(id)
    expect(of(built.rows, id)?.held).toBeUndefined()
  })
})

describe('what the status bar is drawn from', () => {
  const OPUS = 'claude-opus-5'
  const plan = { fiveHour: { part: 0.13, resetsAt: 5_000 }, sevenDay: { part: 0.19, resetsAt: 9_000 } }

  it('measures the plan and a model\'s window without a turn, and the plan at most once in ten minutes', async () => {
    let clock = 1_000
    const asked: (readonly string[])[] = []
    const said: unknown[] = []
    const built = build({
      now: () => clock,
      plan: (fresh) => said.push(fresh),
      usage: async (models) => {
        asked.push(models)
        return { plan, windows: new Map([[OPUS, 400_000]]) }
      },
    })
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'hello' })
    built.fake.hear({ signals: [{ kind: 'started', session: id, key: false, model: OPUS }] })
    await built.sessions.measure()
    built.fake.hear({ signals: [{ kind: 'spend', used: 100_000 }, { kind: 'ended', how: 'done' }] })

    expect(asked).toEqual([[OPUS]])
    expect(built.sessions.plan()).toEqual(plan)
    expect(said).toEqual([plan])
    expect(of(built.rows, id)?.spend).toEqual({ used: 100_000, window: 400_000 })

    await built.sessions.measure()
    expect(asked).toHaveLength(1)
    clock += 60_001
    await built.sessions.measure()
    expect(asked).toHaveLength(1)
    clock += 10 * 60_000
    await built.sessions.measure()
    expect(asked).toEqual([[OPUS], []])
  })

  it('does not start a claude to measure the plan a turn has just said', async () => {
    let clock = 1_000
    const asked: (readonly string[])[] = []
    const built = build({
      now: () => clock,
      usage: async (models) => {
        asked.push(models)
        return { windows: new Map(models.map((model) => [model, 400_000])) }
      },
    })
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'hello' })
    built.fake.hear({ signals: [{ kind: 'started', session: id, key: false, model: OPUS }] })
    await built.sessions.measure()
    clock += 10 * 60_000
    built.fake.hear({ signals: [{ kind: 'plan', plan }] })
    await built.sessions.measure()

    expect(asked).toEqual([[OPUS]])
    expect(built.sessions.plan()).toEqual(plan)
  })

  it('keeps the weekly window and measures again when a turn says only the five-hour one', async () => {
    let clock = 1_000
    const asked: (readonly string[])[] = []
    const built = build({
      now: () => clock,
      usage: async (models) => {
        asked.push(models)
        return { plan, windows: new Map(models.map((model) => [model, 400_000])) }
      },
    })
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'hello' })
    built.fake.hear({ signals: [{ kind: 'started', session: id, key: false, model: OPUS }] })
    await built.sessions.measure()
    clock += 10 * 60_000
    const fiveHour = { part: 0.2, resetsAt: 6_000 }
    built.fake.hear({ signals: [{ kind: 'plan', plan: { fiveHour } }] })

    expect(built.sessions.plan()).toEqual({ ...plan, fiveHour })
    await built.sessions.measure()
    expect(asked).toEqual([[OPUS], []])
  })

  it('measures a model first seen in a project\'s list', async () => {
    const built = build({
      disk: {
        list: async () => [{ id: 'old', title: 'An old one', stands: '', at: 1, driven: false, model: OPUS, used: 50_000 }],
        read: async () => undefined,
        has: async () => true,
      },
      usage: async () => ({ windows: new Map([[OPUS, 400_000]]) }),
    })
    await built.sessions.list([ROOT])
    await built.sessions.measure()
    expect(of(built.rows, 'old')?.spend).toEqual({ used: 50_000, window: 400_000 })
  })

  it('measures a model that turns up while the plan is being measured', async () => {
    const asked: (readonly string[])[] = []
    let release: (() => void) | undefined
    const built = build({
      disk: {
        list: async () => [{ id: 'old', title: 'An old one', stands: '', at: 1, driven: false, model: OPUS, used: 50_000 }],
        read: async () => undefined,
        has: async () => true,
      },
      usage: (models) => {
        asked.push(models)
        if (asked.length > 1) return Promise.resolve({ windows: new Map([[OPUS, 400_000]]) })
        return new Promise((done) => {
          release = () => done({ windows: new Map() })
        })
      },
    })
    const first = built.sessions.measure()
    await built.sessions.list([ROOT])
    await vi.waitFor(() => expect(release).toBeDefined())
    release?.()
    await first
    await vi.waitFor(() => expect(of(built.rows, 'old')?.spend?.window).toBe(400_000))
    expect(asked).toEqual([[], [OPUS]])
  })

  it('says what a conversation read from disk has cost once it is opened', async () => {
    const built = build({
      disk: {
        list: async () => [{ id: 'old', title: 'An old one', stands: '', at: 1, driven: false }],
        read: async () => ({ items: [], tasks: [], cost: 0.64 }),
        has: async () => true,
      },
    })
    await built.sessions.list([ROOT])
    await built.sessions.items('old')
    expect(of(built.rows, 'old')?.spend?.cost).toBe(0.64)
  })

  it('adds up what every run of the tool has cost in one conversation', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'spend', cost: 0.25 }, { kind: 'ended', how: 'done' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'auto', text: 'go on' })
    built.fake.hear({ signals: [{ kind: 'started', session: id, key: false }] })
    built.fake.hear({ signals: [{ kind: 'spend', cost: 0.05 }] })
    built.fake.hear({ signals: [{ kind: 'spend', cost: 0.1 }, { kind: 'ended', how: 'done' }] })
    expect(built.fake.made).toHaveLength(2)
    expect(of(built.rows, id)?.spend?.cost).toBeCloseTo(0.35)
  })
})

describe('another Claude Code', () => {
  const OPUS = 'claude-opus-5-5'
  const OLD = { version: '2.1.153', from: 'Homebrew', path: '/opt/homebrew/Caskroom/claude-code/2.1.153/claude' }
  const NEW = { version: '2.1.283', from: 'Homebrew', path: '/opt/homebrew/Caskroom/claude-code@latest/2.1.283/claude' }
  const listed = {
    list: async () => [{ id: 'old', title: 'An old one', stands: '', at: 1, driven: false, model: OPUS, used: 50_000 }],
    read: async () => undefined,
    has: async () => true,
  }

  it('says which one answers along with the account', async () => {
    const built = build({ claudeProgram: async () => OLD })
    expect(await built.sessions.account()).toMatchObject({ provider: 'claude', here: true, signedIn: true, plan: 'Max', program: OLD })
  })

  it('asks for the models again once another version answers, looking at most once a minute', async () => {
    let clock = 1_000
    let program = OLD
    const lists = [[{ value: 'opus', name: 'Opus' }], [{ value: 'opus', name: 'Opus' }, { value: 'fable', name: 'Fable' }]]
    let asked = 0
    const told: ClaudeAccount[] = []
    const built = build({
      now: () => clock,
      claudeProgram: async () => program,
      claudeModels: async () => lists[asked++],
      account: (account) => told.push(account),
    })
    expect(await built.sessions.models()).toEqual(lists[0])
    clock += 60_001
    expect(await built.sessions.models()).toEqual(lists[0])
    expect(asked).toBe(1)

    program = NEW
    expect(await built.sessions.models()).toEqual(lists[0])
    clock += 60_001
    expect(await built.sessions.models()).toEqual(lists[1])
    expect(asked).toBe(2)
    await vi.waitFor(() => expect(told.at(-1)?.program).toEqual(NEW))
  })

  it('measures the windows again once another version answers', async () => {
    let clock = 1_000
    let program = OLD
    const asked: (readonly string[])[] = []
    const built = build({
      now: () => clock,
      claudeProgram: async () => program,
      disk: listed,
      usage: async (models) => {
        asked.push(models)
        return { windows: new Map([[OPUS, program === OLD ? 200_000 : 1_000_000]]) }
      },
    })
    await built.sessions.list([ROOT])
    await vi.waitFor(() => expect(of(built.rows, 'old')?.spend?.window).toBe(200_000))
    program = NEW
    clock += 60_001
    await built.sessions.measure()
    await vi.waitFor(() => expect(of(built.rows, 'old')?.spend?.window).toBe(1_000_000))
    expect(asked).toEqual([[OPUS], [OPUS]])
  })

  it('does not keep a window the version before measured', async () => {
    let clock = 1_000
    let program = OLD
    const asked: (readonly string[])[] = []
    const told: ClaudeAccount[] = []
    let release: (() => void) | undefined
    const built = build({
      now: () => clock,
      claudeProgram: async () => program,
      account: (account) => told.push(account),
      disk: listed,
      usage: (models) => {
        asked.push(models)
        if (asked.length > 1) return Promise.resolve({ windows: new Map([[OPUS, 1_000_000]]) })
        return new Promise((done) => {
          release = () => done({ windows: new Map([[OPUS, 200_000]]) })
        })
      },
    })
    await built.sessions.account()
    await built.sessions.list([ROOT])
    await vi.waitFor(() => expect(release).toBeDefined())
    program = NEW
    clock += 60_001
    await built.sessions.account()
    await vi.waitFor(() => expect(told).toHaveLength(1))
    release?.()
    await vi.waitFor(() => expect(of(built.rows, 'old')?.spend?.window).toBe(1_000_000))
    expect(asked).toEqual([[OPUS], [OPUS]])
  })

  it('keeps what it asked where the version could not be read', async () => {
    let clock = 1_000
    let program: typeof OLD | undefined = OLD
    let asked = 0
    const built = build({
      now: () => clock,
      claudeProgram: async () => program,
      claudeModels: async () => {
        asked += 1
        return [{ value: 'opus', name: 'Opus' }]
      },
    })
    await built.sessions.models()
    program = undefined
    clock += 60_001
    await built.sessions.models()
    program = OLD
    clock += 60_001
    await built.sessions.models()
    expect(asked).toBe(1)
  })
})

describe('an answer nobody has read', () => {
  it('is marked on the row, and the mark is taken off without the conversation being opened', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    expect(of(built.rows, id)?.state).toBe('unread')

    built.sessions.read(id)
    expect(of(built.rows, id)?.state).toBe('idle')
  })
})

describe('what the search offers first', () => {
  it('keeps when a conversation was last in front', async () => {
    let clock = 1_000
    const built = build({ now: () => clock })
    const id = await started(built)
    clock = 5_000
    built.sessions.watching(id)
    built.sessions.watching(undefined)
    expect((await built.sessions.list([ROOT])).find((one) => one.id === id)?.seen).toBe(5_000)
  })
})

describe('Claude Code options', () => {
  const REMOTE = 'https://claude.ai/code/session_remote'
  afterEach(() => vi.useRealTimers())

  it('turns Remote Control on, says where, and turns it on again in the next process', async () => {
    const built = build()
    built.fake.answers['remote_control'] = { session_url: REMOTE }
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    expect(await built.sessions.remote(id, true)).toEqual({ url: REMOTE })
    expect(built.fake.controls).toEqual([{ subtype: 'remote_control', enabled: true, name: 'do the thing' }])
    expect(of(built.rows, id)?.remote).toBe(REMOTE)

    // Plan is a new start, and Remote Control goes with the conversation into it.
    built.sessions.mode(id, 'plan')
    await built.sessions.send({ root: ROOT, session: id, mode: 'plan', text: 'plan it' })
    await Promise.resolve()
    expect(built.fake.made).toHaveLength(2)
    expect(built.fake.controls.filter((one) => one['enabled'] === true)).toHaveLength(2)
    expect(of(built.rows, id)?.remote).toBe(REMOTE)

    expect(await built.sessions.remote(id, false)).toEqual({})
    expect(built.fake.controls.at(-1)).toEqual({ subtype: 'remote_control', enabled: false })
    expect(of(built.rows, id)?.remote).toBeUndefined()
  })

  it('keeps the process while Remote Control is on, and lets it go once it is off', async () => {
    vi.useFakeTimers()
    const built = build()
    built.fake.answers['remote_control'] = { session_url: REMOTE }
    const id = await started(built)
    await built.sessions.remote(id, true)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    vi.advanceTimersByTime(11 * 60_000)
    expect(built.fake.ended).toBe(0)
    await built.sessions.remote(id, false)
    vi.advanceTimersByTime(11 * 60_000)
    expect(built.fake.ended).toBe(1)
  })

  it('starts a process for a conversation that has none, to turn Remote Control on in it', async () => {
    const built = build({
      disk: {
        list: async () => [{ id: 'old', title: 'An old one', stands: '', at: 1, driven: false }],
        read: async () => undefined,
        has: async () => true,
      },
    })
    built.fake.answers['remote_control'] = { session_url: REMOTE }
    await built.sessions.list([ROOT])
    expect(await built.sessions.remote('old', true)).toEqual({ url: REMOTE })
    expect(built.fake.made).toEqual([{ root: ROOT, id: 'old', resume: true, mode: 'auto' }])
    expect(built.fake.sent).toEqual([])
  })

  it('tells Claude Code the name a conversation was given, so a terminal and the phone show it too', async () => {
    const built = build()
    const id = await started(built)
    built.sessions.rename(id, 'Azure migration')
    expect(built.fake.controls).toEqual([
      { subtype: 'rename_session', title: 'Azure migration', source: 'host', session_id: id },
    ])
  })

  it('tells it at the next start a name given while nothing held the conversation', async () => {
    const notes = memoryNotes()
    const built = build({ notes })
    const id = await started(built)
    notes.set(id, { ...notes.all()[id], title: 'Azure migration', renamed: true })
    built.fake.controls.length = 0

    built.fake.hear({ signals: [{ kind: 'started', session: id, key: false }] })
    expect(built.fake.controls).toEqual([
      { subtype: 'rename_session', title: 'Azure migration', source: 'host', session_id: id },
    ])
  })

  it('leaves the name it gave itself alone, so the tool keeps its own title for a conversation nobody renamed', async () => {
    const built = build()
    await started(built)
    expect(built.fake.controls).toEqual([])
  })
})

describe('commands typed after !', () => {
  /** A shell that prints what it is told to and ends when the test says. */
  function fakeShell(): { shell: typeof runShell; ran: string[]; print: (output: string) => void; end: (ran: Partial<Ran>) => void; stops: number } {
    const kept = { ran: [] as string[], stops: 0 }
    let heard: ((output: string) => void) | undefined
    let finish: ((ran: Ran) => void) | undefined
    const shell: typeof runShell = (_root, command, hear) => {
      kept.ran.push(command)
      heard = hear
      return {
        done: new Promise<Ran>((done) => (finish = done)),
        stop: () => {
          kept.stops += 1
          finish?.({ stdout: '', stderr: '', output: '', code: undefined, stopped: true })
        },
      }
    }
    return {
      shell,
      get ran() {
        return kept.ran
      },
      print: (output) => heard?.(output),
      end: (ran) => finish?.({ stdout: '', stderr: '', output: '', code: 0, stopped: false, ...ran }),
      get stops() {
        return kept.stops
      },
    }
  }
  const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0))

  it('keeps a new Codex command visible after its thread is listed and passes its output to Codex', async () => {
    const shell = fakeShell()
    const codex = fakeClaude()
    const id = 'plugin:shell-codex:shell-new'
    const provider: LlmProvider = {
      ...llmProvider({}, 'codex'),
      id: 'plugin:shell-codex',
      family: 'plugin:shell-codex',
      available: true,
      account: async () => ({ provider: 'plugin:shell-codex', here: true, signedIn: true }),
      create: async () => id,
      read: async () => ({ items: [], tasks: [] }),
      list: async () => [{ id, root: ROOT, title: '', stands: '', at: 1_000, driven: true }],
      hold: codex.claude,
    }
    const built = build({ shell: shell.shell, plugins: [provider] })
    expect(await built.sessions.shell({ provider: 'plugin:shell-codex', root: ROOT, command: 'git status' })).toBe(id)
    shell.end({ stdout: 'On branch main\n', output: 'On branch main\n' })
    await settle()

    expect(await built.sessions.items(id)).toEqual([expect.objectContaining({ kind: 'shell', output: 'On branch main\n' })])
    expect(await built.sessions.list([ROOT])).toEqual([expect.objectContaining({ id, provider: 'plugin:shell-codex', title: '!git status', here: true })])

    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'what changed?' })
    expect(codex.fake.sent).toEqual([{
      text: 'what changed?',
      before: ['<bash-input>git status</bash-input>', '<bash-stdout>On branch main\n</bash-stdout><bash-stderr></bash-stderr>'],
    }])
    expect(built.fake.made).toEqual([])
  })

  it('runs in an existing Codex thread even before it is listed and preserves the thread for the next message', async () => {
    const shell = fakeShell()
    const codex = fakeClaude()
    const id = 'plugin:shell-codex:shell-existing'
    const create = vi.fn(async () => 'plugin:shell-codex:unexpected-new')
    const read = vi.fn<LlmProvider['read']>(async () => ({ items: [], tasks: [] }))
    const provider: LlmProvider = {
      ...llmProvider({}, 'codex'),
      id: 'plugin:shell-codex',
      family: 'plugin:shell-codex',
      available: true,
      account: async () => ({ provider: 'plugin:shell-codex', here: true, signedIn: true }),
      create,
      read,
      hold: codex.claude,
    }
    const built = build({ shell: shell.shell, plugins: [provider] })
    expect(await built.sessions.shell({ session: id, provider: 'claude', root: ROOT, command: 'git status' })).toBe(id)
    expect(create).not.toHaveBeenCalled()
    expect(read).toHaveBeenCalledWith(ROOT, id)
    expect(shell.ran).toEqual(['git status'])
    shell.end({ stdout: 'On branch main\n', output: 'On branch main\n' })
    await settle()
    expect(await built.sessions.items(id)).toEqual([expect.objectContaining({ kind: 'shell', output: 'On branch main\n' })])

    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'what changed?' })
    expect(codex.fake.made).toEqual([{ id, root: ROOT, mode: 'manual', resume: true }])
    expect(codex.fake.sent[0]?.before).toEqual(['<bash-input>git status</bash-input>', '<bash-stdout>On branch main\n</bash-stdout><bash-stderr></bash-stderr>'])
    expect(built.fake.made).toEqual([])
  })

  it('runs one in the project, shows what it printed, and hands it to Claude with the next message', async () => {
    const shell = fakeShell()
    const built = build({ shell: shell.shell })
    const id = await built.sessions.shell({ root: ROOT, command: ' git status ' })
    expect(shell.ran).toEqual(['git status'])
    expect(of(built.rows, id)?.title).toBe('!git status')
    expect(built.fake.made).toEqual([])

    shell.end({ stdout: 'On branch main\n', output: 'On branch main\n' })
    await settle()
    const shown = last(built.fanned)?.items[0]
    expect(shown).toMatchObject({ kind: 'shell', command: 'git status', output: 'On branch main\n' })
    expect(shown).not.toHaveProperty('running')

    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'what changed?' })
    expect(built.fake.sent).toEqual([
      {
        text: 'what changed?',
        before: ['<bash-input>git status</bash-input>', '<bash-stdout>On branch main\n</bash-stdout><bash-stderr></bash-stderr>'],
      },
    ])
    expect(of(built.rows, id)?.title).toBe('what changed?')
    // Handed over once: the message after it goes alone.
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'and now?' })
    expect(built.fake.sent.at(-1)).toEqual({ text: 'and now?' })
  })

  it('shows the conversation as working while one runs, and says which', async () => {
    const shell = fakeShell()
    const built = build({ shell: shell.shell })
    const id = await built.sessions.shell({ root: ROOT, command: 'npm test' })
    expect(of(built.rows, id)).toMatchObject({ state: 'idle', runs: 'npm test', stands: 'Running !npm test' })

    shell.end({ output: 'ok\n' })
    await settle()
    expect(of(built.rows, id)).not.toHaveProperty('runs')
    expect(of(built.rows, id)?.stands).not.toBe('Running !npm test')
  })

  it('says one that has stopped on a question waits for you to type, until it prints again or is typed to', async () => {
    vi.useFakeTimers()
    try {
      const shell = fakeShell()
      const built = build({ shell: shell.shell })
      const id = await built.sessions.shell({ root: ROOT, command: 'az login' })
      shell.print('Opening a browser.\n')
      await vi.advanceTimersByTimeAsync(2_000)
      expect(of(built.rows, id)).not.toHaveProperty('typing')

      shell.print('Opening a browser.\nSelect a subscription and tenant (Type a number or Enter for no changes): ')
      await vi.advanceTimersByTimeAsync(1_000)
      expect(of(built.rows, id)).not.toHaveProperty('typing')
      await vi.advanceTimersByTimeAsync(1_000)
      expect(of(built.rows, id)).toMatchObject({ runs: 'az login', typing: true, stands: '!az login waits for you to type' })

      built.sessions.typeShell(id, built.fanned[0]?.items[0]?.id ?? '', '1\n')
      expect(of(built.rows, id)).not.toHaveProperty('typing')
      expect(of(built.rows, id)?.stands).toBe('Running !az login')
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops one that is still running', async () => {
    const shell = fakeShell()
    const built = build({ shell: shell.shell })
    const id = await built.sessions.shell({ root: ROOT, command: 'npm run dev' })
    const item = built.fanned[0]?.items[0]
    built.sessions.stopShell(id, item?.id ?? '')
    await settle()
    expect(shell.stops).toBe(1)
    expect(last(built.fanned)?.items[0]).toMatchObject({ kind: 'shell', stopped: true })
  })

  it('opens one that wants a keyboard in a terminal instead, waits for it there, and tells Claude how it ended', async () => {
    const shell = fakeShell()
    const opened: [string, string, string | undefined][] = []
    const built = build({ shell: shell.shell, terminal: (root, command, status) => opened.push([root, command, status]) })
    const id = await built.sessions.shell({ root: ROOT, command: 'gh auth login' })
    expect(shell.ran).toEqual([])
    expect(built.fanned[0]?.items[0]).toMatchObject({ kind: 'shell', terminal: true, running: true })

    const [root, typed, status] = opened[0] ?? []
    expect(root).toBe(ROOT)
    expect(typed).toBe('gh auth login')
    expect(status).toBeDefined()
    await writeFile(status ?? '', '1\n')
    await vi.waitFor(() => expect(last(built.fanned)?.items[0]).not.toHaveProperty('running'), { timeout: 3000 })
    expect(last(built.fanned)?.items[0]).toMatchObject({ kind: 'shell', terminal: true, code: 1, output: '' })

    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'did it work?' })
    expect(built.fake.sent[0]?.before).toEqual([
      '<bash-input>gh auth login</bash-input>',
      '<bash-stdout>It ran in a terminal window, since it wants a keyboard, and what it printed stayed there.</bash-stdout><bash-stderr>Exit code 1</bash-stderr>',
    ])
  })
})

describe('what runs in the background', () => {
  afterEach(() => vi.useRealTimers())

  const task = { id: 'b1', kind: 'local_bash', what: 'npm run dev', status: 'running', started: 1 } as const
  const done = { ...task, status: 'completed', ended: 2, exit: 0 } as const

  it('shows a turn the tool began by itself as working, and says when it is done', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.fake.hear({ signals: [{ kind: 'begun' }, { kind: 'started', session: id, key: false }] })
    expect(of(built.rows, id)?.state).toBe('working')
    built.fake.hear({ signals: [{ kind: 'said', text: 'It printed ready' }, { kind: 'ended', how: 'done' }] })
    expect(of(built.rows, id)?.state).toBe('unread')
    expect(built.notes.at(-1)).toMatchObject({ title: 'Finished - app', body: 'It printed ready' })
  })

  it('lists what runs in the background, keeps the process for it, and lets it go once nothing is left running', async () => {
    vi.useFakeTimers()
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'task', task }, { kind: 'ended', how: 'done' }] })
    expect(of(built.rows, id)?.tasks).toEqual([task])
    vi.advanceTimersByTime(11 * 60_000)
    expect(built.fake.ended).toBe(0)
    built.fake.hear({ signals: [{ kind: 'task', task: done }] })
    expect(of(built.rows, id)?.tasks).toEqual([done])
    vi.advanceTimersByTime(11 * 60_000)
    expect(built.fake.ended).toBe(1)
    // What ended stays to be read until it is cleared, as in the terminal's /tasks.
    expect(of(built.rows, id)?.tasks).toEqual([done])
    built.sessions.clearTask(id, 'b1')
    expect(of(built.rows, id)?.tasks).toBeUndefined()
  })

  it('resumes a completed native stream helper with the same ID and clears the old end time', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    const state = claudeState(ROOT)
    const launch = { type: 'system', subtype: 'task_started', task_id: 'native-helper', task_type: 'local_agent', description: 'Helper', is_backgrounded: true }
    const startedTask = readClaude(state, launch).signals.find((signal) => signal.kind === 'task')
    if (startedTask === undefined) throw new Error('Missing native task start')
    built.fake.hear({ signals: [startedTask] })
    const completed = readClaude(state, { type: 'system', subtype: 'task_updated', task_id: 'native-helper', patch: { status: 'completed' } }).signals.find((signal) => signal.kind === 'task')
    if (completed === undefined) throw new Error('Missing native task completion')
    built.fake.hear({ signals: [completed] })
    expect(of(built.rows, id)?.tasks?.[0]?.status).toBe('completed')
    const resumed = readClaude(state, launch).signals.find((signal) => signal.kind === 'task')
    if (resumed === undefined) throw new Error('Missing native task resume')
    built.fake.hear({ signals: [resumed] })
    expect(of(built.rows, id)).toMatchObject({ state: 'working', tasks: [{ id: 'native-helper', status: 'running' }] })
    expect(of(built.rows, id)?.tasks?.[0]?.ended).toBeUndefined()
  })

  it('applies native stream progress with no observation timestamp after launch', async () => {
    const built = build()
    const id = await started(built)
    const helper = { ...task, id: 'native-helper', kind: 'local_agent' }
    const progressed = { ...helper, progress: { doing: 'Read', tools: 2, tokens: 100 } }
    built.fake.hear({ signals: [{ kind: 'task', task: helper }] })
    built.fake.hear({ signals: [{ kind: 'task', task: progressed }] })
    expect(of(built.rows, id)?.tasks).toEqual([progressed])
  })

  it('clears only what has ended', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'task', task }] })
    built.sessions.clearTask(id, 'b1')
    expect(of(built.rows, id)?.tasks).toEqual([task])
  })

  it('reads what a helper in the background has said and done', async () => {
    const built = build()
    const id = await started(built)
    const output = join(import.meta.dirname, 'fixtures', 'claude-helper-transcript.jsonl')
    built.fake.hear({ signals: [{ kind: 'task', task: { ...task, id: 'a1', kind: 'local_agent', output } }] })
    const read = await built.sessions.taskOutput(id, 'a1')
    expect(read?.kind === 'helper' ? read.lines.map((line) => line.who) : []).toEqual(['asked', 'did', 'did', 'said'])
    expect(await built.sessions.taskOutput(id, 'nothing')).toBeUndefined()
  })

  it('sends a command on in the background, and stops a task, over the control channel', async () => {
    const built = build()
    const id = await started(built)
    built.sessions.toBackground(id, 'toolu_1')
    built.sessions.stopTask(id, 'b1')
    expect(built.fake.controls).toEqual([
      { subtype: 'background_tasks', tool_use_id: 'toolu_1' },
      { subtype: 'stop_task', task_id: 'b1' },
    ])
  })

  it('counts what ran in the background as stopped when the process is started again for another model', async () => {
    const built = build()
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'task', task }, { kind: 'ended', how: 'done' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', model: 'sonnet', text: 'again' })
    expect(built.fake.made).toHaveLength(2)
    expect(of(built.rows, id)?.tasks).toEqual([{ ...task, status: 'stopped', ended: expect.any(Number) }])
  })
})

describe('marking a conversation', () => {
  describe.each(['built-in', 'library', 'mirror'] as const)('live terminal goals from %s', (source) => {
    function nativeGoals(over?: Parameters<typeof heldCodex>[1]) {
      const family: LlmProvider['family'] = source === 'built-in' ? 'codex' : source === 'mirror' ? 'plugin:codex-mirror' : 'plugin:live-goal-test'
      const held = heldCodex(`${family}:live-goal`, over)
      const provider: LlmProvider = { ...llmProvider({ codex: held.codex }, 'codex'), id: family, family }
      const notes = memoryNotes()
      return { built: build(source === 'built-in' ? { codex: held.codex, notes } : { plugins: [provider], notes }), fake: held.fake, family, notes }
    }

    it('ignores a replayed completed goal throughout a goal-less followup turn', async () => {
      const { built, fake, family } = nativeGoals()
      const id = await built.sessions.send({ provider: family, root: ROOT, mode: 'manual', text: 'First task' })
      expect(fake.sent).toEqual([{ text: 'First task' }])
      expect(built.fake.made).toEqual([])
      fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      built.sessions.mark(id, 'todo')
      await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'One more thing' })
      fake.hear({ signals: [{ kind: 'goal', goal: undefined, status: 'complete' }] })
      expect(of(built.rows, id)?.state).toBe('working')
      expect(of(built.rows, id)?.status).toBeUndefined()
      fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      expect(of(built.rows, id)?.status).toBeUndefined()
    })

    it.each(['complete', 'blocked', 'budgetLimited', 'usageLimited'] as const)('defers a genuine %s goal mark until its turn ends', async (status) => {
      const { built, fake, family } = nativeGoals()
      const id = await built.sessions.send({ provider: family, root: ROOT, mode: 'manual', text: 'Finish it' })
      const goal = { condition: 'Finish it', checks: 0 }
      fake.hear({ signals: [{ kind: 'goal', goal, status: 'active' }] })
      fake.hear({ signals: [{ kind: 'goal', goal: status === 'complete' ? undefined : goal, status }] })
      expect(of(built.rows, id)?.state).toBe('working')
      expect(of(built.rows, id)?.status).toBeUndefined()
      expect(of(built.rows, id)?.goalMet).toBeUndefined()
      expect(of(built.rows, id)?.goal).toEqual(status === 'complete' ? undefined : { ...goal, state: 'stopped' })
      fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      expect(of(built.rows, id)?.status).toBe(status === 'complete' ? 'done' : 'blocked')
      expect(of(built.rows, id)?.goalMet).toBe(status === 'complete' ? 'Finish it' : undefined)
    })

    it('keeps a stopped goal inactive during follow-ups and restores it when the provider resumes it', async () => {
      const { built, fake, family, notes } = nativeGoals({
        goal: async (threadId) => ({ threadId, objective: 'Finish it', status: 'blocked', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 0, updatedAt: 0 }),
      })
      const id = await built.sessions.send({ provider: family, root: ROOT, mode: 'manual', text: 'Finish it' })
      notes.set(id, { ...notes.all()[id], checklist: { items: [{ id: 'item', title: 'Finish it', check: 'none' }] } })
      const goal = { condition: 'Finish it', checks: 0 }
      fake.hear({ signals: [{ kind: 'goal', goal, status: 'active' }, { kind: 'goal', goal, status: 'blocked' }, { kind: 'ended', how: 'done' }] })
      await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'What blocked it?' })
      fake.hear({ signals: [{ kind: 'goal', goal, status: 'blocked' }, { kind: 'ended', how: 'done' }] })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(of(built.rows, id)?.goal).toEqual({ ...goal, state: 'stopped' })
      expect(of(built.rows, id)?.checklist?.items[0]?.state).toBeUndefined()
      expect(fake.sent).toEqual([{ text: 'Finish it' }, { text: 'What blocked it?' }])
      expect(built.fanned.flatMap((one) => one.items).filter((item) => item.kind === 'note' && item.text === 'Goal stopped: Finish it')).toHaveLength(1)

      fake.hear({ signals: [{ kind: 'goal', goal, status: 'paused' }] })
      expect(of(built.rows, id)?.goal).toEqual({ ...goal, state: 'paused' })
      fake.hear({ signals: [{ kind: 'goal', goal, status: 'active' }] })
      expect(of(built.rows, id)?.goal).toEqual(goal)
    })

    it('leaves an approval waiting in progress until genuine goal completion and turn end', async () => {
      const { built, fake, family } = nativeGoals()
      const id = await built.sessions.send({ provider: family, root: ROOT, mode: 'manual', text: 'Finish it' })
      fake.hear({ signals: [{ kind: 'goal', goal: { condition: 'Finish it', checks: 0 }, status: 'active' }, { kind: 'asks', ask: 'write', wanted: { kind: 'write', paths: ['app.ts'] } }] })
      fake.hear({ signals: [{ kind: 'goal', goal: undefined, status: 'complete' }] })
      expect(of(built.rows, id)?.state).toBe('asks')
      expect(of(built.rows, id)?.status).toBeUndefined()
      fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      expect(of(built.rows, id)?.status).toBe('done')
      expect(of(built.rows, id)?.goalMet).toBe('Finish it')
    })

    it('keeps a queued followup in progress when the preceding goal completes', async () => {
      const { built, fake, family } = nativeGoals()
      const id = await built.sessions.send({ provider: family, root: ROOT, mode: 'manual', text: 'Finish it' })
      fake.hear({ signals: [{ kind: 'goal', goal: { condition: 'Finish it', checks: 0 }, status: 'active' }] })
      await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Next thing' })
      fake.hear({ signals: [{ kind: 'goal', goal: undefined, status: 'complete' }, { kind: 'ended', how: 'done' }] })
      expect(of(built.rows, id)?.status).toBeUndefined()
      expect(of(built.rows, id)?.queued?.[0]?.text).toBe('Next thing')
      built.sessions.carryOn(id)
      await vi.waitFor(() => expect(fake.sent.at(-1)?.text).toBe('Next thing'))
      fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      expect(of(built.rows, id)?.status).toBeUndefined()
    })

    it('drops a deferred old completion when another message is sent, and keeps manual marks', async () => {
      const { built, fake, family } = nativeGoals()
      const id = await built.sessions.send({ provider: family, root: ROOT, mode: 'manual', text: 'Finish it' })
      fake.hear({ signals: [{ kind: 'goal', goal: { condition: 'Finish it', checks: 0 }, status: 'active' }, { kind: 'goal', goal: undefined, status: 'complete' }] })
      await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Next thing' })
      fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      expect(of(built.rows, id)?.status).toBeUndefined()
      built.sessions.carryOn(id)
      await vi.waitFor(() => expect(fake.sent.at(-1)?.text).toBe('Next thing'))
      fake.hear({ signals: [{ kind: 'goal', goal: { condition: 'Next thing', checks: 0 }, status: 'active' }, { kind: 'goal', goal: undefined, status: 'complete' }] })
      built.sessions.mark(id, 'blocked')
      fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      expect(of(built.rows, id)?.status).toBe('blocked')
    })
  })

  it('keeps a queued Claude followup in progress when its prior goal completes', async () => {
    const built = build({ disk: { list: async () => [], read: async () => undefined, has: async () => false, goal: async () => ({ met: true, ended: { kind: 'note', id: '', note: 'goal', text: 'Goal met: Finish it' } }) } })
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: '/goal Finish it' })
    built.sessions.mark(id, 'todo')
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'One more thing' })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await Promise.resolve()
    await Promise.resolve()

    expect(of(built.rows, id)?.status).toBeUndefined()
    expect(of(built.rows, id)?.queued?.[0]?.text).toBe('One more thing')
  })

  it.each(['claude', 'codex'] as const)('moves reviewed %s library conversations into progress for immediate and queued messages', async (family) => {
    let limit = 0
    let created = 0
    const held = fakeClaude()
    const providerId = family === 'codex' ? 'plugin:codex-review-test' : 'plugin:claude-tmux'
    const provider: LlmProvider = {
      ...llmProvider({}, family),
      id: providerId,
      family: providerId,
      available: true,
      account: async () => ({ provider: providerId, here: true, signedIn: true }),
      create: async () => `${providerId}:library-${created++}`,
      hold: held.claude,
      goal: async () => undefined,
    }
    const built = build({ plugins: [provider], transport: () => 'tmux', limit: () => limit })
    const id = await built.sessions.send({ provider: providerId, root: ROOT, mode: 'manual', text: 'First task' })
    held.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.mark(id, 'todo')
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Immediate followup' })
    expect(of(built.rows, id)).toMatchObject({ state: 'working' })
    expect(of(built.rows, id)?.status).toBeUndefined()
    expect(held.fake.sent.map((sent) => sent.text)).toEqual(['First task', 'Immediate followup'])
    expect(built.fake.made).toEqual([])
    held.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.mark(id, 'todo')
    limit = 1
    await built.sessions.send({ provider: providerId, root: ROOT, mode: 'manual', text: 'Occupy the slot' })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Queued followup' })
    expect(of(built.rows, id)?.status).toBeUndefined()
    expect(of(built.rows, id)?.waits).toBe(true)
    expect(of(built.rows, id)?.queued?.[0]?.text).toBe('Queued followup')
    expect(held.fake.sent.some((sent) => sent.text === 'Queued followup')).toBe(false)
  })

  it.each(['claude', 'codex'] as const)('moves a reviewed %s conversation into progress when its next turn starts', async (provider) => {
    const codex = heldCodex('codex:reviewed')
    const built = build({ codex: codex.codex })
    const id = await built.sessions.send({ provider, root: ROOT, mode: 'manual', text: 'First task' })
    const fake = provider === 'codex' ? codex.fake : built.fake
    fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.mark(id, 'todo')

    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'One more thing' })

    expect(of(built.rows, id)?.status).toBeUndefined()
    expect(of(built.rows, id)?.state).toBe('working')
    expect(fake.sent.at(-1)?.text).toBe('One more thing')
  })

  it('does not restore an old completed Codex goal after the followup turn and idle process end', async () => {
    vi.useFakeTimers()
    try {
      const id = 'codex:reviewed'
      const complete: Awaited<ReturnType<NonNullable<SessionsDeps['codex']>['goal']>> = { threadId: id, objective: 'Finish it', status: 'complete', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 0, updatedAt: 0 }
      const codex = heldCodex(id, { goal: async () => complete })
      const built = build({ codex: codex.codex })
      await built.sessions.send({ provider: 'codex', root: ROOT, mode: 'manual', text: 'First task' })
      codex.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      built.sessions.mark(id, 'todo')
      await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'One more thing' })
      codex.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
      await vi.advanceTimersByTimeAsync(11 * 60_000)
      built.sessions.watching(id)

      expect((await built.sessions.list([ROOT])).find((row) => row.id === id)?.status).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['claude', 'codex'] as const)('moves a reviewed %s conversation into progress while its message waits for a slot', async (provider) => {
    let limit = 0
    const codex = heldCodex('codex:reviewed')
    const built = build({ codex: codex.codex, limit: () => limit })
    const id = await built.sessions.send({ provider, root: ROOT, mode: 'manual', text: 'First task' })
    const fake = provider === 'codex' ? codex.fake : built.fake
    fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.mark(id, 'todo')
    limit = 1
    await built.sessions.send({ root: ROOT, mode: 'manual', text: 'Occupy the slot' })

    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'One more thing' })

    expect(of(built.rows, id)?.status).toBeUndefined()
    expect(of(built.rows, id)?.waits).toBe(true)
    expect(of(built.rows, id)?.queued?.[0]?.text).toBe('One more thing')
    expect(fake.sent.some((sent) => sent.text === 'One more thing')).toBe(false)
  })

  it('keeps a resumed Codex conversation in progress when an older list goal read completes', async () => {
    const id = 'codex:reviewed'
    const notes = memoryNotes()
    notes.set(id, { here: true, status: 'todo', goal: { condition: 'Finish it', checks: 0 } })
    let finish: ((goal: Awaited<ReturnType<NonNullable<SessionsDeps['codex']>['goal']>>) => void) | undefined
    const goal = vi.fn<NonNullable<SessionsDeps['codex']>['goal']>(() => new Promise((resolve) => { finish = resolve }))
    const codex = heldCodex(id, { goal })
    const built = build({ notes, codex: codex.codex })
    const listing = built.sessions.list([ROOT])
    await vi.waitFor(() => expect(goal).toHaveBeenCalledOnce())
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'One more thing' })
    finish?.({ threadId: id, objective: 'Finish it', status: 'complete', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 0, updatedAt: 0 })

    expect((await listing).find((row) => row.id === id)).toMatchObject({ state: 'working' })
    expect(notes.all()[id]?.status).toBeUndefined()
  })

  it('keeps a resumed Claude conversation in progress when its previous turn goal read completes', async () => {
    let finish: ((goal: GoalRead) => void) | undefined
    const goal = vi.fn(() => new Promise<GoalRead>((resolve) => { finish = resolve }))
    const built = build({ disk: { list: async () => [], read: async () => undefined, has: async () => false, goal } })
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: '/goal Finish it' })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.mark(id, 'todo')
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'One more thing' })
    finish?.({ met: true, ended: { kind: 'note', id: '', note: 'goal', text: 'Goal met: Finish it' } })
    await Promise.resolve()
    await Promise.resolve()

    expect(of(built.rows, id)?.state).toBe('working')
    expect(of(built.rows, id)?.status).toBeUndefined()
  })

  it('shows the tracker item it began with and the mark, and saying more takes the mark off', async () => {
    const built = build()
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'Review https://github.com/twins-ai/Twins-AI/pull/3908' })
    built.fake.hear({ signals: [{ kind: 'started', session: id, key: false }] })
    expect(of(built.rows, id)?.work).toMatchObject({ label: '#3908', says: 'twins-ai/Twins-AI pull request 3908' })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.mark(id, 'todo')
    expect(of(built.rows, id)?.status).toBe('todo')
    built.sessions.mark(id, undefined)
    expect(of(built.rows, id)?.status).toBeUndefined()
    built.sessions.mark(id, 'done')
    expect(of(built.rows, id)?.status).toBe('done')
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'One more thing' })
    expect(of(built.rows, id)?.status).toBeUndefined()
  })

  it('takes the tracker item of one listed from disk', async () => {
    const work = { label: 'FOR-1067', url: 'https://linear.app/formula/issue/FOR-1067', says: 'FOR-1067' }
    const built = build({
      disk: { list: async () => [{ id: 'listed', title: 'Listed', stands: '', at: 1, driven: false, work }], read: async () => undefined, has: async () => false },
    })
    const all = await built.sessions.list([ROOT])
    expect(all.find((one) => one.id === 'listed')?.work).toEqual(work)
  })
})

describe('general questions', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('marks one, lets its process go after ten quiet minutes, and deletes it a day after', async () => {
    const deleted: string[] = []
    const built = build({
      disk: {
        list: async () => [],
        read: async () => undefined,
        has: async () => false,
        delete: async (_root, id) => (deleted.push(id), true),
      },
    })
    const id = await built.sessions.send({ root: ROOT, mode: 'auto', text: 'What is a monad?', question: true })
    expect(built.fake.made[0]).toMatchObject({ resume: false })
    expect(built.fake.made[0]?.root).not.toBe(ROOT)
    expect(of(built.rows, id)?.question).toBe(true)

    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    expect(built.sessions.wanting()).toBe(0)
    expect(of(built.rows, id)?.goes).toBe(1_000 + 24 * 60 * 60_000)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(built.fake.ended).toBe(1)
    expect(of(built.rows, id)?.question).toBe(true)
    expect((await built.sessions.list([ROOT])).find((one) => one.id === id)?.question).toBe(true)
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000)
    expect(of(built.rows, id)).toBeUndefined()
    expect(deleted).toEqual([id])
  })

  it('keeps one for good, across a restart, and lets it go a day after once it is no longer kept', async () => {
    const deleted: string[] = []
    const notes = memoryNotes()
    const disk = {
      list: async () => [],
      read: async () => undefined,
      has: async () => false,
      delete: async (_root: string, id: string) => (deleted.push(id), true),
    }
    const built = build({ notes, disk })
    const id = await built.sessions.send({ root: ROOT, mode: 'auto', text: 'What is a monad?', question: true })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.keep(id, true)
    expect(of(built.rows, id)).toMatchObject({ question: true, stays: true })
    expect(of(built.rows, id)?.goes).toBeUndefined()
    await vi.advanceTimersByTimeAsync(2 * 24 * 60 * 60_000)
    expect(deleted).toEqual([])

    const after = build({ notes, disk })
    after.sessions.keep(id, false)
    expect(of(after.rows, id)).toMatchObject({ question: true, title: 'What is a monad?' })
    expect(of(after.rows, id)?.stays).toBeUndefined()
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000)
    expect(deleted).toEqual([id])
  })

  it('brings one back after a restart with the time it had left, and deletes it then', async () => {
    const deleted: string[] = []
    const notes = memoryNotes()
    const disk = {
      list: async () => [],
      read: async () => undefined,
      has: async () => false,
      delete: async (_root: string, id: string) => (deleted.push(id), true),
    }
    // The GeckIt that closed: its timers went with it.
    const built = build({ notes, disk: { ...disk, delete: async () => true } })
    const id = await built.sessions.send({ root: ROOT, mode: 'auto', text: 'What is a monad?', question: true })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })

    const after = build({ notes, disk })
    after.sessions.keep(id, true)
    after.sessions.keep(id, false)
    expect(of(after.rows, id)).toMatchObject({ question: true, title: 'What is a monad?', goes: 1_000 + 24 * 60 * 60_000 })
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000 - 60_000)
    expect(deleted).toEqual([])
    await vi.advanceTimersByTimeAsync(120_000)
    expect(deleted).toEqual([id])
  })
})

describe('turns cut off by GeckIt closing', () => {
  it('lists one that was working when it closed, and not one whose turn ended', async () => {
    const notes = memoryNotes()
    const before = build({ notes })
    const cut = await before.sessions.send({ root: ROOT, mode: 'plan', text: 'Refactor it' })
    expect(before.sessions.cutOff()).toEqual([])

    const after = build({ notes })
    expect(after.sessions.cutOff()).toEqual([{ id: cut, root: ROOT, title: 'Refactor it', at: 1_000 }])
    expect(await after.sessions.list([ROOT])).toMatchObject([{ id: cut, state: 'idle', stands: 'Stopped when GeckIt closed' }])
    expect(after.fake.sent).toEqual([])
    after.sessions.dispose()

    before.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    expect(build({ notes }).sessions.cutOff()).toEqual([])
  })

  it('is taken off the list by a mark, and not by being put back into progress', async () => {
    const notes = memoryNotes()
    const id = await build({ notes }).sessions.send({ root: ROOT, mode: 'auto', text: 'Go' })
    const after = build({ notes })
    after.sessions.mark(id, undefined)
    expect(after.sessions.cutOff().map((one) => one.id)).toEqual([id])
    after.sessions.mark(id, 'done')
    expect(after.sessions.cutOff()).toEqual([])
  })

  it('says it stopped on its row, and sends continue in the mode it had', async () => {
    const notes = memoryNotes()
    const id = await build({ notes }).sessions.send({ root: ROOT, mode: 'plan', text: 'Go' })
    const after = build({
      notes,
      disk: {
        list: async () => [{ id, title: 'Go', stands: 'Working on it', at: 1, driven: false }],
        read: async () => undefined,
        has: async () => true,
      },
    })
    expect((await after.sessions.list([ROOT]))[0]?.stands).toBe('Stopped when GeckIt closed')
    await after.sessions.proceed(id)
    expect(after.fake.made[0]).toMatchObject({ id, resume: true, mode: 'plan' })
    expect(after.fake.sent.at(-1)?.text).toBe('continue')
  })

  it('keeps what was queued, and sends it once the continued turn is answered', async () => {
    const notes = memoryNotes()
    const before = build({ notes })
    const id = await started(before)
    await before.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'and the tests' })
    await before.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'then commit' })
    const after = build({
      notes,
      disk: {
        list: async () => [{ id, title: 'do the thing', stands: 'Working on it', at: 1, driven: false }],
        read: async () => undefined,
        has: async () => true,
      },
    })
    const listed = await after.sessions.list([ROOT])
    expect(listed[0]?.queued?.map((one) => one.text)).toEqual(['and the tests', 'then commit'])

    const first = listed[0]?.queued?.[0]?.id ?? ''
    after.sessions.requeue(id, first, 'and the lint')
    await after.sessions.proceed(id)
    after.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await vi.waitFor(() => expect(after.fake.sent.at(-1)).toEqual({ text: 'and the lint' }))
    expect(notes.all()[id]?.queued?.map((one) => one.message.text)).toEqual(['then commit'])
  })

  it('sends what was queued on a start by itself, rather than waiting for a continue nobody may press', async () => {
    const notes = memoryNotes()
    const before = build({ notes })
    const id = await started(before)
    await before.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'and the tests' })
    await before.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'then commit' })
    const after = build({
      notes,
      disk: {
        list: async () => [{ id, title: 'do the thing', stands: '', at: 1, driven: false }],
        read: async () => undefined,
        has: async () => true,
      },
    })
    expect(after.sessions.cutOff()).toEqual([])
    await after.sessions.resumeQueues()
    await vi.waitFor(() => expect(after.fake.made[0]).toMatchObject({ id, resume: true }))
    expect(after.fake.sent).toEqual([{ text: 'and the tests' }])
    expect(notes.all()[id]?.queued?.map((one) => one.message.text)).toEqual(['then commit'])
  })
})

describe('the moves between columns', () => {
  it('keeps when it was created and each move, and nothing for a change that stays in the column', () => {
    const first = withMoves(undefined, { title: 'Fix it' }, 1)
    expect(first).toEqual({ title: 'Fix it', created: 1, moves: [{ status: 'progress', at: 1, attribution: { executor: 'system', origin: 'unknown' } }] })
    const renamed = withMoves(first, { title: 'Fix the spinner' }, 2)
    expect(renamed.moves).toEqual([{ status: 'progress', at: 1, attribution: { executor: 'system', origin: 'unknown' } }])
    const todo = withMoves(renamed, { title: 'Fix the spinner', status: 'todo' }, 3)
    const back = withMoves(todo, { title: 'Fix the spinner' }, 4)
    const done = withMoves(back, { title: 'Fix the spinner', status: 'done' }, 5)
    expect(done.created).toBe(1)
    expect(done.moves).toEqual([
      { status: 'progress', at: 1, attribution: { executor: 'system', origin: 'unknown' } },
      { status: 'todo', before: 'progress', at: 3, attribution: { executor: 'system', origin: 'unknown' } },
      { status: 'progress', before: 'todo', at: 4, attribution: { executor: 'system', origin: 'unknown' } },
      { status: 'done', before: 'progress', at: 5, attribution: { executor: 'system', origin: 'unknown' } },
    ])
  })

  it('starts the record for a note written before there was one', () => {
    expect(withMoves({ status: 'todo' }, { status: 'done' }, 7)).toEqual({ status: 'done', moves: [{ status: 'done', before: 'todo', at: 7, attribution: { executor: 'system', origin: 'unknown' } }] })
  })
})


describe('public IP dispatch guard', () => {
  it('retains a hook-rejected prompt and its images for deliberate retry after reopening', async () => {
    const notes = memoryNotes()
    const built = build({ notes })
    const images = [{ media: 'image/png', data: 'AAAA' }]
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'Check this screenshot.', images })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'blocked', text: 'VPN Guard: public IP lookup failed; request blocked.' }] })
    expect(of(built.rows, id)).toMatchObject({ state: 'failed', stands: 'Blocked by hook', heldSend: true })
    expect(built.fanned.flatMap((one) => one.items)).toContainEqual(expect.objectContaining({ kind: 'mine', text: 'Check this screenshot.', images, unsent: true }))
    expect(built.fanned.flatMap((one) => one.items)).toContainEqual(expect.objectContaining({ kind: 'note', note: 'failed', text: 'Blocked by hook.', detail: 'VPN Guard: public IP lookup failed; request blocked.' }))
    const after = build({ notes, disk: { list: async () => [{ id, root: ROOT, title: 'Hook rejection', stands: '', at: 1_000, driven: true }], read: async () => ({ items: [{ kind: 'mine', id: 'native-hook:prompt', text: 'Check this screenshot.', unsent: true }, { kind: 'note', id: 'hook:native-hook', note: 'failed', text: 'Blocked by hook.', detail: 'VPN Guard: public IP lookup failed; request blocked.' }], tasks: [] }), has: async () => true } })
    await after.sessions.list([ROOT])
    const reopened = await after.sessions.items(id)
    expect(reopened.filter((item) => item.kind === 'mine')).toHaveLength(1)
    expect(reopened.filter((item) => item.kind === 'note')).toHaveLength(1)
    await after.sessions.retry(id)
    expect(after.fake.sent).toEqual([{ text: 'Check this screenshot.', images }])
    expect(notes.all()[id]?.heldOperation).toBeUndefined()
    await built.sessions.dispose()
    await after.sessions.dispose()
  })

  it('retries a hook-rejected prompt imported from a terminal', async () => {
    const built = build({ disk: { list: async () => [{ id: 'terminal-hook', root: ROOT, title: 'Hook rejection', stands: '', at: 1_000, driven: true }], read: async () => ({ items: [{ kind: 'mine', id: 'hook:prompt', text: '  Keep leading spaces.\nThen check this.', unsent: true }, { kind: 'note', id: 'hook:blocked', note: 'failed', text: 'Blocked by hook.' }], tasks: [] }), has: async () => true } })
    await built.sessions.list([ROOT])
    await built.sessions.items('terminal-hook')
    await built.sessions.retry('terminal-hook')
    expect(built.fake.sent).toEqual([{ text: '  Keep leading spaces.\nThen check this.' }])
    await built.sessions.dispose()
  })

  it('finishes cancellation immediately even when the verifier never resolves', async () => {
    const built = build({ beforeSend: () => new Promise<void>(() => undefined) })
    const sending = built.sessions.send({ submission: 'pending-never', root: ROOT, mode: 'manual', text: 'secret' })
    expect(of(built.rows, 'pending-never')?.checkingIp).toBe(true)
    built.sessions.stop('pending-never')
    expect(await sending).toBe('pending-never')
    expect(of(built.rows, 'pending-never')).toMatchObject({ state: 'failed', heldSend: true })
    expect(built.fake.made).toEqual([])
    expect(built.fake.sent).toEqual([])
  })

  it('does not show verification state when the policy is disabled', async () => {
    const built = build({ beforeSend: () => undefined })
    await started(built)
    expect(built.rows.flat().some((one) => one.checkingIp === true)).toBe(false)
    expect(built.fake.sent).toEqual([{ text: 'do the thing' }])
  })

  it('uses edited queued text on retry and clears retained work when canceled', async () => {
    let allowed = true
    const built = build({ beforeSend: async () => { if (!allowed) throw new Error('Not sent.') } })
    const id = await started(built)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'old' })
    const queued = of(built.rows, id)?.queued?.[0]?.id ?? ''
    allowed = false
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.carryOn(id)
    await vi.waitFor(() => expect(of(built.rows, id)?.heldSend).toBe(true))
    built.sessions.requeue(id, queued, 'edited')
    allowed = true
    await built.sessions.retry(id)
    expect(built.fake.sent.at(-1)?.text).toBe('edited')
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'cancel me' })
    const canceled = of(built.rows, id)?.queued?.[0]?.id ?? ''
    allowed = false
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.carryOn(id)
    await vi.waitFor(() => expect(of(built.rows, id)?.heldSend).toBe(true))
    built.sessions.unqueue(id, canceled)
    expect(of(built.rows, id)?.heldSend).toBeUndefined()
    expect((await built.sessions.items(id)).some((one) => one.id === 'vpn-ip-error')).toBe(false)
    expect(built.fake.sent.map((one) => one.text)).toEqual(['do the thing', 'edited'])
  })

  it('does not reinstall a queued operation canceled while its lookup is pending', async () => {
    let pending = false
    let finish: (() => void) | undefined
    const built = build({ beforeSend: async () => { if (pending) await new Promise<void>((resolve) => { finish = resolve }) } })
    const id = await started(built)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'cancel me' })
    const queued = of(built.rows, id)?.queued?.[0]?.id ?? ''
    pending = true
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.carryOn(id)
    await vi.waitFor(() => expect(of(built.rows, id)?.checkingIp).toBe(true))
    built.sessions.unqueue(id, queued)
    pending = false
    finish?.()
    await vi.waitFor(() => expect(of(built.rows, id)?.checkingIp).toBeUndefined())
    expect(of(built.rows, id)?.heldSend).toBeUndefined()
    expect(of(built.rows, id)?.queued).toBeUndefined()
    expect(built.fake.sent.map((one) => one.text)).toEqual(['do the thing'])
  })

  it('retries a blocked separate delegation without replacing its parent session', async () => {
    let allowed = true
    const built = build({ beforeSend: async () => { if (!allowed) throw new Error('Not sent.') } })
    const id = await started(built)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'separate' })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'remaining' })
    const [selected, remaining] = of(built.rows, id)?.queued ?? []
    allowed = false
    expect(await built.sessions.delegate(id, selected?.id ?? '')).toBeUndefined()
    expect(of(built.rows, id)?.heldSend).toBe(true)
    allowed = true
    const child = await built.sessions.retry(id)
    expect(child).not.toBe(id)
    expect(of(built.rows, id)).toBeDefined()
    expect(of(built.rows, id)?.queued?.map((one) => one.id)).toEqual([remaining?.id])
    expect(built.fake.sent.at(-1)?.text).toBe('separate')
  })

  it('finishes a delegated child retry by removing only its originating queue entry', async () => {
    let calls = 0
    let failAt = Infinity
    const built = build({ beforeSend: async () => { if (++calls === failAt) throw new Error('Not sent.') } })
    const id = await started(built)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'separate' })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'remaining' })
    const [selected, remaining] = of(built.rows, id)?.queued ?? []
    failAt = calls + 3
    const child = await built.sessions.delegate(id, selected?.id ?? '')
    expect(child).not.toBe(id)
    expect(of(built.rows, child ?? '')?.heldSend).toBe(true)
    expect(of(built.rows, id)?.queued).toHaveLength(2)
    failAt = Infinity
    await built.sessions.retry(child ?? '')
    expect(of(built.rows, id)?.queued?.map((one) => one.id)).toEqual([remaining?.id])
    expect(built.fake.sent.at(-1)?.text).toBe('separate')
  })

  it('preserves shell output until a blocked final send is retried', async () => {
    let allowed = true
    let calls = 0
    let end: ((ran: Ran) => void) | undefined
    const shell: typeof runShell = () => ({ done: new Promise<Ran>((resolve) => { end = resolve }), stop: () => undefined })
    const built = build({ shell, beforeSend: async () => { if (!allowed && ++calls === 3) throw new Error('Not sent.') } })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    await built.sessions.shell({ session: id, root: ROOT, command: 'git status' })
    end?.({ stdout: 'changes', stderr: '', output: 'changes', code: 0, stopped: false })
    await vi.waitFor(() => expect((last(built.fanned)?.items[0]?.kind)).toBe('shell'))
    allowed = false
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'review changes' })
    expect(built.fake.sent).toHaveLength(1)
    expect(of(built.rows, id)?.state).toBe('failed')
    allowed = true
    await built.sessions.retry(id)
    expect(built.fake.sent.at(-1)?.text).toBe('review changes')
    expect(built.fake.sent.at(-1)?.before?.join('\n')).toContain('changes')
  })

  it('holds VPN-blocked conversations under one notice and puts them back in line with Start all', async () => {
    let allowed = true
    const waits: (() => void)[] = []
    const built = build({ limit: () => 1, later: (run) => { waits.push(run); return () => undefined }, beforeSend: async () => { if (!allowed) throw new Error(VPN_IP_UNAVAILABLE_ERROR) } })
    const id = await started(built)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'next' })
    allowed = false
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.carryOn(id)
    await vi.waitFor(() => expect(of(built.rows, id)?.heldSend).toBe(true))
    expect(built.notes.filter((one) => one.session === id && one.title.startsWith('Not sent'))).toEqual([])
    expect(of(built.rows, id)?.vpnHeld).toBe(true)
    await expect(built.sessions.retryVpn()).rejects.toThrow(VPN_IP_UNAVAILABLE_ERROR)
    expect(of(built.rows, id)?.heldSend).toBe(true)
    allowed = true
    const sent = built.fake.sent.length
    expect(await built.sessions.retryVpn()).toBe(1)
    expect(of(built.rows, id)?.vpnHeld).toBeUndefined()
    expect(of(built.rows, id)?.heldSend).toBeUndefined()
    expect(built.fake.sent.length).toBe(sent)
    waits.splice(0).forEach((run) => run())
    await vi.waitFor(() => expect(built.fake.sent.at(-1)?.text).toBe('next'))
  })

  it('sends a retried message queued behind another once a slot is free', async () => {
    let allowed = true
    const waits: (() => void)[] = []
    const built = build({ limit: () => 6, later: (run) => { waits.push(run); return () => undefined }, beforeSend: async () => { if (!allowed) throw new Error(VPN_IP_UNAVAILABLE_ERROR) } })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    waits.splice(0).forEach((run) => run())
    allowed = false
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'more options?' }).catch(() => undefined)
    await vi.waitFor(() => expect(of(built.rows, id)?.heldSend).toBe(true))
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'read the reviews' })
    allowed = true
    const sent = built.fake.sent.length
    await built.sessions.retry(id)
    expect(of(built.rows, id)?.waits).toBe(true)
    expect(waits.length).toBe(1)
    waits.splice(0).forEach((run) => run())
    await vi.waitFor(() => expect(built.fake.sent.length).toBe(sent + 1))
  })

  it('returns an explained remote-control refusal and preserves retry', async () => {
    let allowed = true
    const built = build({ beforeSend: async () => { if (!allowed) throw new Error('Not sent: VPN required.') } })
    const id = await started(built)
    allowed = false
    expect(await built.sessions.remote(id, true)).toEqual({ error: 'Not sent: VPN required.' })
    expect(built.fake.controls).toEqual([])
    expect(of(built.rows, id)?.heldSend).toBe(true)
  })

  it('blocks continuing a persisted cut-off session before holding its process', async () => {
    const notes = memoryNotes()
    notes.set('existing', { cut: { root: ROOT, at: 100 }, mode: 'manual' })
    const built = build({ notes, beforeSend: async () => { throw new Error('Not sent.') }, disk: {
      list: async () => [{ id: 'existing', root: ROOT, title: 'Existing', stands: '', at: 100, driven: true }],
      read: async () => ({ items: [], tasks: [] }), has: async () => true,
    } })
    await built.sessions.proceed('existing')
    expect(built.fake.made).toEqual([])
    expect(built.fake.sent).toEqual([])
    expect(of(built.rows, 'existing')?.heldSend).toBe(true)
  })

  it('shows and cancels a new submission before creating a provider session', async () => {
    let finish: (() => void) | undefined
    const built = build({ beforeSend: () => new Promise<void>((resolve) => { finish = resolve }) })
    const sending = built.sessions.send({ submission: 'pending-first', root: ROOT, mode: 'manual', text: 'secret', images: [{ media: 'image/png', data: 'saved' }] })
    expect(of(built.rows, 'pending-first')?.checkingIp).toBe(true)
    built.sessions.stop('pending-first')
    finish?.()
    expect(await sending).toBe('pending-first')
    expect(built.fake.made).toEqual([])
    expect(await built.sessions.items('pending-first')).toContainEqual(expect.objectContaining({ kind: 'mine', text: 'secret', unsent: true, images: [{ media: 'image/png', data: 'saved' }] }))
  })

  it('rejects a distinct send during verification without discarding its content', async () => {
    let pending = false
    let finish: (() => void) | undefined
    const built = build({ beforeSend: async () => { if (pending) await new Promise<void>((resolve) => { finish = resolve }) } })
    const id = await started(built)
    pending = true
    const sending = built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'queued first' })
    await expect(built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'distinct' })).rejects.toThrow('another public IP check')
    pending = false
    finish?.()
    await sending
    expect(of(built.rows, id)?.queued?.map((one) => one.text)).toEqual(['queued first'])
    expect(built.fake.sent.map((one) => one.text)).toEqual(['do the thing'])
  })

  it('cancels the real session during verification after provisional creation', async () => {
    let calls = 0
    let finish: (() => void) | undefined
    const built = build({ beforeSend: async () => { if (++calls === 2) await new Promise<void>((resolve) => { finish = resolve }) } })
    const sending = built.sessions.send({ submission: 'pending-later', root: ROOT, mode: 'manual', text: 'secret' })
    await vi.waitFor(() => expect(finish).toBeDefined())
    const actual = last(built.rows)?.find((one) => one.id !== 'pending-later')?.id ?? ''
    expect(actual).not.toBe('')
    built.sessions.stop(actual)
    finish?.()
    await sending
    expect(built.fake.made).toEqual([])
    expect(built.fake.sent).toEqual([])
    expect(of(built.rows, actual)?.state).toBe('failed')
  })

  it('bounds repeated dispatch checks to ten seconds for the whole attempt', async () => {
    vi.useFakeTimers()
    try {
      const built = build({ beforeSend: () => new Promise<void>((resolve) => { setTimeout(resolve, 4_000) }) })
      const sending = built.sessions.send({ root: ROOT, mode: 'manual', text: 'secret' })
      await vi.advanceTimersByTimeAsync(10_000)
      const id = await sending
      expect(built.fake.sent).toEqual([])
      expect(of(built.rows, id)?.state).toBe('failed')
      expect(await built.sessions.items(id)).toContainEqual(expect.objectContaining({ kind: 'note', text: VPN_IP_UNAVAILABLE_ERROR }))
    } finally { vi.useRealTimers() }
  })

  it('restores blocked context after restart even when earlier text is identical', async () => {
    let allowed = true
    const notes = memoryNotes()
    const disk: NonNullable<SessionsDeps['disk']> = {
      list: async () => [{ id: 'existing', root: ROOT, title: 'Earlier', stands: '', at: 1_000, driven: true }],
      read: async () => ({ items: [{ kind: 'mine', id: 'native-old', text: 'same', at: 10 }], tasks: [] }),
      has: async () => true,
    }
    const built = build({ notes, disk, beforeSend: async () => { if (!allowed) throw new Error('Not sent.') } })
    await built.sessions.list([ROOT])
    allowed = false
    await built.sessions.send({ session: 'existing', root: ROOT, mode: 'manual', text: 'same', images: [{ media: 'image/png', data: 'new' }] })
    const reopened = build({ notes, disk })
    await reopened.sessions.list([ROOT])
    const items = await reopened.sessions.items('existing')
    expect(items.filter((one) => one.kind === 'mine')).toHaveLength(2)
    expect(items).toContainEqual(expect.objectContaining({ kind: 'mine', unsent: true, images: [{ media: 'image/png', data: 'new' }] }))
    expect(items).toContainEqual(expect.objectContaining({ id: 'vpn-ip-error' }))
  })

  it('removes only the blocked queue entry when retrying identical text', async () => {
    let allowed = true
    const built = build({ beforeSend: async () => { if (!allowed) throw new Error('Not sent.') } })
    const id = await started(built)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'same', images: [{ media: 'image/png', data: 'first' }] })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'same', images: [{ media: 'image/png', data: 'second' }] })
    const second = of(built.rows, id)?.queued?.[1]?.id
    allowed = false
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.carryOn(id)
    await vi.waitFor(() => expect(of(built.rows, id)?.heldSend).toBe(true))
    allowed = true
    await built.sessions.retry(id)
    expect(built.fake.sent.at(-1)).toMatchObject({ text: 'same', images: [{ media: 'image/png', data: 'first' }] })
    expect(of(built.rows, id)?.queued?.map((one) => one.id)).toEqual([second])
  })

  it('blocks injection, mode escalation, background continuation and history fork', async () => {
    let allowed = true
    const inject = vi.fn<NonNullable<Driver['inject']>>(async () => undefined)
    const forkPoint = vi.fn<NonNullable<NonNullable<SessionsDeps['disk']>['forkPoint']>>(async () => 'earlier')
    const built = build({ beforeSend: async () => { if (!allowed) throw new Error('Not sent.') }, disk: { list: async () => [], read: async () => undefined, has: async () => false, forkPoint } }, inject)
    const id = await started(built)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'next' })
    const queued = of(built.rows, id)?.queued?.[0]?.id ?? ''
    allowed = false
    await built.sessions.injectQueued(id, queued)
    await built.sessions.mode(id, 'auto')
    await built.sessions.toBackground(id, 'tool-1')
    await built.sessions.delegate(id, queued, true)
    expect(inject).not.toHaveBeenCalled()
    expect(forkPoint).not.toHaveBeenCalled()
    expect(built.fake.permitted).toEqual([])
    expect(built.fake.controls).toEqual([])
    expect(of(built.rows, id)?.queued?.[0]?.id).toBe(queued)
  })

  it('rechecks session-wide permission grants and preserves an unanswered card', async () => {
    let allowed = true
    const built = build({ beforeSend: async () => { if (!allowed) throw new Error('Not sent.') } })
    const id = await started(built)
    const wanted: Extract<Signal, { kind: 'asks' }>['wanted'] = { kind: 'write', paths: ['file.ts'] }
    built.fake.hear({ signals: [{ kind: 'asks', ask: 'first', wanted }] })
    await built.sessions.answer(id, 'card:first', 'session')
    allowed = false
    built.fake.hear({ signals: [{ kind: 'asks', ask: 'automatic', wanted }] })
    await vi.waitFor(() => expect(of(built.rows, id)?.heldSend).toBe(true))
    expect(built.fake.answered).toEqual([['first', 'session']])
    allowed = true
    await built.sessions.retry(id)
    expect(built.fake.answered.at(-1)).toEqual(['automatic', 'once'])
    expect((await built.sessions.items(id)).some((one) => one.id === 'vpn-ip-error')).toBe(false)
  })

  it('blocks native goal mutations and restart reattachment', async () => {
    const setGoal = vi.fn<NonNullable<SessionsDeps['codex']>['setGoal']>()
    const made = heldCodex('codex:existing', { setGoal })
    const built = build({ codex: made.codex, beforeSend: async () => { throw new Error('Not sent.') } })
    await built.sessions.list([ROOT])
    await built.sessions.send({ session: 'codex:existing', root: ROOT, mode: 'manual', text: '/goal test passes' })
    expect(setGoal).not.toHaveBeenCalled()
    const restart = build({ beforeSend: async () => { throw new Error('Not sent.') } })
    await restart.sessions.reattach([{ id: 'existing', root: ROOT }])
    expect(restart.fake.made).toEqual([])
    expect(of(restart.rows, 'existing')).toMatchObject({ state: 'failed', heldSend: true })
  })

  it('blocks creation before context can reach a provider and retains exact retry', async () => {
    let allowed = false
    const create = vi.fn<NonNullable<SessionsDeps['codex']>['create']>(async () => 'codex:guarded')
    const made = heldCodex('codex:guarded', { create })
    const built = build({ codex: made.codex, beforeSend: async () => { if (!allowed) throw new Error('Not sent: public IP 8.8.8.8 is not approved.') } })
    const id = await built.sessions.send({ provider: 'codex', root: ROOT, mode: 'manual', text: 'private work', images: [{ media: 'image/png', data: 'pic' }] })
    expect(create).not.toHaveBeenCalled()
    expect(made.fake.sent).toEqual([])
    expect(of(built.rows, id)?.heldSend).toBe(true)
    allowed = true
    const retried = await built.sessions.retry(id)
    expect(retried).toBe('codex:guarded')
    expect(made.fake.sent).toEqual([{ text: 'private work', images: [{ media: 'image/png', data: 'pic' }] }])
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('keeps blocked queue head and stops automatic draining', async () => {
    let allowed = true
    const built = build({ beforeSend: async () => { if (!allowed) throw new Error('Not sent: check failed.') } })
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'first' })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'next' })
    allowed = false
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.carryOn(id)
    await vi.waitFor(() => expect(of(built.rows, id)?.heldSend).toBe(true))
    expect(of(built.rows, id)?.queued?.map((one) => one.text)).toEqual(['next'])
    expect(built.fake.sent.map((one) => one.text)).toEqual(['first'])
  })

  it('does not clear asks on a blocked positive answer and allows denial', async () => {
    let allowed = true
    const built = build({ beforeSend: async () => { if (!allowed) throw new Error('Not sent: check failed.') } })
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'first' })
    built.fake.hear({ signals: [{ kind: 'asks', ask: 'permission', wanted: { kind: 'write', paths: ['file.ts'] } }] })
    allowed = false
    await built.sessions.answer(id, 'card:permission', 'once')
    expect(built.fake.answered).toEqual([])
    expect((await built.sessions.items(id)).some((one) => one.kind === 'card' && one.card.answered === undefined)).toBe(true)
    await built.sessions.answer(id, 'card:permission', 'no')
    expect(built.fake.answered).toEqual([['permission', 'no']])
  })

  it('locks duplicate retries and invalidates a cancelled lookup', async () => {
    let finish: (() => void) | undefined
    let pending = false
    const built = build({ beforeSend: async () => { if (!pending) throw new Error('Not sent: check failed.'); await new Promise<void>((resolve) => { finish = resolve }) } })
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'private' })
    pending = true
    const first = built.sessions.retry(id)
    const second = built.sessions.retry(id)
    built.sessions.stop(id)
    finish?.()
    await Promise.all([first, second])
    expect(built.fake.sent).toEqual([])
    expect(built.fake.made).toEqual([])
  })

  it.each([false, true])('queues saved Send again payload while an older turn works, pictures %s', async (withPictures) => {
    let allowed = true
    const notes = memoryNotes()
    const images = withPictures ? [{ media: 'image/png', data: 'saved' }] : undefined
    const built = build({ notes, beforeSend: async () => { if (!allowed) throw new Error('VPN mismatch') } })
    const id = await started(built)
    allowed = false
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'original unsent content', ...(images === undefined ? {} : { images }) })
    const unsent = (await built.sessions.items(id)).find((one) => one.kind === 'mine' && one.unsent === true)
    expect(unsent).toBeDefined()
    allowed = true
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: '', images: [], again: unsent?.id ?? '' })
    expect(of(built.rows, id)?.queued).toEqual([{ id: expect.any(String), text: 'original unsent content', images: withPictures ? 1 : 0, again: unsent?.id }])
    expect(notes.all()[id]?.queued?.[0]?.message).toMatchObject({ text: 'original unsent content', again: unsent?.id })
    expect(notes.all()[id]?.queued?.[0]?.message.images).toEqual(images)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.carryOn(id)
    await vi.waitFor(() => expect(built.fake.sent).toEqual([{ text: 'do the thing' }, { text: 'original unsent content', ...(images === undefined ? {} : { images }) }]))
    expect(of(built.rows, id)?.queued).toBeUndefined()
    const sent = (await built.sessions.items(id)).filter((one) => one.kind === 'mine' && one.text === 'original unsent content')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ id: unsent?.id })
    expect(sent[0]?.kind === 'mine' ? sent[0].unsent : undefined).toBeUndefined()
    built.sessions.dispose()
  })

  it('exposes queued Send again identity without marking it sent and ignores duplicate clicks', async () => {
    let allowed = true
    const built = build({ beforeSend: async () => { if (!allowed) throw new Error('VPN mismatch') } })
    const id = await started(built)
    allowed = false
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'original unsent content' })
    const unsent = (await built.sessions.items(id)).find((one) => one.kind === 'mine' && one.unsent === true)
    const again = unsent?.id ?? ''
    allowed = true
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: '', again })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: '', again })
    expect(of(built.rows, id)?.queued).toEqual([{ id: expect.any(String), text: 'original unsent content', images: 0, again }])
    expect(built.fanned).toContainEqual({ id, items: [], gone: ['vpn-ip-error'] })
    expect((await built.sessions.items(id)).some((one) => one.id === 'vpn-ip-error')).toBe(false)
    expect(await built.sessions.items(id)).toContainEqual(expect.objectContaining({ id: again, unsent: true }))
    const queued = of(built.rows, id)?.queued?.[0]?.id ?? ''
    built.sessions.unqueue(id, queued)
    expect(of(built.rows, id)?.queued).toBeUndefined()
    expect(await built.sessions.items(id)).toContainEqual(expect.objectContaining({ id: again, unsent: true }))
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: '', again })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.carryOn(id)
    await vi.waitFor(() => expect(built.fake.sent.map((one) => one.text)).toEqual(['do the thing', 'original unsent content']))
    expect((await built.sessions.items(id)).find((one) => one.id === again)).not.toHaveProperty('unsent', true)
    built.sessions.dispose()
  })

  it('does not restore Send again after provider-ID reconciliation and successful dispatch', async () => {
    const images = [{ media: 'image/png', data: 'saved' }]
    let written: SessionItem[] = []
    const disk: NonNullable<SessionsDeps['disk']> = { list: async () => [], has: async () => true, read: async () => ({ items: written, tasks: [] }) }
    const built = build({ disk })
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'original unsent content', images })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'offPlan' }] })
    expect((await built.sessions.items(id)).find((one) => one.kind === 'mine')).toHaveProperty('unsent', true)
    written = [{ kind: 'mine', id: 'native-mine', text: 'original unsent content', images, at: 100 }]
    built.sessions.handOver(id)
    expect((await built.sessions.items(id)).find((one) => one.id === 'native-mine')).toHaveProperty('unsent', true)
    expect((await built.sessions.items(id)).find((one) => one.id === 'native-mine')).toHaveProperty('unsent', true)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: '', again: 'native-mine' })
    expect(built.fake.sent).toEqual([{ text: 'original unsent content', images }, { text: 'original unsent content', images }])
    expect((await built.sessions.items(id)).find((one) => one.id === 'native-mine')).not.toHaveProperty('unsent', true)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.handOver(id)
    expect((await built.sessions.items(id)).find((one) => one.id === 'native-mine')).not.toHaveProperty('unsent', true)
    built.sessions.dispose()
  })

  it('keeps queued Send again identity aligned with provider-ID reconciliation', async () => {
    const notes = memoryNotes()
    let written: SessionItem[] = []
    const built = build({ notes, disk: { list: async () => [], has: async () => true, read: async () => ({ items: written, tasks: [] }) } })
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'original unsent content' })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'offPlan' }] })
    const original = (await built.sessions.items(id)).find((one) => one.kind === 'mine' && one.unsent === true)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'other work' })
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: '', again: original?.id ?? '' })
    written = [{ kind: 'mine', id: 'native-mine', text: 'original unsent content', at: 100 }]
    built.fake.hear({ signals: [{ kind: 'ended', how: 'failed' }] })
    built.sessions.handOver(id)
    expect((await built.sessions.items(id)).find((one) => one.id === 'native-mine')).toHaveProperty('unsent', true)
    expect(of(built.rows, id)?.queued?.[0]?.again).toBe('native-mine')
    expect(notes.all()[id]?.queued?.[0]?.message.again).toBe('native-mine')
    built.sessions.carryOn(id)
    await vi.waitFor(() => expect(built.fake.sent.map((one) => one.text)).toEqual(['original unsent content', 'other work', 'original unsent content']))
    expect((await built.sessions.items(id)).find((one) => one.id === 'native-mine')).not.toHaveProperty('unsent', true)
    built.sessions.dispose()
  })

  it('retains saved Send again content and pictures across another guard refusal', async () => {
    let allowed = true
    const notes = memoryNotes()
    const images = [{ media: 'image/png', data: 'saved' }]
    const built = build({ notes, beforeSend: async () => { if (!allowed) throw new Error('VPN mismatch') } })
    const id = await started(built)
    allowed = false
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'original unsent content', images })
    const unsent = (await built.sessions.items(id)).find((one) => one.kind === 'mine' && one.unsent === true)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: '', images: [], again: unsent?.id ?? '' })
    expect(notes.all()[id]?.heldOperation).toMatchObject({ kind: 'message', message: { text: 'original unsent content', images, again: unsent?.id } })
    expect(built.fake.sent).toEqual([{ text: 'do the thing' }])
    allowed = true
    await built.sessions.retry(id)
    expect(of(built.rows, id)?.queued?.[0]).toMatchObject({ text: 'original unsent content', images: 1 })
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    built.sessions.carryOn(id)
    await vi.waitFor(() => expect(built.fake.sent).toEqual([{ text: 'do the thing' }, { text: 'original unsent content', images }]))
    expect((await built.sessions.items(id)).filter((one) => one.kind === 'mine' && one.text === 'original unsent content')).toHaveLength(1)
    built.sessions.dispose()
  })

  it('restores normalized Send again queue payload after restart without its original transcript item', async () => {
    let allowed = true
    const notes = memoryNotes()
    const images = [{ media: 'image/png', data: 'saved' }]
    const built = build({ notes, beforeSend: async () => { if (!allowed) throw new Error('VPN mismatch') } })
    const id = await started(built)
    allowed = false
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'original unsent content', images })
    const unsent = (await built.sessions.items(id)).find((one) => one.kind === 'mine' && one.unsent === true)
    allowed = true
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: '', again: unsent?.id ?? '' })
    built.sessions.dispose()
    const reopened = build({ notes, disk: {
      list: async () => [{ id, root: ROOT, title: 'Reopened', stands: '', at: 1_000, driven: true }],
      read: async () => ({ items: [], tasks: [] }), has: async () => true,
    } })
    await reopened.sessions.resumeQueues()
    expect(of(reopened.rows, id)?.queued?.[0]).toMatchObject({ text: 'original unsent content', images: 1 })
    reopened.sessions.carryOn(id)
    await vi.waitFor(() => expect(reopened.fake.sent).toEqual([{ text: 'original unsent content', images }]))
    expect(of(reopened.rows, id)?.queued).toBeUndefined()
    reopened.sessions.dispose()
  })

  it('drains legacy empty Send again queue from the referenced saved transcript item', async () => {
    const notes = memoryNotes()
    const images = [{ media: 'image/png', data: 'saved' }]
    notes.set('existing', { queued: [{ id: 'queued:legacy', at: 100, message: { session: 'existing', root: ROOT, mode: 'manual', text: '', images: [], again: 'saved-mine' } }] })
    const built = build({ notes, disk: {
      list: async () => [{ id: 'existing', root: ROOT, title: 'Earlier', stands: '', at: 1_000, driven: true }],
      read: async () => ({ items: [{ kind: 'mine', id: 'saved-mine', text: 'original unsent content', images, unsent: true, at: 10 }], tasks: [] }), has: async () => true,
    } })
    await built.sessions.resumeQueues()
    built.sessions.carryOn('existing')
    await vi.waitFor(() => expect(built.fake.sent).toEqual([{ text: 'original unsent content', images }]))
    expect(of(built.rows, 'existing')?.queued).toBeUndefined()
    expect((await built.sessions.items('existing')).filter((one) => one.kind === 'mine')).toHaveLength(1)
    built.sessions.dispose()
  })
})

describe('periodic active-session VPN protection', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })

  it('keeps active work and its queue through a lookup outage, then stops on a verified mismatch', async () => {
    let error: string | undefined
    const built = build({
      vpnMonitor: () => 'approved',
      beforeSend: async () => { if (error !== undefined) throw new Error(error) },
    })
    const id = await started(built)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'follow-up' })

    error = VPN_IP_UNAVAILABLE_ERROR
    await vi.advanceTimersByTimeAsync(30_000)
    expect(built.fake.stopped).toBe(0)
    expect(of(built.rows, id)?.state).toBe('working')
    expect(of(built.rows, id)?.heldSend).toBeUndefined()
    expect(of(built.rows, id)?.queued?.map((one) => one.text)).toEqual(['follow-up'])

    error = vpnIpMismatchError('8.8.8.8')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(built.fake.stopped).toBe(1)
    expect(of(built.rows, id)?.heldSend).toBe(true)
    expect(of(built.rows, id)?.queued?.map((one) => one.text)).toEqual(['follow-up'])
    built.sessions.dispose()
  })

  it('ignores replaced driver emissions after manual recovery', async () => {
    let policy: string | undefined = undefined
    let allowed = true
    const held = fakeClaude()
    const emissions: Parameters<typeof holdClaude>[1][] = []
    const claude: typeof holdClaude = (options, hear, left) => {
      emissions.push(hear)
      hear({ items: [], gone: [], signals: [{ kind: 'begun' }] })
      return held.claude(options, hear, left)
    }
    const built = build({ claude, vpnMonitor: () => policy, beforeSend: async () => { if (!allowed) throw new Error('VPN mismatch') } })
    const id = await started(built)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'follow-up' })
    allowed = false
    policy = 'approved'
    built.sessions.again()
    await vi.advanceTimersByTimeAsync(5_000)
    allowed = true
    policy = undefined
    await built.sessions.retry(id)
    expect(held.fake.made[1]?.resume).toBe(true)
    expect(of(built.rows, id)?.state).toBe('working')
    emissions[0]?.({ items: [{ kind: 'note', id: 'late-old-output', note: 'stopped', text: 'Old output' }], gone: [], signals: [{ kind: 'said', text: 'Old answer' }, { kind: 'ended', how: 'done' }] })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(of(built.rows, id)).toMatchObject({ state: 'working', stands: 'Working' })
    expect(of(built.rows, id)?.queued?.map((one) => one.text)).toEqual(['follow-up'])
    expect(held.fake.sent.map((one) => one.text)).toEqual(['do the thing', 'continue'])
    expect((await built.sessions.items(id)).some((one) => one.id === 'late-old-output')).toBe(false)
    emissions[1]?.({ items: [], gone: [], signals: [{ kind: 'ended', how: 'done' }] })
    expect(of(built.rows, id)?.state).toBe('unread')
    built.sessions.dispose()
  })

  it('sends exact blocked queued guidance after its active driver was interrupted', async () => {
    let policy: string | undefined = undefined
    let allowed = true
    const inject = vi.fn<NonNullable<Driver['inject']>>(async () => undefined)
    const built = build({ vpnMonitor: () => policy, beforeSend: async () => { if (!allowed) throw new Error('VPN mismatch') } }, inject)
    const id = await started(built)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'unsent guidance' })
    const queued = of(built.rows, id)?.queued?.[0]?.id ?? ''
    allowed = false
    await built.sessions.injectQueued(id, queued)
    policy = 'approved'
    built.sessions.again()
    await vi.advanceTimersByTimeAsync(5_000)
    allowed = true
    policy = undefined
    await built.sessions.retry(id)
    expect(built.fake.sent.at(-1)?.text).toBe('unsent guidance')
    expect(inject).not.toHaveBeenCalled()
    expect(of(built.rows, id)?.queued).toBeUndefined()
    built.sessions.dispose()
  })

  it('continues instead of replying to an expired permission after interruption', async () => {
    let policy: string | undefined = undefined
    let allowed = true
    const built = build({ vpnMonitor: () => policy, beforeSend: async () => { if (!allowed) throw new Error('VPN mismatch') } })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'asks', ask: 'permission', wanted: { kind: 'write', paths: ['file.ts'] } }] })
    allowed = false
    await built.sessions.answer(id, 'card:permission', 'once')
    policy = 'approved'
    built.sessions.again()
    await vi.advanceTimersByTimeAsync(5_000)
    expect((await built.sessions.items(id)).some((one) => one.id === 'card:permission')).toBe(false)
    expect(built.fanned).toContainEqual({ id, items: [], gone: ['card:permission'] })
    allowed = true
    policy = undefined
    await built.sessions.retry(id)
    expect(built.fake.answered).toEqual([])
    expect(built.fake.sent.at(-1)?.text).toBe('continue')
    built.sessions.dispose()
  })

  it('interrupts shared active work, holds every existing queue, and only continues on manual retry', async () => {
    let policy: string | undefined
    let allowed = true
    let limit = 0
    const built = build({ limit: () => limit, vpnMonitor: () => policy, beforeSend: async () => { if (!allowed) throw new Error('VPN mismatch') } })
    const first = await started(built)
    const second = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'other active task' })
    await built.sessions.send({ session: first, root: ROOT, mode: 'manual', text: 'follow-up' })
    limit = 2
    const waiting = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'waiting task' })
    expect(of(built.rows, waiting)?.queued?.[0]?.text).toBe('waiting task')
    allowed = false
    policy = 'approved'
    built.sessions.again()
    await vi.advanceTimersByTimeAsync(0)
    expect(built.fake.stopped).toBe(2)
    for (const id of [first, second, waiting]) {
      expect(of(built.rows, id)?.heldSend).toBe(true)
      expect(await built.sessions.items(id)).toContainEqual(expect.objectContaining({ text: 'Paused by VPN IP check. VPN mismatch' }))
    }
    // Work that was stopped says so in its transcript, apart from the retry note; a conversation only queued does not.
    expect(await built.sessions.items(first)).toContainEqual(expect.objectContaining({ note: 'stopped', text: 'Paused by VPN IP check: GeckIt stopped this conversation. Send a message to go on.' }))
    expect((await built.sessions.items(waiting)).some((one) => one.id.startsWith('vpn-paused:'))).toBe(false)
    built.fake.hear({ signals: [{ kind: 'ended', how: 'done' }, { kind: 'begun' }, { kind: 'asks', ask: 'late', wanted: { kind: 'write', paths: ['file.ts'] } }] })
    expect(of(built.rows, second)).toMatchObject({ state: 'failed', heldSend: true })
    allowed = true
    policy = undefined
    built.sessions.again()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(built.fake.sent.map((one) => one.text)).toEqual(['do the thing', 'other active task'])
    expect(of(built.rows, first)?.queued?.[0]?.text).toBe('follow-up')
    await built.sessions.retry(first)
    expect(built.fake.sent.at(-1)?.text).toBe('continue')
    expect(of(built.rows, waiting)?.heldSend).toBe(true)
    built.sessions.dispose()
  })

  it('does not display checking state for silent periodic success', async () => {
    let policy: string | undefined = undefined
    const check = vi.fn(async () => undefined)
    const built = build({ vpnMonitor: () => policy, beforeSend: check })
    const id = await started(built)
    check.mockClear()
    built.rows.splice(0)
    policy = 'approved'
    built.sessions.again()
    await vi.advanceTimersByTimeAsync(0)
    expect(check).toHaveBeenCalledTimes(1)
    expect(built.rows.flat().some((one) => one.checkingIp)).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(check).toHaveBeenCalledTimes(2)
    expect(of(built.rows, id)?.state).toBe('working')
    built.sessions.dispose()
  })

  it('stops idle sessions held by background tasks and Remote Control', async () => {
    let policy: string | undefined = undefined
    let allowed = true
    const built = build({ vpnMonitor: () => policy, beforeSend: async () => { if (!allowed) throw new Error('Connection unavailable') } })
    const id = await started(built)
    built.fake.answers['remote_control'] = { session_url: 'https://claude.ai/session/example' }
    await built.sessions.remote(id, true)
    built.fake.hear({ signals: [{ kind: 'task', task: { id: 'background', kind: 'local_bash', status: 'running', what: 'watch', started: 1 } }, { kind: 'ended', how: 'done' }] })
    expect(of(built.rows, id)?.state).toBe('unread')
    allowed = false
    policy = 'approved'
    built.sessions.again()
    await vi.advanceTimersByTimeAsync(0)
    expect(built.fake.controls).toContainEqual({ subtype: 'stop_task', task_id: 'background' })
    expect(built.fake.controls).toContainEqual({ subtype: 'remote_control', enabled: false })
    expect(of(built.rows, id)?.remote).toBeUndefined()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(built.fake.ended).toBeGreaterThan(0)
    expect(of(built.rows, id)).toMatchObject({ state: 'failed', heldSend: true })
    built.sessions.dispose()
  })

  it('retains known unsent content rather than replacing it with continuation', async () => {
    let policy: string | undefined
    let allowed = true
    const built = build({ vpnMonitor: () => policy, beforeSend: async () => { if (!allowed) throw new Error('VPN mismatch') } })
    const id = await started(built)
    allowed = false
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'unsent detail', images: [{ media: 'image/png', data: 'saved' }] })
    policy = 'approved'
    built.sessions.again()
    await vi.advanceTimersByTimeAsync(5_000)
    allowed = true
    policy = undefined
    await built.sessions.retry(id)
    expect(built.fake.sent.at(-1)).toEqual({ text: 'unsent detail', images: [{ media: 'image/png', data: 'saved' }] })
    built.sessions.dispose()
  })

  it('persists a paused queued session across restart without automatically resuming', async () => {
    let policy: string | undefined = undefined
    let allowed = true
    const notes = memoryNotes()
    const built = build({ notes, limit: () => 1, vpnMonitor: () => policy, beforeSend: async () => { if (!allowed) throw new Error('VPN mismatch') } })
    await started(built)
    const queued = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'wait safely' })
    allowed = false
    policy = 'approved'
    built.sessions.again()
    await vi.advanceTimersByTimeAsync(0)
    built.sessions.dispose()
    const reopened = build({ notes, beforeSend: async () => undefined })
    await reopened.sessions.resumeQueues()
    reopened.sessions.again()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(reopened.fake.sent).toEqual([])
    expect(of(reopened.rows, queued)?.heldSend).toBe(true)
    await reopened.sessions.retry(queued)
    expect(reopened.fake.sent.at(-1)?.text).toBe('wait safely')
    reopened.sessions.dispose()
  })

  it('pauses a native autonomous goal when shared verification fails', async () => {
    let policy: string | undefined = undefined
    let allowed = true
    const pauseGoal = vi.fn<NonNullable<NonNullable<SessionsDeps['codex']>['pauseGoal']>>(async () => undefined)
    const made = heldCodex('codex:goal', { pauseGoal, setGoal: async (id, objective) => ({ threadId: id.slice(6), objective, status: 'active', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 1, updatedAt: 1 }) })
    const built = build({ codex: made.codex, vpnMonitor: () => policy, beforeSend: async () => { if (!allowed) throw new Error('VPN mismatch') } })
    await built.sessions.send({ provider: 'codex', root: ROOT, mode: 'auto', text: 'goal work', goal: 'Tests pass' })
    allowed = false
    policy = 'approved'
    built.sessions.again()
    await vi.advanceTimersByTimeAsync(0)
    expect(pauseGoal).toHaveBeenCalledWith('codex:goal')
    expect(made.fake.sent).toEqual([{ text: 'goal work' }])
    built.sessions.dispose()
  })

  it.each(['provider end', 'manual retry'] as const)('expires interrupted cards on %s', async (ending) => {
    let policy: string | undefined = undefined
    let allowed = true
    const built = build({ vpnMonitor: () => policy, beforeSend: async () => { if (!allowed) throw new Error('VPN mismatch') } })
    const id = await started(built)
    built.fake.hear({ signals: [{ kind: 'asks', ask: 'permission', wanted: { kind: 'write', paths: ['file.ts'] } }] })
    policy = 'approved'
    allowed = false
    built.sessions.again()
    await vi.advanceTimersByTimeAsync(0)
    if (ending === 'provider end') built.fake.hear({ signals: [{ kind: 'ended', how: 'stopped' }] })
    else {
      allowed = true
      policy = undefined
      await built.sessions.retry(id)
    }
    expect((await built.sessions.items(id)).some((one) => one.id === 'card:permission')).toBe(false)
    expect(built.fanned).toContainEqual({ id, items: [], gone: ['card:permission'] })
    built.sessions.dispose()
  })

  it.each([false, true])('orders native goal controls before retry and observes cancellation %s', async (cancel) => {
    let policy: string | undefined = undefined
    let allowed = true
    let finishPause: (() => void) | undefined
    const pauseGoal = vi.fn<NonNullable<NonNullable<SessionsDeps['codex']>['pauseGoal']>>(() => new Promise<void>((resolve) => { finishPause = resolve }))
    const resumeGoal = vi.fn<NonNullable<NonNullable<SessionsDeps['codex']>['resumeGoal']>>(async () => undefined)
    const made = heldCodex('codex:goal', { pauseGoal, resumeGoal, setGoal: async (id, objective) => ({ threadId: id.slice(6), objective, status: 'active', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 1, updatedAt: 1 }) })
    const built = build({ codex: made.codex, vpnMonitor: () => policy, beforeSend: async () => { if (!allowed) throw new Error('VPN mismatch') } })
    const id = await built.sessions.send({ provider: 'codex', root: ROOT, mode: 'auto', text: 'goal work', goal: 'Tests pass' })
    allowed = false
    policy = 'approved'
    built.sessions.again()
    await vi.advanceTimersByTimeAsync(0)
    allowed = true
    policy = undefined
    const retry = built.sessions.retry(id)
    await vi.advanceTimersByTimeAsync(0)
    expect(resumeGoal).not.toHaveBeenCalled()
    expect(made.fake.sent).toEqual([{ text: 'goal work' }])
    if (cancel) built.sessions.stop(id)
    finishPause?.()
    await retry
    expect(resumeGoal).toHaveBeenCalledTimes(cancel ? 0 : 1)
    expect(made.fake.sent.map((one) => one.text)).toEqual(cancel ? ['goal work'] : ['goal work', 'continue'])
    expect(of(built.rows, id)?.heldSend).toBe(cancel ? true : undefined)
    built.sessions.dispose()
  })
})


describe('attempt-bound worker delivery', () => {
  it('steers native input without changing the normal queue or restarting the driver', async () => {
    const inject = vi.fn<NonNullable<Driver['inject']>>(async () => undefined)
    const built = build({}, inject)
    const id = await started(built)
    await built.sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Ordered follow-up' })
    const queued = of(built.rows, id)?.queued
    const receipt = await built.sessions.steer(id, 'Immediate correction', 'native-steer')
    expect(receipt).toMatchObject({ id, attempt: 'native-steer', status: 'steered', acceptance: 'runtime' })
    expect(inject).toHaveBeenCalledExactlyOnceWith('Immediate correction', undefined, [])
    expect(of(built.rows, id)?.queued).toEqual(queued)
    expect(built.fake.sent).toHaveLength(1)
    expect(built.fake.stopped).toBe(0)
    expect(built.fake.ended).toBe(0)
    expect(of(built.rows, id)?.delivery).toEqual(receipt)
  })

  it('keeps direct VPN refusal out of both the normal queue and retryable held operations', async () => {
    let allowed = true
    const inject = vi.fn<NonNullable<Driver['inject']>>(async () => undefined)
    const notes = memoryNotes()
    const built = build({ notes, beforeSend: async () => { if (!allowed) throw new Error(VPN_IP_UNAVAILABLE_ERROR) } }, inject)
    const id = await started(built)
    allowed = false
    expect(await built.sessions.steer(id, 'Do not defer this', 'blocked-steer')).toMatchObject({ status: 'blocked', reason: VPN_IP_UNAVAILABLE_ERROR })
    expect(inject).not.toHaveBeenCalled()
    expect(of(built.rows, id)?.queued).toBeUndefined()
    expect(notes.all()[id]?.heldOperation).toBeUndefined()
  })

  it('refuses pending permissions and commands without answering or injecting them', async () => {
    const inject = vi.fn<NonNullable<Driver['inject']>>(async () => undefined)
    const built = build({}, inject)
    const id = await started(built)
    expect(await built.sessions.steer(id, '/goal bypass', 'command')).toMatchObject({ status: 'blocked', reason: expect.stringContaining('Commands and goals') })
    built.fake.hear({ signals: [{ kind: 'asks', ask: 'native', wanted: { kind: 'write', paths: ['file.ts'] } }] })
    expect(await built.sessions.steer(id, 'Allow it', 'permission')).toMatchObject({ status: 'blocked', reason: 'Answer the assistant before sending this message.' })
    expect(built.fake.answered).toEqual([])
    expect(inject).not.toHaveBeenCalled()
    expect(of(built.rows, id)?.state).toBe('asks')
  })

  it('returns the original accepted result without overwriting a newer blocked attempt', async () => {
    let accept: (() => void) | undefined
    const inject = vi.fn<NonNullable<Driver['inject']>>(() => new Promise<void>((resolve) => { accept = resolve }))
    const built = build({}, inject)
    const id = await started(built)
    const first = built.sessions.steer(id, 'First correction', 'first-steer')
    expect(await built.sessions.steer(id, 'Second correction', 'second-steer')).toMatchObject({ status: 'blocked', attempt: 'second-steer' })
    accept?.()
    expect(await first).toMatchObject({ status: 'steered', attempt: 'first-steer' })
    expect(of(built.rows, id)?.delivery).toMatchObject({ status: 'blocked', attempt: 'second-steer' })
    expect(inject).toHaveBeenCalledTimes(1)
    expect((await built.sessions.items(id)).filter((one) => one.kind === 'mine' && one.text === 'First correction')).toHaveLength(1)
  })

  it('does not clear a newer VPN hold when an older native injection accepts late', async () => {
    let accept: (() => void) | undefined
    let allowed = true
    const inject = vi.fn<NonNullable<Driver['inject']>>(() => new Promise<void>((resolve) => { accept = resolve }))
    const notes = memoryNotes()
    const built = build({ notes, beforeSend: async () => { if (!allowed) throw new Error(VPN_IP_UNAVAILABLE_ERROR) } }, inject)
    const id = await started(built)
    const first = built.sessions.steer(id, 'First correction', 'old-steer')
    await vi.waitFor(() => expect(inject).toHaveBeenCalledTimes(1))
    allowed = false
    const blocked = await built.sessions.sendWithReceipt({ session: id, root: ROOT, mode: 'manual', text: 'New held work' }, 'new-send')
    accept?.()
    expect(await first).toMatchObject({ status: 'steered' })
    expect(of(built.rows, id)?.delivery).toEqual(blocked)
    expect(notes.all()[id]?.heldOperation).toMatchObject({ kind: 'message', message: { text: 'New held work' } })
  })

  it('restores a pending attempt as uncertain without replaying it after restart', () => {
    const notes = memoryNotes()
    notes.set('interrupted', { here: true, delivery: { id: 'interrupted', attempt: 'interrupted-steer', action: 'steer', at: 1, status: 'pending' } })
    const built = build({ notes })
    expect(notes.all()['interrupted']?.delivery).toMatchObject({ status: 'uncertain', attempt: 'interrupted-steer', reason: expect.stringContaining('nothing was resent') })
    expect(built.fake.sent).toEqual([])
    expect(built.fake.made).toEqual([])
  })

  it('reports synchronous native dispatch failure without a delivery claim', async () => {
    const built = build({ claude: () => ({ send: () => { throw new Error('Transport closed') }, answer: () => undefined, stop: () => undefined, end: async () => undefined }) })
    const receipt = await built.sessions.sendWithReceipt({ root: ROOT, mode: 'manual', text: 'Work' }, 'failed-send')
    expect(receipt).toMatchObject({ status: 'failed', reason: 'Transport closed' })
    expect(receipt).not.toHaveProperty('acceptance')
  })
})


it('reports direct native steering failure without retaining or replaying the correction', async () => {
  const notes = memoryNotes()
  const inject = vi.fn<NonNullable<Driver['inject']>>(async () => { throw new Error('Native delivery rejected') })
  const built = build({ notes }, inject)
  const id = await started(built)
  const receipt = await built.sessions.steer(id, 'Do not replay', 'failed-steer')
  expect(receipt).toMatchObject({ status: 'failed', reason: 'Native delivery rejected' })
  expect(receipt).not.toHaveProperty('acceptance')
  expect(of(built.rows, id)?.queued).toBeUndefined()
  expect(notes.all()[id]?.heldOperation).toBeUndefined()
  expect((await built.sessions.items(id)).some((one) => one.kind === 'mine' && one.text === 'Do not replay')).toBe(false)
  expect(built.fake.stopped).toBe(0)
  expect(built.fake.ended).toBe(0)
})


describe('discovered helper activity', () => {
  const id = 'plugin:claude-tmux:parent'
  const first: BackgroundTask = { id: 'child-a', kind: 'local_agent', what: 'Browser checks', started: 500, observedAt: 900, status: 'running', activity: 'browser', activityTool: 'mcp__claude-in-chrome__navigate' }
  it('keeps restored Manager workers pending through a failed list until background tasks load', async () => {
    const boardRow = { root: ROOT, title: 'Parent', driven: false, at: 900 }
    const notes = memoryNotes()
    notes.set(id, { here: true, managerOwner: 'manager', status: 'done', boardRow })
    const list = vi.fn<LlmProvider['list']>().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue([{ ...boardRow, id, stands: 'Done' }])
    const completed = { ...first, status: 'completed' as const }
    const provider: LlmProvider = {
      ...llmProvider({}, 'claude'), id: 'plugin:claude-tmux', family: 'plugin:claude-tmux', list,
      listBackgroundTasks: async () => [{ id, tasks: [completed] }],
    }
    const { sessions } = build({ notes, plugins: [provider] })
    try {
      const loading = sessions.allForManager([ROOT])
      expect(sessions.backgroundTasksPending(id)).toBe(true)
      expect(await loading).toMatchObject([{ id, status: 'done' }])
      expect(sessions.backgroundTasksPending(id)).toBe(true)
      await sessions.refresh([ROOT])
      await expect(sessions.checkedBackgroundTasks(id)).resolves.toEqual([completed])
      expect(sessions.backgroundTasksPending(id)).toBe(false)
    } finally { sessions.dispose() }
  })

  it('lists owned summaries before background discovery and keeps the previous tasks while refreshing', async () => {
    const owned = { id, root: ROOT, title: 'Parent', stands: 'Answer ended', driven: false, at: 900 }
    const external = { ...owned, id: 'plugin:claude-tmux:external' }
    const notes = memoryNotes()
    notes.set(id, { here: true })
    const listBackgroundTasks = vi.fn<NonNullable<LlmProvider['listBackgroundTasks']>>()
    let release = (): void => undefined
    listBackgroundTasks.mockReturnValueOnce(new Promise((resolve) => { release = () => resolve([{ id, tasks: [first] }]) })).mockResolvedValue([{ id, tasks: [] }])
    const provider: LlmProvider = {
      ...llmProvider({}, 'claude'), id: 'plugin:claude-tmux', family: 'plugin:claude-tmux',
      list: async (_roots, include) => [owned, external].filter((row) => include?.(row.id) ?? true),
      listBackgroundTasks,
    }
    const built = build({ notes, plugins: [provider] })
    try {
      expect(await built.sessions.list([ROOT])).toMatchObject([{ id, state: 'idle' }])
      expect(built.sessions.backgroundTasksPending(id)).toBe(true)
      await vi.waitFor(() => expect(listBackgroundTasks).toHaveBeenCalledWith([owned]))
      release()
      await vi.waitFor(() => expect(of(built.rows, id)).toMatchObject({ state: 'working', tasks: [first] }))
      expect((await built.sessions.list([ROOT]))[0]).toMatchObject({ state: 'working', tasks: [first] })
      await expect(built.sessions.checkedBackgroundTasks(id)).resolves.toBeUndefined()
      expect(built.sessions.backgroundTasksPending(id)).toBe(false)
      expect(of(built.rows, id)?.state).toBe('idle')
    } finally {
      built.sessions.dispose()
    }
  })

  function discovered(tasks: readonly BackgroundTask[], now = 1000): Built {
    const provider: LlmProvider = { ...llmProvider({}, 'claude'), id: 'plugin:claude-tmux', family: 'plugin:claude-tmux', list: async () => [{ id, root: ROOT, title: 'Parent', stands: 'Answer ended', driven: false, at: 900, tasks }] }
    const notes = memoryNotes()
    notes.set(id, { here: true })
    return build({ notes, plugins: [provider], now: () => now })
  }
  it('shares discovered tasks and working state with list and Manager without creating a driver or injection capability', async () => {
    const built = discovered([first])
    const rows = await built.sessions.list([ROOT])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id, state: 'working', tasks: [first] })
    expect(rows[0]?.canInject).toBeUndefined()
    expect(rows[0]?.canStopTasks).toBeUndefined()
    expect(await built.sessions.allForManager([ROOT])).toEqual(rows)
    expect(built.fake.made).toEqual([])
  })
  it('aggregates multiple helpers and only returns idle when all terminate', async () => {
    for (const status of ['completed', 'failed', 'stopped'] as const) {
      const terminal = { ...first, status, ended: 950, observedAt: 950 }
      const other = { ...first, id: 'child-b' }
      const partial = discovered([terminal, other])
      expect((await partial.sessions.list([ROOT]))[0]?.state).toBe('working')
      const ended = discovered([terminal, { ...terminal, id: other.id }])
      expect((await ended.sessions.list([ROOT]))[0]).toMatchObject({ state: 'idle', tasks: [terminal, { ...terminal, id: other.id }] })
    }
  })
  it('clears discovered terminal evidence without rediscovery restoring it and reveals a later resumed helper', async () => {
    let tasks: readonly BackgroundTask[] = [{ ...first, status: 'completed', ended: 950, observedAt: 950 }]
    const notes = memoryNotes()
    notes.set(id, { here: true })
    const provider: LlmProvider = { ...llmProvider({}, 'claude'), id: 'plugin:claude-tmux', family: 'plugin:claude-tmux', list: async () => [{ id, root: ROOT, title: 'Parent', stands: '', driven: false, at: 900, tasks }] }
    const built = build({ notes, plugins: [provider] })
    await built.sessions.list([ROOT])
    built.sessions.clearTask(id, first.id)
    expect((await built.sessions.list([ROOT]))[0]?.tasks).toBeUndefined()
    tasks = [{ ...first, observedAt: 1000 }]
    expect((await built.sessions.list([ROOT]))[0]).toMatchObject({ state: 'working', tasks })
  })
  it('preserves an actual foreground question and error alongside active helpers', async () => {
    const built = build()
    const session = await started(built)
    built.fake.hear({ signals: [{ kind: 'task', task: first }, { kind: 'asks', ask: 'a1', wanted: { kind: 'command', command: 'read' } }] })
    expect(of(built.rows, session)?.state).toBe('asks')
    expect(of(built.rows, session)?.canInject).toBeUndefined()
    built.fake.hear({ signals: [{ kind: 'ended', how: 'failed', text: 'Failure' }] })
    expect(of(built.rows, session)?.state).toBe('failed')
  })
  it('distinguishes waiting from stale observations after restart, without claiming injection', async () => {
    const waiting = discovered([{ ...first, status: 'asks' }])
    expect((await waiting.sessions.list([ROOT]))[0]).toMatchObject({ state: 'asks' })
    const stale = discovered([first], 121001)
    expect((await stale.sessions.list([ROOT]))[0]).toMatchObject({ state: 'idle', stands: 'Helper activity unconfirmed', tasks: [{ ...first, status: 'unknown' }] })
    expect((await stale.sessions.list([ROOT]))[0]?.canInject).toBeUndefined()
  })
  it('keeps the managed canonical parent and does not globally hide independent providers', async () => {
    const notes = memoryNotes()
    notes.set(id, { here: true })
    const provider: LlmProvider = { ...llmProvider({}, 'claude'), id: 'plugin:claude-tmux', family: 'plugin:claude-tmux', list: async () => [{ id, root: ROOT, title: 'Parent', stands: '', at: 900, driven: false, tasks: [first] }] }
    const built = build({ notes, plugins: [provider], disk: { list: async () => [{ id: 'parent', title: 'Mirror', stands: '', at: 900, driven: false }], read: async () => undefined, has: async () => false } })
    expect((await built.sessions.list([ROOT])).map((row) => row.id)).toEqual([id])
    notes.set(id, { shown: true })
    expect((await built.sessions.list([ROOT])).map((row) => row.id)).toEqual(['parent', id])
  })
})

it('refuses an existing idle runtime during a deferred provider library change', async () => {
  const held = heldCodex('codex:library-race')
  const built = build({ codex: held.codex })
  const id = await built.sessions.send({ root: ROOT, provider: 'codex', text: 'first', mode: 'manual' })
  held.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
  built.sessions.handOver(id)
  await vi.waitFor(() => expect(built.sessions.providerInUse('codex')).toEqual([]))
  let resume: (() => void) | undefined
  const changing = providerChange('codex', () => new Promise<void>((done) => { resume = done }))
  try {
    await expect(built.sessions.send({ root: ROOT, session: id, text: 'during uninstall', mode: 'manual' })).rejects.toThrow('library is changing')
    expect(held.fake.made).toHaveLength(1)
    expect(held.fake.sent).toHaveLength(1)
  } finally { resume?.(); await changing; built.sessions.dispose() }
})

it('processes an active turn ending while another provider installation is deferred', async () => {
  const held = heldCodex('codex:install-completion')
  const built = build({ codex: held.codex })
  const id = await built.sessions.send({ root: ROOT, provider: 'codex', text: 'first', mode: 'manual' })
  let resume: (() => void) | undefined
  const changing = providerChange(undefined, () => new Promise<void>((done) => { resume = done }))
  try {
    held.fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    expect(of(built.rows, id)?.state).toBe('unread')
  } finally { resume?.(); await changing; built.sessions.dispose() }
})

it('prevents library changes while provider metadata creation is pending', async () => {
  let created: ((id: string) => void) | undefined
  const held = heldCodex('codex:pending-create', { create: () => new Promise<string>((done) => { created = done }) })
  const built = build({ codex: held.codex })
  const sending = built.sessions.send({ root: ROOT, provider: 'codex', text: 'first', mode: 'manual' })
  await vi.waitFor(() => expect(created).toBeDefined())
  try {
    expect(built.sessions.providerInUse('codex')).toEqual(['A provider runtime is being prepared.'])
    await expect(providerChange('codex', async () => undefined)).rejects.toThrow('runtime is being prepared')
  } finally { created?.('codex:pending-create'); await sending; built.sessions.dispose() }
})

describe('idle compaction', () => {
  const minute = 60_000
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  async function idle(used = 100_001, enabled = true): Promise<Built & { id: string }> {
    const built = build({ autoCompactIdle: () => enabled, now: () => Date.now() })
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'Review' })
    built.fake.hear({ signals: [{ kind: 'spend', used }, { kind: 'ended', how: 'done' }] })
    return { ...built, id }
  }

  it('refreshes the cache estimate on dispatch and accepted guidance, not on enqueue', async () => {
    const { sessions, rows, fake } = build({ now: () => Date.now() }, async () => undefined)
    const id = await sessions.send({ root: ROOT, mode: 'manual', text: 'Review' })
    fake.hear({ signals: [{ kind: 'spend', used: 150_000 }, { kind: 'ended', how: 'done' }] })
    await vi.advanceTimersByTimeAsync(24 * minute)
    const sent = Date.now()
    await sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Continue' })
    expect(of(rows, id)?.lastMessageAt).toBe(sent)
    fake.hear({ signals: [{ kind: 'spend', used: 151_000 }] })
    await vi.advanceTimersByTimeAsync(minute)
    await sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Also check tests' })
    expect(of(rows, id)?.lastMessageAt).toBe(sent)
    await sessions.injectQueued(id, of(rows, id)?.queued?.[0]?.id ?? '')
    expect(of(rows, id)?.lastMessageAt).toBe(Date.now())
    fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    expect(of(rows, id)?.lastMessageAt).toBe(Date.now())
    sessions.dispose()
  })

  it('warns for two minutes, then compacts once even if the summary remains large', async () => {
    const { sessions, rows, fake, id } = await idle()
    await vi.advanceTimersByTimeAsync(50 * minute - 1)
    expect(of(rows, id)?.idleCompactAt).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(of(rows, id)?.idleCompactAt).toBe(Date.now() + 2 * minute)
    await vi.advanceTimersByTimeAsync(2 * minute - 1)
    expect(fake.sent).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fake.sent.at(-1)?.text).toBe('/compact')
    expect(of(rows, id)?.idleCompactAt).toBeUndefined()
    fake.hear({ signals: [{ kind: 'spend', used: 120_000 }, { kind: 'ended', how: 'done' }] })
    await vi.advanceTimersByTimeAsync(60 * minute)
    expect(fake.sent).toHaveLength(2)
    sessions.dispose()
  })

  it('keeps the last message in the note and compacts by it after a restart', async () => {
    const saved = memoryNotes()
    const before = build({ notes: saved, autoCompactIdle: () => true, now: () => Date.now() })
    const id = await before.sessions.send({ root: ROOT, mode: 'manual', text: 'Review' })
    const last = Date.now()
    before.fake.hear({ signals: [{ kind: 'spend', used: 150_000 }, { kind: 'ended', how: 'done' }] })
    expect(saved.all()[id]?.lastMessage).toEqual({ at: last, root: ROOT, used: 150_000, compact: true })
    expect(of(before.rows, id)?.lastMessageAt).toBe(last)
    await vi.advanceTimersByTimeAsync(5 * minute)
    before.sessions.dispose()
    const after = build({ notes: saved, autoCompactIdle: () => true, now: () => Date.now() })
    after.sessions.restoreIdleCompact()
    await vi.advanceTimersByTimeAsync(45 * minute - 1)
    expect(of(after.rows, id)?.idleCompactAt).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(of(after.rows, id)?.idleCompactAt).toBe(last + 52 * minute)
    await vi.advanceTimersByTimeAsync(2 * minute)
    expect(after.fake.sent.map((one) => one.text)).toEqual(['/compact'])
    after.sessions.dispose()
  })

  it('does not restore a compaction the cache would outlive', async () => {
    const saved = memoryNotes()
    const before = build({ notes: saved, autoCompactIdle: () => true, now: () => Date.now() })
    const id = await before.sessions.send({ root: ROOT, mode: 'manual', text: 'Review' })
    before.fake.hear({ signals: [{ kind: 'spend', used: 150_000 }, { kind: 'ended', how: 'done' }] })
    before.sessions.dispose()
    await vi.advanceTimersByTimeAsync(58 * minute)
    const after = build({ notes: saved, autoCompactIdle: () => true, now: () => Date.now() })
    after.sessions.restoreIdleCompact()
    await vi.advanceTimersByTimeAsync(10 * minute)
    expect(of(after.rows, id)?.idleCompactAt).toBeUndefined()
    expect(after.fake.sent).toHaveLength(0)
    after.sessions.dispose()
  })

  it('requires a fresh measurement on the new turn after Skip', async () => {
    const { sessions, rows, fake, id } = await idle()
    await vi.advanceTimersByTimeAsync(50 * minute)
    sessions.skipCompact(id, Date.now() + 2 * minute)
    const sentAt = Date.now()
    await sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Continue' })
    await vi.advanceTimersByTimeAsync(1_000)
    fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    expect(of(rows, id)?.lastMessageAt).toBe(sentAt)
    await vi.advanceTimersByTimeAsync(1_000)
    fake.hear({ signals: [{ kind: 'ended', how: 'done' }] })
    expect(of(rows, id)?.lastMessageAt).toBe(sentAt)
    await vi.advanceTimersByTimeAsync(50 * minute)
    expect(of(rows, id)?.idleCompactAt).toBeUndefined()
    sessions.dispose()
  })

  it.each(['skip', 'done', 'archived', 'message', 'expired', 'threshold', 'disabled'])('does not compact on %s', async (reason) => {
    const { sessions, rows, fake, id } = await idle(reason === 'threshold' ? 100_000 : 110_000, reason !== 'disabled')
    await vi.advanceTimersByTimeAsync(50 * minute)
    if (reason === 'skip') sessions.skipCompact(id, Date.now() + 2 * minute)
    if (reason === 'done' || reason === 'archived') sessions.mark(id, reason)
    if (reason === 'message') await sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Continue' })
    if (reason === 'expired') vi.setSystemTime(Date.now() + 8 * minute)
    await vi.advanceTimersByTimeAsync(2 * minute)
    expect(of(rows, id)?.idleCompactAt).toBeUndefined()
    expect(fake.sent.some((message) => message.text === '/compact')).toBe(false)
    sessions.dispose()
  })
})

it.each(['plugin:claude-tmux', 'plugin:other'] as const)('uses the same declared native command for %s', async (family) => {
  vi.useFakeTimers()
  const terminal = fakeClaude()
  const plugin: LlmProvider = {
    ...llmProvider({ claude: terminal.claude }, 'claude'), id: family, family,
    create: async () => `${family}:large`,
  }
  const { sessions } = build({ plugins: [plugin], autoCompactIdle: () => true, now: () => Date.now() })
  try {
    await sessions.send({ provider: family, root: ROOT, mode: 'manual', text: 'Review' })
    terminal.fake.hear({ signals: [{ kind: 'spend', used: 120_000 }, { kind: 'ended', how: 'done' }] })
    await vi.advanceTimersByTimeAsync(52 * 60_000)
    expect(terminal.fake.sent.some((message) => message.text === '/compact')).toBe(true)
  } finally {
    sessions.dispose()
    vi.useRealTimers()
  }
})

it('compacts Codex on the shared idle deadline', async () => {
  vi.useFakeTimers()
  const held = heldCodex('codex:idle')
  const { sessions } = build({ codex: held.codex, autoCompactIdle: () => true, now: () => Date.now() })
  try {
    await sessions.send({ provider: 'codex', root: ROOT, mode: 'manual', text: 'Review' })
    held.fake.hear({ signals: [{ kind: 'spend', used: 120_000 }, { kind: 'ended', how: 'done' }] })
    await vi.advanceTimersByTimeAsync(52 * 60_000)
    expect(held.fake.sent.map((message) => message.text)).toEqual(['Review', '/compact'])
  } finally {
    sessions.dispose()
    vi.useRealTimers()
  }
})

it.each([[true, false], [true, true], [false, true]])('uses only a native plugin method (supported = %s, restarted = %s)', async (native, restart) => {
  vi.useFakeTimers()
  const terminal = fakeClaude()
  const { compactCommand: _command, ...base } = llmProvider({ claude: terminal.claude }, 'claude')
  const compact = vi.fn(async (): Promise<void> => {})
  const plugin: LlmProvider = {
    ...base, id: 'plugin:other', family: 'plugin:other',
    create: async () => 'plugin:other:idle',
    hold: (...args) => ({ ...base.hold(...args), ...(native ? { compact } : {}) }),
  }
  const notes = memoryNotes()
  const start = () => build({ notes, plugins: [plugin], autoCompactIdle: () => true, now: () => Date.now() }).sessions
  let sessions = start()
  try {
    await sessions.send({ provider: plugin.family, root: ROOT, mode: 'manual', text: 'Review' })
    terminal.fake.hear({ signals: [{ kind: 'spend', used: 120_000 }, { kind: 'ended', how: 'done' }] })
    if (restart) {
      sessions.dispose()
      sessions = start()
      sessions.restoreIdleCompact()
    }
    await vi.advanceTimersByTimeAsync(52 * 60_000)
    expect(compact).toHaveBeenCalledTimes(native ? 1 : 0)
    expect(terminal.fake.sent.map((message) => message.text)).toEqual(['Review'])
  } finally {
    sessions.dispose()
    vi.useRealTimers()
  }
})
