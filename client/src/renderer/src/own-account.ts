import { useSyncExternalStore } from 'react'

import { samePerson } from '../../shared/account'
import type { AccountView, Person } from '../../shared/account'
import type { ChatSession } from '../../shared/api'
import type { RendererApi } from '../../shared/renderer-api'

export type OwnAccount = RendererApi['account']
declare global { interface Window { geckitAccount?: OwnAccount } }

const OUT: AccountView = { state: 'out' }
const none: OwnAccount = {
  view: () => Promise.resolve(OUT),
  onChange: () => () => undefined,
  signIn: () => Promise.reject(new Error('Accounts are unavailable here.')),
  cancel: () => Promise.resolve(),
  signOut: () => Promise.resolve(),
  remove: () => Promise.resolve(),
}

/** The account of the person on this device. A workspace of another computer runs in a frame, and the page around it holds the account. */
export function ownAccount(): OwnAccount {
  const around = window.parent as Window | undefined
  return around?.geckitAccount ?? (around === window ? undefined : around?.geckit?.account) ?? none
}

let view = OUT
let following = false
const said = new Set<() => void>()
const heard = (next: AccountView): void => { view = next; for (const one of said) one() }
const follow = (listener: () => void): (() => void) => {
  if (!following) {
    following = true
    const account = window.geckit.account as OwnAccount | undefined
    account?.onChange(heard)
    void account?.view().then(heard, () => undefined)
  }
  said.add(listener)
  return () => { said.delete(listener) }
}
export const useAccount = (): AccountView => useSyncExternalStore(follow, () => view, () => OUT)

// The pictures of the people of the computer shown, read again when its list of them changes.
let photos: Readonly<Record<string, string>> = {}
export const readPhotos = (): void => { void window.geckit.chat.peoplePhotos().then((now) => { photos = now; for (const listener of said) listener() }).catch(() => undefined) }
export function usePhoto({ email }: Pick<Person, 'email'>): string | undefined {
  const own = useAccount()
  const kept = useSyncExternalStore(follow, () => photos[email], () => undefined)
  return own.person?.email === email ? own.photo ?? kept : kept
}

// What the computer shown calls this device while nobody is signed in on it.
let guest: Person | undefined
export const setGuest = (one: Person | undefined): void => { guest = one; for (const listener of said) listener() }
/** Hears who is signed in on this device each time the computer shown is told, and nobody while no one is. */
export const onMe = (listener: (email: string | undefined) => void): void => { said.add(() => listener(guest?.email || undefined)) }
/** The person on this device, or the device itself while nobody is signed in on it; nobody at the computer itself without a sign-in. */
export const useMe = (): Person | undefined => {
  const { person } = useAccount()
  const device = useSyncExternalStore(follow, () => guest, () => undefined)
  return person ?? device
}

const isOther = (one: Person | undefined, me: Person | undefined): one is Person => one !== undefined && !samePerson(one, me)

/** Someone else, or nothing where it is the person looking: their own name tells them nothing. */
export function useOther(one: Person | undefined): Person | undefined {
  return isOther(one, useMe()) ? one : undefined
}

/** Who else moved a task last, for its details; its creator is named there already. */
export function useMover({ by, moves }: Partial<Pick<ChatSession, 'by' | 'moves'>>): Person | undefined {
  const last = useOther(moves?.at(-1)?.attribution?.person)
  return last === undefined || samePerson(last, by) ? undefined : last
}
