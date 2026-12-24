import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { KnownPerson } from '../src/shared/people'

const state = vi.hoisted(() => ({ people: [] as readonly KnownPerson[], directory: '' }))
vi.mock('../src/main/store', () => ({ getSettings: () => state, setSettings: (change: { people: readonly KnownPerson[] }) => { state.people = change.people } }))
vi.mock('../src/core/platform', () => ({ dataDirectory: () => state.directory }))
import { convertedNote, copyPeople, identities, identityMap } from '../src/core/identities'
import { knownPerson, metPerson, removePerson } from '../src/core/people'
import type { SessionNote } from '../src/main/sessions'
import { personOf, samePerson, userIdOf } from '../src/shared/account'
import { formatStatusMove, namesOnly } from '../src/shared/status-history'

beforeEach(() => { state.directory = mkdtempSync(join(tmpdir(), 'geckit-people-')); state.people = [] })
afterEach(() => { rmSync(state.directory, { recursive: true, force: true }) })

const dana = { name: 'Dana', email: 'dana@example.com' }
const sam = { name: 'Sam', email: 'sam@example.com' }
const phone = '3f2a9c11-0000-4000-8000-000000000000'
const written = (name: string): string => readFileSync(join(state.directory, name), 'utf8')

it('keeps signed-in people with their pictures, the latest first, until removed', () => {
  metPerson(dana, 'one')
  const user = metPerson(sam)
  // A device nobody is signed in on is not a person.
  expect(metPerson({ name: 'iPhone 3F2A9C', email: '' })).toBeUndefined()
  expect(state.people.map((one) => one.email)).toEqual(expect.arrayContaining([sam.email, dana.email]))
  const before = state.people
  expect(metPerson(sam)).toBe(user)
  expect(state.people).toBe(before)
  metPerson(dana, 'two')
  expect(identities().photos()).toEqual({ [dana.email]: 'two' })
  // Taken off by email, as a client from before IDs says it: the picture goes, the name stays on what they did.
  const id = identities().find(dana)
  removePerson(dana.email)
  expect(state.people.map((one) => one.email)).toEqual([sam.email])
  expect(knownPerson(id ?? '')).toBeUndefined()
  expect(identities().photos()).toEqual({})
  expect(identities().named({ client: 'x', user: id ?? '' })).toEqual({ ...dana, id })
  // Back, they are the same person, on the list again.
  expect(metPerson(dana)).toBe(id)
  expect(knownPerson(dana.email)?.id).toBe(id)
  removePerson(user ?? '')
  expect(state.people.map((one) => one.email)).toEqual([dana.email])
})

it('takes someone known by email, and an account made again, for the same person', () => {
  const people = identityMap()
  const { user: early } = people.met(dana)
  expect(people.met({ ...dana, id: 'first' }).user).toBe('first')
  expect(people.met({ ...dana, id: 'second' }).user).toBe('second')
  expect(people.known().map((one) => one.id)).toEqual(['second'])
  for (const id of [early, 'first', 'second']) expect(people.person(id)?.id).toBe('second')
  // A device that has not heard of the new account yet does not split them again.
  expect(people.met({ ...dana, id: 'first' })).toEqual({ user: 'second', changed: false })
  expect(people.reads([{ by: { user: early }, at: 3 }, { by: { client: 'a', user: 'first' }, at: 7 }, { by: { user: 'second' }, at: 5 }, { by: { client: 'a' }, at: 9 }])).toEqual(new Map([['second', 7]]))
  people.met({ name: 'Dana Whitfield', email: 'whitfield@example.com', id: 'second' })
  expect(people.person(early)).toEqual({ name: 'Dana Whitfield', email: 'whitfield@example.com', id: 'second' })
  expect(people.known()).toHaveLength(1)
})

it('takes from another device only what can be an account ID', () => {
  for (const wrong of [1, '', 'a b', 'local:1', '__proto__', 'constructor', 'x'.repeat(129), '../a']) expect(userIdOf(wrong)).toBeUndefined()
  expect(personOf({ ...dana, id: 'constructor' })).toEqual(dana)
  expect(personOf({ ...dana, id: 'tRcfmLH7o2XrNELi' })).toEqual({ ...dana, id: 'tRcfmLH7o2XrNELi' })
  expect(samePerson({ ...dana, id: 'a' }, { name: 'D', email: 'new@example.com', id: 'a' })).toBe(true)
  expect(samePerson(dana, sam)).toBe(false)
})

it('keeps one client ID for the computer, and gives a copied folder its own', () => {
  const id = identities().computer('Studio')
  expect(identities().computer('Studio')).toBe(id)
  expect(identities().computer('Studio', 'from-the-account')).toBe('from-the-account')
  expect(identities().computer('Studio')).toBe('from-the-account')
  expect(identities().named({ client: 'from-the-account' })).toBeUndefined()
  const other = mkdtempSync(join(tmpdir(), 'geckit-people-copy-'))
  try {
    copyPeople(state.directory, other)
    expect(identities(other).named({ client: id })).toBeUndefined()
    expect(identities(other).computer('Studio')).not.toBe('from-the-account')
  } finally { rmSync(other, { recursive: true, force: true }) }
})

