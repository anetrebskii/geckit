import { useAccount } from '../own-account'
import { AssigneeTag, personChoices, personKey } from './Assignee'
import { HereMark, HereNow } from '../ui/Here'
import type { Place } from './places'
import { modelLabel, useProviderModels } from '../provider-models'
import { typed } from '../time-marks'
import { EmployeeCardAssign, EmployeeFilter, EmployeeSelect } from '../employees/Employees'
import type { Employee } from '../../../shared/employees'
import { ProviderIcon } from './ProviderIcon'
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { assistantFor, ANYWHERE, BOARD_COLUMNS, columnOf, columnShown, goalMet, homeOf, letsGo, SESSION_STATUSES, shownProjects, taskNumber } from '../../../shared/api'
import type { ChatSession, ReasoningEffort, RecordedFrame, SessionImage, SessionProvider, SessionStatus } from '../../../shared/api'
import { landingIndex, movedOrder, ordered } from '../../../shared/order'
import { resolvedModel } from '../../../shared/model-details'
import { isCodexProvider, llmProviderInfo, modelPreference, providerModel, providerReasoning, reasoningPreference, selectableProviders } from '../../../shared/providers'
import { clock, MOST_FRAMES, recordedNote, thinFrames } from '../../../shared/recording'
import { projectColor } from '../../../shared/project-color'
import { dictate, languageCode } from '../dictate'
import { ON_PHONE } from '../on-phone'
import { asImage, canShow } from '../pictures'
import { hostOf, isRemote, outOfReach, outOfReachLine } from '../../../shared/hosts'
import type { HostView } from '../../../shared/hosts'
import { Icon } from '../ui/Icon'
import { Menu } from '../ui/Menu'
import { Sheet } from '../ui/Sheet'
import { MOD, said } from '../ui/Shortcuts'
import { DeleteChats } from './DeleteChats'
import { NameField } from './NameField'
import { DictatingStrip, KeptRecording, PhoneDictationStatus, useDictation } from './MessageControls'
import { ChecklistField } from './ChecklistField'
import { checklistLabel } from './TaskChecklist'
import type { TaskChecklist } from '../../../shared/checklists'
import { checklistDone, checklistGoal, checklistStopped, copyChecklist, defaultChecklist, newItem } from '../../../shared/checklists'
import { PhoneProject } from './PhoneProject'
import { PhoneRecord } from './PhoneRecord'
import { Preview } from './Preview'
import { From, originFor, startedLine, StartedMenu } from './Request'
import { Projects } from './Projects'
import { queueWhy } from './Queued'
import { HostTag } from './HostTag'
import { emptyProfile, hostName, projectLabel, projectName, tint } from './project'
import { STATUS_ICONS, Views } from './Sidebar'
import { TagChips } from './Tags'
import { TagPicker, tagState } from './TagPicker'
import { LinkLines, TaskNumber } from './TaskRefs'
import { parentOf } from '../../../shared/task-links'
import { TagsChoice } from './TaskTags'
import type { TaskTag } from '../../../shared/api'
import { BoardSearch } from './Switcher'
import type { Seek } from './Switcher'
import { cardSays, childNeedsLine, childrenNeedingYou, running, useNeedsYou, working } from './Tasks'
import { shortUrl } from '../../../shared/links'
import type { Link } from '../../../shared/links'
import { ago, byDay } from './time'
import type { Chat } from './useChat'
import { TaskListStatus, taskListSettled } from './TaskListStatus'
import { TagFilter, TaskFilters } from './TaskFilters'
import { popsOut } from './solo'

/**
 * The conversations as cards in columns, by how each stands.
 *
 * The same conversations as the list, seen from the side that matters when
 * several are running at once: what is still going, what is finished and
 * waiting to be looked at, and what is over. A card is dragged from one column
 * to the next, which is the same as marking it, and pressing one opens the
 * conversation itself over the board.
 */

/** Before which card of a column the pointer is, counting the cards in the part kept in the person's order; among tiles, where in the row too. */
function landingAt(column: HTMLElement, x: number, y: number, tiled: boolean): number {
  const cards = [...column.querySelectorAll<HTMLElement>('[data-kept] [data-card]')]
  return landingIndex(cards.map((card) => card.getBoundingClientRect()), x, y, tiled)
}

/** The bar across the top in both views, so switching between them changes only what is below it. */
export function TopBar({
  chat,
  onNew,
  onSeek,
  onPlace,
}: {
  readonly chat: Chat
  readonly onNew: () => void
  readonly onPlace: (place: Place) => void
  /** A conversation opened on something said in it, marked there as the search panel marks it. */
  readonly onSeek: (seek: Seek) => void
}): React.JSX.Element {
  const [ways, setWays] = useState<DOMRect | undefined>()
  return (
    <div className="board-head drag">
      <div className="board-views no-drag" role="group" aria-label="View controls">
        <Views chat={chat} />
      </div>
      {ON_PHONE ? <><Projects chat={chat} /><EmployeeFilter chat={chat} /><TagFilter chat={chat} /></> : <TaskFilters chat={chat} />}
      <BoardSearch chat={chat} onSeek={onSeek} />
      <span className="spacer" />
      <HereNow tasks={chat.everyone} onTask={chat.goTo} onPage={onPlace} />
      {/* Writing it is the usual way; the arrow offers the others, each saying what it does, so recording and speaking read as ways to start a task. */}
      <span className="board-split no-drag">
        <button type="button" className="new-session board-new" onClick={onNew}>
          <Icon name="plus" />
          New task
          <span className="keys">{MOD}+N</span>
        </button>
        <button
          type="button"
          className={`board-more${ways === undefined ? '' : ' on'}`}
          aria-label="Other ways to start a task"
          aria-haspopup="menu"
          title="Other ways to start a task"
          onClick={(event) => setWays(event.currentTarget.parentElement?.getBoundingClientRect())}
        >
          <Icon name="down" size={11} />
        </button>
      </span>
      {ways === undefined ? null : (
        <Menu
          anchor={ways}
          explained
          choices={[
            { value: 'write', icon: 'pencil', label: 'Write it', says: `The form: folder, what to do, a goal. ${MOD}+N` },
            {
              value: 'record',
              icon: 'display',
              label: 'Record the screen',
              says: `Show it and talk. The recording becomes the task. ${said(ANYWHERE.record)}`,
            },
            {
              value: 'say',
              icon: 'mic',
              label: 'Say it',
              says: `Tell GeckIt what to start, answer or mark. ${said(ANYWHERE.orders)}`,
            },
          ]}
          onPick={(way) => {
            if (way === 'write') onNew()
            if (way === 'record') window.geckit.voice.record()
            if (way === 'say') window.geckit.voice.orders()
          }}
          onClose={() => setWays(undefined)}
        />
      )}
    </div>
  )
}

type BoardChat = Pick<Chat, 'employees' | 'refresh' | 'employeesById' | 'sessions' | 'everyone' | 'settings' | 'hosts' | 'lineup' | 'shown' | 'showProviders' | 'show' | 'goTo' | 'followParent' | 'change' | 'rename' | 'hide' | 'mark' | 'terminal' | 'copyTerminal' | 'letGo' | 'remove' | 'root' | 'listed' | 'listLoading' | 'listProblem' | 'listStatus' | 'tagsOf'>

interface BoardProps {
  readonly chat: BoardChat
  readonly onShortcutFrom: (session: ChatSession) => void
}

export function Board({ chat, onShortcutFrom }: BoardProps): React.JSX.Element {
  const latest = useRef({ chat, onShortcutFrom })
  useEffect(() => {
    latest.current = { chat, onShortcutFrom }
  })
  const actions = useMemo<Pick<BoardChat, 'refresh' | 'show' | 'goTo' | 'followParent' | 'change' | 'rename' | 'hide' | 'mark' | 'terminal' | 'copyTerminal' | 'letGo' | 'remove'>>(() => ({
    refresh: () => latest.current.chat.refresh(),
    followParent: (id, on) => latest.current.chat.followParent(id, on),
    show: (session) => latest.current.chat.show(session),
    goTo: (id) => latest.current.chat.goTo(id),
    change: (change) => latest.current.chat.change(change),
    rename: (id, name) => latest.current.chat.rename(id, name),
    hide: (id) => latest.current.chat.hide(id),
    mark: (id, status) => latest.current.chat.mark(id, status),
    terminal: (id) => latest.current.chat.terminal(id),
    copyTerminal: (id) => latest.current.chat.copyTerminal(id),
    letGo: (id) => latest.current.chat.letGo(id),
    remove: (ids) => latest.current.chat.remove(ids),
  }), [])
  const view = useMemo<BoardChat>(() => ({
    employees: chat.employees,
    employeesById: chat.employeesById,
    sessions: chat.sessions,
    everyone: chat.everyone,
    settings: chat.settings,
    hosts: chat.hosts,
    lineup: chat.lineup,
    shown: chat.shown,
    showProviders: chat.showProviders,
    root: chat.root,
    listed: chat.listed,
    listLoading: chat.listLoading,
    listProblem: chat.listProblem,
    listStatus: chat.listStatus,
    tagsOf: chat.tagsOf,
    ...actions,
  }), [chat.tagsOf, chat.employees, chat.employeesById, chat.sessions, chat.everyone, chat.settings, chat.hosts, chat.lineup, chat.shown, chat.showProviders, chat.root, chat.listed, chat.listLoading, chat.listProblem, chat.listStatus, actions])
  const shortcutFrom = useCallback((session: ChatSession) => latest.current.onShortcutFrom(session), [])
  return <BoardView chat={view} onShortcutFrom={shortcutFrom} />
}

