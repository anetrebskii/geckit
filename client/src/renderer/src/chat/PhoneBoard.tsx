import { AssigneeTag } from './Assignee'
import { HereMark, HereNow } from '../ui/Here'
import type { Place } from './places'
import { checklistDone, checklistStopped } from '../../../shared/checklists'
import { AssignSheet, EmployeeAvatar, EmployeeFilter } from '../employees/Employees'
import { ProviderIcon } from './ProviderIcon'
import { TagChips } from './Tags'
import { TagPicker, tagState } from './TagPicker'
import { refsLine, StartAfterPicker } from './TaskRefs'
import { checklistLabel } from './TaskChecklist'
import { LINK_KIND_NAMES, LINK_KINDS, linksOf, parentOf } from '../../../shared/task-links'
import type { SessionLink } from '../../../shared/task-links'
import { ChildrenFilter, TagFilter } from './TaskFilters'
import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { BOARD_COLUMNS, columnOf, goalMet, homeOf, SESSION_STATUSES } from '../../../shared/api'
import type { CardAnswer, ChatSession, SessionCard, SessionStatus } from '../../../shared/api'
import { movedOrder, ordered } from '../../../shared/order'
import { projectColor } from '../../../shared/project-color'
import { tap } from '../tap'
import { Icon } from '../ui/Icon'
import { StatusName } from './PhoneInfo'
import { Menu } from '../ui/Menu'
import { Sheet } from '../ui/Sheet'
import { PhoneScope, ScopeButton } from './PhoneScope'
import { MenuButton } from './PhoneKit'
import { startedLine } from './Request'
import { Ways } from './PhoneShortcuts'
import { macs } from '../macs'
import type { Macs } from '../macs'
import { awayLine, emptyProfile, projectLabel } from './project'
import { cardSays, childNeedingYou, childNeedsLine, running, useNeedsYou, working } from './Tasks'
import { ago, byDay, questionLeft } from './time'
import type { Chat } from './useChat'
import { useBack } from '../phone-back'
import { TaskListStatus, taskListSettled } from './TaskListStatus'

/**
 * The board as an iPhone draws a list: one column at a time under a large
 * title, what asks for an answer gathered at the top with the answer on the
 * row, and a row's status set by swiping it or from the menu a long press
 * opens. See docs/ux/phone-design.md.
 */

/** A column's id, as the board's columns name it. */
type Column = string

// Past this share of a row's width a swipe is a decision rather than a peek, as in Mail.
const FULL = 0.5
const ACTION = 84
const PRESS = 450
// A release faster than this, in px/ms, is a flick; its end is projected this many ms ahead.
const FLICK = 0.35
const PROJECT = 180
// Three asks fit above the fold with the rest of the column still in sight.
const FOLD = 3
// Between two cards, as .phone-cards has it: a card dragged past moves the others by its height and this.
const CARD_GAP = 10
// How near the list's edge a dragged row has to be to scroll it.
const EDGE = 70

/** The card a session waits on, read from its transcript, for answering it from the board. */
interface Waiting {
  readonly item: string
  readonly card: SessionCard
}

