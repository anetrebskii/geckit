import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { TimeTracker } from '../src/core/time-tracker'
import { TimeLog } from '../src/core/time-log'
import { TimeOpen } from '../src/core/time-open'
import { readDay } from '../src/core/time-command'
import { calendarDate } from '../src/shared/recurrence'
import { pairTime } from '../src/shared/time'
import { parentsFinished } from '../src/shared/time-report'
import { typingEnd, typingKey } from '../src/shared/typing-stretch'
import type { TimeMarkInput } from '../src/shared/time'

let directory: string
const now = Date.parse('2026-12-10T16:00:00Z')
const at = (seconds: number): string => new Date(now + seconds * 1000).toISOString()
const date = calendarDate(now)
const zone = 'America/New_York'
const tracker = () => new TimeTracker(directory, (session) => ({ task: session === 'patch' ? 71 : 72, title: session === 'patch' ? 'Fix the patch' : 'Review the patch', folder: '/work' }), () => undefined)
const events = () => new TimeLog(directory).read(date)?.events ?? []

beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'geckit-time-tracker-')) })
afterEach(() => { rmSync(directory, { recursive: true, force: true }) })

it('counts editing input in stretches, with two seconds of credit and a thirty-second gap', () => {
  const first = typingKey(undefined, 1_000)
  const next = typingKey(first, 30_999)
  expect(next).toEqual({ first: 1_000, last: 30_999, keys: 2 })
  expect(typingEnd(next)).toBe(32_999)
  expect(typingKey(next, 60_999)).toEqual({ first: 60_999, last: 60_999, keys: 1 })
})

it('counts parallel AI work and closes it at the turn boundary, apart from the person\'s own time', () => {
  const time = tracker()
  time.observe(new Set(['patch']), at(0))
  time.observe(new Set(['patch', 'review']), at(20))
  time.observe(new Set(['review']), at(90))
  time.observe(new Set(), at(120))
  expect(time.today(now + 120_000)).toMatchObject({ reading: 0, writing: 0, dictating: 0, folders: [] })
  expect(pairTime(events()).spans).toMatchObject([
    { task: 71, kind: 'ai', seconds: 90 },
    { task: 72, kind: 'ai', seconds: 100 },
  ])
})

it('reports the last 7 days for Activity: the person\'s time counted once, by folder, and parent tasks finished', () => {
  const day = 86_400_000
  const time = new TimeTracker(directory, (session) => session === 'patch'
    ? { task: 71, title: 'Fix the patch', folder: '/work', done: true }
    : { task: 72, title: 'Review the patch', folder: '/site' }, () => undefined, () => [now - 3_600_000, now - 2 * day, now - 2 * day + 60_000])
  const desktop = { session: 'patch', device: 'mac', available: true, idle: 0 } as const
  time.desktop('abc', desktop, at(-600))
  time.input({ kind: 'typing', phase: 'start', session: 'patch', at: at(-500) }, 'mac', 'w1')
  time.input({ kind: 'typing', phase: 'end', session: 'patch', at: at(-440), keys: 9 }, 'mac', 'w1')
  time.input({ kind: 'dictation', phase: 'start', at: at(-300) }, 'mac', 'w1')
  time.input({ kind: 'dictation', phase: 'end', at: at(-240) }, 'mac', 'w1')
  time.desktop('abc', { ...desktop, session: 'review' }, at(-200))
  time.desktopClosed('abc', at(-100))
  const days = time.activity(now)
  expect(days.map((one) => one.date)).toEqual(Array.from({ length: 7 }, (_, index) => calendarDate(now - (6 - index) * day)))
  expect(days[4]).toMatchObject({ reading: 0, writing: 0, dictating: 0, finished: 2, folders: [] })
  expect(days.at(-1)).toEqual({ date, reading: 380, writing: 60, dictating: 60, finished: 1, folders: [
    { folder: '/work', reading: 280, writing: 60, dictating: 0, tasks: [{ id: 'patch', task: 71, name: 'Fix the patch', reading: 280, writing: 60, dictating: 0, done: true }] },
    { folder: '/site', reading: 100, writing: 0, dictating: 0, tasks: [{ id: 'review', task: 72, name: 'Review the patch', reading: 100, writing: 0, dictating: 0 }] },
    { reading: 0, writing: 0, dictating: 60, tasks: [] },
  ] })
  expect(time.today(now)).toEqual(days.at(-1))
})

