import { useEffect, useRef } from 'react'

/**
 * Keys that act on a message field only while its window is in front: Cmd+D dictates into it
 * and Cmd+Shift+D starts or ends voice mode. Several fields can be on the screen at once (a
 * conversation and the New task form over it), so the one with the focus takes the key, or
 * else the one shown last.
 */
export type ComposerKey = 'dictate' | 'voice'

interface Taker {
  readonly field: React.RefObject<HTMLTextAreaElement | null>
  readonly act: () => void
}

const takers: Record<ComposerKey, Taker[]> = { dictate: [], voice: [] }
const MAC = window.geckit.platform === 'darwin'
let listening = false

const shown = (one: Taker): boolean => one.field.current?.checkVisibility() === true

/** Which kind of key the event is, if any. */
export function composerKey(event: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'code'>): ComposerKey | undefined {
  if (!(MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) || event.altKey || event.code !== 'KeyD') return undefined
  return event.shiftKey ? 'voice' : 'dictate'
}

function listen(): void {
  if (listening) return
  listening = true
  window.addEventListener('keydown', (event) => {
    const kind = composerKey(event)
    if (kind === undefined || event.repeat) return
    const visible = takers[kind].filter(shown)
    const one = visible.find((taker) => taker.field.current === document.activeElement) ?? visible.at(-1)
    if (one === undefined) return
    event.preventDefault()
    event.stopPropagation()
    one.act()
  }, true)
}

/** Has the key act on this field while it is on the screen and on is true. */
export function useComposerKey(kind: ComposerKey, field: React.RefObject<HTMLTextAreaElement | null>, act: () => void, on = true): void {
  const latest = useRef(act)
  useEffect(() => {
    latest.current = act
  })
  useEffect(() => {
    if (!on) return
    listen()
    const taker: Taker = { field, act: () => latest.current() }
    takers[kind].push(taker)
    return () => {
      takers[kind] = takers[kind].filter((one) => one !== taker)
    }
  }, [kind, field, on])
}
