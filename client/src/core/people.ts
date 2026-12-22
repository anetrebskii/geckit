import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { getSettings, setSettings } from '../main/store'
import type { Person } from '../shared/account'
import { withPerson } from '../shared/people'
import { writeJson } from './configuration'
import { dataDirectory } from './platform'

type Photos = Readonly<Record<Person['email'], string>>

// Apart from the settings, which go to every client at each change.
const file = (): string => join(dataDirectory(), 'people-photos.json')
export function peoplePhotos(): Photos {
  if (!existsSync(file())) return {}
  try { return JSON.parse(readFileSync(file(), 'utf8')) as Photos } catch { return {} }
}
const keepPhoto = (email: Person['email'], photo: string | undefined): void => {
  const { [email]: _was, ...others } = peoplePhotos()
  writeJson(file(), photo === undefined ? others : { ...others, [email]: photo })
}

/** Someone signed in is connected now, with their picture as their device keeps it. */
export function metPerson(person: Person | undefined, photo?: string): void {
  if (person === undefined) return
  const { people } = getSettings()
  const changed = peoplePhotos()[person.email] !== photo
  if (changed) keepPhoto(person.email, photo)
  // A new picture counts as meeting them again, which is how the clients hear of it.
  const next = withPerson(changed ? people.filter((one) => one.email !== person.email) : people, person, Date.now())
  if (next !== people) setSettings({ people: next })
}

export function removePerson(email: Person['email']): void {
  keepPhoto(email, undefined)
  setSettings({ people: getSettings().people.filter((one) => one.email !== email) })
}
