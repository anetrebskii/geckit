import { useSyncExternalStore } from 'react'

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

const isOther = (one: Person | undefined, me: Person | undefined): one is Person => one !== undefined && one.email !== me?.email

/** Someone else, or nothing where it is the person looking: their own name tells them nothing. */
export function useOther(one: Person | undefined): Person | undefined {
  const { person } = useAccount()
  return isOther(one, person) ? one : undefined
}

const first = (one: Person): string => one.name.split(/\s+/)[0] ?? one.name

/** "by Dana, moved by Sam": who else had a hand in a task, and in full for the tooltip. */
export function useTaskPeople(session: Pick<ChatSession, 'by' | 'moves'>): { readonly line: string; readonly full: string } | undefined {
  const { person } = useAccount()
  const by = isOther(session.by, person) ? session.by : undefined
  const last = session.moves?.at(-1)?.attribution?.person
  const mover = isOther(last, person) && last.email !== by?.email ? last : undefined
  if (by === undefined && mover === undefined) return undefined
  const lines = (name: (one: Person) => string, started: string): string => [...(by === undefined ? [] : [`${started} ${name(by)}`]), ...(mover === undefined ? [] : [`moved by ${name(mover)}`])].join(', ')
  return { line: lines(first, 'by'), full: lines((one) => `${one.name} (${one.email})`, 'started by') }
}
