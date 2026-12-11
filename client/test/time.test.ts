import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { timeCommand } from '../src/core/time-command'
import { TimeLog } from '../src/core/time-log'
import { readOpenTime, TimeOpen } from '../src/core/time-open'
import { pairTime } from '../src/shared/time'
import type { TimeMark } from '../src/shared/time'

let directory: string
let log: TimeLog

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'geckit-time-'))
  log = new TimeLog(directory)
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

it('reads a fixture by conversation, groups by task and Manager thread, and deduplicates by native chat', () => {
  mkdirSync(log.folder)
  const date = '2026-12-03'
  copyFileSync(fileURLToPath(new URL(`./fixtures/time/${date}.jsonl`, import.meta.url)), join(log.folder, `${date}.jsonl`))
  const summary = timeCommand(directory, [date])
  expect(summary.code).toBe(0)
  expect(summary.said).toContain('2026-12-03, Thursday\nTyping 1m\n  Mac 1m\nDictation 0m\nOpen 15m\n  Mac 10m  iPhone 5m\nAI 10m')
  expect(summary.said).toContain('#412  15m open  10m AI  1m typing  0 messages')
  expect(summary.said).toContain('Messages 2  144 chars\n  Slack 2  144 chars  2 threads')
  expect(summary.said.match(/Manager/g)).toHaveLength(1)
  expect(summary.said).not.toContain('stable-manager')
  expect(summary.said).toContain('Skipped 1 unended start.')

  const csv = timeCommand(directory, [date, '--spans'])
  expect(csv.said.split('\n')).toHaveLength(7)
  expect(csv.said).toContain('"/work/a, b"')
  expect(csv.said).toContain('63.5,21')
  expect(csv.said).toContain('https://app.slack.com/archives/C01/p1764775211004300')
  expect(timeCommand(directory, [date, '--to', '2026-12-04', '--messages']).said).toBe('date,geckit,slack,discord,telegram\n2026-12-03,0,2,0,0\n2026-12-04,0,0,0,0')
})

it('seals each day at local midnight and recovers from the checkpoint after a reopen', () => {
  const tracker = new TimeOpen(log)
  const start: TimeMark = { kind: 'open', phase: 'start', session: 'task', task: 412, device: 'mac', at: '2026-12-04T04:59:30Z' }
  const zone = 'America/New_York'
  tracker.record(start, zone)
  const path = join(log.folder, '2026-12-03.jsonl')
  const before = readFileSync(path, 'utf8')
  tracker.tick('2026-12-04T05:00:30Z', zone)
  tracker.tick('2026-12-04T05:01:30Z', zone)
  expect(readFileSync(path, 'utf8').startsWith(before)).toBe(true)
  expect(readOpenTime(log)).toMatchObject([{ start: '2026-12-04T05:00:00.000Z', seen: '2026-12-04T05:01:30Z' }])
  expect(timeCommand(directory, ['2026-12-04', '--spans'], Date.parse('2026-12-04T05:08:00Z')).said).toContain(',90,')
  new TimeOpen(new TimeLog(directory)).recover(zone)
  new TimeOpen(new TimeLog(directory)).recover(zone)
  expect(readOpenTime(log)).toEqual([])
  expect(pairTime(log.read('2026-12-03')?.events ?? []).spans).toMatchObject([{ seconds: 30 }])
  expect(log.read('2026-12-04')?.events).toHaveLength(2)
  expect(pairTime(log.read('2026-12-04')?.events ?? []).spans).toMatchObject([{ seconds: 90, recovered: true }])
})

it('counts a live matching checkpoint to now and skips an unrelated start', () => {
  const tracker = new TimeOpen(log)
  const start: TimeMark = { kind: 'open', phase: 'start', device: 'mac', session: 'live', at: '2026-12-04T12:00:00Z' }
  tracker.record(start, 'UTC')
  log.append({ ...start, session: 'orphan' }, 'UTC')
  writeFileSync(join(directory, 'service-owner.json'), JSON.stringify({ pid: process.pid }))
  const result = timeCommand(directory, ['2026-12-04'], Date.parse('2026-12-04T12:03:00Z'))
  expect(result.said).toMatch(/Open 3m[\s\S]*Skipped 1 unended start/)
})

it('recovers marks in their original day file after a same-day zone change', () => {
  const tracker = new TimeOpen(log)
  tracker.record({ kind: 'open', phase: 'start', device: 'mac', at: '2026-12-04T01:00:00Z' }, 'UTC')
  tracker.tick('2026-12-04T10:00:00Z', 'America/Los_Angeles')
  new TimeOpen(new TimeLog(directory)).recover('America/Los_Angeles')
  expect(log.dates('2026-12-03', '2026-12-04')).toEqual(['2026-12-04'])
  expect(pairTime(log.read('2026-12-04')?.events ?? []).spans).toMatchObject([{ seconds: 32_400, recovered: true }])
})

it('writes zone changes and strips fields that are not part of the event format', () => {
  const at = '2026-12-04T12:00:00Z'
  const message = { kind: 'message', at, source: 'desktop', via: 'geckit', chars: 12, text: 'Message body' } as const
  log.append(message, 'America/New_York')
  new TimeLog(directory).append({ ...message, at: '2026-12-04T13:00:00Z' }, 'America/Los_Angeles')
  expect(readFileSync(join(log.folder, '2026-12-04.jsonl'), 'utf8')).not.toContain(message.text)
  expect(log.read('2026-12-04')).toMatchObject({ header: { zone: 'America/New_York' }, events: [{ kind: 'message' }, { kind: 'zone', zone: 'America/Los_Angeles' }, { kind: 'message' }] })
})

it('returns the empty-day and invalid-date results and refuses an unsupported file version', () => {
  expect(timeCommand(directory, ['2026-12-03'])).toEqual({ code: 0, said: 'Nothing recorded on 2026-12-03.' })
  expect(timeCommand(directory, ['2026-02-30'])).toEqual({ code: 2, said: 'Give a date as YYYY-MM-DD, or today, yesterday.' })
  mkdirSync(log.folder)
  writeFileSync(join(log.folder, '2026-12-03.jsonl'), '{"kind":"file","v":2,"date":"2026-12-03","zone":"UTC"}\n')
  expect(timeCommand(directory, ['2026-12-03'])).toEqual({ code: 1, said: 'Unsupported time log header for 2026-12-03.' })
})