const BoardView = memo(function BoardView({
  chat,
  onShortcutFrom,
}: BoardProps): React.JSX.Element {
  const { person: me } = useAccount()
  // The card the menu is open on, the one being renamed, and the ones being deleted.
  const [menu, setMenu] = useState<{ readonly id: string; readonly at: DOMRect } | undefined>()
  const [renaming, setRenaming] = useState<string | undefined>()
  const [deleting, setDeleting] = useState<readonly ChatSession[] | undefined>()
  const [tagging, setTagging] = useState<{ readonly ids: readonly string[]; readonly at: DOMRect } | undefined>()
  // The links written in one card's conversation, read when its menu asks for them; null where they could not be read.
  const [linksOpen, setLinksOpen] = useState<{ readonly links: readonly Link[] | null; readonly at: DOMRect } | undefined>()
  // The cards being dragged, and the column the pointer is over.
  const held = useRef<readonly string[]>([])
  const [over, setOver] = useState<string | undefined>()
  // A group of In progress or a day of Done folded away, by its heading, for as long as the window is open.
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set())
  const fold = (heading: string): void =>
    setFolded((was) => {
      const next = new Set(was)
      if (!next.delete(heading)) next.add(heading)
      return next
    })

  // The times on the cards, kept fresh the way the list keeps them.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(tick)
  }, [])

  // Every column is worked out, since In progress keeps the order whether or not it is shown; `columns` is what stands on the board.
  const all = useMemo(
    () =>
      BOARD_COLUMNS.map((column) => ({
        ...column,
        // Blocked stands in In progress: it is work that is not over, and its
        // tag on the card says what it is waiting on.
        rows: ordered(
          chat.sessions
            .filter((one) => columnOf(one.status).id === column.id && (chat.settings.boardChildren || parentOf(one) === undefined))
            .sort((one, other) => other.at - one.at),
          column.order === 'lineup' ? chat.settings.progressOrder : (chat.settings.columnOrders[column.id] ?? []),
        ),
      })),
    [chat.sessions, chat.settings.progressOrder, chat.settings.columnOrders, chat.settings.boardChildren],
  )
  const columns = useMemo(() => all.filter((one) => columnShown(chat.settings.boardColumns, one.id)), [all, chat.settings.boardColumns])
  // One column with the whole board to itself, or the strip above a conversation: the cards go side by side as tiles rather than one under another at the full width.
  const tiled = columns.length < all.length || (chat.settings.conversationPlace === 'below' && chat.shown.kind === 'session')
  const startedLines = useMemo(() => {
    const lines = new Map<string, string>()
    for (const parent of new Set(chat.sessions.flatMap((one) => ((up) => (up === undefined ? [] : [up]))(parentOf(one))))) {
      const line = startedLine(chat.sessions, parent)
      if (line !== undefined) lines.set(parent, line)
    }
    return lines
  }, [chat.sessions])
  const progress = all.find((one) => one.order === 'lineup')?.rows ?? []
  // What needs the person is drawn on top of In progress; the rest keeps the order, which still holds every card and decides who takes a free slot.
  const needs = useNeedsYou(progress, chat.shown.kind === 'session' ? chat.shown.id : undefined, chat.sessions)
  // A parent whose started task waits on the person says which one, worked out once for the board.
  const askingLines = useMemo(() => new Map([...childrenNeedingYou(chat.sessions)].map(([parent, child]) => [parent, childNeedsLine(child)])), [chat.sessions])
  // What works now comes under it, out of the order while it works and back in its place once it stops.
  const busy = progress.filter((one) => !needs.includes(one) && one.state === 'working')
  const background = progress.filter((one) => !needs.includes(one) && one.state !== 'working' && working(one))
  const kept = progress.filter((one) => !needs.includes(one) && !busy.includes(one) && !background.includes(one))
  const columnHolding = (id: string): (typeof all)[number] | undefined => all.find((column) => column.rows.some((session) => session.id === id))
  // The cards of a column that keep the person's order, which is where a dragged card can land.
  const keptOf = (column: (typeof all)[number]): readonly ChatSession[] =>
    column.order === 'lineup' ? kept : column.byDay === true ? byDay(column.rows, now).flatMap((day) => (folded.has(day.heading) ? [] : day.rows)) : column.rows
  const groups = (column: (typeof columns)[number]): { readonly heading: string; readonly rows: readonly ChatSession[] }[] => {
    if (column.byDay === true) return byDay(column.rows, now)
    if (column.order === 'manual') return [{ heading: '', rows: column.rows }]
    if (needs.length === 0 && busy.length === 0 && background.length === 0) return [{ heading: '', rows: kept }]
    return [
      ...(needs.length === 0 ? [] : [{ heading: 'Needs you', rows: needs }]),
      ...(busy.length === 0 ? [] : [{ heading: 'Working', rows: busy }]),
      ...(background.length === 0 ? [] : [{ heading: 'In the background', rows: background }]),
      { heading: 'In your order', rows: kept },
    ]
  }
  // Where a dragged card would land, in which column. In In progress the order is who a free slot goes to first, and moving a card changes nothing else.
  const [landing, setLanding] = useState<{ readonly column: string; readonly at: number } | undefined>()
  // The card it would land before, worked out once rather than by each card's place in the order.
  const landingColumn = landing === undefined ? undefined : all.find((one) => one.id === landing.column)
  const landingId = landing === undefined || landingColumn === undefined ? undefined : keptOf(landingColumn)[landing.at]?.id

  // The cards picked with Cmd or Shift, to be moved, hidden or deleted together. One gone from the board is not picked any more.
  const [picks, setPicks] = useState<ReadonlySet<string>>(new Set())
  const picked = useMemo(
    () => new Set(chat.sessions.filter((one) => picks.has(one.id)).map((one) => one.id)),
    [chat.sessions, picks],
  )
  const chosen = useMemo(() => chat.sessions.filter((one) => picked.has(one.id)), [chat.sessions, picked])
  // Where Shift+click counts from: the card pressed last.
  const from = useRef<string | undefined>(undefined)
  const order = columns.flatMap((column) =>
    groups(column).flatMap((day) => (folded.has(day.heading) ? [] : day.rows.map((one) => one.id))),
  )
  const press = (session: ChatSession, how: 'open' | 'one' | 'run'): void => {
    const start = from.current === undefined ? -1 : order.indexOf(from.current)
    from.current = session.id
    if (how === 'open' && picked.size === 0) {
      chat.show(session)
      return
    }
    const next = new Set(picked)
    const at = order.indexOf(session.id)
    if (how === 'run' && start !== -1 && at !== -1) {
      for (const id of order.slice(Math.min(start, at), Math.max(start, at) + 1)) next.add(id)
    } else if (!next.delete(session.id)) next.add(session.id)
    setPicks(next)
  }
  // What the menu of a picked card does, it does to every picked one.
  const targets = (id: string): readonly string[] => (picked.has(id) ? [...picked] : [id])
  const archivedAll = (id: string): boolean => targets(id).every((one) => chat.everyone.some((session) => session.id === one && session.status === 'archived'))
  // A card is drawn again only when what it shows changes, so what it calls is read from here at the time.
  const latest = useRef({ press, targets })
  useEffect(() => {
    latest.current = { press, targets }
  })
  // The board as it is now, for what a card calls or opens; one object, so React's development build does not diff the whole list on every card.
  const live = useRef(chat)
  useEffect(() => {
    live.current = chat
  })

  // Esc lets go of what is picked, and Delete asks about deleting it.
  useEffect(() => {
    if (chosen.length === 0 || deleting !== undefined) return
    const key = (event: KeyboardEvent): void => {
      const field =
        event.target instanceof HTMLElement &&
        (event.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName))
      if (field) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        setPicks(new Set())
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        setDeleting(chosen)
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [chosen, deleting])

  const drop = (column: (typeof all)[number]): void => {
    const ids = held.current
    const where = landing?.column === column.id ? landing.at : undefined
    held.current = []
    setOver(undefined)
    setLanding(undefined)
    const moved = ids.filter((id) => columnOf(chat.sessions.find((one) => one.id === id)?.status).id !== column.id)
    if (moved.length > 0) chat.mark(moved, column.status)
    if (where !== undefined) place(column, ids, where)
  }

  // Conversations dropped in a column take that place among the others, before the card they were dropped above.
  const place = (column: (typeof all)[number], ids: readonly string[], where: number): void => {
    const rest = (column.byDay === true ? byDay(column.rows, now).flatMap((day) => day.rows) : column.rows).map((session) => session.id).filter((id) => !ids.includes(id))
    const before = keptOf(column).slice(where).find((session) => !ids.includes(session.id))
    const at = before === undefined ? rest.length : rest.indexOf(before.id)
    const placed = [...rest.slice(0, at), ...ids, ...rest.slice(at)]
    if (column.order === 'lineup') chat.change({ progressOrder: [...placed, ...chat.settings.progressOrder.filter((id) => !placed.includes(id))] })
    else chat.change({ columnOrders: { ...chat.settings.columnOrders, [column.id]: placed } })
  }

  const hide = (ids: readonly string[]): void => {
    for (const id of ids) chat.hide(id)
    setPicks(new Set())
  }

  return (
    <div className={`board${tiled ? ' tiled' : ''}`}>
      <TaskListStatus chat={chat} />
      {taskListSettled(chat) && chat.sessions.length === 0 && chat.settings.employeeFilter === '' && chat.settings.tagFilter.length === 0 && emptyProfile(chat.settings) === undefined ? <div className="board-empty">{chat.root === undefined ? 'Add a folder to start.' : 'No tasks in these folders yet.'}</div> : null}
      {emptyProfile(chat.settings) === undefined ? null : (
        <div className="board-empty">No folders in {emptyProfile(chat.settings)}. Tick some in Settings, Profiles.</div>
      )}
      {taskListSettled(chat) && (chat.settings.employeeFilter !== '' || chat.settings.tagFilter.length > 0) && chat.sessions.length === 0 ? <div className="board-empty">No tasks match these filters <button type="button" className="quiet" onClick={() => chat.change({ employeeFilter: '', tagFilter: [] })}>Clear filters</button></div> : null}
      <div className="board-columns">
        {columns.map((column) => (
            <div
              key={column.title}
              className={`board-column${over === column.title && column.order === 'manual' ? ' taking' : ''}`}
              onDragOver={(event) => {
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                setOver(column.title)
                setLanding({ column: column.id, at: landingAt(event.currentTarget, event.clientX, event.clientY, tiled) })
              }}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
                setOver((one) => (one === column.title ? undefined : one))
                setLanding((one) => (one?.column === column.id ? undefined : one))
              }}
              onDrop={(event) => {
                event.preventDefault()
                drop(column)
              }}
            >
              <div className="board-column-head">
                {column.title}
                <span className="spacer" />
                {column.order === 'lineup' && chat.lineup.limit !== 0 ? (
                  <span className={`state-said working-count${chat.lineup.working > 0 ? ' said-working' : ''}`} title="Conversations working across this computer. Background work does not count against the limit.">
                    <span className="state-dot" />
                    <span>{`${String(chat.lineup.working)} of ${String(chat.lineup.limit)}`}<span className="working-word"> working</span></span>
                  </span>
                ) : null}
                {chat.listed ? <span className="count">{column.rows.length}</span> : null}
              </div>
              <div className="board-cards">
                {groups(column).map((day) => (
                  <div key={day.heading} className="board-day" {...(column.byDay === true || day.rows === keptOf(column) ? { 'data-kept': '' } : {})}>
                    {day.heading === '' ? null : (
                      <button type="button" className="board-day-head" onClick={() => fold(day.heading)}>
                        <Icon name={folded.has(day.heading) ? 'right' : 'down'} size={10} />
                        {day.heading}
                        <span className="spacer" />
                        <span className="count">{day.rows.length}</span>
                      </button>
                    )}
                    {(folded.has(day.heading) ? [] : day.rows).map((session) => (
                      <Fragment key={session.id}>
                      {landing?.column === column.id && !tiled && landingId === session.id ? <div className="board-drop" /> : null}
                      <BoardCard
                        live={live}
                        open={chat.shown.kind === 'session' && chat.shown.id === session.id}
                        starred={chat.settings.favorites.includes(session.id)}
                        color={projectColor(homeOf(session), chat.settings)}
                        host={chat.hosts.find((one) => one.id === hostOf(session.root))}
                        employee={session.employeeId === undefined ? undefined : chat.employeesById.get(session.employeeId)}
                        parent={originFor(chat, session)}
                        showProviders={chat.showProviders}
                        session={session}
                        tags={chat.tagsOf(session)}
                        now={now}
                        renaming={renaming === session.id}
                        picked={picked.has(session.id)}
                        landing={landing?.column === column.id && tiled && landingId === session.id}
                        started={startedLines.get(session.id)}
                        asking={askingLines.get(session.id)}
                        onPress={(one, how) => latest.current.press(one, how)}
                        onDrag={(id) => (held.current = id === undefined ? [] : latest.current.targets(id))}
                        onMenu={(id, at) => setMenu({ id, at })}
                        onRenamed={(id, name) => {
                          setRenaming(undefined)
                          if (name !== '') chat.rename(id, name)
                        }}
                        onStopRenaming={() => setRenaming(undefined)}
                      />
                      </Fragment>
                    ))}
                  </div>
                ))}
                {landing?.column === column.id && landing.at === keptOf(column).length ? <div className="board-drop" /> : null}
              </div>
            </div>
          ))}
      </div>

      {chosen.length === 0 ? null : (
        <div className="picked-bar board-picked">
          <span>{chosen.length === 1 ? '1 conversation' : `${String(chosen.length)} conversations`}</span>
          <span className="board-picked-how">Drag one to move them all</span>
          <span className="spacer" />
          <button type="button" className="quiet" title="Esc" onClick={() => setPicks(new Set())}>
            Cancel
          </button>
          <button type="button" className="quiet" onClick={() => hide(chosen.map((one) => one.id))}>
            Hide
          </button>
          <button type="button" className="primary danger" title="Delete" onClick={() => setDeleting(chosen)}>
            Delete
          </button>
        </div>
      )}

      {menu === undefined ? null : (
        <Menu
          anchor={menu.at}
          choices={[
            ...(chat.settings.favorites.includes(menu.id)
              ? [{ value: 'unfavorite', label: 'Remove from favorites', icon: 'star' }]
              : [{ value: 'favorite', label: 'Add to favorites', icon: 'star' }]),
            {
              value: 'status',
              label: 'Status',
              icon: 'board',
              choices: SESSION_STATUSES.map((one) => ({
                value: `status:${one.status}`,
                label: one.label,
                icon: STATUS_ICONS[one.status],
                tone: one.status,
                on: targets(menu.id).every((id) => chat.everyone.some((session) => session.id === id && session.status === one.status)),
              })),
            },
            ...(chat.everyone.some((session) => session.id === menu.id && session.manager !== true) ? [{ value: 'tags', label: 'Tags', icon: 'tag' }] : []),
            ...(chat.settings.people.length > 0 && targets(menu.id).every((id) => chat.everyone.some((session) => session.id === id && session.manager !== true && session.question !== true))
              ? [{
                  value: 'assignee',
                  label: 'Assignee',
                  icon: 'person',
                  choices: personChoices(chat.settings.people, me).map((one) => ({ ...one, value: `assignee:${one.value}`, on: targets(menu.id).every((id) => personKey(chat.everyone.find((session) => session.id === id)?.assignee) === one.value) })),
                }]
              : []),
            ...(chat.everyone.some((session) => session.id === menu.id && session.manager !== true && session.question !== true && session.number !== undefined) && !(picked.has(menu.id) && picked.size > 1)
              ? [{ value: 'number', label: 'Copy number', icon: 'copy' }]
              : []),
            ...(picked.has(menu.id) && picked.size > 1 ? [] : [{ value: 'links', label: 'Links...', icon: 'link' }]),
            ...(targets(menu.id).every((id) => columnHolding(menu.id)?.rows.some((session) => session.id === id) === true)
              ? [
                  {
                    value: 'move',
                    label: 'Move',
                    icon: 'sort',
                    choices: [
                      { value: 'top', label: 'To the top', icon: 'ahead' },
                      { value: 'bottom', label: 'To the bottom', icon: 'behind' },
                    ],
                  },
                ]
              : []),
            ...(picked.has(menu.id) && picked.size > 1
              ? [
                  { value: 'status:archived', label: archivedAll(menu.id) ? `Unarchive ${String(picked.size)}` : `Archive ${String(picked.size)}`, icon: 'archived' },
                  { value: 'hide', label: `Hide ${String(picked.size)} from this list`, icon: 'hidden' },
                  { value: 'delete', label: `Delete ${String(picked.size)}`, danger: true, icon: 'trash' },
                ]
              : [
                  ...(popsOut() ? [{ value: 'window', label: 'Open in new window', icon: 'external' }] : []),
                  { value: 'rename', label: 'Rename', icon: 'pencil' },
                  { value: 'shortcut', label: 'Save as a shortcut...', icon: 'bolt' },
                  {
                    value: 'terminals',
                    label: 'Terminal',
                    icon: 'terminal',
                    choices: [
                      { value: 'terminal', label: 'Open in a terminal', icon: 'terminal' },
                      { value: 'copy', label: 'Copy the command', icon: 'copy' },
                    ],
                  },
                  ...(chat.everyone.some((session) => session.id === menu.id && letsGo(session))
                    ? [{ value: 'letgo', label: 'Let the process go', says: 'Frees its memory; the next message reads its file', icon: 'stop' }]
                    : []),
                  { value: 'status:archived', label: archivedAll(menu.id) ? 'Unarchive' : 'Archive', icon: 'archived' },
                  { value: 'hide', label: 'Hide from this list', icon: 'hidden' },
                  { value: 'delete', label: 'Delete', danger: true, icon: 'trash' },
                ]),
          ]}
          onPick={(value) => {
            const favorites = chat.settings.favorites
            if (value === 'favorite') chat.change({ favorites: [...favorites.filter((id) => id !== menu.id), menu.id] })
            if (value === 'unfavorite') chat.change({ favorites: favorites.filter((id) => id !== menu.id) })
            if (value.startsWith('status:')) {
              const status = value.slice('status:'.length) as SessionStatus
              const ids = targets(menu.id)
              const all = ids.every((id) => chat.everyone.find((session) => session.id === id)?.status === status)
              chat.mark(ids, all ? undefined : status)
            }
            const column = columnHolding(menu.id)
            if ((value === 'top' || value === 'bottom') && column !== undefined) {
              const ids = column.rows.filter((session) => targets(menu.id).includes(session.id)).map((session) => session.id)
              if (column.order === 'lineup') chat.change({ progressOrder: movedOrder(chat.settings.progressOrder, ids, value) })
              else chat.change({ columnOrders: { ...chat.settings.columnOrders, [column.id]: movedOrder(column.rows.map((session) => session.id), ids, value) } })
            }
            if (value.startsWith('assignee:')) void window.geckit.chat.assignPerson(targets(menu.id), value.slice('assignee:'.length) || null)
            if (value === 'tags') setTagging({ ids: targets(menu.id), at: menu.at })
            if (value === 'links') {
              const { id, at } = menu
              void window.geckit.chat.links(id).catch(() => null).then((links) => setLinksOpen({ links, at }))
            }
            if (value === 'number') {
              const number = chat.everyone.find((session) => session.id === menu.id)?.number
              if (number !== undefined) void navigator.clipboard.writeText(taskNumber(number))
            }
            if (value === 'window') window.geckit.chat.popOut(menu.id)
            if (value === 'rename') setRenaming(menu.id)
            if (value === 'shortcut') {
              const one = chat.everyone.find((session) => session.id === menu.id)
              if (one !== undefined) onShortcutFrom(one)
            }
            if (value === 'copy') void chat.copyTerminal(menu.id)
            if (value === 'terminal') chat.terminal(menu.id)
            if (value === 'letgo') chat.letGo(menu.id)
            if (value === 'hide') hide(targets(menu.id))
            if (value === 'delete') {
              const ids = targets(menu.id)
              const some = chat.everyone.filter((session) => ids.includes(session.id))
              if (some.length > 0) setDeleting(some)
            }
          }}
          onClose={() => setMenu(undefined)}
        />
      )}

      {linksOpen === undefined ? null : (
        <Menu
          anchor={linksOpen.at}
          title="Links in this conversation"
          choices={
            linksOpen.links === null || linksOpen.links.length === 0
              ? [{ value: '', label: linksOpen.links === null ? 'Cannot read its links' : 'No links yet', disabled: true }]
              : linksOpen.links.map((link) => ({
                  value: link.url,
                  label: link.text ?? shortUrl(link.url),
                  ...(link.text === undefined ? {} : { says: shortUrl(link.url) }),
                }))
          }
          onPick={(url) => window.geckit.chat.openLink(url)}
          onClose={() => setLinksOpen(undefined)}
        />
      )}

      {tagging === undefined ? null : (
        <TagPicker
          anchor={tagging.at}
          catalog={chat.settings.taskTags}
          has={(id) => tagState(chat.everyone.filter((one) => tagging.ids.includes(one.id)).map((one) => one.tags), id)}
          apply={(change) => window.geckit.chat.tag(tagging.ids, change)}
          usedBy={(id) => chat.everyone.filter((one) => one.tags?.includes(id) === true).length}
          onClose={() => setTagging(undefined)}
        />
      )}

      {deleting === undefined ? null : (
        <DeleteChats
          chats={deleting}
          onClose={() => setDeleting(undefined)}
          onDelete={() => {
            chat.remove(deleting.map((one) => one.id))
            setDeleting(undefined)
            setPicks(new Set())
          }}
        />
      )}
    </div>
  )
})

