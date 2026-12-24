import { randomUUID } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import type { ReadMark, SessionNote } from '../main/sessions'
import { guestOf } from '../shared/account'
import type { Actor, Person } from '../shared/account'
import type { StatusMove } from '../shared/api'
import type { KnownPerson, PeopleNames } from '../shared/people'
import { readPreferences, writeJson } from './configuration'
import { dataDirectory } from './platform'

interface User extends Pick<Person, 'name' | 'email'> {
  readonly photo?: string
  /** When they last connected; absent for someone known only from old records, who cannot be assigned. */
  readonly seen?: number
  /** Taken out in Settings: no longer offered, and still named on what they did. */
  readonly removed?: true
}
interface Client { readonly name: string; /** Every account signed in on it so far. A record says itself which one it was, so none is guessed from here. */ readonly users?: readonly string[]; /** This computer itself, which has no name to show while nobody is signed in at it. */ readonly computer?: true }
interface Kept {
  readonly version: 1
  /** This computer's own client ID. */
  readonly computer?: string
  readonly users: Readonly<Record<string, User>>
  /** IDs that turned out to be someone already known, and whose they are. */
  readonly aliases: Readonly<Record<string, string>>
  readonly clients: Readonly<Record<string, Client>>
}

export const PEOPLE_FILE = 'people.json'
const PHOTOS = 'people-photos.json'
const LOCAL = 'local-state.json'
const EMPTY: Kept = { version: 1, users: {}, aliases: {}, clients: {} }

// A link that keeps dropping does not keep writing the file.
const AGAIN = 60 * 60_000
const MOST = 100
// Neither can be said by a device (`userIdOf`): someone whose account ID is not known yet, and a device known only by the name on old records.
const UNKNOWN = 'local:'
const OLD = 'old:'

const read = <T>(path: string): T | undefined => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as T : undefined)

