import { randomUUID } from 'node:crypto'

import type { Person } from '../shared/account'
import { hereSaid } from '../shared/here'
import type { Here, HereAnswer, HereSaid } from '../shared/here'

/** A phone changing networks is back sooner than this, and its face would blink. */
export const GONE_AFTER = 10_000

/** Whose window it is, read each time the list is told, since they may sign in or out meanwhile. */
export interface HereWho { readonly device: string; readonly name: string; readonly person: () => Person }

interface Entry extends HereSaid { readonly id: string; readonly who: HereWho; readonly since: number; readonly leaving?: ReturnType<typeof setTimeout> }

/** Who has this computer's GeckIt open and where they are, in memory alone: nothing about where someone was is written down. */
export function whoIsHere(changed: (here: readonly Here[]) => void) {
  const entries = new Map<string, Entry>()
  let told = '[]'
  const list = (): readonly Here[] => [...entries.values()].map(({ id, who, at, away, since }) => ({ id, person: who.person(), device: who.name, at, away, since }))
  const tell = (): void => {
    const now = list()
    const text = JSON.stringify(now)
    if (text === told) return
    told = text
    changed(now)
  }
  const drop = (key: string): void => { clearTimeout(entries.get(key)?.leaving); entries.delete(key) }
  const lost = (key: string): void => {
    const was = entries.get(key)
    if (was === undefined || was.leaving !== undefined) return
    const leaving = setTimeout(() => { drop(key); tell() }, GONE_AFTER)
    leaving.unref()
    entries.set(key, { ...was, leaving })
  }
  return {
    /** Where the window `key` is now. */
    say: (key: string, who: HereWho, said: unknown): HereAnswer => {
      const next = hereSaid(said)
      if (next === undefined) throw new Error('Unknown place.')
      // Back over a new link: what its lost one said is over.
      for (const [other, one] of entries) if (other !== key && one.leaving !== undefined && one.who.device === who.device) drop(other)
      const was = entries.get(key)
      clearTimeout(was?.leaving)
      const same = was !== undefined && was.away === next.away && JSON.stringify(was.at) === JSON.stringify(next.at)
      const id = was?.id ?? randomUUID()
      entries.set(key, { ...next, id, who, since: same ? was.since : Date.now() })
      tell()
      return { id, here: list() }
    },
    /** Its link is gone, for good or for a moment. */
    lost,
    /** Every window the desktop app had, once its connection closes. */
    lostAll: (prefix: string): void => { for (const key of entries.keys()) if (key.startsWith(prefix)) lost(key) },
    /** The window was closed. */
    gone: (key: string): void => { drop(key); tell() },
    /** Someone signed in or out. */
    named: tell,
  }
}
export type WhoIsHere = ReturnType<typeof whoIsHere>