function Card({
  showProviders,
  live,
  open,
  starred,
  color,
  host,
  employee,
  parent,
  session,
  tags,
  now,
  renaming,
  picked,
  landing,
  started,
  asking,
  onPress,
  onDrag,
  onMenu,
  onRenamed,
  onStopRenaming,
}: {
  readonly showProviders: boolean
  /** The board now, read when a card is pressed or a menu on it opens. */
  readonly live: { readonly current: BoardChat }
  readonly open: boolean
  readonly starred: boolean
  readonly color: number
  readonly host: HostView | undefined
  readonly employee: Employee | undefined
  /** The conversation that asked for this one, while it is still there. */
  readonly parent: ChatSession | undefined
  readonly session: ChatSession
  /** Its tags as they are in the catalog now. */
  readonly tags: readonly TaskTag[]
  readonly now: number
  readonly renaming: boolean
  readonly picked: boolean
  /** A dragged card would land before this one: among tiles, its left edge says so, where a line between rows would not. */
  readonly landing: boolean
  /** "Started 2 - 1 working", worked out once for the board rather than by each card. */
  readonly started: string | undefined
  /** "T-1802 needs you": a task it started waits on the person. */
  readonly asking: string | undefined
  /** Cmd+click picks one card, Shift+click the run up to it, and a plain click opens it unless some are picked. */
  readonly onPress: (session: ChatSession, how: 'open' | 'one' | 'run') => void
  /** The card being dragged, which the board holds on to until it lands. */
  readonly onDrag: (id: string | undefined) => void
  readonly onMenu: (id: string, at: DOMRect) => void
  readonly onRenamed: (id: string, name: string) => void
  readonly onStopRenaming: () => void
}): React.JSX.Element {
  const [kids, setKids] = useState<DOMRect | undefined>()
  // Out of reach, what was working or asking there still is, and the card says so in place of what it last said.
  const away = host !== undefined && outOfReach(host.state) && (session.state === 'working' || session.state === 'asks')
  const said = cardSays(session)
  const stands = away ? { words: outOfReachLine(host.name), tone: 'said-away' } : asking !== undefined && said?.tone !== 'said-asks' ? { words: asking, tone: 'said-asks' } : said
  const background = session.tasks?.filter(running).length ?? 0
  const queued = session.queued?.length ?? 0
  // The state before it already says it is working, so what it says it is doing does not say it again.
  const detail = stands?.tone === 'said-working' ? session.stands.replace(/^Working( - |$)/, '') : session.stands
  const goal = session.goal?.condition ?? session.goalMet
  return (
    <div
      className={`board-card${tags.length > 0 ? '' : ` bare${employee === undefined ? '' : ' staffed'}`}${starred ? ' starred' : ''}${open ? ' on' : ''}${picked ? ' picked' : ''}${landing ? ' landing' : ''}${session.state === 'asks' || session.state === 'unread' ? ` waits ${session.state}` : asking !== undefined ? ' waits asks' : ''}`}
      draggable={!renaming}
      role="button"
      tabIndex={0}
      data-card={session.id}
      onContextMenu={(event) => {
        event.preventDefault()
        onMenu(session.id, new DOMRect(event.clientX, event.clientY, 0, 0))
      }}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', session.title)
        onDrag(session.id)
      }}
      onDragEnd={() => onDrag(undefined)}
      onClick={(event) =>
        onPress(session, event.shiftKey ? 'run' : (MOD === 'Cmd' ? event.metaKey : event.ctrlKey) ? 'one' : 'open')
      }
      onKeyDown={(event) => {
        if (event.key === 'Enter') live.current.show(session)
      }}
    >
      <HereMark task={session.id} />
      <div className="board-card-head">
        {starred ? <Icon name="star" size={11} className="board-card-star" /> : null}
        <TaskNumber number={session.number} />
        <span className="board-card-place">
          <span className="tinted" style={tint(color)}>
            {projectName(homeOf(session))}
          </span>
          <HostTag root={homeOf(session)} />
          {session.project === undefined ? null : (
            <span className="subfolder"> / {session.root.slice(session.project.length + 1)}</span>
          )}
        </span>
        <span className="changed">{ago(session.at, now, true)}</span>
        <AssigneeTag person={session.assignee} />
      </div>
      {renaming ? (
        <NameField
          name={session.title}
          className="board-card-name"
          onDone={(name) => (name === undefined ? onStopRenaming() : onRenamed(session.id, name))}
        />
      ) : (
        <span className="board-card-title">{session.title}</span>
      )}
      {stands === undefined && detail === '' ? null : (
        <div className="board-card-says" title={session.stands}>
          {stands === undefined ? null : (
            <span className={`state-said ${stands.tone}`}>
              <span className="state-dot" />
              {stands.words}
            </span>
          )}
          {stands === undefined ? detail : ` ${detail}`}
        </div>
      )}
      <From parent={parent === undefined ? undefined : { id: parent.id, title: parent.title, ...(parent.number === undefined ? {} : { number: parent.number }) }} session={session} className="board-card-from" onGo={(id) => live.current.goTo(id)} />
      {session.status === 'done' || session.status === 'archived' ? null : (
        <>
          <LinkLines session={session} className="board-card-from board-card-after" onGo={(id) => live.current.goTo(id)} />
        </>
      )}
      {background === 0 && queued === 0 ? null : (
        <div className="board-card-state">
          {background === 0 ? null : (
            <span className="state-said said-background" title="Running in the background">
              <span className="state-dot" />
              {background} in the background
            </span>
          )}
          {queued === 0 ? null : (
            <span className="state-said" title="Messages waiting to go once Claude finishes">
              {queued} queued
            </span>
          )}
        </div>
      )}
      {session.checklist !== undefined && session.checklist.items.length > 0 ? (
        <div className={`board-card-goal${checklistDone(session.checklist) ? ' met' : ''}`} title={session.checklist.items.map((one, at) => `${one.state === 'passed' ? '✓' : String(at + 1)} ${one.title}${one.state !== 'passed' && checklistStopped(session.status) ? ' (skipped)' : ''}`).join('\n')}>
          <Icon name={checklistDone(session.checklist) ? 'done' : 'goal'} size={10} />
          <span>{checklistLabel(session.checklist, checklistStopped(session.status))}</span>
        </div>
      ) : goal === undefined ? null : (
        <div className={`board-card-goal${goalMet(session) ? ' met' : ''}`} title={goalMet(session) ? `Goal reached: ${goal}` : goal}>
          <Icon name={goalMet(session) ? 'done' : 'goal'} size={10} />
          <span>{goalMet(session) ? (goal === '' ? 'Goal reached' : `Goal reached: ${goal}`) : goal}</span>
        </div>
      )}
      {started === undefined ? null : (
        <div className="board-card-kids">
          <button
            type="button"
            title={`Show them: ${started}`}
            onClick={(event) => {
              event.stopPropagation()
              setKids(event.currentTarget.getBoundingClientRect())
            }}
          >
            <Icon name="child" size={10} />
            <span>{started}</span>
          </button>
        </div>
      )}
      {/* Drawn over the page but inside the card in React, so a row pressed must not also open the card. */}
      {kids === undefined ? null : (
        <span onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
          <StartedMenu chat={live.current} id={session.id} anchor={kids} onClose={() => setKids(undefined)} />
        </span>
      )}
      <div className="board-card-foot">
        <span className="board-card-marks">
          <TagChips tags={tags} />
        </span>
        <span className="board-card-by">
          {showProviders ? <ProviderIcon id={session.id} transport={session.transport} /> : null}
          {session.question === true || session.manager === true ? null : <EmployeeCardAssign live={live} employee={employee} session={session} />}
        </span>
      </div>
    </div>
  )
}

