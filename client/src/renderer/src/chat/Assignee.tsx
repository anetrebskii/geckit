import { useState } from 'react'

import type { ChatSession } from '../../../shared/api'
import { samePerson } from '../../../shared/account'
import type { Person } from '../../../shared/account'
import type { KnownPerson } from '../../../shared/people'
import { useAccount } from '../own-account'
import { PersonFace } from '../ui/Account'
import { Picker } from '../ui/Menu'
import type { Choice } from '../ui/Menu'

export const NO_PEOPLE = 'People appear here once they sign in to GeckIt and connect to this computer.'

/** How the computer is told who: a computer from before IDs gives none. */
export const personKey = (person: Person | undefined): string => person?.id ?? person?.email ?? ''

export const personChoices = (people: readonly KnownPerson[], me: Person | undefined): readonly Choice[] => [
  ...people.map((one) => ({ value: personKey(one), label: <span className="person-choice"><PersonFace person={one} /><span>{samePerson(one, me) ? `${one.name} (you)` : one.name}</span></span>, says: one.email })),
  { value: '', label: 'No one', divided: people.length > 0 },
]

/** Who a task is for, on its card: their picture, named to a pointer and a screen reader. */
export function AssigneeTag({ person }: { readonly person: Person | undefined }): React.JSX.Element | null {
  if (person === undefined) return null
  const said = `Assigned to ${person.name} (${person.email})`
  return <span className="task-assignee" role="img" aria-label={said} title={said}><PersonFace person={person} /></span>
}

/** Who a task is for, in its details, and choosing someone else among the people of this computer. */
export function AssigneePicker({ session, people, className }: { readonly session: Pick<ChatSession, 'id' | 'assignee'>; readonly people: readonly KnownPerson[]; readonly className: string }): React.JSX.Element {
  const { person: me } = useAccount()
  const [error, setError] = useState(false)
  const person = session.assignee
  return <>
    <Picker
      label={<>{person === undefined ? <span className="account-face none" /> : <PersonFace person={person} />}<span>{person?.name ?? 'No assignee'}</span></>}
      title="Assignee"
      tip={person === undefined ? 'Choose who this task is for' : `Assigned to ${person.name} (${person.email})`}
      chosen={personKey(person)}
      choices={personChoices(people, me)}
      explained
      {...(people.length === 0 ? { note: NO_PEOPLE } : {})}
      className={`${className} assignee-pick${person === undefined ? ' unset' : ''}`}
      onPick={(who) => { setError(false); void window.geckit.chat.assignPerson([session.id], who === '' ? null : who).catch(() => setError(true)) }}
    />
    {error ? <span className="employee-alert" role="alert">Could not change assignee. Try again.</span> : null}
  </>
}