export function PhoneBoard({
  chat,
  onNew,
  onScreen,
  onSay,
  onShortcut,
  onShortcuts,
  onSearch,
  onPlace,
}: {
  readonly chat: Chat
  readonly onNew: (how?: 'record') => void
  readonly onScreen: () => void
  /** Say it: what is said to GeckIt, read into orders. */
  readonly onSay: () => void
  /** A shortcut made from this conversation's first message. */
  readonly onShortcut: (session: ChatSession) => void
  /** All shortcuts, over the board: from the bolt in the bar or the end of the New task sheet. */
  readonly onShortcuts: () => void
  readonly onSearch: () => void
  readonly onPlace: (place: Place) => void
}): React.JSX.Element {
  const [shown, setShown] = useState<Column>(() => {
    const kept = localStorage.getItem('phoneColumn')
    return BOARD_COLUMNS.find((one) => one.id === kept)?.id ?? columnOf(undefined).id
  })
  const column = BOARD_COLUMNS.find((one) => one.id === shown) ?? columnOf(undefined)
  const lineup = column.order === 'lineup'
  const show = (column: Column): void => {
    setShown(column)
    localStorage.setItem('phoneColumn', column)
  }
  const [scrolled, setScrolled] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [waiting, setWaiting] = useState<ReadonlyMap<string, Waiting>>(new Map())
  const [pressed, setPressed] = useState<{ readonly session: ChatSession; readonly at: DOMRect } | undefined>()
  const [more, setMore] = useState<ChatSession | undefined>()
  const [renaming, setRenaming] = useState<ChatSession | undefined>()
  const [deleting, setDeleting] = useState<ChatSession | undefined>()
  const [hiding, setHiding] = useState<ChatSession | undefined>()
  const [assigning, setAssigning] = useState<ChatSession | undefined>()
  const [tagging, setTagging] = useState<ChatSession | undefined>()
  const [linking, setLinking] = useState<ChatSession | undefined>()
  // The row whose actions are showing; a touch anywhere else puts it back.
  const [open, setOpen] = useState<string | undefined>()
  const [unfolded, setUnfolded] = useState(false)
  // A day in Done folded away, by its heading, for as long as the app is open.
  const [foldedDays, setFoldedDays] = useState<ReadonlySet<string>>(new Set())
  const foldDay = (heading: string): void => {
    tap('light')
    setFoldedDays((was) => {
      const next = new Set(was)
      if (!next.delete(heading)) next.add(heading)
      return next
    })
  }

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(tick)
  }, [])

  const rows = useMemo(() => {
    const all = chat.sessions.filter((one) => columnOf(one.status).id === column.id && (chat.settings.boardChildren || parentOf(one) === undefined)).sort((one, other) => other.at - one.at)
    const positioned = ordered(all, lineup ? chat.settings.progressOrder : (chat.settings.columnOrders[column.id] ?? []))
    return positioned.toSorted((one, other) => Number(chat.settings.favorites.includes(other.id)) - Number(chat.settings.favorites.includes(one.id)))
  }, [chat.sessions, column.id, lineup, chat.settings.progressOrder, chat.settings.columnOrders, chat.settings.favorites, chat.settings.boardChildren])
  const counts = useMemo(() => {
    const count = new Map<string, number>()
    for (const one of chat.sessions) if (chat.settings.boardChildren || parentOf(one) === undefined) count.set(columnOf(one.status).id, (count.get(columnOf(one.status).id) ?? 0) + 1)
    return count
  }, [chat.sessions, chat.settings.boardChildren])
  const needs = useNeedsYou(lineup ? rows : [], chat.shown.kind === 'session' ? chat.shown.id : undefined, chat.sessions)
  const asking = lineup ? needs : []
  const busy = lineup ? rows.filter((one) => !asking.includes(one) && one.state === 'working') : []
  const background = lineup ? rows.filter((one) => !asking.includes(one) && one.state !== 'working' && working(one)) : []
  const rest = rows.filter((one) => !asking.includes(one) && !busy.includes(one) && !background.includes(one))
  const [ways, setWays] = useState(false)
  const [scoping, setScoping] = useState(false)
  const [limiting, setLimiting] = useState(false)
  const newPress = useRef<number | undefined>(undefined)
  const newHeld = useRef(false)
  const folded = unfolded || asking.length <= FOLD ? 0 : asking.length - FOLD

  // A row held and then moved up or down takes a new place in its column, as a card dragged on the Mac does.
  const [drag, setDrag] = useState<
    { readonly id: string; readonly moved: number; readonly scrolled: number; readonly scroll: number; readonly middles: readonly number[]; readonly height: number } | undefined
  >()
  const restGroup = useRef<HTMLDivElement>(null)
  // Each segment is as wide as its name and count, as UISegmentedControl apportions by content, so no count is cut off; the thumb follows the chosen one.
  const seg = useRef<HTMLDivElement>(null)
  const segCounts = BOARD_COLUMNS.map((one) => counts.get(one.id) ?? 0).join(',')
  useLayoutEffect(() => {
    const bar = seg.current
    if (bar === null) return
    const place = (): void => {
      const on = bar.querySelector<HTMLElement>('button.on')
      const thumb = bar.querySelector<HTMLElement>('.phone-seg-thumb')
      if (on === null || thumb === null || on.offsetWidth === 0) return
      thumb.style.width = `${String(on.offsetWidth)}px`
      thumb.style.transform = `translateX(${String(on.offsetLeft - 2)}px)`
    }
    place()
    // Measured again when the board comes into view or the screen turns, since a hidden bar has no widths.
    const watch = new ResizeObserver(place)
    watch.observe(bar)
    return () => watch.disconnect()
  }, [shown, segCounts, chat.listed])
  const list = useRef<HTMLDivElement>(null)
  const finger = useRef<number | undefined>(undefined)
  const from = drag === undefined ? -1 : rest.findIndex((one) => one.id === drag.id)
  const dy = drag === undefined ? 0 : drag.moved + drag.scrolled
  const landing = drag === undefined ? -1 : drag.middles.filter((middle, at) => at !== from && middle < (drag.middles[from] ?? 0) + dy).length
  const shift = (at: number): number => {
    if (drag === undefined) return 0
    if (at === from) return dy
    const among = at < from ? at : at - 1
    if (at < from && among >= landing) return drag.height
    if (at > from && among < landing) return -drag.height
    return 0
  }
  const lift = (session: ChatSession): void => {
    const boxes = Array.from(restGroup.current?.querySelectorAll(':scope > [data-row]') ?? []).map((one) => one.getBoundingClientRect())
    setPressed(undefined)
    tap('light')
    setDrag({ id: session.id, moved: 0, scrolled: 0, scroll: list.current?.scrollTop ?? 0, middles: boxes.map((box) => box.top + box.height / 2), height: (boxes[rest.indexOf(session)]?.height ?? 0) + CARD_GAP })
  }
  // A row held near the top or the bottom of the list scrolls it, faster the nearer the edge, so it can be carried past what is on the screen.
  const dragging = drag !== undefined
  useEffect(() => {
    if (!dragging) return
    let frame = 0
    const step = (): void => {
      const element = list.current
      const y = finger.current
      if (element !== null && y !== undefined) {
        const box = element.getBoundingClientRect()
        const top = element.parentElement?.querySelector('.phone-seg-bar')?.getBoundingClientRect().bottom ?? box.top
        const speed = y < top + EDGE ? (y - top - EDGE) / 5 : y > box.bottom - EDGE * 1.6 ? (y - box.bottom + EDGE * 1.6) / 5 : 0
        if (speed !== 0) {
          element.scrollTop += speed
          setDrag((was) => (was === undefined ? was : { ...was, scrolled: element.scrollTop - was.scroll }))
        }
      }
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [dragging])
  const drop = (): void => {
    finger.current = undefined
    setDrag(undefined)
    const moved = rest[from]
    if (moved === undefined || landing === from) return
    const others = rest.filter((one) => one !== moved)
    const placed = [...others.slice(0, landing), moved, ...others.slice(landing)]
    let next = 0
    tap('firm')
    const order = rows.map((one) => (asking.includes(one) || busy.includes(one) || background.includes(one) ? one.id : (placed[next++]?.id ?? one.id)))
    if (lineup) chat.change({ progressOrder: [...order, ...chat.settings.progressOrder.filter((id) => !order.includes(id))] })
    else chat.change({ columnOrders: { ...chat.settings.columnOrders, [column.id]: order } })
  }

  // Which card each asking session waits on, asked for again whenever one of them moves.
  const asks = chat.sessions.filter((one) => one.state === 'asks')
  const asksKey = asks.map((one) => `${one.id}:${String(one.at)}`).join(',')
  // A new ask is felt as well as seen, wherever in the app the person is: the board stays under an open conversation.
  const asked = useRef(asks.length)
  useEffect(() => {
    if (asks.length > asked.current) tap('warning')
    asked.current = asks.length
  }, [asks.length])
  useEffect(() => {
    let gone = false
    void Promise.all(
      asks.map(async (one) => {
        const card = await window.geckit.chat.waiting(one.id)
        return card?.kind === 'card' ? ([one.id, { item: card.id, card: card.card }] as const) : undefined
      }),
    ).then((found) => {
      if (!gone) setWaiting(new Map(found.filter((one) => one !== undefined)))
    })
    return () => {
      gone = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asksKey])

  const mark = (session: ChatSession, status: SessionStatus | undefined): void => {
    if (session.status !== status) chat.mark(session.id, status)
  }
  // To the top or the bottom of the column it is in, the way the Mac's card menu moves it.
  const move = (session: ChatSession, to: 'top' | 'bottom'): void => {
    if (lineup) chat.change({ progressOrder: movedOrder(chat.settings.progressOrder, [session.id], to) })
    else chat.change({ columnOrders: { ...chat.settings.columnOrders, [column.id]: movedOrder(rows.map((one) => one.id), [session.id], to) } })
  }
  const favorite = (session: ChatSession): void => {
    const favorites = chat.settings.favorites
    tap('light')
    chat.change({
      favorites: favorites.includes(session.id) ? favorites.filter((id) => id !== session.id) : [...favorites, session.id],
    })
  }
  const answer = (session: ChatSession, answer: CardAnswer): void => {
    const card = waiting.get(session.id)
    if (card === undefined) return
    tap('light')
    window.geckit.chat.answer(session.id, card.item, answer)
  }
  // A row is drawn again only when what it shows changes, so what it calls is read from here at the time.
  const latest = useRef({ mark, answer, lift, drop })
  useEffect(() => {
    latest.current = { mark, answer, lift, drop }
  })

  return (
    <div
      className="phone-board"
      onPointerDownCapture={(event) => {
        if (open !== undefined && !(event.target as Element).closest(`[data-row="${open}"]`)) {
          event.stopPropagation()
          setOpen(undefined)
        }
      }}
    >
      <header className={`phone-bar${scrolled ? ' scrolled' : ''}`}>
        <div className="phone-bar-row">
          <MenuButton />
          <span className="phone-bar-small">Tasks</span>
          {/* How many work against the limit, as the Mac's In progress head says it; full, a new message waits. */}
          {chat.lineup.limit === 0 ? null : (
            <button
              type="button"
              className={`phone-lineup${chat.lineup.working > 0 ? ' said-working' : ''}${chat.full ? ' full' : ''}`}
              aria-label={`${String(chat.lineup.working)} of ${String(chat.lineup.limit)} conversations working across this computer`}
              title="Conversations working across this computer. Background work does not count against the limit."
              onClick={() => {
                tap('light')
                setLimiting(true)
              }}
            >
              <span className="state-dot" />
              {`${String(chat.lineup.working)}/${String(chat.lineup.limit)}`}
            </button>
          )}
          <button type="button" className="phone-icon" aria-label="Search" onClick={onSearch}>
            <Icon name="search" size={24} />
          </button>
          <button type="button" className="phone-icon" aria-label="Say it" onClick={onSay}>
            <Icon name="mic" size={24} />
          </button>
          <button type="button" className="phone-icon" aria-label="The host's screen" onClick={onScreen}>
            <Icon name="display" size={24} />
          </button>
          {/* A long press offers the other ways to start one, as the arrow beside New task does on the Mac. */}
          <button
            type="button"
            className="phone-icon"
            aria-label="New task"
            onContextMenu={(event) => event.preventDefault()}
            onPointerDown={() => {
              newHeld.current = false
              newPress.current = window.setTimeout(() => {
                newHeld.current = true
                tap('light')
                setWays(true)
              }, PRESS)
            }}
            onPointerUp={() => window.clearTimeout(newPress.current)}
            onPointerLeave={() => window.clearTimeout(newPress.current)}
            onClick={() => {
              if (!newHeld.current) onNew()
            }}
          >
            <Icon name="compose" size={24} />
          </button>
        </div>
      </header>

      {/* The title and the columns lie over the top of the list rather than in it, so its scroll indicator starts beside the columns, not the title; the title slides away as the list scrolls. */}
      <div className="phone-top">
        <div className="phone-title-row">
          <h1 className="phone-large">Tasks</h1>
          <HereNow tasks={chat.everyone} onTask={chat.goTo} onPage={onPlace} />
          <span className="phone-title-tools">
            <EmployeeFilter chat={chat} compact />
            <TagFilter chat={chat} />
            <ChildrenFilter chat={chat} />
            <ScopeButton chat={chat} onPress={() => setScoping(true)} />
          </span>
        </div>
        <div className={`phone-seg-bar${scrolled ? ' scrolled' : ''}`}>
          <div ref={seg} className="phone-seg phone-board-seg" role="tablist">
            <span className="phone-seg-thumb" />
            {BOARD_COLUMNS.map((one) => (
              <button
                key={one.id}
                type="button"
                role="tab"
                aria-selected={one.id === shown}
                className={one.id === shown ? 'on' : ''}
                onClick={() => {
                  show(one.id)
                  tap('light')
                }}
              >
                {one.title}
                {chat.listed ? <span className="n">{counts.get(one.id) ?? 0}</span> : null}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div
        ref={list}
        className="phone-list"
        onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 30)}
      >
        <TaskListStatus chat={chat} />
        {!chat.listed && chat.sessions.length === 0 && chat.listProblem === undefined ? (
          <div className="phone-group phone-cards" aria-busy="true" aria-label="Reading the conversations">
            {[0, 1, 2].map((one) => (
              <div key={one} className="phone-row">
                <span className="phone-dot skeleton-dot" />
                <div className="phone-row-text">
                  <div className="skeleton-line" />
                  <div className="skeleton-line short" />
                </div>
              </div>
            ))}
          </div>
        ) : rows.length === 0 && taskListSettled(chat) ? (
          <div className="phone-empty">
            {emptyProfile(chat.settings) === undefined
              ? chat.settings.employeeFilter !== '' || chat.settings.tagFilter.length > 0 ? 'No tasks match these filters' : column.empty
              : `No folders in ${emptyProfile(chat.settings) ?? ''}. Tick some in Settings, Profiles.`}
          </div>
        ) : null}
        {asking.length === 0 ? null : (
          <>
            <div className="phone-head">Needs you</div>
            <div className="phone-group phone-cards">
              {asking.slice(0, asking.length - folded).map((session) => (
                <PhoneRow
                  key={session.id}
                  chat={chat}
                  session={session}
                  now={now}
                  column={shown}
                  open={open === session.id}
                  waiting={waiting.get(session.id)}
                  onOpen={(on) => setOpen(on ? session.id : undefined)}
                  onMark={(status) => latest.current.mark(session, status)}
                  onMore={() => setMore(session)}
                  onPress={(at) => setPressed({ session, at })}
                  onAnswer={(how) => latest.current.answer(session, how)}
                />
              ))}
              {folded === 0 ? null : (
                <button type="button" className="phone-fold" onClick={() => setUnfolded(true)}>
                  {folded} more
                </button>
              )}
            </div>
          </>
        )}
        {[{ heading: 'Working', rows: busy }, { heading: 'In the background', rows: background }].map((group) => group.rows.length === 0 ? null : (
          <Fragment key={group.heading}>
            <div className="phone-head">{group.heading}</div>
            <div className="phone-group phone-cards">
              {group.rows.map((session) => (
                <PhoneRow
                  key={session.id}
                  chat={chat}
                  session={session}
                  now={now}
                  column={shown}
                  open={open === session.id}
                  waiting={undefined}
                  onOpen={(on) => setOpen(on ? session.id : undefined)}
                  onMark={(status) => latest.current.mark(session, status)}
                  onMore={() => setMore(session)}
                  onPress={(at) => setPressed({ session, at })}
                  onAnswer={() => undefined}
                />
              ))}
            </div>
          </Fragment>
        ))}
        {rest.length === 0 ? null : column.byDay === true ? (
          byDay(rest, now).map((day) => (
            <Fragment key={day.heading}>
              <button type="button" className="phone-head phone-day-head" aria-expanded={!foldedDays.has(day.heading)} onClick={() => foldDay(day.heading)}>
                {day.heading}
                <span className="spacer" />
                <span className="n">{day.rows.length}</span>
                <Icon name={foldedDays.has(day.heading) ? 'right' : 'down'} size={13} />
              </button>
              {foldedDays.has(day.heading) ? null : (
                <div className="phone-group phone-cards">
                  {day.rows.map((session) => (
                    <PhoneRow
                      key={session.id}
                      chat={chat}
                      session={session}
                      now={now}
                      column={shown}
                      open={open === session.id}
                      waiting={undefined}
                      onOpen={(on) => setOpen(on ? session.id : undefined)}
                      onMark={(status) => latest.current.mark(session, status)}
                      onMore={() => setMore(session)}
                      onPress={(at) => setPressed({ session, at })}
                      onAnswer={() => undefined}
                    />
                  ))}
                </div>
              )}
            </Fragment>
          ))
        ) : (
          <>
            {asking.length === 0 && busy.length === 0 && background.length === 0 ? null : <div className="phone-head">In your order</div>}
            <div ref={restGroup} className={`phone-group phone-cards${drag === undefined ? '' : ' dragging'}`}>
              {rest.map((session, at) => (
                <PhoneRow
                  key={session.id}
                  chat={chat}
                  session={session}
                  now={now}
                  column={shown}
                  open={open === session.id}
                  waiting={undefined}
                  onOpen={(on) => setOpen(on ? session.id : undefined)}
                  onMark={(status) => latest.current.mark(session, status)}
                  onMore={() => setMore(session)}
                  onPress={(at) => setPressed({ session, at })}
                  onAnswer={() => undefined}
                  onLift={() => latest.current.lift(session)}
                  onDrag={(moved, y) => {
                    finger.current = y
                    setDrag((was) => (was === undefined ? was : { ...was, moved }))
                  }}
                  onDrop={() => latest.current.drop()}
                  shift={shift(at)}
                  lifted={drag?.id === session.id}
                />
              ))}
            </div>
          </>
        )}
      </div>

      {pressed === undefined ? null : (
        <Pressed
          chat={chat}
          session={pressed.session}
          at={pressed.at}
          now={now}
          waiting={waiting.get(pressed.session.id)}
          onAnswer={(how) => answer(pressed.session, how)}
          onMark={(status) => mark(pressed.session, status)}
          onFavorite={() => favorite(pressed.session)}
          onMove={(to) => move(pressed.session, to)}
          onRename={() => setRenaming(pressed.session)}
          onEmployee={pressed.session.question === true || pressed.session.manager === true ? undefined : () => setAssigning(pressed.session)}
          onTags={pressed.session.manager === true ? undefined : () => setTagging(pressed.session)}
          onAfter={pressed.session.manager === true || pressed.session.question === true || pressed.session.number === undefined ? undefined : () => setLinking(pressed.session)}
          onShortcut={() => onShortcut(pressed.session)}
          onHide={() => setHiding(pressed.session)}
          onDelete={() => setDeleting(pressed.session)}
          onClose={() => setPressed(undefined)}
        />
      )}
      {more === undefined ? null : (
        <Menu
          anchor={new DOMRect()}
          title="Status"
          explained
          chosen={more.status ?? ''}
          choices={[
            ...SESSION_STATUSES.map((one) => ({ value: one.status, label: <StatusName status={one.status} label={one.label} />, says: one.why })),
            { value: '', label: <StatusName status="" label="No status" />, says: 'In progress, with nothing marked' },
            { value: 'hide', label: 'Hide from this list', says: 'Asked about first', icon: 'hidden' },
            { value: 'delete', label: 'Delete', says: 'Asked about first', danger: true, icon: 'trash' },
          ]}
          onPick={(value) => {
            if (value === 'hide') setHiding(more)
            else if (value === 'delete') setDeleting(more)
            else mark(more, value === '' ? undefined : (value as SessionStatus))
          }}
          onClose={() => setMore(undefined)}
        />
      )}
      {deleting === undefined ? null : <DeleteSheet session={deleting} chat={chat} onClose={() => setDeleting(undefined)} />}
      {hiding === undefined ? null : <HideSheet session={hiding} chat={chat} onClose={() => setHiding(undefined)} />}
      {tagging === undefined ? null : (
        <TagPicker
          anchor={new DOMRect()}
          catalog={chat.settings.taskTags}
          has={(id) => tagState([chat.everyone.find((one) => one.id === tagging.id)?.tags], id)}
          apply={(change) => window.geckit.chat.tag([tagging.id], change)}
          usedBy={(id) => chat.everyone.filter((one) => one.tags?.includes(id) === true).length}
          onClose={() => setTagging(undefined)}
        />
      )}
      {linking === undefined ? null : (
        <StartAfterPicker
          anchor={new DOMRect()}
          sessions={chat.everyone}
          colors={chat.settings.projectColors}
          self={chat.everyone.find((one) => one.id === linking.id)}
          chosen={linksOf(chat.everyone.find((one) => one.id === linking.id) ?? {}, 'after', 'out').map((one) => one.id)}
          onChange={(after) => window.geckit.chat.link(linking.id, 'after', after)}
          onClose={() => setLinking(undefined)}
        />
      )}
      {assigning === undefined ? null : <AssignSheet chat={chat} session={chat.everyone.find((one) => one.id === assigning.id) ?? assigning} onClose={() => setAssigning(undefined)} />}
      {renaming === undefined ? null : <Rename session={renaming} chat={chat} onClose={() => setRenaming(undefined)} />}
      {ways ? (
        <Ways
          chat={chat}
          onWay={(way) => {
            if (way === 'write') onNew()
            if (way === 'say') onSay()
            if (way === 'record') onNew('record')
          }}
          onShortcuts={onShortcuts}
          onClose={() => setWays(false)}
        />
      ) : null}
      {limiting ? (
        <Menu
          anchor={new DOMRect()}
          title="Conversations working at once"
          chosen={String(chat.settings.workingAtOnce)}
          choices={[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((count) => ({ value: String(count), label: count === 0 ? 'No limit' : String(count) }))}
          onPick={(value) => chat.change({ workingAtOnce: Number(value) })}
          onClose={() => setLimiting(false)}
        />
      ) : null}
      {scoping ? <PhoneScope chat={chat} onClose={() => setScoping(false)} /> : null}
    </div>
  )
}

/** What a swipe each way does in a column, the way into another column. */
function swipes(column: Column): { readonly lead: { status: SessionStatus | undefined; label: string; tone: string }; readonly trail: { status: SessionStatus | undefined; label: string; tone: string } } {
  if (column === 'todo') return { lead: { status: undefined, label: 'In progress', tone: 'back' }, trail: { status: 'done', label: 'Done', tone: 'done' } }
  if (column === 'done' || column === 'archived') return { lead: { status: undefined, label: 'In progress', tone: 'back' }, trail: { status: 'todo', label: 'To do', tone: 'todo' } }
  return { lead: { status: 'todo', label: 'To do', tone: 'todo' }, trail: { status: 'done', label: 'Done', tone: 'done' } }
}

export function RowBody({
  chat,
  session,
  now,
  waiting,
  onAnswer,
}: {
  readonly chat: Chat
  readonly session: ChatSession
  readonly now: number
  readonly waiting: Waiting | undefined
  readonly onAnswer?: (how: CardAnswer) => void
}): React.JSX.Element {
  const card = session.state === 'asks' ? waiting?.card : undefined
  // A conversation on a host out of reach is still working there; its card says so in place of what it last said, which may be old.
  const away = session.state === 'working' ? awayLine(session) : undefined
  const up = parentOf(session)
  const parent = up === undefined ? undefined : chat.sessions.find((one) => one.id === up)
  const started = startedLine(chat.sessions, session.id)
  const asking = ((child) => (child === undefined ? undefined : childNeedsLine(child)))(childNeedingYou(session, chat.sessions))
  const said = cardSays(session)
  const stands = away !== undefined ? { words: away, tone: 'said-away' } : session.state === 'asks' ? { words: card?.title ?? 'Needs an answer', tone: 'said-asks' } : asking !== undefined && said?.tone !== 'said-asks' ? { words: asking, tone: 'said-asks' } : said
  // The state before it already says it is working, and the command under it what it asks.
  const detail = away !== undefined || card !== undefined ? '' : stands?.tone === 'said-working' ? session.stands.replace(/^Working( - |$)/, '') : session.stands
  const background = session.tasks?.filter(running).length ?? 0
  const queued = session.queued?.length ?? 0
  const goal = session.goal?.condition ?? session.goalMet
  const employee = session.question === true || session.manager === true ? undefined : chat.employeesById.get(session.employeeId ?? '')
  const tags = chat.tagsOf(session)
  // With an answer to give, the buttons are the last line, and nothing can share it.
  const marked = card !== undefined || tags.length > 0 || session.status === 'blocked'
  return (
    <div className={`phone-card${marked ? '' : ` bare${employee === undefined ? '' : ' staffed'}`}`}>
      <div className="phone-card-head">
        {chat.settings.favorites.includes(session.id) ? <Icon name="star" size={13} className="phone-row-star" /> : null}
        {session.number === undefined ? null : <span className="phone-row-number">{`T-${String(session.number)}`}</span>}
        <span className="phone-card-place" style={{ color: `var(--project-${String(projectColor(homeOf(session), chat.settings))})` }}>
          {projectLabel(homeOf(session))}
        </span>
        <span className="phone-row-time">{session.question === true ? (questionLeft(session, now) ?? '') : ago(session.at, now)}</span>
        <AssigneeTag person={session.assignee} />
      </div>
      <span className="phone-row-title">{session.title}</span>
      {stands === undefined && detail === '' ? null : (
        <div className="phone-row-said">
          {stands === undefined ? null : (
            <span className={`state-said ${stands.tone}`}>
              <span className="state-dot" />
              {stands.words}
            </span>
          )}
          {stands === undefined ? detail : ` ${detail}`}
        </div>
      )}
      {card?.detail === undefined ? null : <div className="phone-row-cmd">{card.detail}</div>}
      {background === 0 && queued === 0 ? null : (
        <div className="phone-card-runs">
          {background === 0 ? null : (
            <span className="state-said said-background">
              <span className="state-dot" />
              {background} in the background
            </span>
          )}
          {queued === 0 ? null : <span>{queued} queued</span>}
        </div>
      )}
      {session.checklist !== undefined && session.checklist.items.length > 0 ? (
        <div className={`board-card-goal${checklistDone(session.checklist) ? ' met' : ''}`}>
          <Icon name={checklistDone(session.checklist) ? 'done' : 'goal'} size={13} />
          <span>{checklistLabel(session.checklist, checklistStopped(session.status))}</span>
        </div>
      ) : goal === undefined ? null : (
        <div className={`board-card-goal${goalMet(session) ? ' met' : ''}`}>
          <Icon name={goalMet(session) ? 'done' : 'goal'} size={13} />
          <span>{goalMet(session) ? (goal === '' ? 'Goal reached' : `Goal reached: ${goal}`) : goal}</span>
        </div>
      )}
      {parent === undefined ? null : (
        <div className="phone-row-from">
          {LINK_KINDS.from.out} <b>{parent.number === undefined ? parent.title : `T-${String(parent.number)} ${parent.title}`}</b>
        </div>
      )}
      {started === undefined ? null : <div className="phone-row-from">{started}</div>}
      {session.status === 'done' || session.status === 'archived'
        ? null
        : LINK_KIND_NAMES.filter((kind) => LINK_KINDS[kind].line).flatMap((kind) => (['out', 'in'] as const).map((way) => <PhoneRefs key={`${kind}-${way}`} word={LINK_KINDS[kind][way]} refs={linksOf(session, kind, way)} />))}
      <div className="phone-card-foot">
        <span className="phone-card-marks">
          {session.status === 'blocked' ? <span className="phone-row-tag blocked">Blocked</span> : null}
          <TagChips tags={tags} />
        </span>
        <span className="phone-row-by">
          {chat.showProviders ? <ProviderIcon id={session.id} transport={session.transport} /> : null}
          {employee === undefined ? null : <span className="phone-row-employee" role="img" aria-label={`Employee: ${employee.name}`}><EmployeeAvatar employee={employee} /></span>}
        </span>
      </div>
      {card === undefined || onAnswer === undefined ? null : card.kind === 'permission' ? (
        <div className="phone-row-answer">
          <button type="button" className="phone-button grey" onClick={() => onAnswer('no')}>
            No
          </button>
          <button type="button" className="phone-button fill" onClick={() => onAnswer('once')}>
            Allow once
          </button>
        </div>
      ) : null}
    </div>
  )
}

/** "Blocked by T-140 Fix login": the row opens its own conversation, so the other task is only named here. */
function PhoneRefs({ word, refs }: { readonly word: string; readonly refs: readonly SessionLink[] }): React.JSX.Element | null {
  const line = refsLine(refs)
  if (line === undefined) return null
  if (line.first.deleted === true) return <div className="phone-row-from lost">{`${word} a deleted task`}</div>
  return (
    <div className="phone-row-from">
      {word} <b>{line.first.number === undefined ? line.first.title : `T-${String(line.first.number)} ${line.first.title}`}</b>{line.more}
    </div>
  )
}

const parentTitle = (chat: Chat, session: ChatSession): string | undefined =>
  ((up) => (up === undefined ? undefined : chat.sessions.find((one) => one.id === up)?.title))(parentOf(session))

// Typing, and every line streaming into an open conversation, change `chat` without changing anything a row shows.
const PhoneRow = memo(
  Row,
  (was, now) =>
    was.chat.showProviders === now.chat.showProviders &&
    was.session === now.session &&
    was.chat.tagsOf(was.session) === now.chat.tagsOf(now.session) &&
    was.chat.employeesById.get(was.session.employeeId ?? '') === now.chat.employeesById.get(now.session.employeeId ?? '') &&
    was.now === now.now &&
    was.column === now.column &&
    was.open === now.open &&
    was.waiting === now.waiting &&
    was.shift === now.shift &&
    was.lifted === now.lifted &&
    (was.onLift === undefined) === (now.onLift === undefined) &&
    (was.chat.settings === now.chat.settings ||
      (was.chat.settings.favorites.includes(was.session.id) === now.chat.settings.favorites.includes(now.session.id) &&
        projectColor(homeOf(was.session), was.chat.settings) === projectColor(homeOf(now.session), now.chat.settings))) &&
    (was.chat.sessions === now.chat.sessions ||
      (parentTitle(was.chat, was.session) === parentTitle(now.chat, now.session) &&
        startedLine(was.chat.sessions, was.session.id) === startedLine(now.chat.sessions, now.session.id) &&
        childNeedingYou(was.session, was.chat.sessions) === childNeedingYou(now.session, now.chat.sessions))),
)

function Row({
  chat,
  session,
  now,
  column,
  open,
  waiting,
  onOpen,
  onMark,
  onMore,
  onPress,
  onAnswer,
  onLift,
  onDrag,
  onDrop,
  shift = 0,
  lifted = false,
}: {
  readonly chat: Chat
  readonly session: ChatSession
  readonly now: number
  readonly column: Column
  readonly open: boolean
  readonly waiting: Waiting | undefined
  readonly onOpen: (on: boolean) => void
  readonly onMark: (status: SessionStatus | undefined) => void
  readonly onMore: () => void
  readonly onPress: (at: DOMRect) => void
  readonly onAnswer: (how: CardAnswer) => void
  readonly onLift?: (() => void) | undefined
  readonly onDrag?: (moved: number, y: number) => void
  readonly onDrop?: () => void
  readonly shift?: number
  readonly lifted?: boolean
}): React.JSX.Element {
  const [x, setX] = useState(0)
  const [moving, setMoving] = useState(false)
  const touch = useRef<{ x: number; y: number; from: number; way?: 'side' | 'down'; timer: number; pressed: boolean; lifting?: boolean; at: number; t: number; v: number } | undefined>(undefined)
  const row = useRef<HTMLDivElement>(null)
  // React's touch listeners are passive, and only a non-passive one can keep the list still under a sideways swipe.
  useEffect(() => {
    const element = row.current
    if (element === null) return
    const hold = (event: TouchEvent): void => {
      if (touch.current?.way === 'side' || touch.current?.pressed === true) event.preventDefault()
    }
    element.addEventListener('touchmove', hold, { passive: false })
    return () => element.removeEventListener('touchmove', hold)
  }, [])
  const { lead, trail } = swipes(column)
  // Measured when a finger lands on it; the row is as wide as the list.
  const [width, setWidth] = useState(360)
  const [committed, setCommitted] = useState(false)
  // Closed from outside by a touch on another row, which leaves only this row's own moves to show.
  const offset = open || moving || committed ? x : 0

  // A flick decides by where it was headed, as UIKit projects a released finger, so a quick swipe back closes the row however far it was.
  const settle = (at: number, v: number): void => {
    setMoving(false)
    const flick = Math.abs(v) > FLICK ? Math.sign(v) : 0
    const end = at + v * PROJECT
    if (flick !== 0 && Math.sign(at) !== 0 && flick !== Math.sign(at)) {
      setX(0)
      onOpen(false)
    } else if (at < -width * FULL) {
      tap('firm')
      setCommitted(true)
      setX(-width)
      setTimeout(() => onMark(trail.status), 220)
    } else if (at > width * FULL) {
      tap('firm')
      setCommitted(true)
      setX(width)
      setTimeout(() => onMark(lead.status), 220)
    } else if (end < -48) {
      setX(-ACTION * 2)
      onOpen(true)
    } else if (end > 48) {
      setX(ACTION + 12)
      onOpen(true)
    } else {
      setX(0)
      onOpen(false)
    }
  }

  const full = offset < -width * FULL
  const leadFull = offset > width * FULL

  return (
    <div className={`phone-swipe${lifted ? ' lifted' : ''}`} data-row={session.id} style={shift === 0 ? undefined : { transform: `translateY(${String(shift)}px)` }}>
      <div className="phone-actions lead" style={{ width: Math.max(0, offset) }}>
        <button type="button" className={`phone-action ${lead.tone}`} style={{ width: leadFull ? '100%' : ACTION + 12 }} onClick={() => onMark(lead.status)}>
          {lead.label}
        </button>
      </div>
      <div className="phone-actions trail" style={{ width: Math.max(0, -offset) }}>
        {full ? null : (
          <button
            type="button"
            className="phone-action more"
            onClick={() => {
              onOpen(false)
              onMore()
            }}
          >
            <Icon name="more" size={20} />
            More
          </button>
        )}
        <button type="button" className={`phone-action ${trail.tone}`} style={{ width: full ? '100%' : ACTION }} onClick={() => onMark(trail.status)}>
          {trail.tone === 'done' ? <Icon name="check" size={20} /> : null}
          {trail.label}
        </button>
      </div>
      <div
        ref={row}
        className={`phone-row${chat.settings.favorites.includes(session.id) ? ' starred' : ''}${session.state === 'asks' ? ' asks' : ''}${moving ? ' moving' : ''}`}
        role="button"
        tabIndex={0}
        style={{ transform: `translateX(${String(offset)}px)` }}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') chat.show(session)
        }}
        onPointerDown={(event) => {
          if ((event.target as Element).closest('button') !== null) return
          const target = event.currentTarget
          setWidth(target.offsetWidth)
          touch.current = {
            x: event.clientX,
            y: event.clientY,
            from: offset,
            pressed: false,
            at: offset,
            t: event.timeStamp,
            v: 0,
            timer: window.setTimeout(() => {
              if (touch.current === undefined || touch.current.way !== undefined) return
              touch.current.pressed = true
              tap('light')
              onPress(target.getBoundingClientRect())
            }, PRESS),
          }
        }}
        onPointerMove={(event) => {
          const held = touch.current
          if (held === undefined) return
          if (held.pressed) {
            if (onLift === undefined) return
            const dy = event.clientY - held.y
            if (held.lifting !== true && Math.abs(dy) > 8) {
              held.lifting = true
              event.currentTarget.setPointerCapture(event.pointerId)
              onLift()
            }
            if (held.lifting === true) onDrag?.(dy, event.clientY)
            return
          }
          const dx = event.clientX - held.x
          const dy = event.clientY - held.y
          if (held.way === undefined && Math.hypot(dx, dy) > 8) {
            window.clearTimeout(held.timer)
            held.way = Math.abs(dx) > Math.abs(dy) ? 'side' : 'down'
            if (held.way === 'side') {
              event.currentTarget.setPointerCapture(event.pointerId)
              setMoving(true)
            }
          }
          if (held.way !== 'side') return
          const at = Math.max(-width, Math.min(width, held.from + dx))
          const dt = event.timeStamp - held.t
          if (dt > 0) held.v = held.v * 0.2 + ((at - held.at) / dt) * 0.8
          held.at = at
          held.t = event.timeStamp
          setX(at)
        }}
        onPointerUp={(event) => {
          const held = touch.current
          touch.current = undefined
          if (held === undefined) return
          window.clearTimeout(held.timer)
          if (held.pressed) {
            if (held.lifting === true) onDrop?.()
            return
          }
          if (held.way === 'side') settle(held.at, event.timeStamp - held.t > 80 ? 0 : held.v)
          else if (held.way === undefined) {
            if (open) settle(0, 0)
            else chat.show(session)
          }
        }}
        onPointerCancel={() => {
          const held = touch.current
          touch.current = undefined
          if (held === undefined) return
          window.clearTimeout(held.timer)
          if (held.lifting === true) onDrop?.()
          if (held.way === 'side') settle(held.at, 0)
        }}
      >
        <RowBody chat={chat} session={session} now={now} waiting={waiting} onAnswer={onAnswer} />
        <HereMark task={session.id} />
      </div>
    </div>
  )
}

/** A long-pressed row, lifted over the blurred list, with what can be done to it under it. */
function Pressed({
  chat,
  session,
  at,
  now,
  waiting,
  onAnswer,
  onMark,
  onFavorite,
  onMove,
  onRename,
  onEmployee,
  onTags,
  onAfter,
  onShortcut,
  onHide,
  onDelete,
  onClose,
}: {
  readonly chat: Chat
  readonly session: ChatSession
  readonly at: DOMRect
  readonly now: number
  readonly waiting: Waiting | undefined
  readonly onAnswer: (how: CardAnswer) => void
  readonly onMark: (status: SessionStatus | undefined) => void
  readonly onFavorite: () => void
  readonly onMove: (to: 'top' | 'bottom') => void
  readonly onRename: () => void
  readonly onEmployee?: (() => void) | undefined
  readonly onTags?: (() => void) | undefined
  readonly onAfter?: (() => void) | undefined
  readonly onShortcut: () => void
  readonly onHide: () => void
  readonly onDelete: () => void
  readonly onClose: () => void
}): React.JSX.Element {
  const menu = useRef<HTMLDivElement>(null)
  useBack(onClose, menu)
  const [top, setTop] = useState<number | undefined>()
  useEffect(() => {
    const height = menu.current?.offsetHeight ?? 0
    const below = at.bottom + 8
    setTop(below + height < window.innerHeight - 20 ? below : Math.max(60, at.top - height - 8))
  }, [at])
  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])

  const pick = (then: () => void): void => {
    onClose()
    then()
  }
  const permission = session.state === 'asks' && waiting?.card.kind === 'permission'
  const is = (status: SessionStatus | undefined): boolean => session.status === status

  return createPortal(
    <>
      <div className="phone-veil" onClick={onClose} />
      <div className="phone-lifted" style={{ left: at.left, top: at.top, width: at.width }}>
        <div className={`phone-row${session.state === 'asks' ? ' asks' : ''}`}>
          <RowBody chat={chat} session={session} now={now} waiting={waiting} />
        </div>
      </div>
      <div
        ref={menu}
        className="phone-menu"
        role="menu"
        style={{ left: Math.min(at.left + 8, window.innerWidth - 262), top: top ?? -9999, visibility: top === undefined ? 'hidden' : 'visible' }}
      >
        {permission ? (
          <>
            <button type="button" role="menuitem" className="accent" onClick={() => pick(() => onAnswer('once'))}>
              Allow once
            </button>
            <button type="button" role="menuitem" onClick={() => pick(() => onAnswer('session'))}>
              Allow this session
            </button>
            <button type="button" role="menuitem" onClick={() => pick(() => onAnswer('no'))}>
              No
            </button>
            <div className="gap" />
          </>
        ) : null}
        {SESSION_STATUSES.map((one) => (
          <button key={one.status} type="button" role="menuitem" onClick={() => pick(() => onMark(is(one.status) ? undefined : one.status))}>
            <StatusName status={one.status} label={one.label} />
            {is(one.status) ? <Icon name="check" size={16} /> : null}
          </button>
        ))}
        <button type="button" role="menuitem" onClick={() => pick(() => onMark(undefined))}>
          <StatusName status="" label="No status" />
          {session.status === undefined ? <Icon name="check" size={16} /> : null}
        </button>
        <div className="gap" />
        <button type="button" role="menuitem" onClick={() => pick(() => onMove('top'))}>
          Move to top
          <Icon name="ahead" size={16} />
        </button>
        <button type="button" role="menuitem" onClick={() => pick(() => onMove('bottom'))}>
          Move to bottom
          <Icon name="behind" size={16} />
        </button>
        <div className="gap" />
        <button type="button" role="menuitem" onClick={() => pick(onFavorite)}>
          {chat.settings.favorites.includes(session.id) ? 'Remove from favorites' : 'Add to favorites'}
          <Icon name="star" size={16} />
        </button>
        <button type="button" role="menuitem" onClick={() => pick(onRename)}>
          Rename
          <Icon name="pencil" size={16} />
        </button>
        {onEmployee === undefined ? null : (
          <button type="button" role="menuitem" onClick={() => pick(onEmployee)}>
            {session.employeeId === undefined ? 'Assign employee...' : 'Change employee...'}
            <Icon name="plus" size={16} />
          </button>
        )}
        {onTags === undefined ? null : (
          <button type="button" role="menuitem" onClick={() => pick(onTags)}>
            Tags...
            <Icon name="tag" size={16} />
          </button>
        )}
        {onAfter === undefined ? null : (
          <button type="button" role="menuitem" onClick={() => pick(onAfter)}>
            {`${LINK_KINDS.after.out}...`}
            <Icon name="link" size={16} />
          </button>
        )}
        <button type="button" role="menuitem" onClick={() => pick(onShortcut)}>
          Make a shortcut
          <Icon name="bolt" size={16} />
        </button>
        {session.state === 'working' ? (
          <button type="button" role="menuitem" onClick={() => pick(() => window.geckit.chat.stop(session.id))}>
            Stop
            <Icon name="stop" size={16} />
          </button>
        ) : null}
        <div className="gap" />
        <button type="button" role="menuitem" onClick={() => pick(onHide)}>
          Hide from this list
          <Icon name="hidden" size={16} />
        </button>
        <button type="button" role="menuitem" className="danger" onClick={() => pick(onDelete)}>
          Delete
          <Icon name="trash" size={16} />
        </button>
      </div>
    </>,
    document.body,
  )
}