// Typing, and every line streaming into an open conversation, change `chat` without changing anything a card shows.
const BoardCard = memo(
  Card,
  (was, now) =>
    was.showProviders === now.showProviders &&
    was.session === now.session &&
    was.tags.length === now.tags.length &&
    was.tags.every((tag, at) => tag === now.tags[at]) &&
    was.now === now.now &&
    was.renaming === now.renaming &&
    was.picked === now.picked &&
    was.landing === now.landing &&
    was.open === now.open &&
    was.starred === now.starred &&
    was.color === now.color &&
    was.host === now.host &&
    was.employee === now.employee &&
    was.parent?.id === now.parent?.id &&
    was.parent?.title === now.parent?.title &&
    was.parent?.number === now.parent?.number &&
    was.started === now.started &&
    was.asking === now.asking,
)

/**
 * The form the New task button opens: which project, what to do, and the goal
 * that says when it is done.
 *
 * The goal goes first and the work after it, so it holds from the first turn
 * rather than from the second, which is what a voice order does too.
 */
interface KeptTask {
  readonly root: string
  readonly text: string
  /** What an earlier build kept: a goal, brought back as a one-item checklist. */
  readonly goal?: string
  readonly checklist?: TaskChecklist
  readonly employeeId?: Employee['id']
  readonly tags?: readonly string[]
}

