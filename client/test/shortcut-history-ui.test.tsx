import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/shared/api'
import { SavedVersion } from '../src/renderer/src/chat/PromptEditor'
import { HistoryEntries, ShortcutHistory } from '../src/renderer/src/chat/ShortcutHistory'
import type { ShortcutVersion } from '../src/shared/configuration'

vi.hoisted(() => { vi.stubGlobal('window', { geckit: { platform: 'darwin' } }) })
vi.stubGlobal('React', React)
afterAll(() => { vi.unstubAllGlobals() })

const job: ShortcutVersion['shortcut'] = { id: 'job', name: 'Review', root: '/work', prompt: 'First', on: true, mode: 'auto', cron: '0 9 * * *' }

it('offers History without requesting saved prompts until opened', () => {
  const button = renderToStaticMarkup(<ShortcutHistory id={job.id} name={job.name} employees={[]} available />)
  expect(button).toContain('aria-haspopup="dialog"')
  expect(button).toContain('History')
  expect(button).not.toContain(job.prompt)
})

it('opens the latest version first and compares it to its immediate predecessor', () => {
  const entries = ['First', 'Second', '<b>Third</b>'].map((prompt, index) => ({
    version: index + 1, recordedAt: index * 1000, shortcut: { ...job, prompt },
  }))
  const html = renderToStaticMarkup(<HistoryEntries entries={entries} employees={[]} />)
  expect(html.indexOf('v3')).toBeLessThan(html.indexOf('v2'))
  expect(html.indexOf('v2')).toBeLessThan(html.indexOf('v1'))
  expect(html.match(/<details open/g)).toHaveLength(1)
  expect(html).toContain('Current')
  expect(html).toContain('<del>Second</del>')
  expect(html).toContain('<ins>&lt;b&gt;Third&lt;/b&gt;</ins>')
  expect(html).toContain('First recorded version')
  expect(html).not.toContain('/work')
})

it('shows the initial definition and distinguishes an empty history', () => {
  const first = renderToStaticMarkup(<HistoryEntries entries={[{ version: 1, recordedAt: 0, shortcut: job }]} employees={[]} />)
  expect(first).toContain('/work')
  expect(first).not.toMatch(/<(del|ins)>/)
  expect(renderToStaticMarkup(<HistoryEntries entries={[]} employees={[]} />)).toContain('No versions recorded.')
})

it('shows unchanged prompt context once with multiple edits inline', () => {
  const entries = ['Check new recordings and create reminders.', 'Check recordings and create tasks.'].map((prompt, index) => ({
    version: index + 1, recordedAt: index * 1000, shortcut: { ...job, prompt },
  }))
  const html = renderToStaticMarkup(<HistoryEntries entries={entries} employees={[]} />)
  expect(html).toContain('Check <del>new </del>recordings and create <del>reminders</del><ins>tasks</ins>.')
  expect(html.match(/recordings/g)).toHaveLength(1)
})

it('shows manual versions in the list and editor but excludes drafts and one-time prompts', () => {
  const { cron: _cron, ...manual } = job
  const { id: _id, ...draft } = manual
  const settings = { ...DEFAULT_SETTINGS, shortcutVersions: { job: 3 } }
  const row = renderToStaticMarkup(<SavedVersion settings={settings} given={manual} />)
  expect(row).toContain('v3')
  expect(row).not.toContain('History')
  const editor = renderToStaticMarkup(<SavedVersion settings={settings} given={manual} employees={[]} />)
  expect(editor).toContain('v3')
  expect(editor).toContain('History')
  expect(renderToStaticMarkup(<SavedVersion settings={settings} given={draft} employees={[]} />)).toBe('')
  expect(renderToStaticMarkup(<SavedVersion settings={settings} given={{ ...manual, at: 1 }} employees={[]} />)).toBe('')
  const initial = renderToStaticMarkup(<HistoryEntries entries={[{ version: 1, recordedAt: 0, shortcut: manual }]} employees={[]} />)
  expect(initial).toContain('First')
  expect(initial).not.toMatch(/Status|Vary start time|Repeats/)
})
