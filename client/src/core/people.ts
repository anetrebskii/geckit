import { getSettings, setSettings } from '../main/store'
import type { Person } from '../shared/account'
import { identities } from './identities'
import type { Identities } from './identities'

/** Someone signed in is connected now, with their picture as their device keeps it. Says their ID here; a device nobody is signed in on is not a person. */
export function metPerson(person: Person | undefined, photo?: string, people: Identities = identities()): string | undefined {
  if (person === undefined || person.email === '') return undefined
  const { user, changed } = people.met(person, photo)
  if (changed) setSettings({ people: people.known() })
  return user
}

/** By their ID, or by email as clients from before IDs say it. */
export function removePerson(who: string): void {
  const people = identities()
  people.remove(who)
  setSettings({ people: people.known() })
}

export const knownPerson = (who: string): Person | undefined => {
  const people = identities()
  return getSettings().people.find((one) => one.id === people.current(who) || one.email === who)
}