/** What Start will do about the checklist, said under the form. */
const checklistHint = (goal: string, checklist: TaskChecklist, assistant: string): string => {
  if (goal === '') return `No checklist: it stops when ${assistant} is done`
  return checklist.items.filter((one) => one.title.trim() !== '').length === 1 ? `${assistant} keeps working until this holds, then the card moves to Done` : `${assistant} works through these in order, then the card moves to Done`
}

/** A checklist in one line, for the phone's cell. */
const checklistSaid = (checklist: TaskChecklist): string => {
  const count = checklist.items.filter((one) => one.title.trim() !== '').length
  if (count === 0) return 'None'
  if (checklist.from !== undefined) return `${checklist.from.name}, ${String(count)}`
  return count === 1 ? (checklist.items.find((one) => one.title.trim() !== '')?.title.trim() ?? 'None') : `${String(count)} items`
}

const keptKey = (question: boolean): string => (question ? 'newQuestion' : 'newTask')

/** What was being written in the form when the app went away, so a restart brings it back. */
export function keptTask(question: boolean): KeptTask | undefined {
  try {
    const kept = JSON.parse(localStorage.getItem(keptKey(question)) ?? 'null') as KeptTask | null
    return kept === null || (kept.text.trim() === '' && (kept.goal ?? '').trim() === '' && !(kept.checklist?.items ?? []).some((one) => one.title.trim() !== '')) ? undefined : kept
  } catch {
    return undefined
  }
}

/** What recordings made for the form brought: their length together, their videos, and their frames. */
interface Recorded {
  readonly seconds: number
  readonly videos: readonly string[]
  readonly frames: readonly RecordedFrame[]
}

/** The last part of a path, for saying which file is being copied. */
const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path

