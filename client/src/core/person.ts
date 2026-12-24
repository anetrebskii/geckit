import { AsyncLocalStorage } from 'node:async_hooks'

import type { Actor } from '../shared/account'

const acting = new AsyncLocalStorage<Actor>()

/** Who asked for what runs now: the device it came from, and who is signed in on it. */
export const actorNow = (): Actor | undefined => acting.getStore()
export const asActor = <Result>(actor: Actor | undefined, run: () => Result): Result => (actor === undefined ? run() : acting.run(actor, run))
