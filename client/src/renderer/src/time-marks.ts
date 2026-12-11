import { typingEnd, typingGap, typingKey } from '../../shared/typing-stretch'
import type { TypingStretch } from '../../shared/typing-stretch'
import type { TimeMarkInput } from '../../shared/time'

const iso = (at: number): string => new Date(at).toISOString()
const send = (mark: TimeMarkInput): void => window.geckit.time?.mark(mark)
const typing = new Map<string | undefined, { readonly stretch: TypingStretch; readonly timer: ReturnType<typeof setTimeout> }>()

export function typed(session?: string, at = Date.now()): void {
  const previous = typing.get(session)
  clearTimeout(previous?.timer)
  const end = (stretch: TypingStretch): void => send({ kind: 'typing', phase: 'end', at: iso(typingEnd(stretch)), keys: stretch.keys, session })
  const stretch = typingKey(previous?.stretch, at)
  if (stretch.keys === 1) {
    if (previous !== undefined) end(previous.stretch)
    send({ kind: 'typing', phase: 'start', at: iso(at), session })
  }
  const timer = setTimeout(() => { typing.delete(session); end(stretch) }, typingGap)
  typing.set(session, { stretch, timer })
}

export function recordingTime(session?: string): () => void {
  send({ kind: 'dictation', phase: 'start', at: iso(Date.now()), session })
  let closed = false
  return () => {
    if (closed) return
    closed = true
    send({ kind: 'dictation', phase: 'end', at: iso(Date.now()), session })
  }
}
