import type { Actor, Person } from './account'

/** Someone signed in who has connected to this computer, whom a task can be assigned to until they are taken out in Settings. */
export interface KnownPerson extends Person { readonly seen: number }

/** Every name a record can need, by account and by device, and who the client asking is taken for. */
export interface PeopleNames {
  readonly me?: Actor
  readonly users: Readonly<Record<string, Person>>
  readonly clients: Readonly<Record<string, string>>
}