/** Who the IDs on records are: accounts and devices, with their names, emails and pictures. The one place they are kept. */
export function identityMap(kept: Kept = EMPTY, save: (kept: Kept) => void = () => undefined) {
  let computer = kept.computer
  const users = new Map(Object.entries(kept.users))
  const aliases = new Map(Object.entries(kept.aliases))
  const clients = new Map(Object.entries(kept.clients))
  let resolved = new WeakMap<readonly StatusMove[], readonly StatusMove[]>()
  const keep = (): void => {
    resolved = new WeakMap()
    save({ version: 1, ...(computer === undefined ? {} : { computer }), users: Object.fromEntries(users), aliases: Object.fromEntries(aliases), clients: Object.fromEntries(clients) })
  }
  const current = (id: string): string => aliases.get(id) ?? id
  const byEmail = (email: string): string | undefined => { for (const [id, one] of users) if (one.email === email) return id; return undefined }
  const person = (user: string | undefined): Person | undefined => {
    const id = user === undefined ? undefined : current(user)
    const one = id === undefined ? undefined : users.get(id)
    return id === undefined || one === undefined ? undefined : { name: one.name, email: one.email, id }
  }
  const clientName = (id: string, { name }: Client): string => (id.startsWith(OLD) ? name : guestOf({ id, name }).name)
  const named = (actor: Actor | undefined): Person | undefined => {
    const someone = person(actor?.user)
    if (someone !== undefined || actor?.client === undefined) return someone
    const one = clients.get(actor.client)
    return one === undefined || one.computer === true ? undefined : { name: clientName(actor.client, one), email: '' }
  }
  const find = ({ id, email }: Person): string | undefined => (id !== undefined && users.has(current(id)) ? current(id) : byEmail(email))

  return {
    person,
    named,
    /** Writes the names, which must be on disk before any record that has only their IDs. */
    save: keep,
    current,
    /** Which of the users this is, where they are known. */
    find,
    /** Someone signed in is connected now, with their picture as their device keeps it. Says their ID, and whether anything about them changed. */
    met: ({ id, name, email }: Person, photo?: string, now = Date.now()): { readonly user: string; readonly changed: boolean } => {
      const known = byEmail(email)
      const user = id === undefined ? known ?? `${UNKNOWN}${randomUUID()}` : current(id)
      // The same email under another ID is the same person: known by email until now, or their account was made again.
      const merged = known !== undefined && known !== user
      const was = users.get(user) ?? (merged ? users.get(known) : undefined)
      if (!merged && was !== undefined && was.name === name && was.email === email && was.photo === photo && was.removed === undefined && now - (was.seen ?? 0) < AGAIN) return { user, changed: false }
      if (merged) {
        users.delete(known)
        for (const [from, to] of aliases) if (to === known) aliases.set(from, user)
        aliases.set(known, user)
      }
      users.set(user, { name, email, seen: now, ...(photo === undefined ? {} : { photo }) })
      keep()
      return { user, changed: true }
    },
    /** Everyone a task can be assigned to, the latest to connect first. */
    known: (): readonly KnownPerson[] => [...users].flatMap(([id, { name, email, seen, removed }]) => (seen === undefined || removed === true ? [] : [{ id, name, email, seen }])).sort((one, other) => other.seen - one.seen).slice(0, MOST),
    /** Pictures by email, which is how every client asks for them. */
    photos: (): Readonly<Record<string, string>> => Object.fromEntries([...users.values()].flatMap(({ email, photo }) => (photo === undefined ? [] : [[email, photo]]))),
    /** Takes someone off the list and deletes their picture. The name stays for what they did, and the email so that they are the same person when they are back. */
    remove: (who: string): void => {
      const id = users.has(current(who)) ? current(who) : byEmail(who)
      const one = id === undefined ? undefined : users.get(id)
      if (id === undefined || one === undefined) return
      const { photo: _photo, ...rest } = one
      users.set(id, { ...rest, removed: true })
      keep()
    },
    /** A device, and who is signed in on it now, added to those who were before. */
    client: (id: string, name: string, user?: string): void => {
      const was = clients.get(id)
      const users = [...new Set([...(was?.users ?? []), ...(user === undefined ? [] : [user])].map(current))]
      if (was !== undefined && was.name === name && users.join() === (was.users ?? []).join()) return
      clients.set(id, { ...was, name, ...(users.length === 0 ? {} : { users }) })
      keep()
    },
    /** This computer's own client ID, which lasts whether or not anyone signs in: the one its account was given, where there is one. */
    computer: (name: string, given?: string): string => {
      const id = given ?? computer ?? randomUUID()
      if (computer === id && clients.get(id)?.name === name) return id
      computer = id
      clients.set(id, { ...clients.get(id), name, computer: true })
      keep()
      return id
    },
    /** Every name a record can need, an ID that became another's included. */
    names: (me: Actor | undefined): PeopleNames => ({
      ...(me === undefined ? {} : { me }),
      users: Object.fromEntries([...users.keys(), ...aliases.keys()].flatMap((id) => ((one) => (one === undefined ? [] : [[id, one]]))(person(id)))),
      clients: Object.fromEntries([...clients].flatMap(([id, one]) => (one.computer === true ? [] : [[id, clientName(id, one)]]))),
    }),
    /** A task's moves as they are told, with who made each. */
    moves: (moves: readonly StatusMove[]): readonly StatusMove[] => {
      const held = resolved.get(moves)
      if (held !== undefined) return held
      const told = moves.map((move): StatusMove => {
        if (move.attribution?.by === undefined) return move
        const { by, ...rest } = move.attribution
        const someone = named(by)
        return { ...move, attribution: { ...rest, ...(someone === undefined ? {} : { person: someone }) } }
      })
      resolved.set(moves, told)
      return told
    },
    /** When each account read an answer, by its ID as it is now; what a device read with nobody signed in is no account's. */
    reads: (marks: readonly ReadMark[] | undefined): Map<string, number> => {
      const all = new Map<string, number>()
      for (const { by: { user }, at } of marks ?? []) if (user !== undefined) all.set(current(user), Math.max(at, all.get(current(user)) ?? at))
      return all
    },
    /** The marks with this one in place of the same reader's last: one for each account, and one for each device nobody is signed in on. */
    marked: (marks: readonly ReadMark[] | undefined, mark: ReadMark): readonly ReadMark[] => {
      const reader = ({ client, user }: Actor): string => (user === undefined ? `client ${client ?? ''}` : `user ${current(user)}`)
      return [...(marks ?? []).filter((one) => reader(one.by) !== reader(mark.by)), mark]
    },
    /** Who a record from before IDs names. It never said which device a signed-in person used, so none is given; a device's own name ends in its code. */
    converted: ({ name, email }: Person): Actor => {
      if (email === '') {
        const id = [...clients].find(([client, one]) => clientName(client, one) === name)?.[0] ?? `${OLD}${name}`
        if (!clients.has(id)) { clients.set(id, { name }); keep() }
        return { client: id }
      }
      const known = byEmail(email)
      const user = known ?? `${UNKNOWN}${randomUUID()}`
      // Known until now only from who read an answer, which kept no name.
      if (known === undefined || (users.get(user)?.name === email && name !== email)) { users.set(user, { ...users.get(user), name, email }); keep() }
      return { user }
    },
  }
}
export type Identities = ReturnType<typeof identityMap>

