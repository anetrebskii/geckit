import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { useOther, usePeopleNames } from '../own-account'
import { PersonFace } from '../ui/Account'
import { Icon } from '../ui/Icon'
import { rangeOf } from './comment-place'
import { authorNamed, whereSaid } from './comments'
import type { ChatComment } from './comments'
import { fitField } from './MessageControls'

const TRANSCRIPT = '.talk-column .transcript'

/**
 * The comments of the open conversation over its transcript: their words
 * marked, and the field one is written in beside them. The rows over the
 * composer are `CommentRows`; the design is docs/ux/chat-comments.md.
 */
export function ChatComments({ comments, editing, loaded, onEdit, onKeep, onDrop }: {
  readonly comments: readonly ChatComment[]
  /** The one being written, new or already kept. */
  readonly editing: ChatComment | undefined
  /** The conversation drawn now: its words can only be found once it is. */
  readonly loaded: string
  readonly onEdit: (comment: ChatComment | undefined) => void
  readonly onKeep: (comment: ChatComment) => void
  readonly onDrop: (id: string) => void
}): React.JSX.Element | null {
  const marks = useRef(new Map<string, Range>())
  const field = useRef<HTMLDivElement>(null)
  const all = useMemo(
    () => (editing === undefined || comments.some((one) => one.id === editing.id) ? comments : [...comments, editing]),
    [comments, editing],
  )
  const now = editing?.id

  useLayoutEffect(() => {
    const box = document.querySelector<HTMLElement>(TRANSCRIPT)
    if (all.length === 0 || box === null) return
    let frame = 0
    // Under the words, or over them where there is no room, and never out of the transcript.
    const settle = (): void => {
      const card = field.current
      if (card === null || now === undefined) return
      const view = box.getBoundingClientRect()
      const rects = Array.from(marks.current.get(now)?.getClientRects() ?? []).filter((rect) => rect.width > 0)
      const first = rects[0]
      const last = rects.at(-1)
      const lowest = view.bottom - card.offsetHeight - 8
      const under = last === undefined ? lowest : last.bottom + 8
      const top = first !== undefined && under > lowest ? first.top - card.offsetHeight - 8 : under
      const left = last === undefined ? view.left + 8 : last.left
      card.style.top = `${String(Math.max(view.top + 8, Math.min(top, lowest)))}px`
      card.style.left = `${String(Math.max(view.left + 8, Math.min(left, view.right - card.offsetWidth - 8)))}px`
    }
    const mark = (): void => {
      frame = 0
      marks.current = new Map(all.flatMap((one) => {
        const range = one.place === undefined ? undefined : rangeOf(box, one.place)
        return range === undefined ? [] : [[one.id, range] as const]
      }))
      const on = now === undefined ? undefined : marks.current.get(now)
      CSS.highlights.set('comment', new Highlight(...[...marks.current.values()].filter((range) => range !== on)))
      CSS.highlights.set('comment-now', new Highlight(...(on === undefined ? [] : [on])))
      settle()
    }
    mark()
    // An answer still being written, or a run of steps opened, draws the words again.
    const drawn = new MutationObserver(() => { if (frame === 0) frame = requestAnimationFrame(mark) })
    drawn.observe(box, { childList: true, subtree: true, characterData: true })
    const sized = new ResizeObserver(settle)
    sized.observe(box)
    if (field.current !== null) sized.observe(field.current)
    box.addEventListener('scroll', settle)
    return () => {
      cancelAnimationFrame(frame)
      drawn.disconnect()
      sized.disconnect()
      box.removeEventListener('scroll', settle)
      CSS.highlights.delete('comment')
      CSS.highlights.delete('comment-now')
    }
  }, [all, now, loaded])

  // One opened from its row may be about words scrolled away.
  useEffect(() => {
    const box = document.querySelector<HTMLElement>(TRANSCRIPT)
    const range = now === undefined ? undefined : marks.current.get(now)
    if (box === null || range === undefined) return
    const view = box.getBoundingClientRect()
    const words = range.getBoundingClientRect()
    if (words.top < view.top || words.top > view.bottom - 24) range.startContainer.parentElement?.scrollIntoView({ block: 'center' })
  }, [now])

  useEffect(() => {
    if (comments.length === 0) return
    const click = (event: MouseEvent): void => {
      if (!(event.target instanceof Element) || event.target.closest(TRANSCRIPT) === null || event.target.closest('a, button') !== null) return
      if (document.getSelection()?.isCollapsed === false) return
      const pressed = comments.find((one) =>
        Array.from(marks.current.get(one.id)?.getClientRects() ?? []).some(
          (rect) => event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom,
        ),
      )
      if (pressed !== undefined) onEdit(pressed)
    }
    document.addEventListener('click', click)
    return () => document.removeEventListener('click', click)
  }, [comments, onEdit])

  if (editing === undefined) return null
  return (
    <CommentField
      key={editing.id}
      ref={field}
      comment={editing}
      kept={comments.some((one) => one.id === editing.id)}
      onKeep={onKeep}
      onDrop={onDrop}
      onClose={() => onEdit(undefined)}
    />
  )
}

