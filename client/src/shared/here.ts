import { samePerson } from './account'
import type { Person } from './account'
import { PROJECT_COLORS, projectColor } from './project-color'

/** Where someone is in GeckIt: a task they have open, or a page of the sidebar by its id. */
export type HerePlace = { readonly task: string } | { readonly page: string }

/** What a window says of the person at it. */
export interface HereSaid { readonly at: HerePlace; readonly away: boolean }

/** One window of someone who has this computer's GeckIt open; `since` is when they came to where they are. */
export interface Here extends HereSaid { readonly id: string; readonly person: Person; readonly device: string; readonly since: number }

/** Which of the list the window asking is, and the list as it stands. */
export interface HereAnswer { readonly id: string; readonly here: readonly Here[] }

const short = (said: unknown): said is string => typeof said === 'string' && said !== '' && said.length <= 200

/** Said by another device, or undefined for anything else. */
export function hereSaid(said: unknown): HereSaid | undefined {
  const { at, away } = (said ?? {}) as { at?: unknown; away?: unknown }
  const { task, page } = (at ?? {}) as { task?: unknown; page?: unknown }
  if (typeof away !== 'boolean') return undefined
  return short(task) ? { at: { task }, away } : short(page) ? { at: { page }, away } : undefined
}

/** Someone else as a window draws them, ringed in a `--project-N` colour. */
export interface Other extends Here { readonly color: number }

/** A colour for each person of the list, their own unless someone before them has it, so two people here differ; the same list gives the same in every window. */
function colorsOf(all: readonly Here[]): (person: Person) => number {
  const taken: { readonly person: Person; readonly color: number }[] = []
  for (const { person } of all) {
    if (taken.some((one) => samePerson(one.person, person))) continue
    const own = projectColor(person.email || person.name, { projectColors: {} })
    const free = PROJECT_COLORS.map((_name, by) => (own + by) % PROJECT_COLORS.length).find((color) => !taken.some((one) => one.color === color))
    taken.push({ person, color: free ?? own })
  }
  return (person) => taken.find((one) => samePerson(one.person, person))?.color ?? 0
}

/** The others, as the window `mine` sees them: one face each, at the device used last, and whoever moved last first. The person's own other devices are left out. */
export function othersHere(all: readonly Here[], mine: string | undefined): readonly Other[] {
  const me = all.find((one) => one.id === mine)
  if (me === undefined) return []
  const color = colorsOf(all)
  return [...all]
    .sort((one, other) => Number(one.away) - Number(other.away) || other.since - one.since)
    .filter((one, index, sorted) => !samePerson(one.person, me.person) && sorted.findIndex((first) => samePerson(first.person, one.person)) === index)
    .map((one) => ({ ...one, color: color(one.person) }))
}
