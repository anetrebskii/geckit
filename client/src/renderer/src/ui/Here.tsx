import { useState } from 'react'

import type { ChatSession } from '../../../shared/api'
import type { Here, Other } from '../../../shared/here'
import { keptPlace, placeName } from '../chat/places'
import type { Place } from '../chat/places'
import { useHereAt, useOthers } from '../here'
import { PersonFace } from './Account'
import { Menu } from './Menu'

const MOST = 3

type Listed = Pick<ChatSession, 'id' | 'number' | 'title'>

const theirs = ({ color }: Pick<Other, 'color'>): React.CSSProperties => ({ '--who': `var(--project-${String(color)})` }) as React.CSSProperties

/** "in T-140 Fix login"; a task this window does not list is not named. */
export function whereSaid({ at, away }: Pick<Here, 'at' | 'away'>, tasks: readonly Listed[]): string {
  if (away) return 'away'
  if ('page' in at) return keptPlace(at.page) === at.page ? `in ${placeName(at.page)}` : 'here'
  const task = tasks.find((one) => one.id === at.task)
  return task === undefined ? 'in a task' : `in ${task.number === undefined ? '' : `T-${String(task.number)} `}${task.title}`
}
const named = ({ person }: Pick<Here, 'person'>): string => (person.email === '' ? `${person.name}, not signed in` : person.name)

function Faces({ people, says }: { readonly people: readonly Other[]; readonly says: (one: Here) => string }): React.JSX.Element {
  const more = people.slice(MOST)
  return (
    <span className="here-faces">
      {people.slice(0, MOST).map((one) => <span key={one.id} className={`here${one.away ? ' away' : ''}`} style={theirs(one)} role="img" aria-label={says(one)} title={says(one)}><PersonFace person={one.person} /></span>)}
      {more.length === 0 ? null : <span className="here more" role="img" aria-label={more.map(says).join(', ')} title={more.map(says).join('\n')}>+{more.length}</span>}
    </span>
  )
}

const hasOpen = (one: Here): string => `${one.person.name} has this task open`

/** On a card: the others who have it open, on its top edge, and its outline in the colour of who came last. */
export function HereMark({ task }: { readonly task: string }): React.JSX.Element | null {
  const people = useHereAt({ task })
  const [last] = people
  return last === undefined ? null : <span className="here-mark" style={theirs(last)}><Faces people={people} says={hasOpen} /></span>
}

/** Beside an open task's title: the others who have it open. */
export function HereInTask({ task }: { readonly task: string }): React.JSX.Element | null {
  const people = useHereAt({ task })
  return people.length === 0 ? null : <Faces people={people} says={hasOpen} />
}

/** On an item of the menu: the others on that page. */
export function HereOnPage({ page }: { readonly page: Place }): React.JSX.Element | null {
  const people = useHereAt({ page })
  return people.length === 0 ? null : <Faces people={people} says={(one) => `${named(one)}, in ${placeName(page)}`} />
}

/** Everyone else who has this computer's GeckIt open; pressed, who they are and where, each a way there. */
export function HereNow({ tasks, onTask, onPage }: { readonly tasks: readonly Listed[]; readonly onTask: (id: string) => void; readonly onPage: (page: Place) => void }): React.JSX.Element | null {
  const people = useOthers()
  const [from, setFrom] = useState<DOMRect>()
  if (people.length === 0) return null
  const row = (one: Here): string => {
    const where = whereSaid(one, tasks)
    return [one.person.email === '' ? 'Not signed in' : one.person.email, ...(one.person.email === '' ? [] : [one.device]), where.charAt(0).toUpperCase() + where.slice(1)].join(' · ')
  }
  const leads = ({ at, away }: Here): boolean => !away && ('task' in at ? tasks.some((one) => one.id === at.task) : keptPlace(at.page) === at.page)
  return (
    <>
      <button type="button" className="here-now no-drag" aria-haspopup="menu" aria-expanded={from !== undefined} onClick={(event) => setFrom(event.currentTarget.getBoundingClientRect())}>
        <Faces people={people} says={(one) => `${named(one)}, ${whereSaid(one, tasks)}`} />
      </button>
      {from === undefined ? null : (
        <Menu
          anchor={from}
          autoFocus
          title="Here now"
          explained
          choices={people.map((one) => ({ value: one.id, label: <span className="person-choice"><span className={`here${one.away ? ' away' : ''}`} style={theirs(one)}><PersonFace person={one.person} /></span><span>{one.person.name}</span></span>, says: row(one), disabled: !leads(one) }))}
          onPick={(id) => {
            setFrom(undefined)
            const at = people.find((one) => one.id === id)?.at
            if (at === undefined) return
            if ('task' in at) onTask(at.task)
            else onPage(keptPlace(at.page))
          }}
          onClose={() => setFrom(undefined)}
        />
      )}
    </>
  )
}
