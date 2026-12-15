import { matchesEmployee } from '../employees/Employees'
import { matchesTags } from '../../../shared/tags'
import { ProviderIcon } from './ProviderIcon'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import type { ChatFound, ChatSession, TaskTag } from '../../../shared/api'
import { ANYWHERE, SESSION_STATUSES, homeOf, numberAsked, taskNumber } from '../../../shared/api'
import { Icon } from '../ui/Icon'
import { projectColor } from '../../../shared/project-color'
import { homePath, projectLabel, rootLabel, tint } from './project'
import { MOD, TASK_SEARCH_KEY, said } from '../ui/Shortcuts'
import { cardSays, Dot } from './Tasks'
import { TagChips } from './Tags'
import { ago } from './time'
import type { Chat } from './useChat'
import { ALL } from './useChat'

/**
 * Cmd+K: any conversation in the project chosen in the sidebar, or in every
 * project when that is All projects, by what it is called, the project or
 * folder it is about, or anything said in it.
 *
 * With nothing typed it offers what was used last, opened here or worked in,
 * the one in front left out. It opens on what the sidebar already has and
 * then takes in every project, so the first keystroke never waits for the
 * disk; what was said is searched in the main process, a moment behind.
 *
 * The board has the same search as a field of its own rather than behind a
 * key: `BoardSearch` is this one with its rows dropped under the field in the
 * board's head, so what it can do is visible without pressing anything.
 */

export interface Seek {
  readonly id: string
  readonly words: readonly string[]
}

const WAIT = 150
const MOST = 50

export const used = (session: ChatSession): number => Math.max(session.seen ?? 0, session.at)

/** Whether the words are all in its name, folder, last line or the names of its tags; a word starting with # is looked for in the tags alone. */
export const named = (session: Pick<ChatSession, 'title' | 'root' | 'project' | 'stands'>, words: readonly string[], tags = ''): boolean => {
  const tagged = tags.toLowerCase()
  const home = homeOf(session)
  const against = `${session.title} ${projectLabel(home)} ${home} ${session.root} ${session.stands} ${tagged}`.toLowerCase()
  return words.every((word) => (word.startsWith('#') && word.length > 1 ? tagged.includes(word.slice(1)) : against.includes(word)))
}

/** Whether opening the row goes to what was found in what was said: only when its name did not answer. */
export const seeks = (row: Row, words: readonly string[]): boolean => row.hit !== undefined && !named(row.session, words, row.tagged)

/** How closely the title answers: 0 starts with what was typed, 1 has a word starting with it, 2 holds it, 3 only the project or the last line does. */
export function closeness(session: ChatSession, words: readonly string[]): number {
  const title = session.title.toLowerCase()
  if (!words.every((word) => title.includes(word))) return 3
  if (title.startsWith(words[0] ?? '')) return 0
  const starts = title.split(/[^\p{L}\p{N}]+/u)
  return words.every((word) => starts.some((one) => one.startsWith(word))) ? 1 : 2
}

/** The column the card stands in, and what is happening in it. */
function Status({ session }: { readonly session: ChatSession }): React.JSX.Element {
  const marked = SESSION_STATUSES.find((one) => one.status === session.status)
  const now = cardSays(session)
  return (
    <>
      <span className={`tag ${session.status ?? 'progress'}`}>{marked?.label ?? 'In progress'}</span>{' '}
      {now === undefined ? null : <span className="now">{now.words} </span>}
    </>
  )
}

/** The folder, where it is the folder that was typed rather than the project's name. */
export function place(home: string, root: string, words: readonly string[]): string {
  const name = projectLabel(home)
  const path = words.find((word) => !name.toLowerCase().includes(word) && (home.toLowerCase().includes(word) || root.toLowerCase().includes(word)))
  if (path === undefined) return name
  return homePath(home.toLowerCase().includes(path) ? home : root)
}

export function Marked({ text, words }: { readonly text: string; readonly words: readonly string[] }): React.JSX.Element {
  const lower = text.toLowerCase()
  const parts: React.JSX.Element[] = []
  let at = 0
  while (at < text.length) {
    const next = words
      .map((word) => ({ word, from: lower.indexOf(word, at) }))
      .filter((one) => one.from >= 0)
      .sort((one, other) => one.from - other.from)[0]
    if (next === undefined) {
      parts.push(<span key={at}>{text.slice(at)}</span>)
      break
    }
    if (next.from > at) parts.push(<span key={at}>{text.slice(at, next.from)}</span>)
    parts.push(<mark key={next.from}>{text.slice(next.from, next.from + next.word.length)}</mark>)
    at = next.from + next.word.length
  }
  return <>{parts}</>
}