export function HideSheet({ session, chat, onClose }: { readonly session: ChatSession; readonly chat: Chat; readonly onClose: () => void }): React.JSX.Element {
  return (
    <Menu
      anchor={new DOMRect()}
      title={`Hide "${session.title === '' ? 'Untitled' : session.title}"?`}
      choices={[{ value: 'hide', label: 'Hide', says: 'Kept on the host; Settings, Hidden conversations brings it back' }]}
      onPick={() => chat.hide(session.id)}
      onClose={onClose}
    />
  )
}

export function DeleteSheet({ session, chat, onClose }: { readonly session: ChatSession; readonly chat: Chat; readonly onClose: () => void }): React.JSX.Element {
  return (
    <Menu
      anchor={new DOMRect()}
      title={`Delete "${session.title === '' ? 'Untitled' : session.title}"?`}
      choices={[{ value: 'delete', label: 'Delete', says: 'Nothing anywhere keeps a copy', danger: true }]}
      onPick={() => chat.remove([session.id])}
      onClose={onClose}
    />
  )
}

export function Rename({ session, chat, onClose }: { readonly session: ChatSession; readonly chat: Chat; readonly onClose: () => void }): React.JSX.Element {
  return (
    <RenameAlert
      name={session.title}
      canSave={(name) => name !== '' && name !== session.title}
      onSave={(name) => chat.rename(session.id, name)}
      onClose={onClose}
    />
  )
}

