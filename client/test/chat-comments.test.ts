import { describe, expect, it } from 'vitest'

import { authorNamed, authorOf, nearest, whereSaid, withAuthorIds, withComments } from '../src/renderer/src/chat/comments'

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

describe('an author kept by ID', () => {
  const dana = { name: 'Dana Whitfield', email: 'dana@example.com', id: 'danaUid' }
  const names = { me: { client: 'phone' }, users: { danaUid: dana }, clients: { phone: 'iPhone 3F2A9C' } }

  const own = { me: { client: 'own' }, users: {}, clients: {} }

  it('is this device, with whoever is signed in on it, and named when it is sent', () => {
    expect(authorOf(dana, names)).toEqual({ client: 'phone', user: 'danaUid' })
    expect(authorOf(undefined, names)).toEqual({ client: 'phone' })
    // Before the computer says the names: the device by an ID of its own, and never a name or an email.
    const sam = { name: 'Sam', email: 'sam@example.com' }
    expect(authorOf(dana, own)).toEqual({ client: 'own', user: 'danaUid' })
    expect(authorOf(sam, own)).toEqual({ client: 'own', user: '' })
    expect(authorOf({ name: 'iPhone 3F2A9C', email: '' }, own)).toEqual({ client: 'own' })
    const comment = { ...retries, by: { client: 'phone', user: 'danaUid' } }
    expect(withComments('', [comment], dana, names)).toBe(withComments('', [retries]))
    expect(withComments('', [comment], undefined, names)).toContain('Dana Whitfield: Make')
    // The computer itself without a sign-in has no name to give.
    expect(authorNamed({ client: 'studio' }, names)).toBeUndefined()
  })

  it('replaces the name on comments from before, where the ID is known', () => {
    const guest = { name: 'iPhone 3F2A9C', email: '' }
    const other = { name: 'Kim', email: 'kim@example.com' }
    const all = { one: [{ ...retries, by: { name: 'Dana', email: dana.email } }, { ...token, by: guest }], two: [{ ...retries, by: other }] }
    expect(withAuthorIds(all, own)['one']?.[0]?.by).toEqual({ name: 'Dana', email: dana.email })
    const now = withAuthorIds(all, names)
    expect(now['one']?.map((one) => one.by)).toEqual([{ client: 'phone', user: 'danaUid' }, { client: 'phone' }])
    expect(now['two']?.[0]?.by).toEqual(other)
    expect(withAuthorIds(now, names)).toBe(now)
    // Written before the names were read: signed in with the ID known and not, and not signed in.
    const early = withAuthorIds({ one: [{ ...retries, by: { client: 'own', user: 'danaUid' } }, { ...token, by: { client: 'own', user: '' } }, { ...token, by: { client: 'own' } }] }, names, dana)
    expect(early['one']?.map((one) => one.by)).toEqual([{ client: 'phone', user: 'danaUid' }, { client: 'phone', user: 'danaUid' }, { client: 'phone' }])
    // Still not known, or signed out since: said again as it was, and not over and over.
    const waiting = { one: [{ ...token, by: { client: 'own', user: '' } }] }
    expect(withAuthorIds(waiting, own, { name: 'Sam', email: 'sam@example.com' })).toBe(waiting)
    expect(withAuthorIds(waiting, names)['one']?.[0]?.by).toEqual({ client: 'phone', user: '' })
    expect(withAuthorIds({ one: [retries] }, names)['one']?.[0]?.by).toEqual({ client: 'phone' })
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