export interface Row {
  readonly session: ChatSession
  /** The names of its tags, which a search matches too. */
  readonly tagged?: string
  readonly tags?: readonly TaskTag[]
  readonly hit?: ChatFound
  /** The first of those found only by what was said, which starts their own part of the list. */
  readonly heads?: boolean
}

/** What is typed, against the conversations here and what the main process finds in what was said. */
export function useFound(chat: Chat, asked: string): { readonly found: readonly Row[]; readonly words: readonly string[] } {
  const [hits, setHits] = useState<{ readonly asked: string; readonly found: readonly ChatFound[] }>({ asked: '', found: [] })

  const within = chat.scope === ALL ? undefined : chat.scope

  useEffect(() => {
    void window.geckit.chat.search('', within)
  }, [within])

  useEffect(() => {
    if (asked.trim() === '') return
    let current = true
    const wait = setTimeout(() => {
      void window.geckit.chat.search(asked, within).then((found) => {
        if (current) setHits({ asked, found })
      })
    }, WAIT)
    return () => {
      current = false
      clearTimeout(wait)
    }
  }, [asked, within])

  // Every project's, kept current as conversations start, are renamed and move, rather than read once.
  const every = chat.everyone.length > 0 ? chat.everyone : chat.sessions
  const front = chat.shown.kind === 'session' ? chat.shown.id : undefined
  const tagsOf = chat.tagsOf
  // Worked out again only when the list or what is asked changes, not each time a row is pointed at.
  return useMemo(() => {
    const all = every.filter((one) => matchesEmployee(one, chat.settings.employeeFilter) && matchesTags(one, chat.settings.tagFilter) && (within === undefined || homeOf(one) === within))
    const tagged = (session: ChatSession): string => tagsOf(session).map((tag) => tag.name).join(' ')
    const withTags = (session: ChatSession): Row => {
      const tags = tagsOf(session)
      return tags.length === 0 ? { session } : { session, tags, tagged: tagged(session) }
    }

    const words = asked.toLowerCase().split(/\s+/).filter((word) => word !== '')
    const byId = new Map(all.map((one) => [one.id, one]))
    const said = new Map((hits.asked === asked ? hits.found : []).map((hit) => [hit.id, hit]))

    if (words.length === 0) {
      const recent = [...all]
        .filter((one) => one.id !== front)
        .sort((one, other) => used(other) - used(one))
        .slice(0, MOST)
        .map((session) => withTags(session))
      return { found: recent, words }
    }
    // A task's number, typed as T-142, t142 or 142, finds that task first.
    const number = numberAsked(asked)
    const byNumber = number === undefined ? [] : all.filter((one) => one.number === number)
    const byName = [...byNumber, ...[...all]
      .filter((one) => one.number !== number || number === undefined)
      .filter((one) => named(one, words, tagged(one)))
      .map((session) => ({ session, close: closeness(session, words) }))
      .sort((one, other) => one.close - other.close || used(other.session) - used(one.session))
      .map(({ session }) => session)]
    const shown = new Set(byName.map((one) => one.id))
    const bySaid = [...said.values()].flatMap((hit) => {
      const session = byId.get(hit.id)
      return session === undefined || shown.has(hit.id) ? [] : [{ ...withTags(session), hit }]
    })
    const found = [
      ...byName.map((session) => {
        const hit = said.get(session.id)
        return { ...withTags(session), ...(hit === undefined ? {} : { hit }) }
      }),
      ...bySaid.map((row, index) => (index === 0 && byName.length > 0 ? { ...row, heads: true } : row)),
    ].slice(0, MOST)
    return { found, words }
  }, [every, within, asked, hits, front, chat.settings.employeeFilter, chat.settings.tagFilter, tagsOf])
}

