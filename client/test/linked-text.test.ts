import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
vi.stubGlobal('window', {})
const { Linked } = await import('../src/renderer/src/chat/ContextMenus')

const drawn = (text: string): string => renderToStaticMarkup(createElement(Linked, { text }))

describe('Linked', () => {
  it('links web addresses and leaves the sentence around them as text', () => {
    expect(drawn('See https://linear.app/x/1, then (https://a.io/b).')).toBe(
      'See <a href="https://linear.app/x/1" title="https://linear.app/x/1">https://linear.app/x/1</a>, then (<a href="https://a.io/b" title="https://a.io/b">https://a.io/b</a>).',
    )
  })

  it('leaves text without an address alone', () => {
    expect(drawn('no links <b>here</b>')).toBe('no links &lt;b&gt;here&lt;/b&gt;')
  })
})
