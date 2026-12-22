import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'

import type { KnownPerson } from '../src/shared/people'

const state = vi.hoisted(() => ({ people: [] as readonly KnownPerson[], directory: '' }))
vi.mock('../src/main/store', () => ({ getSettings: () => state, setSettings: (change: { people: readonly KnownPerson[] }) => { state.people = change.people } }))
vi.mock('../src/core/platform', () => ({ dataDirectory: () => state.directory }))
import { metPerson, peoplePhotos, removePerson } from '../src/core/people'

state.directory = mkdtempSync(join(tmpdir(), 'geckit-people-'))
afterAll(() => { rmSync(state.directory, { recursive: true, force: true }) })

const dana = { name: 'Dana', email: 'dana@example.com' }
const sam = { name: 'Sam', email: 'sam@example.com' }

it('keeps signed-in people with their pictures, the latest first, until removed', () => {
  metPerson(dana, 'one')
  metPerson(sam)
  // A device nobody is signed in on is not a person.
  metPerson({ name: 'iPhone 3F2A9C', email: '' })
  expect(state.people.map((one) => one.email)).toEqual([sam.email, dana.email])
  const before = state.people
  metPerson(sam)
  expect(state.people).toBe(before)
  metPerson(dana, 'two')
  expect(state.people[0]?.email).toBe(dana.email)
  expect(peoplePhotos()).toEqual({ [dana.email]: 'two' })
  removePerson(dana.email)
  expect(state.people.map((one) => one.email)).toEqual([sam.email])
  expect(peoplePhotos()).toEqual({})
})
