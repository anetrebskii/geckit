import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { DRAG_PARTS } from '../src/shared/drag-parts'

it('knows every part the styles make a handle for moving the window, so a remote workspace in its frame moves it too', () => {
  const css = ['styles.css', 'chat/places.css'].map((name) => readFileSync(new URL(`../src/renderer/src/${name}`, import.meta.url), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
  const parts = [...css.matchAll(/([^{}]+)\{[^{}]*-webkit-app-region:[^{}]*\}/g)]
    .flatMap(([, selector]) => (selector ?? '').split(/,(?![^(]*\))/))
    .map((one) => one.trim())
    // The dictation capsule is a window of its own.
    .filter((one) => !one.startsWith('.capsule'))
  expect(parts.length).toBeGreaterThan(15)
  const known = DRAG_PARTS.filter((one) => /^\.[\w-]+$/.test(one))
  expect(parts.filter((one) => !known.some((part) => new RegExp(`\\${part}(?![\\w-])`).test(one)))).toEqual([])
})
