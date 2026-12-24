import { useEffect, useRef, useState } from 'react'

import { Icon } from '../ui/Icon'
import { MOD } from '../ui/Shortcuts'
import { placeOf } from './comment-place'
import type { CommentPlace } from './comments'
import { quoteOf } from './quote'
import { type Rich, richSelection } from './rich'

interface Shown {
  readonly quote: string
  readonly left: number
  readonly top: number
  readonly below: boolean
  /** Off while it fades out, kept where it was so it does not jump to the window's corner. */
  readonly on: boolean
}

const hidden = (now: Shown | undefined): Shown | undefined => (now === undefined || !now.on ? now : { ...now, on: false })

function transcriptOf(range: Range): HTMLElement | null {
  const at = range.commonAncestorContainer
  return (at instanceof Element ? at : at.parentElement)?.closest<HTMLElement>('.talk-column .transcript') ?? null
}

/**
 * A bar over text selected in the conversation: New task follows this chat up
 * with the words quoted, Comment keeps a note on them for the next message,
 * Export saves them as a Markdown file. Desktop only; the design is
 * docs/ux/selection-task.md, and docs/ux/chat-comments.md for comments.
 */
export function SelectionBar({ name, onTask, onComment }: {
  /** What an exported file is called: the conversation's title. */
  readonly name: string
  readonly onTask: (quote: string) => void
  readonly onComment: (quote: string, place: CommentPlace | undefined) => void
}): React.JSX.Element | null {
  const [shown, setShown] = useState<Shown>()
  // The check on Copy, for a moment after it copied.
  const [copied, setCopied] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  // Esc hides the bar until the selection changes. While it shows, the New task shortcut takes the selection.
  const dismissed = useRef<string | undefined>(undefined)
  // Where the pointer let go of the selection, across; none for a selection made with the keyboard.
  const pointer = useRef<number | undefined>(undefined)

  useEffect(() => {
    let settle = 0
    const read = (): void => {
      const selection = document.getSelection()
      const range = selection === null || selection.rangeCount === 0 || selection.isCollapsed ? undefined : selection.getRangeAt(0)
      const box = range === undefined ? null : transcriptOf(range)
      if (range === undefined || box === null || range.toString().replace(/\s/g, '').length < 2) { setShown(hidden); return }
      const quote = quoteOf(richSelection(selection, box)?.text ?? range.toString())
      if (dismissed.current === quote) { setShown(hidden); return }
      dismissed.current = undefined
      const rects = range.getClientRects()
      const view = box.getBoundingClientRect()
      // Above the selection's first line, so no selected word is covered, across from where the pointer let go;
      // below the last line when the first is scrolled out of view. An empty rect at a line's start is no line.
      const drawn = Array.from(rects).filter((rect) => rect.width > 0)
      const first = drawn[0]
      const last = drawn[drawn.length - 1]
      if (first === undefined || last === undefined || last.bottom < view.top || first.top > view.bottom) { setShown(hidden); return }
      const height = bar.current?.offsetHeight ?? 30
      const width = bar.current?.offsetWidth ?? 90
      const below = first.top - height - 8 < view.top
      const across = pointer.current ?? last.right
      const left = Math.max(view.left + 8, Math.min(across - width / 2, view.right - width - 8))
      setShown({ quote, left, top: below ? last.bottom + 8 : first.top - height - 8, below, on: true })
    }
    const later = (): void => {
      window.clearTimeout(settle)
      // Shift+arrows extend a selection key by key: the bar waits for it to settle.
      settle = window.setTimeout(read, 300)
    }
    const up = (event: MouseEvent): void => {
      // A press on the bar itself (Copy keeps it open) does not move it.
      if (bar.current?.contains(event.target as Node) === true) return
      pointer.current = event.clientX
      window.setTimeout(read)
    }
    const typed = (event: KeyboardEvent): void => { if (event.shiftKey) pointer.current = undefined }
    // A new press starts a new selection, even of the same words Esc hid.
    const down = (): void => { dismissed.current = undefined }
    const scrolled = (): void => { read() }
    document.addEventListener('mouseup', up)
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', typed)
    document.addEventListener('selectionchange', later)
    document.addEventListener('scroll', scrolled, true)
    window.addEventListener('resize', scrolled)
    return () => {
      window.clearTimeout(settle)
      document.removeEventListener('mouseup', up)
      document.removeEventListener('mousedown', down)
      document.removeEventListener('keydown', typed)
      document.removeEventListener('selectionchange', later)
      document.removeEventListener('scroll', scrolled, true)
      window.removeEventListener('resize', scrolled)
    }
  }, [])

  const selected = (): Rich | undefined => {
    const selection = document.getSelection()
    const range = shown?.on !== true || selection === null || selection.rangeCount === 0 ? undefined : selection.getRangeAt(0)
    const box = range === undefined ? null : transcriptOf(range)
    return box === null ? undefined : richSelection(selection, box)
  }

  // The same copy as Cmd+C, formatted and plain. The copy event goes to the bar, not the transcript, so its handler is not reached.
  const copy = (): void => {
    const rich = selected()
    if (rich === undefined) return
    const put = (event: ClipboardEvent): void => {
      event.preventDefault()
      event.clipboardData?.setData('text/html', rich.html)
      event.clipboardData?.setData('text/plain', rich.text)
    }
    document.addEventListener('copy', put, { capture: true, once: true })
    const done = document.execCommand('copy')
    document.removeEventListener('copy', put, { capture: true })
    if (!done) return
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1200)
  }

  // A .md file through the window's own Save dialog, named after the conversation.
  const exportMarkdown = (): void => {
    const rich = selected()
    if (rich === undefined) return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([`${rich.markdown()}\n`], { type: 'text/markdown' }))
    link.download = `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Selection'}.md`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
  }

  const take = (act: (quote: string) => void): void => {
    if (shown?.on !== true) return
    document.getSelection()?.removeAllRanges()
    setShown(hidden)
    act(shown.quote)
  }

  const comment = (): void => {
    const selection = document.getSelection()
    if (selection === null || selection.rangeCount === 0) return
    // Read before the selection is cleared.
    const place = placeOf(selection.getRangeAt(0))
    take((quote) => onComment(quote, place))
  }

  useEffect(() => {
    if (shown?.on !== true) return
    const key = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        dismissed.current = shown.quote
        setShown(hidden)
      } else if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key === 'n') {
        event.preventDefault()
        event.stopPropagation()
        take(onTask)
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })

  return (
    <div
      ref={bar}
      className={`selection-bar${shown?.on === true ? ' on' : ''}${shown?.below === true ? ' below' : ''}`}
      role="toolbar"
      aria-label="Selection"
      aria-hidden={shown?.on !== true}
      style={shown === undefined ? undefined : { left: shown.left, top: shown.top }}
      // Pressing a button must not clear the selection it acts on.
      onMouseDown={(event) => event.preventDefault()}
    >
      <button type="button" className="selection-bar-icon selection-bar-task" tabIndex={shown?.on === true ? 0 : -1} title={`Create child task from the selection (${MOD}+N)`} aria-label="Create child task from the selection" onClick={() => take(onTask)}>
        <Icon name="child" size={14} />
      </button>
      <button type="button" className="selection-bar-icon" tabIndex={shown?.on === true ? 0 : -1} title={copied ? 'Copied' : `Copy with formatting (${MOD}+C)`} aria-label={copied ? 'Copied' : 'Copy with formatting'} onClick={copy}>
        <Icon name={copied ? 'check' : 'copy'} size={14} />
      </button>
      <button type="button" className="selection-bar-icon" tabIndex={shown?.on === true ? 0 : -1} title="Comment" aria-label="Comment" onClick={comment}>
        <Icon name="comment" size={14} />
      </button>
      <button type="button" className="selection-bar-icon" tabIndex={shown?.on === true ? 0 : -1} title="Export as Markdown" aria-label="Export as Markdown" onClick={exportMarkdown}>
        <Icon name="download" size={14} />
      </button>
    </div>
  )
}