/** The rows themselves, the same under the field in the board as inside the search panel. */
function Rows({
  chat,
  found,
  words,
  here,
  now,
  onAt,
  onTake,
}: {
  readonly chat: Chat
  readonly found: readonly Row[]
  readonly words: readonly string[]
  readonly here: number
  readonly now: number
  readonly onAt: (at: number) => void
  readonly onTake: (row: Row) => void
}): React.JSX.Element {
  // A row is drawn again only when what it shows changes, so what it calls is read from here at the time.
  const latest = useRef({ onAt, onTake })
  useEffect(() => {
    latest.current = { onAt, onTake }
  })
  const at = useCallback((index: number) => latest.current.onAt(index), [])
  const take = useCallback((row: Row) => latest.current.onTake(row), [])
  return (
    <>
      {words.length === 0 && found.length > 0 ? <div className="switcher-head">Used last</div> : null}
      {found.length === 0 ? (
        <div className="empty">{words.length === 0 ? 'No other conversations yet.' : 'Nothing found.'}</div>
      ) : (
        found.map((row, index) => (
          <FoundRow
            key={row.session.id}
            showProviders={chat.showProviders}
            row={row}
            index={index}
            on={index === here}
            words={words}
            now={now}
            color={projectColor(homeOf(row.session), chat.settings)}
            onAt={at}
            onTake={take}
          />
        ))
      )}
    </>
  )
}

// Pointing at another row draws that one and the one it left, not all fifty.
export const FoundRow = memo(function FoundRow({
  showProviders,
  row,
  index,
  on,
  words,
  now,
  color,
  onAt,
  onTake,
  picked,
  refused,
}: {
  readonly showProviders: boolean
  readonly row: Row
  readonly index: number
  readonly on: boolean
  readonly words: readonly string[]
  readonly now: number
  readonly color: number
  readonly onAt: (at: number) => void
  readonly onTake: (row: Row) => void
  /** In a picker: ticked when chosen, and why it cannot be, in place of its last line. */
  readonly picked?: boolean
  readonly refused?: string
}): React.JSX.Element {
  return (
    <div>
      {row.heads === true ? <div className="switcher-head">In what was said</div> : null}
      <div
        className={`row${on ? ' on' : ''}${refused === undefined ? '' : ' refused'}${row.session.state === 'asks' || row.session.state === 'unread' ? ` waits ${row.session.state}` : ''}`}
        role={picked === undefined ? 'button' : 'menuitemcheckbox'}
        {...(picked === undefined ? {} : { 'aria-checked': picked })}
        {...(refused === undefined ? {} : { 'aria-disabled': true })}
        tabIndex={-1}
        title={rootLabel(row.session.root)}
        // Drawn at once, rather than left to React for later, so the choice keeps up with the pointer.
        onMouseMove={() => {
          if (!on) flushSync(() => onAt(index))
        }}
        onMouseDown={() => {
          if (refused === undefined) onTake(row)
        }}
      >
        <Dot session={row.session} />
        <span className="lines">
          <span className="head">
            {showProviders ? <ProviderIcon id={row.session.id} transport={row.session.transport} /> : null}
            {row.session.number === undefined ? null : <span className="switcher-number">{taskNumber(row.session.number)}</span>}
            <span className="title">
              <Marked text={row.session.title === '' ? 'Untitled' : row.session.title} words={words} />
            </span>
            <span className="changed">{ago(used(row.session), now)}</span>
          </span>
          {refused !== undefined ? (
            <span className="stands">{refused}</span>
          ) : (
          <span className="stands">
            <Status session={row.session} />
            {row.tags === undefined ? null : <TagChips tags={row.tags} />}
            <span className="where tinted" style={tint(color)}>
              <Marked text={place(homeOf(row.session), row.session.root, words)} words={words} />
            </span>
            {row.hit === undefined ? (
              row.session.stands === '' ? null : <span>{row.session.stands}</span>
            ) : (
              <>
                <Marked text={row.hit.said} words={words} />
                {row.hit.count > 1 ? <span className="more-found"> and {row.hit.count - 1} more</span> : null}
              </>
            )}
          </span>
          )}
        </span>
        {picked === true ? <Icon name="check" size={13} className="picked-mark" /> : null}
      </div>
    </div>
  )
})

/**
 * What the field asks for, which says whether every project is being searched or only one.
 *
 * The board's field is a part of its head rather than a panel across the
 * window, so it says the short of it and leaves the rest to the rows.
 */
function asks(within: string | undefined, short: boolean): string {
  if (short) return within === undefined ? 'Search tasks' : `Search ${projectLabel(within)}`
  if (within !== undefined) return `Search ${projectLabel(within)}: tasks, tags and what was said`
  return 'Search tasks, tags, folders and what was said'
}

/** Walking the rows with the arrows, and opening one with Enter. */
function walking(
  event: React.KeyboardEvent,
  { here, count, onAt, onTake }: { readonly here: number; readonly count: number; readonly onAt: (at: number) => void; readonly onTake: () => void },
): boolean {
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    onAt(Math.min(here + 1, count - 1))
    return true
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    onAt(Math.max(here - 1, 0))
    return true
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    onTake()
    return true
  }
  return false
}

