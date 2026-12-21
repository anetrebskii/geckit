import { expect, it } from 'vitest'

import { goalChecklist } from '../src/shared/checklists'
import type { ConfiguredShortcut } from '../src/shared/configuration'
import { revisionText } from '../src/shared/revision-text'
import { shortcutChanges } from '../src/shared/shortcut-changes'

const job: ConfiguredShortcut = {
  id: 'review', name: 'Review', root: '/work', prompt: 'Read changes.\nReport risks.',
  mode: 'auto', on: true, cron: '5 * * * *',
}

it('shows initial values without a previous column and preserves prompt lines', () => {
  const first = shortcutChanges({ ...job, employeeId: 'e' }, undefined, [{ id: 'e', name: 'Sam' }])
  expect(first.every((row) => !('before' in row))).toBe(true)
  expect(first).toContainEqual({ label: 'Employee', after: 'Sam' })
  expect(first).toContainEqual({ label: 'Prompt', after: job.prompt })
  expect(first).toContainEqual({ label: 'Repeats', after: 'Every hour at 05 past' })
})

it('compares adjacent definitions, normalizing legacy goals and assistant defaults', () => {
  const older = { ...job, goal: 'Tests pass' }
  const next = { ...job, checklist: goalChecklist('Tests pass'), provider: 'claude' } as const
  expect(shortcutChanges(next, older)).toEqual([])
  expect(shortcutChanges({ ...next, prompt: 'New text', on: false }, older)).toEqual([
    { label: 'Prompt', before: job.prompt, after: 'New text' },
    { label: 'Status', before: 'Active', after: 'Paused' },
  ])
})

it('shows removed checks and channel destinations and distinguishes default reasoning from none', () => {
  const changes = shortcutChanges(job, {
    ...job, reasoning: 'none',
    checklist: { items: [{ id: 'test', title: 'Verify', check: 'command', command: 'npm test', final: true }] },
    destination: { channel: 'channel:slack', label: '#ops', destination: 'C1' },
  })
  expect(changes).toEqual([
    { label: 'Checklist', before: '1. Verify · Command · npm test · Check again at the end', after: 'None' },
    { label: 'Send result', before: 'Slack · #ops (C1)', after: 'GeckIt' },
    { label: 'Reasoning', before: 'None', after: 'Default' },
  ])
})

it('includes calendar start changes even when the repeat pattern stays the same', () => {
  const { cron: _cron, ...base } = job
  const recurrence = { start: '2026-12-21', time: '09:00', unit: 'day', interval: 2, weekdays: [], monthly: 'day', end: { kind: 'never' } } as const
  const previous = { ...base, recurrence }
  const current = { ...base, recurrence: { ...recurrence, start: '2026-12-22' } }
  expect(shortcutChanges(current, previous)).toEqual([{
    label: 'Repeats', before: 'Every 2 days at 09:00, starting 2026-12-21', after: 'Every 2 days at 09:00, starting 2026-12-22',
  }])
})

it('reconstructs both saved values exactly, even across whitespace and repeated words', () => {
  for (const [before, after] of [
    ['', 'New'], ['Gone', ''], ['Same', 'Same'], ['one one two', 'one two two'],
    ['Текст\nпервый 🐈', 'Текст\nвторой 🐕'], ['one \n two', 'one\r\n\ttwo '],
    ['Read the old prompt today.', 'Read the new plan today.'],
    ['x '.repeat(500), 'y '.repeat(500)],
  ] as const) {
    const runs = revisionText(before, after)
    expect(runs.filter((run) => run.kind !== 'added').map((run) => run.text).join('')).toBe(before)
    expect(runs.filter((run) => run.kind !== 'removed').map((run) => run.text).join('')).toBe(after)
  }
})

it('preserves a long unchanged passage between two distant edits', () => {
  const passage = 'Проверь задачи.\n'.repeat(2000)
  const runs = revisionText('Read ' + passage + 'Done', 'Go over ' + passage + 'Finished')
  expect(runs.filter((run) => run.kind === 'same').map((run) => run.text).join('')).toContain(passage)
})
