import { useSyncExternalStore } from 'react'

import { othersHere } from '../../shared/here'
import type { Here, HereAnswer, Other } from '../../shared/here'
import type { RendererApi } from '../../shared/renderer-api'
import { ON_PHONE } from './on-phone'

/** Without input for this long the person is taken to have left, as time tracking takes it. */
const IDLE = 5 * 60_000
const NONE: readonly Other[] = []
const LEFT = ['focus', 'blur'] as const
const USED = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const

interface Shown {
  /** The page of the sidebar, under whatever is open over it. */
  readonly page: string
  readonly task?: string | undefined
  /** The page a conversation that is no task belongs to, so that it is never said which one it is. */
  readonly over?: string | undefined
  /** This window shows another computer now. */
  readonly covered?: boolean
}

// An older preload, and a test's stand-in, have no such call.
const api = (): RendererApi['here'] | undefined => window.geckit.here as RendererApi['here'] | undefined

let shown: Shown = { page: 'tasks' }
let used = Date.now()
let told = ''
let started = false

const isAway = (): boolean => shown.covered === true || document.visibilityState !== 'visible' || (!ON_PHONE && !window.parent.document.hasFocus()) || Date.now() - used >= IDLE
const say = (): void => {
  const at = shown.task !== undefined ? { task: shown.task } : { page: shown.over ?? shown.page }
  const said = { at, away: isAway() }
  const text = JSON.stringify(said)
  if (text === told) return
  told = text
  void api()?.say(said).then(answered).catch(() => undefined)
}

/** Says where the person at this window is, to the others connected to the same computer. */
export function hereIs(change: Partial<Shown>): void {
  shown = { ...shown, ...change }
  start()
  say()
}

let all: readonly Here[] | undefined
let mine: string | undefined
let others = NONE
let places: ReadonlyMap<string, readonly Other[]> = new Map()
const listeners = new Set<() => void>()
const keyOf = ({ at }: Pick<Here, 'at'>): string => ('task' in at ? `task:${at.task}` : `page:${at.page}`)
const heard = (): void => {
  others = othersHere(all ?? NONE, mine)
  const now = new Map<string, readonly Other[]>()
  for (const one of others) if (!one.away) now.set(keyOf(one), [...(now.get(keyOf(one)) ?? NONE), one])
  places = now
  for (const listener of listeners) listener()
}
// The list in the answer is only for a window that has heard none yet: one heard meanwhile is newer.
const answered = (answer: HereAnswer | undefined): void => {
  if (answer === undefined) return
  mine = answer.id
  all ??= answer.here
  heard()
}

function start(): void {
  if (started) return
  started = true
  api()?.onChanged((here) => { all = here; heard() })
  api()?.onReconnected(() => { told = ''; say() })
  const back = (): void => { const late = Date.now() - used >= IDLE; used = Date.now(); if (late) say() }
  for (const name of USED) window.addEventListener(name, back, { capture: true, passive: true })
  // Focus moves between this page and the one around it, so it is asked for once it has settled.
  const moved = (): void => { setTimeout(() => { if (!isAway()) used = Date.now(); say() }, 0) }
  for (const page of new Set([window, window.parent])) for (const name of LEFT) page.addEventListener(name, moved)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') used = Date.now(); say() })
  setInterval(say, 30_000)
}

const follow = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
/** Everyone else who has this computer's GeckIt open, the away ones last. */
export const useOthers = (): readonly Other[] => useSyncExternalStore(follow, () => others, () => NONE)
/** Who else is in one task or on one page now; a card nobody is in is not drawn again when others move. */
export const useHereAt = (at: Here['at']): readonly Other[] => { const key = keyOf({ at }); return useSyncExternalStore(follow, () => places.get(key) ?? NONE, () => NONE) }