it('does not keep counting the idle interval and closes a desktop socket independently of the phone', () => {
  const time = tracker()
  const desktop = { session: 'patch', device: 'mac', available: true } as const
  time.desktop('abc', { ...desktop, idle: 0 }, at(0))
  time.desktop('abc', { ...desktop, idle: 301 }, at(361))
  time.desktop('abc', { ...desktop, idle: 1 }, at(400))
  time.phone([{ kind: 'open', phase: 'start', session: 'patch', at: at(450) }], 'iphone', 'phone1', at(480))
  time.desktopClosed('abc', at(480))
  expect(pairTime(events()).spans).toMatchObject([{ seconds: 60, device: 'mac' }, { seconds: 80, device: 'mac' }])
  // The phone's open stretch overlaps the Mac's second one, so those seconds count once.
  expect(time.today(now + 480_000).reading).toBe(140)
})

it('keeps a midnight crossing provisional until backdated typing and idle ends are known', () => {
  const log = new TimeLog(directory)
  const open = new TimeOpen(log)
  const began = '2026-12-11T04:59:35Z'
  const ready = { session: 'patch', device: 'mac', owner: 'desktop:test' } as const
  open.record({ ...ready, kind: 'typing', phase: 'start', at: began }, zone)
  open.record({ ...ready, kind: 'open', phase: 'start', at: began }, zone)
  const midnight = '2026-12-11T05:00:10Z'
  open.tick(midnight, zone)
  expect(readDay(log, '2026-12-11', open.entries, Date.parse(midnight), true).spans.map((one) => one.seconds)).toEqual([10, 10])
  open.record({ ...ready, kind: 'typing', phase: 'end', at: '2026-12-11T04:59:50Z', keys: 2 }, zone)
  open.record({ ...ready, kind: 'open', phase: 'end', at: '2026-12-11T04:59:55Z' }, zone)
  expect(log.read('2026-12-11')).toBeUndefined()
  expect(pairTime(log.read('2026-12-10')?.events ?? []).spans).toMatchObject([{ seconds: 15, keys: 2 }, { seconds: 20 }])
})

it('accepts an offline phone replay once, including after service recovery', () => {
  const start: TimeMarkInput = { kind: 'open', phase: 'start', session: 'patch', at: at(0) }
  const end: TimeMarkInput = { ...start, phase: 'end', at: at(120), began: start.at }
  const first = tracker()
  expect(first.phone([start], 'iphone', 'phone1', at(60), [start])).toEqual({ accepted: 1 })
  const restarted = tracker()
  restarted.start()
  try {
    expect(restarted.phone([start, end], 'iphone', 'phone1')).toEqual({ accepted: 2 })
    expect(restarted.phone([start, end], 'iphone', 'phone1')).toEqual({ accepted: 2 })
    expect(pairTime(events()).spans).toMatchObject([
      { seconds: 60, device: 'iphone', recovered: true },
      { seconds: 60, device: 'iphone' },
    ])
  } finally { restarted.stop() }
})

it('keeps one message for each channel, chat and native message id across a restart', () => {
  const message = { source: 'channel', via: 'slack', id: '170.001', session: 'patch', chat: 'C1', thread: '169.001', by: 'U1', name: 'Alex', chars: 24, at: at(5) } as const
  tracker().message(message)
  const again = tracker()
  again.message(message)
  again.message({ ...message, chat: 'C2' })
  expect(pairTime(events()).messages).toMatchObject([
    { source: 'channel', chat: 'C1', thread: '169.001', by: 'U1', task: 71, chars: 24 },
    { source: 'channel', chat: 'C2', task: 71 },
  ])
  expect(readFileSync(join(directory, 'time', `${date}.jsonl`), 'utf8')).not.toContain('"text"')
})

it('counts a parent task once, on the day it last reached Done, while it stays Done or Archived', () => {
  const moves = [{ status: 'done' as const, at: 1 }, { status: 'progress' as const, at: 2 }, { status: 'done' as const, at: 3 }, { status: 'archived' as const, at: 4 }]
  expect(parentsFinished([
    { status: 'archived', moves },
    { moves: moves.slice(0, 2) },
    { status: 'done', moves: [{ status: 'done', at: 5 }], linked: [{ kind: 'from', way: 'out', id: 'parent', title: 'Parent' }] },
    { status: 'done', moves: [{ status: 'done', at: 6 }], manager: true },
    { status: 'done', moves: [{ status: 'done', at: 7 }], linked: [{ kind: 'from', way: 'in', id: 'child', title: 'Child' }] },
  ])).toEqual([3, 7])
})
