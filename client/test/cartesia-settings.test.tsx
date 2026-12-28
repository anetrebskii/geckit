import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/shared/api'

vi.stubGlobal('React', React)
vi.stubGlobal('window', { geckit: { platform: 'darwin', cartesia: {}, vad: {} } })
vi.stubGlobal('document', { documentElement: { classList: { contains: () => false } } })
afterAll(() => vi.unstubAllGlobals())

it('keeps Cartesia in Voice mode and out of Correct and dictation', async () => {
  const { SettingsDialog } = await import('../src/renderer/src/ui/SettingsDialog')
  const show = (first: 'voice' | 'correct') => renderToStaticMarkup(
    <SettingsDialog first={first} settings={DEFAULT_SETTINGS} change={() => {}} onClose={() => {}} onShortcuts={() => {}} />
  )
  const voice = show('voice')
  expect(voice).toContain('aria-current="page">Voice mode</button>')
  expect(voice).toContain('cartesia-heading')
  expect(voice).toContain('Speech detection')
  expect(show('correct')).not.toContain('Speech detection')
  expect(show('correct')).not.toContain('cartesia-heading')
})