/** People as builds before 2026-12-24 kept them, in the settings and by email. */
function before(directory: string): Kept {
  const people = readPreferences(directory, false)?.people ?? []
  const photos = read<Readonly<Record<string, string>>>(join(directory, PHOTOS)) ?? {}
  return { ...EMPTY, users: Object.fromEntries(people.map(({ name, email, seen }) => [`${UNKNOWN}${randomUUID()}`, { name, email, seen, ...(photos[email] === undefined ? {} : { photo: photos[email] }) }])) }
}

const copied = new Set<string>()
/** A copy of everything the conversion changes, once each start that converts anything, since an older build cannot read what comes after. */
export function backUpPeople(directory: string): void {
  if (copied.has(directory)) return
  const backup = join(directory, 'backups', `people-${new Date().toISOString().replace(/[:.]/g, '-')}`)
  mkdirSync(backup, { recursive: true, mode: 0o700 })
  for (const name of ['sessions.json', 'settings.json', LOCAL, PHOTOS]) if (existsSync(join(directory, name))) {
    copyFileSync(join(directory, name), join(backup, name))
    chmodSync(join(backup, name), 0o600)
  }
  copied.add(directory)
}

const opened = new Map<string, Identities>()
/** The people and devices of a data folder. Those kept the old way are read here and moved over at the first change, which only the service makes. */
export function identities(directory = dataDirectory()): Identities {
  const held = opened.get(directory)
  if (held !== undefined) return held
  const path = join(directory, PEOPLE_FILE)
  let kept: Kept | undefined
  try { kept = read<Kept>(path) } catch {
    console.warn(`${PEOPLE_FILE} could not be read. It was set aside, and names return as people connect.`)
    renameSync(path, `${path}.unreadable`)
  }
  let old = kept === undefined && (existsSync(join(directory, PHOTOS)) || readPreferences(directory, false)?.people !== undefined)
  const made = identityMap(kept ?? (old ? before(directory) : EMPTY), (next) => {
    if (old) backUpPeople(directory)
    writeJson(path, next)
    if (!old) return
    old = false
    rmSync(join(directory, PHOTOS), { force: true })
    const { people: _people, ...local } = read<{ readonly people?: unknown }>(join(directory, LOCAL)) ?? {}
    if (_people !== undefined) writeJson(join(directory, LOCAL), local)
  })
  opened.set(directory, made)
  return made
}

/** The names a copy of the notes needs, for a second data folder. It gets a client ID of its own, since it is another client. */
export function copyPeople(from: string, to: string): void {
  const kept = read<Kept>(join(from, PEOPLE_FILE))
  if (kept === undefined) return
  const { computer: _computer, ...names } = kept
  writeJson(join(to, PEOPLE_FILE), names)
}

type Before<Kept> = Kept | Person
const isPerson = (by: Before<Actor> | string): by is Person => typeof by === 'object' && 'name' in by

/** A note with IDs where builds before 2026-12-24 kept names and emails; the same note where there is nothing to convert. */
export function convertedNote(kept: SessionNote & { readonly readBy?: Readonly<Record<string, number>> }, people: Identities): SessionNote {
  // Who read an answer was kept by email.
  const { readBy, ...note } = kept
  let changed = readBy !== undefined
  const actor = (by: Before<Actor>): Actor => { if (!isPerson(by)) return by; changed = true; return people.converted(by) }
  const message = <Held extends { readonly by?: Actor }>(held: Held): Held => (held.by === undefined ? held : { ...held, by: actor(held.by) })
  const assignee = note.assignee as Before<string> | undefined
  const next: SessionNote = {
    ...note,
    ...(note.by === undefined ? {} : { by: actor(note.by) }),
    ...(note.said === undefined ? {} : { said: note.said.map(message) }),
    ...(assignee === undefined || !isPerson(assignee) ? {} : { assignee: actor(assignee).user }),
    ...(note.moves === undefined ? {} : { moves: note.moves.map((move) => {
      if (move.attribution?.person === undefined) return move
      const { person, ...rest } = move.attribution
      return { ...move, attribution: { ...rest, by: actor(person as Before<Actor>) } }
    }) }),
    ...(readBy === undefined ? {} : { reads: Object.entries(readBy).map(([email, at]) => ({ by: people.converted({ name: email, email }), at })) }),
    ...(note.queued === undefined ? {} : { queued: note.queued.map((one) => ({ ...one, message: message(one.message) })) }),
    ...(note.heldOperation?.kind !== 'message' ? {} : { heldOperation: { ...note.heldOperation, message: message(note.heldOperation.message) } }),
  }
  return changed ? next : kept
}