/** Rename as the phone's own apps ask it: a small alert over the middle of what the keyboard leaves, with Cancel and a bold Save that waits for a new name. */
function RenameAlert({
  name,
  placeholder,
  note,
  canSave,
  onSave,
  onClose,
}: {
  readonly name: string
  readonly placeholder?: string
  readonly note?: string
  readonly canSave: (name: string) => boolean
  readonly onSave: (name: string) => void
  readonly onClose: () => void
}): React.JSX.Element {
  const [given, setGiven] = useState(name)
  const ready = canSave(given.trim())
  const save = (): void => {
    if (!ready) return
    onSave(given.trim())
    onClose()
  }
  return createPortal(
    <div className="rename-alert-scrim">
      <div className="rename-alert" role="alertdialog" aria-label="Rename">
        <div className="rename-alert-text">
          <div className="rename-alert-title">Rename</div>
          {note === undefined ? null : <div className="rename-alert-note">{note}</div>}
          <div className="sheet-field">
            <input
              value={given}
              placeholder={placeholder}
              autoFocus
              enterKeyHint="done"
              onChange={(event) => setGiven(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') save()
                if (event.key === 'Escape') onClose()
              }}
            />
            {given === '' ? null : (
              <button type="button" className="sheet-field-clear" aria-label="Clear" onPointerDown={(event) => event.preventDefault()} onClick={() => setGiven('')}>
                <Icon name="close" size={12} />
              </button>
            )}
          </div>
        </div>
        <div className="rename-alert-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="default" disabled={!ready} onPointerDown={(event) => event.preventDefault()} onClick={save}>
            Save
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Every Mac this phone is paired with, the favorites first; a row switches to its Mac, its star and its menu change it. */
export function MacList({
  paired,
  onChange,
  onClose,
}: {
  readonly paired: ReturnType<Macs['list']>
  readonly onChange: () => void
  readonly onClose: () => void
}): React.JSX.Element {
  const [acting, setActing] = useState<number | undefined>()
  const [renaming, setRenaming] = useState<number | undefined>()
  const list = macs()
  const rows = paired.map((mac, at) => ({ ...mac, at }))
  const chosen = acting === undefined ? undefined : paired[acting]
  const named = renaming === undefined ? undefined : paired[renaming]

  return (
    <>
      <Sheet title="Hosts this phone is paired with" onClose={onClose}>
        <div className="sheet-list">
          {rows.map((mac) => (
            <div key={mac.at} className="sheet-option phone-mac">
              <button
                type="button"
                className="phone-mac-name"
                onClick={() => {
                  onClose()
                  if (!mac.current) list?.switchTo(mac.at)
                }}
              >
                <span className="label">{mac.name}</span>
                {mac.current ? <Icon name="check" size={16} /> : null}
              </button>
              <button type="button" className="phone-mac-more" aria-label={`More for ${mac.name}`} onClick={() => setActing(mac.at)}>
                <Icon name="more" size={20} />
              </button>
            </div>
          ))}
        </div>
        <div className="sheet-list phone-mac-add">
          {list?.servers === undefined ? null : <button type="button" className="sheet-option" onClick={() => { onClose(); list.servers?.() }}><span className="sheet-words"><span className="label">Connect to a server</span><span className="says">Enter a temporary code from its GeckIt CLI</span></span></button>}
          <button
            type="button"
            className="sheet-option"
            onClick={() => {
              onClose()
              list?.add()
            }}
          >
            <span className="sheet-words">
              <span className="label">Add a host</span>
              <span className="says">Scan the code in its GeckIt Settings</span>
            </span>
          </button>
        </div>
      </Sheet>
      {acting === undefined || chosen === undefined ? null : (
        <Menu
          anchor={new DOMRect()}
          title={chosen.name}
          choices={[
            { value: 'rename', label: 'Rename' },
            ...(paired.length > 1 ? [{ value: 'forget', label: 'Forget', says: 'Scanning its code again brings it back', danger: true }] : []),
          ]}
          onPick={(value) => {
            if (value === 'rename') setRenaming(acting)
            else if (value === 'forget') {
              list?.forget(acting)
              onChange()
            }
          }}
          onClose={() => setActing(undefined)}
        />
      )}
      {renaming === undefined || named === undefined ? null : (
        <RenameMac
          name={named.name}
          onSave={(name) => {
            list?.rename(renaming, name)
            onChange()
          }}
          onClose={() => setRenaming(undefined)}
        />
      )}
    </>
  )
}

function RenameMac({
  name,
  onSave,
  onClose,
}: {
  readonly name: string
  readonly onSave: (name: string) => void
  readonly onClose: () => void
}): React.JSX.Element {
  return (
    <RenameAlert
      name={name}
      placeholder="The name the host gives itself"
      note="Left empty, it goes back to the name the host gives itself."
      canSave={(given) => given !== name}
      onSave={onSave}
      onClose={onClose}
    />
  )
}
