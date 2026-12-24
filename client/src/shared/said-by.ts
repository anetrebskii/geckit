import type { Actor, Person } from './account'
import type { SessionItem } from './api'

/** Who sent a message, kept by GeckIt since the assistant's own file has no place for it. */
export interface SaidBy { readonly by: Actor; readonly at: number; readonly start: string }

// shortcut: the latest 300 messages of a conversation keep who sent them; keep them apart from the notes if longer ones need it.
const KEPT = 300
const startOf = (text: string): string => text.trim().slice(0, 80)

export const withSaid = (was: readonly SaidBy[] | undefined, text: string, by: Actor, at: number): readonly SaidBy[] => [...(was ?? []), { by, at, start: startOf(text) }].slice(-KEPT)

/** A conversation's messages with who sent each. Read again from the assistant's file they have new ids, so they are known by how they start and when they were sent. */
export function namedItems(items: readonly SessionItem[], said: readonly SaidBy[] | undefined, named: (by: Actor) => Person | undefined): SessionItem[] {
  if (said === undefined || said.length === 0) return [...items]
  return items.map((item) => {
    if (item.kind !== 'mine' || item.by !== undefined) return item
    const start = startOf(item.text)
    const same = said.filter((one) => one.start === start)
    const at = item.at
    const near = at === undefined ? same.at(-1) : same.reduce<SaidBy | undefined>((best, one) => (best === undefined || Math.abs(one.at - at) < Math.abs(best.at - at) ? one : best), undefined)
    // The same words sent much earlier or later, by someone not signed in, are not theirs.
    const by = near === undefined || (at !== undefined && Math.abs(near.at - at) > 10 * 60_000) ? undefined : named(near.by)
    return by === undefined ? item : { ...item, by }
  })
}
