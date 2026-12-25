import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { appendRating, joined, ratingsCommand, readRatings } from '../src/core/ratings'
import type { holdClaude } from '../src/main/sessions/claude'
import type { Driver } from '../src/main/sessions/heard'
import { memoryNotes, Sessions } from '../src/main/sessions'
import type { SessionItem, SessionItems } from '../src/shared/api'
import type { AnswerRecord, RatingRecord } from '../src/shared/ratings'

const ROOT = '/work/app'
const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

function build() {
  const hears = new Map<string, Parameters<typeof holdClaude>[1]>()
  const clock = { now: 1_000_000 }
  const answered: AnswerRecord[] = []
  const rated: RatingRecord[] = []
  const told: SessionItems[] = []
  const notes = memoryNotes()
  const claude: typeof holdClaude = (options, hear) => {
    hears.set(options.id, hear)
    const driver: Driver = { send: () => undefined, answer: () => undefined, permit: () => undefined, control: async () => ({}), stop: () => undefined, end: () => Promise.resolve() }
    return driver
  }
  const sessions = new Sessions({
    notes,
    changed: () => undefined,
    items: (items) => told.push(items),
    account: () => undefined,
    notify: () => undefined,
    claude,
    disk: { list: async () => [], read: async () => undefined, has: async () => false },
    claudeAccount: async () => ({ here: true, signedIn: true, plan: 'Max' }),
    claudeModels: async () => undefined,
    claudeProgram: async () => undefined,
    usage: async () => ({ windows: new Map() }),
    now: () => clock.now,
    answered: (record) => answered.push(record),
    rated: (record) => rated.push(record),
  })
  const hear = (id: string, items: SessionItem[], signals: Parameters<Parameters<typeof holdClaude>[1]>[0]['signals'] = []): void => hears.get(id)?.({ items, gone: [], signals })
  return { sessions, clock, answered, rated, told, notes, hear }
}

describe('answer records', () => {
  it('writes how a final answer was made once its turn ends: model, asker, tool calls, cards, cost and context', async () => {
    const built = build()
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'fix it', by: { client: 'phone', user: 'dana' } })
    built.hear(id, [], [{ kind: 'spend', cost: 0.5 }, { kind: 'model', model: 'claude-opus-5-5' }])
    built.clock.now += 4_000
    built.hear(id, [
      { kind: 'did', id: 'tool-1', what: 'Read', text: 'a.ts' } as SessionItem,
      { kind: 'theirs', id: 'progress', phase: 'commentary', text: 'Looking.' },
      { kind: 'theirs', id: 'answer-1', text: 'Fixed.' },
    ], [{ kind: 'spend', cost: 0.75, used: 1200, window: 200_000 }])
    built.hear(id, [], [{ kind: 'ended', how: 'done' }])
    expect(built.answered).toHaveLength(1)
    expect(built.answered[0]).toMatchObject({
      type: 'answer', session: id, answer: 'answer-1', root: ROOT, provider: 'claude', model: 'claude-opus-5-5', mode: 'manual', skills: [],
      asker: { client: 'phone', user: 'dana' }, turn: { ms: 4_000, tools: 1, cards: 0 }, context: { used: 1200, window: 200_000 },
    })
    expect(built.answered[0]?.cost?.amount).toBeCloseTo(0.75)
  })
})

describe('skills while a turn works', () => {
  it('shows each skill on the working row as it is used, then moves the list to the final answer', async () => {
    const built = build()
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'make a reel' })
    const row = async () => (await built.sessions.list([ROOT])).find((one) => one.id === id)
    built.hear(id, [{ kind: 'theirs', id: 'progress', text: 'Starting.' }], [{ kind: 'skill', use: { id: 'call-1', name: 'create-reels', version: '3' } }])
    expect((await row())?.skills).toEqual(['create-reels (v3)'])
    built.hear(id, [{ kind: 'theirs', id: 'answer', text: 'Done.' }], [{ kind: 'ended', how: 'done' }])
    expect((await row())?.skills).toBeUndefined()
    const shown = built.told.flatMap((one) => one.items).filter((item) => item.kind === 'theirs' && item.id === 'answer').at(-1)
    expect(shown?.kind === 'theirs' ? shown.text : undefined).toBe('Done.\n\nSkills used\n- create-reels (v3)')
  })
})

