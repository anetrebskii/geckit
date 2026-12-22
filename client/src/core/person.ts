import { AsyncLocalStorage } from 'node:async_hooks'

import type { Person } from '../shared/account'

const acting = new AsyncLocalStorage<Person>()

/** Who asked for what runs now, where they are signed in on the device it came from. */
export const personNow = (): Person | undefined => acting.getStore()
export const asPerson = <Result>(person: Person | undefined, run: () => Result): Result => (person === undefined ? run() : acting.run(person, run))