/** Visit the checklist and settings before the optional name and composer controls. */
function tabThroughTask(event: React.KeyboardEvent<HTMLDivElement>): void {
  const form = event.currentTarget
  const active = document.activeElement
  // Pickers and previews render in portals and own their keyboard navigation.
  if (event.defaultPrevented || !form.contains(active) || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
  const controls = [...form.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]')]
    .filter((control) => control.tabIndex >= 0 && !control.matches(':disabled') && control.checkVisibility({ visibilityProperty: true }))
  const first = ['.new-task-text', '.checklist-field', '.new-task-side']
    .flatMap((section) => controls.filter((control) => control.closest(section) !== null))
  const order = [...new Set([...first, ...controls])]
  const current = order.findIndex((control) => control === active)
  if (current === -1) return
  const next = order.at(event.shiftKey ? current - 1 : (current + 1) % order.length)
  event.preventDefault()
  next?.focus()
}

export function NewTask({
  chat,
  onClose,
  question = false,
  record = false,
  seed = [],
  seedPaths = [],
  seedText = '',
  quote,
  given,
  onStarting,
  onEmployees,
  onChecklists,
  follows,
  onStarted,
}: {
  readonly chat: Chat
  readonly onClose: () => void
  /** The chat this task follows up: the task gets a link to it, and nothing of the form is kept for the next start. */
  readonly follows?: Pick<ChatSession, 'id' | 'title' | 'employeeId' | 'tags'> | undefined
  /** After the task started or was planned, before the form closes. */
  readonly onStarted?: (() => void) | undefined
  /** Opens Settings at Checklists, from the checklist picker. */
  readonly onChecklists?: (() => void) | undefined
  /** A general question: no project, no goal, and no card. */
  readonly question?: boolean
  /** On the phone: opened to be filled from a recording, whose picker comes up at once. */
  readonly record?: boolean
  /** The project it opens in whatever was last picked: the one a cleared conversation was in. */
  readonly given?: string | undefined
  /** The pictures it opens with: a screenshot that opened it, or what the other form held. */
  readonly seed?: readonly SessionImage[]
  /** Paths of files that are not pictures, dropped on the gecko, for the words. */
  readonly seedPaths?: readonly string[]
  /** What was said to the gecko for a voice task, for the words. */
  readonly seedText?: string
  /** Text selected in a chat, quoted under an empty first line where the cursor waits for what to do with it. */
  readonly quote?: string | undefined
  readonly onStarting: (starting: boolean) => void
  readonly onEmployees?: (() => void) | undefined
}): React.JSX.Element {
  const [kept] = useState(() => (follows === undefined ? keptTask(question) : undefined))
  const [name, setName] = useState('')
  const [root, setRoot] = useState(() => {
    const projects = shownProjects(chat.settings)
    const remembered = chat.settings.newTaskRoot
    // With folders filtered on the board, a new task goes to one of them: the last used only while it is still among them.
    const pool = chat.chosen.length > 0 ? projects.filter((one) => chat.chosen.includes(one)) : projects
    return given ?? kept?.root ?? (pool.includes(remembered) ? remembered : undefined) ?? chat.root ?? pool[0] ?? projects[0] ?? ''
  })
  const folderDefault = (folder: string): TaskChecklist => {
    const found = question ? undefined : defaultChecklist(chat.settings.checklists ?? [], folder)
    return found === undefined ? { items: [] } : copyChecklist(found)
  }
  const [checklist, setChecklist] = useState<TaskChecklist>(() => kept?.checklist ?? (kept?.goal !== undefined && kept.goal.trim() !== '' ? { items: [newItem(kept.goal.trim())] } : folderDefault(root)))
  const goal = checklistGoal(checklist)
  // A checklist of the folder left behind, or none at all, gives way to the new folder's default; typed items and shared ones stay.
  const pickRoot = (next: string): void => {
    const from = checklist.from === undefined ? undefined : (chat.settings.checklists ?? []).find((one) => one.id === checklist.from?.id)
    const empty = !checklist.items.some((one) => one.title.trim() !== '')
    if (next !== root && (empty || (from?.root !== undefined && from.root === root))) setChecklist(folderDefault(next))
    setRoot(next)
    chat.change({ newTaskRoot: next })
  }
  const provider = assistantFor(chat.settings, question ? '' : root)
  const providerInfo = llmProviderInfo(provider, 'stream', chat.settings.providerPlugins)
  const modelRoot = question ? undefined : root || undefined
  const { said: models, catalog } = useProviderModels(provider, modelRoot)
  const model = providerModel(chat.settings, provider)
  const selectedModel = resolvedModel(catalog, model)
  const reasoning = providerReasoning(chat.settings, provider) ?? ''
  const showReasoning = isCodexProvider(provider) || Boolean(selectedModel?.reasoning?.length)
  const defaultReasoning = selectedModel?.defaultReasoning === undefined ? 'Default' : `Default (${selectedModel.defaultReasoning === 'xhigh' ? 'Extra high' : selectedModel.defaultReasoning.charAt(0).toUpperCase() + selectedModel.defaultReasoning.slice(1)})`
  const reasoningLabel = reasoning === '' ? defaultReasoning : reasoning === 'xhigh' ? 'Extra high' : reasoning.charAt(0).toUpperCase() + reasoning.slice(1)
  // On the phone the model's cells join the assistant's group, so the two read as one setting.
  const modelCells = (
    <>
      <label className={ON_PHONE ? 'phone-task-cell' : 'new-task-label'}>
        Model
        {ON_PHONE ? <span className="phone-task-selected" aria-hidden="true"><b>{modelLabel(catalog, model)}</b><Icon name="right" size={14} /></span> : null}
        <select
          className="new-task-where task-model-select"
          value={model}
          onChange={(event) => {
            const value = event.target.value
            const next = resolvedModel(catalog, value)
            const clearsEffort = reasoning !== '' && next?.reasoning?.some((one) => one.value === reasoning) !== true
            chat.change({ ...modelPreference(chat.settings, provider, value), ...(clearsEffort ? reasoningPreference(chat.settings, provider, '') : {}) })
          }}
        >
          <option value="">Default</option>
          {model === '' || catalog?.some((one) => one.value === model) ? null : <option value={model}>{modelLabel(catalog, model)}</option>}
          {catalog === undefined ? <option disabled>{models === 'unsaid' ? 'Models unavailable' : `Asking ${providerInfo.name}...`}</option> : catalog.map((one) => <option key={one.value} value={one.value} disabled={one.disabled} title={one.says}>{one.name}</option>)}
        </select>
      </label>
      {!showReasoning ? null : <label className={ON_PHONE ? 'phone-task-cell' : 'new-task-label'}>
        Reasoning
        {ON_PHONE ? <span className="phone-task-selected" aria-hidden="true"><b>{reasoningLabel}</b><Icon name="right" size={14} /></span> : null}
        <select className="new-task-where task-model-select" value={reasoning} onChange={(event) => chat.change(reasoningPreference(chat.settings, provider, event.target.value as ReasoningEffort | ''))}>
          <option value="">{defaultReasoning}</option>
          {reasoning === '' || selectedModel?.reasoning?.some((one) => one.value === reasoning) ? null : <option value={reasoning} disabled>{reasoning === 'xhigh' ? 'Extra high' : reasoning.charAt(0).toUpperCase() + reasoning.slice(1)}</option>}
          {selectedModel?.reasoning?.map((one) => <option key={one.value} value={one.value} title={one.says}>{one.value === 'xhigh' ? 'Extra high' : one.value.charAt(0).toUpperCase() + one.value.slice(1)}</option>)}
        </select>
      </label>}
    </>
  )
  const modelChoices = ON_PHONE ? modelCells : <div className="new-task-models">{modelCells}</div>
  // What was said to the gecko goes after anything already written.
  const [text, setText] = useState(() => {
    if (quote !== undefined) return `\n\n${quote}`
    const was = kept?.text ?? ''
    const said = seedText.trim()
    return said === '' ? was : was.trim() === '' ? said : `${was.trimEnd()}\n${said}`
  })
  // A follow-up starts with its chat's employee, while still active, and its tags; each can be changed.
  const [employeeId, setEmployeeId] = useState(() => {
    const theirs = follows?.employeeId === undefined ? undefined : chat.employeesById.get(follows.employeeId)
    return theirs !== undefined && !theirs.archived ? theirs.id : kept?.employeeId ?? ''
  })
  const [tagIds, setTagIds] = useState<readonly string[]>(follows?.tags ?? kept?.tags ?? [])
  const startTags = tagIds.filter((id) => chat.settings.taskTags.some((one) => one.id === id))
  const chosenEmployee = chat.employeesById.get(employeeId)
  const unavailableEmployee = employeeId !== '' && (chosenEmployee === undefined || chosenEmployee.archived)

  // A follow-up is not kept: brought back after a restart it would have lost what it follows up.
  useEffect(() => { if (follows === undefined) localStorage.setItem(keptKey(question), JSON.stringify({ root, text, checklist, employeeId, tags: tagIds })) }, [follows, question, root, text, checklist, employeeId, tagIds])
  // Closed on purpose, it is let go of; a restart does not unmount it, so what was written stays for the next start.
  useEffect(() => () => { if (follows === undefined) localStorage.removeItem(keptKey(question)) }, [follows, question])
  const [pictures, setPictures] = useState<readonly SessionImage[]>(seed)
  const [starting, setStarting] = useState(false)
  const employeeChoice = <div className={ON_PHONE ? 'phone-task-group' : 'new-task-label'}><div className={ON_PHONE ? 'phone-task-cell' : 'new-task-label'}><span>Employee</span><EmployeeSelect className={ON_PHONE ? 'picker employee-select' : 'select employee-select'} employees={chat.employees} value={employeeId} onPick={setEmployeeId} disabled={starting} onManage={onEmployees} /></div>{unavailableEmployee ? <p className="employee-alert" role="alert">Choose an active employee or None.</p> : null}</div>
  const tagsChoice = <div className={ON_PHONE ? 'phone-task-group' : 'new-task-label'}><div className={ON_PHONE ? 'phone-task-cell' : 'new-task-label'}><span>Tags</span><TagsChoice className={ON_PHONE ? 'picker tags-select' : 'select tags-select'} catalog={chat.settings.taskTags} value={startTags} onChange={setTagIds} usedBy={(id) => chat.everyone.filter((one) => one.tags?.includes(id) === true).length} disabled={starting} /></div></div>
  const startingRef = useRef(false)
  const [startError, setStartError] = useState<string | undefined>()
  const [over, setOver] = useState(false)
  const [recorded, setRecorded] = useState<Recorded | undefined>(undefined)
  const [looking, setLooking] = useState<string | undefined>()
  // A file dropped for a project on a host cannot be read there, so it is copied over first; this says so while it goes.
  const [copying, setCopying] = useState<{ readonly text: string; readonly failed: boolean } | undefined>()
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    field.current?.focus()
    // A quote waits below; the cursor is on the line above it.
    if (quote !== undefined) field.current?.setSelectionRange(0, 0)
    // Once, as the form opens: the quote is fixed for its life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Dictated in the form itself, as in a conversation's composer, and started by itself once it has waited untouched.
  const dictation = useDictation({ settings: chat.settings, draft: text, setDraft: setText, field, place: question ? 'question' : 'new-task', session: undefined, autoSend: () => start() })
  // A screenshot taken while the form is open goes among its pictures.
  useEffect(() => window.geckit.chat.onScreenshot((image) => setPictures((held) => [...held, image].slice(0, 8))), [])

  // While the form is open, a recording is made for it: from its own button, the menu, or Cmd+Alt+R.
  useEffect(() => {
    if (ON_PHONE) return
    window.geckit.voice.form(true)
    return () => window.geckit.voice.form(false)
  }, [])

  // The words go at the end of what is written, and the frames among the pictures, kept to what the form holds.
  useEffect(
    () =>
      window.geckit.chat.onRecorded((recording) => {
        if (recording.text !== '') setText((now) => (now.trim() === '' ? recording.text : `${now.trimEnd()}\n${recording.text}`))
        setRecorded((was) => ({
          seconds: (was?.seconds ?? 0) + recording.seconds,
          videos: [...(was?.videos ?? []), ...(recording.video === undefined ? [] : [recording.video])],
          frames: [...(was?.frames ?? []), ...recording.frames],
        }))
        requestAnimationFrame(() => {
          const box = field.current
          if (box === null) return
          box.focus()
          box.setSelectionRange(box.value.length, box.value.length)
        })
      }),
    [],
  )
  const room = Math.max(0, MOST_FRAMES - pictures.length)
  const frames = recorded === undefined || room === 0 ? [] : thinFrames(recorded.frames, room)
  // A file still on its way to a host holds the task back until its path is in the words.
  const [uploading, setUploading] = useState(0)
  const ready = uploading === 0 && (text.trim() !== '' || pictures.length > 0 || frames.length > 0)

  // Pictures are carried with the first message; anything else goes into the field as its path, as the composer does.
  const addPath = (path: string): void =>
    setText((now) => `${now}${now === '' || now.endsWith(' ') ? '' : ' '}${path.includes(' ') ? `"${path}"` : path} `)
  const takePath = (local: string, name: string): void => {
    // A general question runs on this computer whatever project the board is on, so nothing of it goes to a host.
    const target = question ? '' : root
    if (target === '' || !isRemote(target)) {
      addPath(local)
      return
    }
    const busy = `Copying ${name} to ${hostName(target) ?? target}...`
    setCopying({ text: busy, failed: false })
    setUploading((now) => now + 1)
    void window.geckit.chat
      .upload(target, local)
      .catch(() => ({ problem: `Could not copy ${name}.` }))
      .then((landed) => {
        setUploading((now) => Math.max(0, now - 1))
        if ('problem' in landed) {
          setCopying({ text: landed.problem, failed: true })
          return
        }
        setCopying((now) => (now?.text === busy ? undefined : now))
        addPath(landed.path)
      })
  }
  // The gecko hands files over: those it opened the form with, once, then any while the form is open.
  const handedOver = useRef(false)
  const takeRef = useRef(takePath)
  useEffect(() => {
    takeRef.current = takePath
  })
  useEffect(() => {
    if (handedOver.current) return
    handedOver.current = true
    for (const one of seedPaths) takeRef.current(one, fileName(one))
  }, [seedPaths])
  useEffect(
    () =>
      window.geckit.chat.onTask((handed) => {
        setPictures((held) => [...held, ...handed.images].slice(0, 8))
        for (const one of handed.paths) takeRef.current(one, fileName(one))
        const said = handed.text?.trim() ?? ''
        if (said !== '') setText((now) => (now.trim() === '' ? said : `${now.trimEnd()}\n${said}`))
      }),
    [],
  )
  const take = (files: readonly File[]): void => {
    for (const one of files.filter((one) => !canShow(one))) {
      const local = window.geckit.pathFor(one)
      if (local !== '') takePath(local, one.name)
    }
    const wanted = files.filter(canShow)
    if (wanted.length === 0) return
    void Promise.all(wanted.map((file) => asImage(file).catch(() => undefined))).then((read) => {
      const kept = read.filter((one): one is SessionImage => one !== undefined)
      const added = kept.slice(0, Math.max(0, 8 - pictures.length))
      if (added.length === 0) return
      setPictures((held) => [...held, ...added].slice(0, 8))
      // Each picture is named in the words where it was put, as the terminal does, so the task can point at it.
      const named = added.map((_one, index) => `[Image #${pictures.length + index + 1}]`).join(' ')
      setText((now) => `${now}${now === '' || now.endsWith(' ') ? '' : ' '}${named} `)
    })
  }

  // A prompt that opens with a quote (text selected in a chat) is named after the quote's words, not its "> ".
  const quoted = /^>/.test(text.trim())
  const firstLine = text.trim().split('\n')[0]?.replace(/^>\s*/, '').trim() ?? ''
  const namedAfter = firstLine || 'Named after the first line'
  const named = name.trim() !== '' ? name.trim() : quoted && firstLine !== '' ? firstLine.slice(0, 80) : ''
  const made = { ...(named === '' ? {} : { name: named }), ...(follows === undefined ? {} : { follows: follows.id }) }
  const nameChoice = question ? null : ON_PHONE ? (
    <input className="phone-task-title" aria-label="Name" value={name} disabled={starting} placeholder={namedAfter} onChange={(event) => setName(event.target.value)} />
  ) : (
    <label className="new-task-label">Name<input className="new-task-where" value={name} disabled={starting} placeholder={namedAfter} onChange={(event) => setName(event.target.value)} /></label>
  )
  const start = (): void => {
    if ((root === '' && !question) || (!question && unavailableEmployee) || !ready || startingRef.current) return
    if (!question) chat.change({ newTaskRoot: root })
    // What the frames are and where the video is goes under the words, for Claude rather than for the form; on a host the video is not there, so only the frames are said.
    const note = recorded === undefined ? '' : recordedNote(recorded.seconds, frames, recorded.videos.join(' and ') || undefined, !question && isRemote(root))
    const said = note === '' ? text.trim() : `${text.trim()}\n\n${note}`.trim()
    const sent = [...pictures, ...frames.map((one) => one.image)]
    startingRef.current = true
    setStarting(true)
    onStarting(true)
    setStartError(undefined)
    void (question ? chat.ask(said, sent) : chat.startTask(root, said, checklist, sent, employeeId || undefined, startTags, made)).then(() => { onStarted?.(); onClose() }, (error: Error) => {
      startingRef.current = false
      setStarting(false)
      onStarting(false)
      setStartError(error.message)
    })
  }
  // Put in To do with nothing sent: the words wait in its composer and the goal on its card. Pictures and a recording go only with a message sent now.
  const plannable = !question && !unavailableEmployee && root !== '' && text.trim() !== '' && pictures.length === 0 && recorded === undefined && uploading === 0 && !(providerInfo.localOnly === true && isRemote(root))
  const plan = (): void => {
    if (!plannable || startingRef.current) return
    chat.change({ newTaskRoot: root })
    startingRef.current = true
    setStarting(true)
    onStarting(true)
    setStartError(undefined)
    void chat.planTask(root, text.trim(), checklist, employeeId || undefined, startTags, made).then(() => { onStarted?.(); onClose() }, (error: Error) => {
      startingRef.current = false
      setStarting(false)
      onStarting(false)
      setStartError(error.message)
    })
  }
  const planWhy = pictures.length > 0 || recorded !== undefined ? 'Pictures are sent at once; Start it, or plan without them' : 'Put it in To do without sending. Open it and send when it is time'
  const startHint = providerInfo.localOnly && !question && isRemote(root) ? `${providerInfo.name} supports local folders only` : chat.full && !question ? queueWhy(chat.lineup) : question ? 'Deleted a day after the last answer' : checklistHint(goal, checklist, providerInfo.shortName)

  if (ON_PHONE) {
    return (
      <PhoneNewTask
        chat={chat}
        question={question}
        root={root}
        text={text}
        checklist={checklist}
        pictures={pictures}
        onRoot={pickRoot}
        onText={setText}
        onChecklist={setChecklist}
        onChecklists={onChecklists}
        onPictures={take}
        onDrop={(at) => setPictures((held) => held.filter((_one, index) => index !== at))}
        onStart={start}
        onPlan={plannable ? plan : undefined}
        onClose={onClose}
        starting={starting}
        startError={startError}
        record={record}
        frames={frames.map((one) => one.image)}
        recorded={recorded === undefined ? undefined : { seconds: recorded.seconds, video: recorded.videos.length > 0 }}
        onUnrecord={() => setRecorded(undefined)}
        copying={copying}
        follows={follows?.title}
        modelChoices={modelChoices}
        nameChoice={nameChoice}
        moreChoices={question ? null : <>{employeeChoice}{tagsChoice}</>}
      />
    )
  }


  const pending = pictures.length === 0 && frames.length === 0 ? null : (
    <div className="pending">
      {frames.map((one) => (
        <span key={`frame:${String(one.at)}:${one.image.data.slice(-16)}`} className="pending-one">
          <img src={`data:${one.image.media};base64,${one.image.data}`} alt="" onClick={() => setLooking(`data:${one.image.media};base64,${one.image.data}`)} title={`At ${clock(one.at)} in the recording`} />
          <button type="button" className="icon-button" aria-label="Take this frame off" title="Take this frame off" onClick={() => setRecorded((was) => (was === undefined ? was : { ...was, frames: was.frames.filter((kept) => kept !== one) }))}>
            <Icon name="close" size={11} />
          </button>
        </span>
      ))}
      {pictures.map((one, at) => (
        <span key={`${String(at)}:${one.data.slice(0, 16)}`} className="pending-one">
          <img src={`data:${one.media};base64,${one.data}`} alt="" onClick={() => setLooking(`data:${one.media};base64,${one.data}`)} />
          <button type="button" className="icon-button" aria-label="Take this picture off" title="Take this picture off" onClick={() => setPictures((held) => held.filter((_one, index) => index !== at))}>
            <Icon name="close" size={11} />
          </button>
        </span>
      ))}
      {looking === undefined ? null : <Preview src={looking} onClose={() => setLooking(undefined)} />}
    </div>
  )

  return (
    <div
      className={`new-task${question ? ' asking' : ''}`}
      role="dialog"
      aria-label={question ? 'New quick chat' : follows === undefined ? 'New task' : 'New child task'}
      onKeyDown={(event) => {
        if (event.key === 'Tab' && !question) {
          tabThroughTask(event)
          return
        }
        if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
        event.preventDefault()
        start()
      }}
    >
      <header className="new-task-top">
        <h2 className="new-task-head">{question ? 'New quick chat' : follows === undefined ? 'New task' : 'New child task'}</h2>
        {follows === undefined ? <span className="new-task-sub">{question ? 'Not about a folder, and not on the board' : 'A card on the board, worked on in its folder'}</span> : null}
      </header>
      {nameChoice}
      <div className="new-task-body">
        <div className="new-task-main">
          <div className={`new-task-compose${over ? ' taking' : ''}`}>
            <textarea
              ref={field}
              className="new-task-text"
              aria-label={question ? 'Question' : 'What to do'}
              rows={7}
              value={text}
              readOnly={dictation.capturing}
              onChange={(event) => { typed(); setText(event.target.value) }}
              onKeyDown={(event) => { dictation.keyDown(event) }}
              placeholder={dictation.placeholder(question ? 'Ask anything. Paste a picture, drop a file, or record the screen' : `What should ${providerInfo.shortName} do? Paste a picture, drop a file, or record the screen`)}
              onPaste={(event) => {
                const files = [...event.clipboardData.files]
                if (files.length === 0) return
                event.preventDefault()
                take(files)
              }}
              onDragOver={(event) => {
                event.preventDefault()
                event.stopPropagation()
                setOver(true)
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(event) => {
                event.preventDefault()
                event.stopPropagation()
                setOver(false)
                take([...event.dataTransfer.files])
              }}
            />
            {pending}
            {recorded === undefined ? null : (
              <div className="new-task-recorded">
                <Icon name="display" size={12} />
                <span>From a {clock(recorded.seconds)} recording. Claude gets the video too.</span>
                <button type="button" className="icon-button" aria-label="Take the recording off" title="Take the recording off" onClick={() => setRecorded(undefined)}>
                  <Icon name="close" size={11} />
                </button>
              </div>
            )}
            <div className="new-task-ways">
              <button type="button" className="quiet" title={`Show what you mean and talk; the words and frames come back into this form (${said(ANYWHERE.record)})`} onClick={() => window.geckit.voice.record()}>
                <Icon name="display" size={13} />
                Record the screen
              </button>
              <button
                type="button"
                className={dictation.recorder.recording ? 'quiet on' : 'quiet'}
                disabled={dictation.hearing || starting}
                title={dictation.recorder.recording ? `Finish (Enter or ${MOD}+D)` : `Say it instead of typing it (${MOD}+D)`}
                onClick={dictation.record}
              >
                <Icon name={dictation.recorder.recording ? 'check' : 'mic'} size={13} />
                {dictation.recorder.recording ? 'Done' : 'Dictate'}
              </button>
            </div>
            <DictatingStrip dictation={dictation} />
          </div>
          {copying === undefined ? null : <p className={copying.failed ? 'error' : 'new-task-why'}>{copying.text}</p>}
          {question ? null : <ChecklistField checklists={chat.settings.checklists ?? []} root={root} value={checklist} onChange={setChecklist} onManage={onChecklists} disabled={starting} />}
        </div>
        <aside className="new-task-side" aria-label="Settings">
          {question ? null : (
            <div className="new-task-label">
              Folder
              <Projects chat={chat} single={{ root, onPick: pickRoot }} disabled={starting} />
            </div>
          )}
          {question ? null : employeeChoice}
          {question ? null : tagsChoice}
          {!chat.showProviders ? null : <label className="new-task-label">
            Assistant
            <select className="new-task-where" value={provider} onChange={(event) => chat.change({ chatProvider: event.target.value as SessionProvider })}>
              {selectableProviders(chat.settings).map((one) => <option key={one.id} value={one.family} disabled={!question && isRemote(root) && one.localOnly === true}>{one.name}</option>)}
            </select>
          </label>}
          {modelChoices}
        </aside>
      </div>
      <div className="new-task-foot">
        <span className={`new-task-why${startError === undefined ? '' : ' trouble'}`} role={startError === undefined ? 'status' : 'alert'}>{startError ?? (starting ? `Starting ${providerInfo.name}...` : startHint)}</span>
        <button type="button" className="quiet" disabled={starting} onClick={onClose}>
          Cancel
        </button>
        {question ? null : (
          <button type="button" className="quiet" disabled={starting || !plannable} title={planWhy} onClick={plan}>
            Plan
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={starting || (root === '' && !question) || !ready || (providerInfo.localOnly === true && !question && isRemote(root))}
          onClick={start}
        >
          {starting ? 'Starting...' : chat.full && !question ? 'Queue' : question ? 'Ask' : 'Start'}
          <kbd>{MOD}+Enter</kbd>
        </button>
      </div>
    </div>
  )
}

/** New task on the phone: a sheet over the board, its buttons in its own bar, pulled down to put it away. */
function PhoneNewTask({
  chat,
  question,
  root,
  text,
  checklist,
  pictures,
  onRoot,
  onText,
  onChecklist,
  onChecklists,
  onPictures,
  onDrop,
  onStart,
  onPlan,
  onClose,
  starting,
  startError,
  record,
  frames,
  recorded,
  onUnrecord,
  copying,
  modelChoices,
  nameChoice,
  moreChoices,
  follows,
}: {
  readonly chat: Chat
  readonly question: boolean
  /** The title of the chat this task follows up. */
  readonly follows?: string | undefined
  readonly root: string
  readonly text: string
  readonly checklist: TaskChecklist
  readonly pictures: readonly SessionImage[]
  readonly record: boolean
  /** A recording's frames, which go with the pictures. */
  readonly frames: readonly SessionImage[]
  readonly recorded: { readonly seconds: number; readonly video: boolean } | undefined
  readonly onUnrecord: () => void
  /** A file being copied to a host for this task, or what went wrong copying it. */
  readonly copying: { readonly text: string; readonly failed: boolean } | undefined
  readonly onRoot: (root: string) => void
  readonly onText: (text: string) => void
  readonly onChecklist: (checklist: TaskChecklist) => void
  readonly onChecklists?: (() => void) | undefined
  readonly onPictures: (files: readonly File[]) => void
  readonly onDrop: (at: number) => void
  readonly onStart: () => void
  /** Put it in To do instead of starting it; absent while it cannot be. */
  readonly onPlan: (() => void) | undefined
  readonly onClose: () => void
  readonly starting: boolean
  readonly startError: string | undefined
  readonly modelChoices: React.JSX.Element
  readonly nameChoice: React.JSX.Element | null
  /** Employee and tags, which change least, under the checklist. */
  readonly moreChoices: React.JSX.Element | null
}): React.JSX.Element {
  const [asking, setAsking] = useState(false)
  const [pickingAssistant, setPickingAssistant] = useState(false)
  const provider = assistantFor(chat.settings, question ? '' : root)
  const providerInfo = llmProviderInfo(provider, 'stream', chat.settings.providerPlugins)
  const [choosing, setChoosing] = useState(false)
  const [editingChecklist, setEditingChecklist] = useState(false)
  const [recording, setRecording] = useState(record)
  const [dragged, setDragged] = useState<number | undefined>()
  const [looking, setLooking] = useState<string | undefined>()
  const from = useRef<number | undefined>(undefined)
  const photos = useRef<HTMLInputElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const dictation = useDictation({ settings: chat.settings, draft: text, setDraft: onText, field, place: question ? 'question' : 'new-task', session: undefined, autoSend: onStart })
  const { capturing, level, listening, opening, spoken, writing } = dictation
  const ears = dictate()
  useEffect(() => {
    if (!record) field.current?.focus()
  }, [record])
  // Nothing typed goes without asking; something typed asks before it is thrown away.
  const leave = (): void => {
    if (starting) return
    if (text.trim() === '' && pictures.length === 0 && frames.length === 0) onClose()
    else setAsking(true)
  }
  const ready = (root !== '' || question) && (question || providerInfo.localOnly !== true || !isRemote(root)) && (text.trim() !== '' || pictures.length > 0 || frames.length > 0)
  return (
    <>
      <div className="sheet-scrim" onClick={leave} />
      <div
        className={`phone-task phone-compose${dragged === undefined ? '' : ' dragging'}`}
        role="dialog"
        aria-label={question ? 'New quick chat' : follows === undefined ? 'New task' : 'New child task'}
        style={dragged === undefined ? undefined : { transform: `translateY(${String(dragged)}px)` }}
      >
        <div
          className="phone-task-bar"
          onPointerDown={(event) => {
            if ((event.target as Element).closest('button') !== null) return
            event.currentTarget.setPointerCapture(event.pointerId)
            from.current = event.clientY
            setDragged(0)
          }}
          onPointerMove={(event) => {
            if (from.current !== undefined) setDragged(Math.max(0, event.clientY - from.current))
          }}
          onPointerUp={() => {
            from.current = undefined
            const far = (dragged ?? 0) > 110
            setDragged(undefined)
            if (far) leave()
          }}
        >
          <button type="button" disabled={starting} onClick={leave}>
            Cancel
          </button>
          <b>{question ? 'Question' : follows === undefined ? 'New task' : 'New child task'}</b>
          <button type="button" className="strong" disabled={!ready || starting || capturing} onClick={onStart}>
            {starting ? 'Starting...' : question ? 'Ask' : 'Start'}
          </button>
        </div>
        <div className="phone-task-form">
          {starting || startError !== undefined ? <div className={`phone-task-note${startError === undefined ? '' : ' trouble'}`} role={startError === undefined ? 'status' : 'alert'}>{startError ?? `Starting ${providerInfo.name}...`}</div> : null}
          {/* The name is the title line over the words, as Subject is over the body in Mail. */}
          {nameChoice}
          <textarea
            ref={field}
            className="phone-task-text"
            value={text}
            aria-label={question ? 'Question' : 'What to do'}
            placeholder={question ? 'Ask anything; it is not a task' : 'What to do'}
            readOnly={capturing}
            onChange={(event) => { typed(); onText(event.target.value) }}
          />
          {copying === undefined ? null : (
            <div className={copying.failed ? 'phone-task-note error' : 'phone-task-note'}>{copying.text}</div>
          )}
          {recorded === undefined ? null : (
            <div className="phone-task-recorded">
              <Icon name="display" size={16} />
              <span>
                From a {clock(recorded.seconds)} recording. {isCodexProvider(provider) ? 'Codex gets the frames.' : recorded.video ? 'Claude gets the video too.' : 'Claude gets the frames, not the video.'}
                {text.trim() === '' ? ' Nothing was said in it. Write what to do.' : ''}
              </span>
              <button type="button" aria-label="Take the recording off" onClick={onUnrecord}>
                <Icon name="close" size={13} />
              </button>
            </div>
          )}
          {frames.length === 0 ? null : (
            <div className="pending">
              {frames.map((one, at) => (
                <span key={`f${String(at)}`} className="pending-one">
                  <img src={`data:${one.media};base64,${one.data}`} alt="" onClick={() => setLooking(`data:${one.media};base64,${one.data}`)} />
                </span>
              ))}
              {looking === undefined || pictures.length > 0 ? null : <Preview src={looking} onClose={() => setLooking(undefined)} />}
            </div>
          )}
          {pictures.length === 0 ? null : (
            <div className="pending">
              {pictures.map((one, at) => (
                <span key={`${String(at)}:${one.data.slice(0, 16)}`} className="pending-one">
                  <img src={`data:${one.media};base64,${one.data}`} alt="" onClick={() => setLooking(`data:${one.media};base64,${one.data}`)} />
                  <button type="button" className="icon-button" aria-label="Take this picture off" onClick={() => onDrop(at)}>
                    <Icon name="close" size={11} />
                  </button>
                </span>
              ))}
              {looking === undefined ? null : <Preview src={looking} onClose={() => setLooking(undefined)} />}
            </div>
          )}
          {/* The words come first, as they are what every task needs; settings sit under them, ordered by how often each changes. */}
          <div className="phone-task-settings">
            {question ? null : (
              <div className="phone-task-group">
                <button type="button" className="phone-task-cell" onClick={() => setChoosing(true)}>
                  Folder
                  <span>
                    <span className="phone-task-cell-text">{root === '' ? 'None' : projectLabel(root)}</span>
                    <Icon name="right" size={14} />
                  </span>
                </button>
              </div>
            )}
            <div className="phone-task-group">
              {chat.showProviders ? <button type="button" className="phone-task-cell" onClick={() => setPickingAssistant(true)}>Assistant<span className="phone-task-selected"><b>{providerInfo.name}</b><Icon name="right" size={14} /></span></button> : null}
              {modelChoices}
            </div>
            {pickingAssistant ? <Menu anchor={new DOMRect()} title="Assistant" chosen={provider} choices={selectableProviders(chat.settings).map((one) => ({ value: one.family, label: one.name, icon: one.icon, disabled: !question && isRemote(root) && one.localOnly === true }))} onPick={(value) => chat.change({ chatProvider: value as SessionProvider })} onClose={() => setPickingAssistant(false)} /> : null}
            {question ? <div className="phone-task-note">Deleted a day after its last answer.</div> : null}
            {question ? null : (
              <>
                <div className="phone-task-group">
                  <button type="button" className="phone-task-cell" disabled={starting} onClick={() => setEditingChecklist(true)}>
                    Checklist
                    <span>
                      <span className="phone-task-cell-text">{checklistSaid(checklist)}</span>
                      <Icon name="right" size={14} />
                    </span>
                  </button>
                </div>
                {editingChecklist ? (
                  <Sheet title="Checklist" onClose={() => setEditingChecklist(false)} cancel={false} className="phone-checklist-sheet">
                    <ChecklistField checklists={chat.settings.checklists ?? []} root={root} value={checklist} onChange={onChecklist} onManage={onChecklists === undefined ? undefined : () => { setEditingChecklist(false); onChecklists() }} />
                    <button type="button" className="primary phone-checklist-done" onClick={() => setEditingChecklist(false)}>Done</button>
                  </Sheet>
                ) : null}
                <div className="phone-task-note">{`${checklistHint(checklistGoal(checklist), checklist, providerInfo.shortName)}.`}</div>
                {moreChoices}
                <div className="phone-task-group">
                  <button type="button" className="phone-task-cell" disabled={onPlan === undefined || starting || capturing} onClick={onPlan}>
                    Plan in To do
                    <span className="phone-task-selected">Nothing is sent</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
        <PhoneDictationStatus dictation={dictation} className="phone-task-note" />
        {dictation.kept === undefined ? null : <div className="phone-task-note"><KeptRecording dictation={dictation} /></div>}
        {/* What adds to the text sits on the keyboard, as in Notes and Mail, so it is in reach while typing. */}
        <div className="phone-task-tools">
          {ears === undefined ? null : (
            <button type="button" className={listening === undefined ? '' : 'on'} style={{ '--level': level } as React.CSSProperties} disabled={starting || opening || writing} aria-label={listening === undefined ? 'Dictate' : 'Stop dictating'} onClick={() => dictation.listen()}>
              <Icon name={opening || writing ? 'spinner' : listening === undefined ? 'mic' : 'stop'} size={22} className={opening || writing ? 'spinning' : ''} />
            </button>
          )}
          {ears?.live !== true ? null : (
            <button type="button" className="spoken" disabled={capturing} onClick={dictation.flipSpoken} aria-label={`Dictating in ${spoken}. Switch language`}>
              {languageCode(spoken)}
            </button>
          )}
          <button type="button" aria-label="From a recording" disabled={capturing} onClick={() => setRecording(true)}>
            <Icon name="display" size={22} />
          </button>
          <button type="button" aria-label="Add photo" onClick={() => photos.current?.click()}>
            <Icon name="photo" size={22} />
          </button>
          <input
            ref={photos}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => {
              onPictures([...(event.target.files ?? [])])
              event.target.value = ''
            }}
          />
        </div>
      </div>
      {choosing ? <PhoneProject chat={chat} root={root} onPick={onRoot} onClose={() => setChoosing(false)} /> : null}
      {recording ? <PhoneRecord language={chat.settings.nativeLanguage} onClose={() => setRecording(false)} /> : null}
      {asking ? (
        <Menu
          anchor={new DOMRect()}
          title="Discard this task?"
          choices={[{ value: 'discard', label: 'Discard', danger: true }]}
          onPick={onClose}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </>
  )
}