describe('rating an answer', () => {
  it('keeps one rating per account or device, knows the asker, and takes a rating back', async () => {
    const built = build()
    const id = await built.sessions.send({ root: ROOT, mode: 'manual', text: 'fix it', by: { client: 'phone', user: 'dana' } })
    built.hear(id, [{ kind: 'theirs', id: 'answer-1', text: 'Fixed.', at: built.clock.now + 10 }])
    built.hear(id, [], [{ kind: 'ended', how: 'done' }])
    built.clock.now += 1_000
    built.sessions.rate(id, 'answer-1', 'up', undefined, { client: 'phone', user: 'dana' })
    built.sessions.rate(id, 'answer-1', 'down', 'wrong', { client: 'laptop', user: 'dana' })
    built.sessions.rate(id, 'answer-1', 'up', 'wrong', { client: 'guest' })
    const ratings = built.notes.all()[id]?.ratings ?? []
    expect(ratings).toHaveLength(2)
    expect(ratings.find((one) => one.by.user === 'dana')).toMatchObject({ kind: 'down', reason: 'wrong', role: 'asker' })
    // A reason belongs only to a 👎.
    expect(ratings.find((one) => one.by.client === 'guest')).toEqual(expect.objectContaining({ kind: 'up', role: 'other' }))
    expect(ratings.find((one) => one.by.client === 'guest')?.reason).toBeUndefined()
    const shown = built.told.at(-1)?.items[0]
    expect(shown?.kind === 'theirs' ? shown.ratings?.map((one) => one.kind).sort() : undefined).toEqual(['down', 'up'])
    built.sessions.rate(id, 'answer-1', undefined, undefined, { client: 'guest' })
    expect(built.notes.all()[id]?.ratings).toHaveLength(1)
    expect(built.rated.map((one) => one.kind)).toEqual(['up', 'down', 'up', null])
  })
})

describe('the ratings log', () => {
  it('joins answers with the ratings that hold now and summarises them by model and skill', () => {
    const directory = mkdtempSync(join(tmpdir(), 'ratings-'))
    folders.push(directory)
    const now = Date.parse('2026-12-25T12:00:00Z')
    const made: AnswerRecord = { type: 'answer', v: 1, at: now - 1000, session: 's', answer: 'a', root: ROOT, provider: 'claude', model: 'opus', mode: 'auto', skills: [{ name: 'use-browser', version: '1', kind: 'skill' }] }
    appendRating(directory, made)
    appendRating(directory, { ...made, answer: 'b' })
    const rating = (kind: RatingRecord['kind'], user: string, reason?: RatingRecord['reason']): RatingRecord => ({ type: 'rating', v: 1, session: 's', answer: 'a', kind, by: { user }, role: 'other', at: now, ...(reason === undefined ? {} : { reason }) })
    appendRating(directory, rating('up', 'dana'))
    appendRating(directory, rating('down', 'dana', 'long'))
    appendRating(directory, rating('up', 'sam'))
    appendRating(directory, rating(null, 'sam'))
    expect(readRatings(directory)).toHaveLength(6)
    expect(joined(readRatings(directory)).map((one) => [one.answer, one.ratings.map((r) => r.kind)])).toEqual([['a', ['down']], ['b', []]])
    const said = ratingsCommand(directory, [], now).said
    expect(said).toContain('Answers since 2026-11-25: 2, rated 1 (up 0, down 1)')
    expect(said).toContain('claude opus  answers 2  up 0  down 1')
    expect(said).toContain('use-browser (v1)  answers 2  up 0  down 1')
    expect(said).toContain('Down reasons: long 1')
    const lines = ratingsCommand(directory, ['--json', '--rated'], now).said.split('\n').map((line) => JSON.parse(line) as { answer: string; model: string })
    expect(lines).toEqual([expect.objectContaining({ answer: 'a', model: 'opus' })])
    expect(ratingsCommand(directory, ['--since', 'soon'], now).code).toBe(2)
  })
})