it('moves the people of older builds over once, with a copy beside them', () => {
  writeFileSync(join(state.directory, 'settings.json'), JSON.stringify({ version: 1 }))
  writeFileSync(join(state.directory, 'local-state.json'), JSON.stringify({ favorites: ['a'], people: [{ ...dana, seen: 5 }] }))
  writeFileSync(join(state.directory, 'people-photos.json'), JSON.stringify({ [dana.email]: 'one' }))
  const people = identities()
  // Read, as the command line does, nothing is written.
  expect(people.known()).toMatchObject([{ ...dana, seen: 5 }])
  expect(readdirSync(state.directory).sort()).toEqual(['local-state.json', 'people-photos.json', 'settings.json'])
  people.client(phone, 'iPhone')
  expect(JSON.parse(written('local-state.json'))).toEqual({ favorites: ['a'] })
  expect(existsSync(join(state.directory, 'people-photos.json'))).toBe(false)
  expect(Object.values((JSON.parse(written('people.json')) as { users: object }).users)).toEqual([{ ...dana, seen: 5, photo: 'one' }])
  const [backup = ''] = readdirSync(join(state.directory, 'backups'))
  expect(written(join('backups', backup, 'local-state.json'))).toContain(dana.email)
  expect(written(join('backups', backup, 'people-photos.json'))).toContain('one')
  people.client(phone, 'iPhone', 'someone')
  expect(readdirSync(join(state.directory, 'backups'))).toEqual([backup])
})

it('keeps every account a device has had, each once, and names what was done signed out by the device', () => {
  let kept: Parameters<typeof identityMap>[0]
  const people = identityMap(undefined, (next) => { kept = next })
  const { user: early } = people.met(dana)
  people.client(phone, 'iPhone', early)
  const { user: other } = people.met(sam)
  people.client(phone, 'iPhone', other)
  // Signed out, and then the first one again, whose account ID is known by now.
  people.client(phone, 'iPhone')
  people.met({ ...dana, id: 'danaUid' })
  people.client(phone, 'iPhone', 'danaUid')
  expect(kept?.clients[phone]).toEqual({ name: 'iPhone', users: ['danaUid', other] })
  expect(people.named({ client: phone, user: other })).toMatchObject(sam)
  expect(people.named({ client: phone })).toEqual({ name: 'iPhone 3F2A9C', email: '' })
})

it('converts an older note, keeping every name it showed', () => {
  const people = identityMap()
  people.client(phone, 'iPhone')
  const { user } = people.met(dana)
  const guest = { name: 'iPhone 3F2A9C', email: '' }
  const gone = { name: 'Android phone ABCDEF', email: '' }
  const message = { root: '/p', mode: 'auto', text: 'Go' }
  const old = {
    title: 'Kept', by: dana, assignee: sam, said: [{ by: guest, at: 1, start: 'Go' }, { by: gone, at: 2, start: 'On' }],
    moves: [{ status: 'progress', at: 1, attribution: { executor: 'user', origin: 'phone', person: guest } }, { status: 'done', at: 2, attribution: { executor: 'system', origin: 'unknown' } }],
    readBy: { [dana.email]: 4, 'kim@example.com': 5 },
    queued: [{ id: 'q', message: { ...message, by: dana } }],
    heldOperation: { kind: 'message', go: true, message: { ...message, by: sam } },
  } as unknown as SessionNote
  const note = convertedNote(old, people)
  // An older record never said which device a signed-in person used, so it has none.
  expect(note.by).toEqual({ user })
  expect(note.said?.[0]?.by).toEqual({ client: phone })
  expect(note.moves?.[1]).toEqual({ status: 'done', at: 2, attribution: { executor: 'system', origin: 'unknown' } })
  expect(JSON.stringify(note)).not.toMatch(/@example\.com|"Dana"|"Sam"/)
  expect(note.title).toBe('Kept')
  expect(note).not.toHaveProperty('readBy')
  expect(people.named(note.by)).toMatchObject(dana)
  expect(people.person(note.assignee)).toMatchObject(sam)
  expect(note.said?.map((one) => people.named(one.by))).toEqual([guest, gone])
  expect(people.moves(note.moves ?? [])[0]?.attribution).toEqual({ executor: 'user', origin: 'phone', person: guest })
  expect(people.named(note.queued?.[0]?.message.by)).toMatchObject(dana)
  expect([...people.reads(note.reads)].map(([id, at]) => [people.person(id)?.email, at])).toEqual([[dana.email, 4], ['kim@example.com', 5]])
  // People only old records name cannot be assigned, as before.
  expect(people.known().map((one) => one.email)).toEqual([dana.email])
  expect(convertedNote(note, people)).toBe(note)
})

it('gives an assistant names, never an email or an ID', () => {
  const move = { status: 'done', at: 0, attribution: { executor: 'user', origin: 'phone', person: { ...dana, id: 'danaUid' } } } as const
  const said = JSON.stringify({ by: { ...dana, id: 'danaUid' }, assignee: { ...sam, id: 'samUid' }, moves: [move], queued: { by: { client: phone } }, readBy: { [dana.email]: 1 } }, namesOnly)
  expect(JSON.parse(said)).toEqual({ by: { name: 'Dana' }, assignee: { name: 'Sam' }, moves: [{ ...move, attribution: { ...move.attribution, person: { name: 'Dana' } } }], queued: {} })
  expect(formatStatusMove(move)).toContain('Dana')
})
