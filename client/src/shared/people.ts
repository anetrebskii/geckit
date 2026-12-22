import type { Person } from './account'

/** Someone signed in who has connected to this computer, whom a task can be assigned to until they are taken out in Settings. */
export interface KnownPerson extends Person { readonly seen: number }

// A link that keeps dropping does not keep writing the settings.
const AGAIN = 60 * 60_000
const MOST = 100

/** The people with this one first; the same list where nothing changed. A device nobody is signed in on is not a person. */
export function withPerson(people: readonly KnownPerson[], { name, email }: Person, now: number): readonly KnownPerson[] {
  const was = people.find((one) => one.email === email)
  if (email === '' || (was !== undefined && was.name === name && now - was.seen < AGAIN)) return people
  return [{ name, email, seen: now }, ...people.filter((one) => one !== was)].slice(0, MOST)
}