function CommentField({ ref, comment, kept, onKeep, onDrop, onClose }: {
  readonly ref: React.Ref<HTMLDivElement>
  readonly comment: ChatComment
  /** Already among the comments, so it can be deleted. */
  readonly kept: boolean
  readonly onKeep: (comment: ChatComment) => void
  readonly onDrop: (id: string) => void
  readonly onClose: () => void
}): React.JSX.Element {
  const [text, setText] = useState(comment.text)
  const area = useRef<HTMLTextAreaElement>(null)
  const finished = useRef(false)
  useLayoutEffect(() => { if (area.current !== null) fitField(area.current, text) }, [text])

  const finish = (how: 'keep' | 'leave' | 'drop'): void => {
    if (finished.current) return
    finished.current = true
    if (how === 'keep' && text.trim() !== '') onKeep({ ...comment, text: text.trim() })
    if (how === 'drop') onDrop(comment.id)
    onClose()
  }
  const leave = useRef<() => void>(() => undefined)
  useEffect(() => { leave.current = () => finish('keep') })
  // Another conversation or New task opened from the keyboard takes the field away without a blur; what was typed is kept.
  useEffect(() => {
    const drawn = area.current
    // Strict Mode runs this once with the field still there.
    return () => queueMicrotask(() => { if (drawn?.isConnected !== true) leave.current() })
  }, [])
  const toComposer = (): void => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus()

  return (
    <div
      ref={ref}
      className="comment-field"
      role="dialog"
      aria-label="Comment on the selected text"
      onBlur={(event) => {
        // Another app brought to the front is not leaving the field.
        if (document.activeElement === event.target || event.currentTarget.contains(event.relatedTarget)) return
        finish('keep')
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        // Further up it puts the conversation away or stops the turn.
        event.stopPropagation()
        event.preventDefault()
        finish('leave')
        toComposer()
      }}
    >
      <Author by={comment.by} />
      <textarea
        ref={area}
        rows={1}
        autoFocus
        value={text}
        placeholder="Comment on this text"
        aria-label="Comment"
        onFocus={(event) => event.target.setSelectionRange(event.target.value.length, event.target.value.length)}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          if (text.trim() === '') return
          finish('keep')
          toComposer()
        }}
      />
      <div className="comment-field-foot">
        {kept ? (
          <button type="button" className="icon-button" title="Delete comment" aria-label="Delete comment" onClick={() => { finish('drop'); toComposer() }}>
            <Icon name="trash" size={13} />
          </button>
        ) : null}
        <button type="button" className="primary" title="Enter" disabled={text.trim() === ''} onClick={() => { finish('keep'); toComposer() }}>
          {kept ? 'Save' : 'Comment'}
        </button>
      </div>
    </div>
  )
}

/** Who wrote a comment, where it is not the person looking. */
function Author({ by }: { readonly by: ChatComment['by'] }): React.JSX.Element | null {
  const other = useOther(authorNamed(by, usePeopleNames()))
  return other === undefined ? null : <span className="comment-by" title={other.email}><PersonFace person={other} /><span>{other.name}</span></span>
}

/** The comments waiting for the next message, over the composer. */
export function CommentRows({ comments, onEdit, onDrop }: {
  readonly comments: readonly ChatComment[]
  readonly onEdit: (comment: ChatComment) => void
  readonly onDrop: (id: string) => void
}): React.JSX.Element | null {
  if (comments.length === 0) return null
  return (
    <div className="queued comments">
      <div className="queued-head">{comments.length === 1 ? '1 comment' : `${String(comments.length)} comments`}, sent when you press Send</div>
      <div className="queued-list">
        {comments.map((one) => (
          <div key={one.id} className="queued-one">
            <Icon name="comment" size={13} />
            <Author by={one.by} />
            <button type="button" className="queued-text" title={`${one.place === undefined ? '' : `${whereSaid(one.place) ?? ''}\n`}Show in the conversation and edit`.trim()} onClick={() => onEdit(one)}>
              {one.text} <span className="comment-quote">{one.quote.replace(/^> ?/gm, '').replace(/\s+/g, ' ')}{one.place?.cell === undefined ? '' : `, ${one.place.cell}`}</span>
            </button>
            <button type="button" className="icon-button" title="Delete comment" aria-label="Delete comment" onClick={() => onDrop(one.id)}>
              <Icon name="close" size={11} />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
