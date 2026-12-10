import { describe, expect, it } from 'vitest'

import { quoteOf } from '../src/renderer/src/chat/quote'

describe('quoteOf', () => {
  it('quotes every line, blank lines as a bare >', () => {
    expect(quoteOf('First line\n\n\n\nSecond line\n')).toBe('> First line\n>\n> Second line')
  })

  it('keeps a fenced block inside the quote', () => {
    expect(quoteOf('```\nnpm run sync\n```')).toBe('> ```\n> npm run sync\n> ```')
  })

  it('cuts a long selection and says so', () => {
    const quote = quoteOf('a'.repeat(5000))
    expect(quote.endsWith('\n> ...')).toBe(true)
    expect(quote.length).toBeLessThan(4020)
  })
})
