import { describe, expect, it } from 'vitest'

import { nearest, whereSaid, withComments } from '../src/renderer/src/chat/comments'

const retries = { id: 'a', quote: '> The sync script retries\n> three times', text: 'Make this configurable' }
const token = { id: 'b', quote: '> We store the token\n>\n> in settings.json', text: 'No.\nUse the vault' }

describe('withComments', () => {
  it('leaves a message with no comments as it was typed', () => {
    expect(withComments('  as typed\n', [])).toBe('  as typed\n')
  })

  it('sends one comment as a quote and the words under it', () => {
    expect(withComments('', [retries])).toBe('> The sync script retries\n> three times\n\nMake this configurable')
  })

  it('numbers several, each kept inside its own item', () => {
    expect(withComments('', [retries, token])).toBe(
      [
        'Address each of these comments:',
        '',
        '1. > The sync script retries',
        '   > three times',
        '',
        '   Make this configurable',
        '',
        '2. > We store the token',
        '   >',
        '   > in settings.json',
        '',
        '   No.',
        '   Use the vault',
      ].join('\n'),
    )
  })

  it('puts what was typed first, so a command stays one', () => {
    expect(withComments('/review ', [retries]).startsWith('/review\n\n> The sync')).toBe(true)
  })
})

describe('the author of a comment', () => {
  const dana = { name: 'Dana Whitfield', email: 'dana@example.com' }
  const sam = { name: 'Sam Lee', email: 'sam@example.com' }

  it('is left to the message when they send it themselves', () => {
    expect(withComments('', [{ ...retries, by: dana }], dana)).toBe(withComments('', [retries]))
  })

  it('is named when someone else, or nobody signed in, sends it', () => {
    expect(withComments('', [{ ...retries, by: dana }], sam)).toContain('\n\nDana Whitfield: Make this configurable')
    expect(withComments('', [{ ...retries, by: dana }])).toContain('Dana Whitfield: Make')
    expect(withComments('', [{ ...retries, by: dana }, { ...token, by: sam }], sam)).toMatch(/Dana Whitfield: Make[\s\S]*\n {3}No\./)
  })
})

describe('where the commented words are', () => {
  const place = { item: 'one', words: '14 days', from: 60, message: 'Here are the plans' }
  const pro = { id: 'c', quote: '> 14 days', text: 'Make it 30', place: { ...place, heading: 'Pricing', cell: 'row 2 (“Pro”), column 3 (“Trial”)' } }

  it('tells the same words in two cells apart', () => {
    const team = { ...pro, id: 'd', text: 'Keep', place: { ...pro.place, cell: 'row 3 (“Team”), column 3 (“Trial”)' } }
    const sent = withComments('', [pro, team])
    expect(sent).toContain('1. In the message that begins “Here are the plans”, under “Pricing”, row 2 (“Pro”), column 3 (“Trial”):\n\n   > 14 days\n\n   Make it 30')
    expect(sent).toContain('2. In the message that begins “Here are the plans”, under “Pricing”, row 3 (“Team”), column 3 (“Trial”):\n\n   > 14 days\n\n   Keep')
  })

  it('says whose message it is, and that a later one begins the same', () => {
    expect(whereSaid({ ...place, whose: 'user' })).toBe("In the user's message that begins “Here are the plans”")
    expect(whereSaid({ ...place, whose: 'assistant', later: 1 })).toBe('In your message that begins “Here are the plans”, not the later one that begins the same')
    expect(whereSaid({ ...place, whose: 'assistant', later: 2 })).toContain('not the 2 later ones that begin the same')
  })

  it('says the text around words in a paragraph', () => {
    expect(whereSaid({ ...place, around: '“A trial is [14 days] long”' })).toBe('In the message that begins “Here are the plans”, at “A trial is [14 days] long”')
  })

  it('sends a comment kept by an earlier build as it was', () => {
    expect(withComments('', [{ ...retries, place: { item: 'one', words: 'x', from: 0 } }])).toBe(withComments('', [retries]))
  })
})

describe('nearest', () => {
  const text = 'the first and the second and the third'

  it('finds the same words nearest to where they were', () => {
    expect(nearest(text, 'the', 0)).toBe(0)
    expect(nearest(text, 'the', 15)).toBe(14)
    expect(nearest(text, 'the', 38)).toBe(29)
  })

  it('finds nothing once the words are gone', () => {
    expect(nearest(text, 'fourth', 3)).toBeUndefined()
    expect(nearest(text, '', 3)).toBeUndefined()
  })
})