export function Switcher({
  chat,
  onClose,
  onSeek,
}: {
  readonly chat: Chat
  readonly onClose: () => void
  readonly onSeek: (seek: Seek) => void
}): React.JSX.Element {
  const [asked, setAsked] = useState('')
  const [at, setAt] = useState(0)
  const [now] = useState(() => Date.now())
  const rows = useRef<HTMLDivElement>(null)

  const within = chat.scope === ALL ? undefined : chat.scope
  const { found, words } = useFound(chat, asked)
  const here = Math.min(at, Math.max(0, found.length - 1))

  useEffect(() => {
    rows.current?.querySelector('.row.on')?.scrollIntoView({ block: 'nearest' })
  }, [here])

  const take = (row: Row | undefined): void => {
    if (row !== undefined) {
      chat.show(row.session)
      if (seeks(row, words)) onSeek({ id: row.session.id, words })
    }
    onClose()
  }

  return (
    <>
      <div className="scrim" onMouseDown={onClose} />
      <div className="switcher floating">
        <div className="switcher-field">
          <Icon name="search" />
          <input
            type="text"
            value={asked}
            autoFocus
            placeholder={asks(within, false)}
            onChange={(event) => {
              setAsked(event.target.value)
              setAt(0)
            }}
            onKeyDown={(event) => {
              if (walking(event, { here, count: found.length, onAt: setAt, onTake: () => take(found[here]) })) return
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                onClose()
              }
            }}
          />
        </div>
        <div className="switcher-rows" ref={rows}>
          <Rows chat={chat} found={found} words={words} here={here} now={now} onAt={setAt} onTake={(row) => take(row)} />
        </div>
      </div>
    </>
  )
}

/**
 * The same search as a field in the board's head, its rows dropping under it.
 *
 * Nothing is hidden behind a key: the field says what it searches, and the
 * rows come up on the first click or keystroke. Escape gives the board back.
 */
export function BoardSearch({ chat, onSeek }: { readonly chat: Chat; readonly onSeek: (seek: Seek) => void }): React.JSX.Element {
  const [asked, setAsked] = useState('')
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const field = useRef<HTMLInputElement>(null)
  const rows = useRef<HTMLDivElement>(null)

  const within = chat.scope === ALL ? undefined : chat.scope
  const { found, words } = useFound(chat, open ? asked : '')
  const here = Math.min(at, Math.max(0, found.length - 1))

  useEffect(() => {
    if (open) rows.current?.querySelector('.row.on')?.scrollIntoView({ block: 'nearest' })
  }, [open, here])

  const shut = (): void => {
    setOpen(false)
    setAsked('')
    setAt(0)
    field.current?.blur()
  }

  const take = (row: Row | undefined): void => {
    if (row !== undefined) {
      chat.show(row.session)
      if (seeks(row, words)) onSeek({ id: row.session.id, words })
    }
    shut()
  }

  return (
    <>
      {/* Away from the field, which puts the rows away without the click also landing on a card. */}
      {open ? <div className="board-search-away" onMouseDown={shut} /> : null}
      <div className={`board-search no-drag${open ? ' open' : ''}`}>
        <Icon name="search" size={13} />
        <input
          ref={field}
          type="text"
          className="board-search-field"
          value={asked}
          placeholder={asks(within, true)}
          aria-label={asks(within, true)}
          aria-keyshortcuts={`${MOD === 'Cmd' ? 'Meta' : 'Control'}+${TASK_SEARCH_KEY}`}
          title={`Search tasks by name, #tag, folder or what was said (${MOD}+${TASK_SEARCH_KEY}, or ${said(ANYWHERE.search)} from any app)`}
          onFocus={() => {
            setNow(Date.now())
            setOpen(true)
          }}
          onChange={(event) => {
            setAsked(event.target.value)
            setAt(0)
          }}
          onKeyDown={(event) => {
            if (open && walking(event, { here, count: found.length, onAt: setAt, onTake: () => take(found[here]) })) return
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              shut()
            }
          }}
        />
        {!open ? <kbd className="board-search-key" aria-hidden="true">{MOD === 'Cmd' ? '⌘' : 'Ctrl+'}{TASK_SEARCH_KEY}</kbd> : null}
        {open ? (
          <div className="board-search-found" ref={rows}>
            <Rows chat={chat} found={found} words={words} here={here} now={now} onAt={setAt} onTake={(row) => take(row)} />
          </div>
        ) : null}
      </div>
    </>
  )
}
