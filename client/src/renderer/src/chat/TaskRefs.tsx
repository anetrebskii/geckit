import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { ChatSession, Settings, TaskRef } from '../../../shared/api'
import { goalMet, homeOf, inProgress, numberAsked, taskNumber } from '../../../shared/api'
import { LINK_KIND_NAMES, LINK_KINDS, linksOf, waitingLinks } from '../../../shared/task-links'
import type { LinkKind, SessionLink } from '../../../shared/task-links'
import { linkName } from '../../../shared/links'
import type { Link } from '../../../shared/links'
import { ON_PHONE } from '../on-phone'
import { Icon } from '../ui/Icon'
import { Sheet } from '../ui/Sheet'
import { Floating } from './TagPicker'
import { Menu } from '../ui/Menu'
import { childSaid } from './Request'
import { needsYou } from './Tasks'
import { Cell } from './PhoneKit'
import { SwipeRow } from './SwipeRow'
import { closeness, FoundRow, named, used } from './Switcher'
import type { Row } from './Switcher'
import { projectColor } from '../../../shared/project-color'
import { awaitingApproval, checklistDone, checklistProgress, checklistStopped } from '../../../shared/checklists'
import { checklistLabel } from './TaskChecklist'

/** The tasks a card waits for and those waiting for it are named by their number and title: the first, then "and N more". */
export function refsLine(refs: readonly TaskRef[]): { readonly first: TaskRef; readonly more: string; readonly all: string } | undefined {
  const first = refs.find((one) => one.deleted !== true) ?? refs[0]
  if (first === undefined) return undefined
  const named = (one: TaskRef): string => (one.number === undefined ? one.title : `${taskNumber(one.number)} ${one.title}`)
  return { first, more: refs.length > 1 ? ` and ${String(refs.length - 1)} more` : '', all: refs.map((one) => (one.deleted === true ? 'A deleted task' : named(one))).join('\n') }
}

/** It waits for a task that was deleted, which holds it until the person decides. */
export const waitsForDeleted = (session: Pick<ChatSession, 'linked'>): boolean => waitingLinks(session).some((one) => one.deleted === true)

/** What its state line says while a task it waits for holds its message. */
export function afterSays(session: Pick<ChatSession, 'linked' | 'waitsForTask'>): string | undefined {
  if (session.waitsForTask !== true) return undefined
  const first = waitingLinks(session).find((one) => one.deleted !== true)
  return first?.number === undefined ? undefined : `Waiting for ${taskNumber(first.number)}`
}

/** The number before a title: pressed, it copies `T-142` and says "Copied" for a moment. */
export function TaskNumber({ number, className = '' }: { readonly number: number | undefined; readonly className?: string }): React.JSX.Element | null {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    // Long enough to read one word after a click; the number is back before the next look.
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  if (number === undefined) return null
  const said = taskNumber(number)
  return (
    <button
      type="button"
      className={`task-number${copied ? ' copied' : ''} ${className}`}
      title={`Copy ${said}`}
      onClick={(event) => {
        event.stopPropagation()
        void navigator.clipboard.writeText(said).then(() => setCopied(true), () => undefined)
      }}
    >
      {copied ? 'Copied' : said}
    </button>
  )
}

/** "Blocked by T-140 Fix login" and "Blocks T-142 Write tests": the other task opens where it is pressed. */
export function RefsLine({ word, refs, className, onGo }: { readonly word: string; readonly refs: readonly TaskRef[] | undefined; readonly className: string; readonly onGo: (id: string) => void }): React.JSX.Element | null {
  const line = refs === undefined ? undefined : refsLine(refs)
  if (line === undefined) return null
  if (line.first.deleted === true) return <div className={`${className} lost`} title={line.all}>{`${word} a deleted task`}</div>
  return (
    <div className={className} title={line.all}>
      {word}{' '}
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation()
          onGo(line.first.id)
        }}
      >
        {line.first.number === undefined ? line.first.title : `${taskNumber(line.first.number)} ${line.first.title}`}
      </button>
      {line.more === '' ? null : <span className="more">{line.more}</span>}
    </div>
  )
}

/** A card's lines for every kind of link drawn as a line, each way, in the order of `LINK_KINDS`. */
export function LinkLines({ session, className, onGo }: { readonly session: Pick<ChatSession, 'linked'>; readonly className: string; readonly onGo: (id: string) => void }): React.JSX.Element {
  return (
    <>
      {LINK_KIND_NAMES.filter((kind) => LINK_KINDS[kind].line).flatMap((kind) =>
        (['out', 'in'] as const).map((way) => <RefsLine key={`${kind}-${way}`} word={LINK_KINDS[kind][way]} refs={linksOf(session, kind, way)} className={className} onGo={onGo} />),
      )}
    </>
  )
}

/** Every task reached from `from` along links of this kind, following them forward ('out') or back ('in'), `from` itself included. */
function reaching(sessions: readonly ChatSession[], from: string, kind: LinkKind, way: SessionLink['way']): ReadonlySet<string> {
  const next = new Map<string, string[]>()
  for (const one of sessions) {
    for (const ref of linksOf(one, kind, 'out')) {
      const [a, b] = way === 'out' ? [one.id, ref.id] : [ref.id, one.id]
      next.set(a, [...(next.get(a) ?? []), b])
    }
  }
  const seen = new Set<string>()
  const todo = [from]
  while (todo.length > 0) {
    const one = todo.pop() ?? ''
    if (seen.has(one)) continue
    seen.add(one)
    todo.push(...(next.get(one) ?? []))
  }
  return seen
}

/**
 * What the person may pick for a kind: tasks with a number, newest first. A kind that waits takes only To do and
 * In progress, since a Done one would let go at once.
 */
export function startAfterChoices(sessions: readonly ChatSession[], self: string | undefined, kind: LinkKind = 'after'): readonly ChatSession[] {
  return sessions
    .filter((one) => one.id !== self && one.number !== undefined && one.manager !== true && one.question !== true && (!LINK_KINDS[kind].waits || one.status === 'todo' || inProgress(one.status)))
    .sort((one, other) => (other.number ?? 0) - (one.number ?? 0))
}

/** As many rows as the board's search shows; typing finds the rest. */
const MOST = 50

/**
 * The link picker: the board search's rows over the tasks a kind may link to, ticked where linked. Out of this task
 * by default, or into it. A task that would make a loop is offered but refused, with why.
 */

export function StartAfterPicker({
  anchor,
  sessions,
  self,
  chosen,
  onChange,
  onClose,
  kind = 'after',
  way = 'out',
  colors = {},
}: {
  readonly anchor: DOMRect
  readonly sessions: readonly ChatSession[]
  /** The person's project colours, so a task's folder is tinted as in the board's search. */
  readonly colors?: Settings['projectColors'] | undefined
  /** The task it is opened for; a new task has none yet. */
  readonly self: ChatSession | undefined
  readonly chosen: readonly string[]
  readonly onChange: (chosen: readonly string[]) => Promise<unknown> | void
  readonly onClose: () => void
  readonly kind?: LinkKind
  readonly way?: SessionLink['way']
}): React.JSX.Element {
  const rule = LINK_KINDS[kind]
  const title = way === 'out' ? rule.out : rule.in
  const [typed, setTyped] = useState('')
  const [at, setAt] = useState(0)
  const [failed, setFailed] = useState<string | undefined>()
  const choices = useMemo(() => startAfterChoices(sessions, self?.id, kind), [sessions, self?.id, kind])
  // Out of this task, one that already reaches it would close a loop; into it, one it already reaches. Worked out once, not per row.
  const loops = useMemo(() => (self === undefined ? new Set<string>() : reaching(sessions, self.id, kind, way === 'out' ? 'in' : 'out')), [sessions, self, kind, way])
  const loop = (one: ChatSession): boolean => loops.has(one.id)
  const words = useMemo(() => typed.toLowerCase().split(/\s+/).filter((word) => word !== ''), [typed])
  // Ranked as the board's search ranks: the number typed first, then how closely the title answers, then the last used; fifty at most.
  const rows = useMemo(() => {
    const number = numberAsked(typed)
    const found = words.length === 0 ? [...choices].sort((one, other) => used(other) - used(one)) : choices.filter((one) => one.number === number || named(one, words)).map((one) => ({ one, close: one.number === number ? -1 : closeness(one, words) })).sort((x, y) => x.close - y.close || used(y.one) - used(x.one)).map(({ one }) => one)
    // Those that would make a loop go last: they are said, but nothing can be done with them.
    return [...found.filter((one) => !loops.has(one.id)), ...found.filter((one) => loops.has(one.id))].slice(0, MOST).map((session): Row => ({ session }))
  }, [choices, typed, words, loops])
  const [now] = useState(() => Date.now())
  // The phone has no keyboard, so nothing is highlighted there.
  const highlighted = ON_PHONE ? -1 : Math.min(at, rows.length - 1)
  const toggle = (one: ChatSession): void => {
    if (loop(one)) return
    setFailed(undefined)
    // A kind with one task at the other end takes the one picked in place of the one before.
    const next = chosen.includes(one.id) ? chosen.filter((id) => id !== one.id) : rule.one && way === 'out' ? [one.id] : [...chosen, one.id]
    void Promise.resolve(onChange(next)).catch((error: unknown) => setFailed((error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')))
  }
  // The rows are the board search's own, drawn again only when what they show changes, so what they call is read from here.
  const latest = useRef(toggle)
  useEffect(() => {
    latest.current = toggle
  })
  const take = useCallback((row: Row) => latest.current(row.session), [])
  const list = (
    <>
      <input
        className="menu-search"
        aria-label="Find a task"
        placeholder="Find a task"
        value={typed}
        autoFocus={!ON_PHONE}
        onChange={(event) => {
          setTyped(event.target.value)
          setAt(0)
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setAt(Math.max(0, Math.min(rows.length - 1, highlighted + (event.key === 'ArrowDown' ? 1 : -1))))
          } else if (event.key === 'Enter') {
            event.preventDefault()
            const lit = rows[highlighted]
            if (lit !== undefined) toggle(lit.session)
          }
        }}
      />
      <div className="start-after-rows" role="menu">
        {rows.map((row, index) => (
          <FoundRow
            key={row.session.id}
            showProviders={false}
            row={row}
            index={index}
            on={index === highlighted}
            words={words}
            now={now}
            color={projectColor(homeOf(row.session), { projectColors: colors })}
            onAt={setAt}
            onTake={take}
            picked={chosen.includes(row.session.id)}
            {...(loop(row.session) ? { refused: way === 'out' ? `${taskNumber(row.session.number ?? 0)} ${rule.loop} this one` : `This one ${rule.loop} ${taskNumber(row.session.number ?? 0)}` } : {})}
          />
        ))}
      </div>
      {rows.length > 0 ? null : <div className="menu-note tag-note">{choices.length === 0 ? (rule.waits ? 'No tasks in To do or In progress.' : 'No tasks to link.') : 'No task matches.'}</div>}
      {failed === undefined ? null : <div className="menu-note tag-note tag-failed">{failed}</div>}
    </>
  )
  return ON_PHONE ? (
    <Sheet title={title} onClose={onClose}>
      <div className="sheet-list tag-sheet start-after-sheet">{list}</div>
    </Sheet>
  ) : (
    <Floating anchor={anchor} side={false} className="tag-picker start-after-picker" onClose={onClose}>
      <div className="menu-title">{title}</div>
      {list}
    </Floating>
  )
}

/**
 * Over the composer of a task that starts after others: what it waits for, and "Don't wait", which takes every link off. Keyed by the task.
 * Undo puts them back for 5 s; the service holds the task's messages that long, so nothing has gone before Undo ends.
 */
export function WaitNote({ session, sessions, colors }: { readonly session: ChatSession; readonly sessions: readonly ChatSession[]; readonly colors?: Settings['projectColors'] }): React.JSX.Element | null {
  const [undo, setUndo] = useState<{ readonly id: string; readonly links: readonly SessionLink[]; readonly said: string } | undefined>()
  const [picking, setPicking] = useState<DOMRect | undefined>()
  useEffect(() => {
    if (undo === undefined) return
    const timer = setTimeout(() => setUndo(undefined), 5000)
    return () => clearTimeout(timer)
  }, [undo])
  if (undo !== undefined) {
    return (
      <div className="wait-note" role="status">
        <span>{`Not waiting for ${undo.said}.`}</span>
        <button
          type="button"
          onClick={() => {
            for (const kind of new Set(undo.links.map((one) => one.kind))) void window.geckit.chat.link(undo.id, kind, undo.links.filter((one) => one.kind === kind).map((one) => one.id)).catch(() => undefined)
            setUndo(undefined)
          }}
        >
          Undo
        </button>
      </div>
    )
  }
  const waits = waitingLinks(session)
  const line = refsLine(waits)
  if (line === undefined) return null
  const lost = waits.find((one) => one.deleted === true)
  const named = (one: TaskRef): string => (one.number === undefined ? one.title : taskNumber(one.number))
  // "Don't wait" takes off every link that holds it, of whatever kind.
  const stop = (): void => {
    void Promise.all([...new Set(waits.map((one) => one.kind))].map((kind) => window.geckit.chat.link(session.id, kind, []))).then(() => setUndo({ id: session.id, links: waits, said: named(line.first) }), () => undefined)
  }
  return (
    <>
      <div className={`wait-note${lost === undefined ? '' : ' lost'}`}>
        <span>
          {lost !== undefined
            ? `${named(lost)} was deleted. Nothing starts until you decide.`
            : `Waits for ${named(line.first)} ${line.first.title}${line.more}. It goes when ${line.more === '' ? 'that is' : 'they are'} Done.`}
        </span>
        <button type="button" onClick={stop}>Don't wait</button>
        {lost === undefined ? null : (
          <button type="button" onClick={(event) => setPicking(event.currentTarget.getBoundingClientRect())}>{`${LINK_KINDS.after.out}...`}</button>
        )}
      </div>
      {picking === undefined ? null : (
        <StartAfterPicker
          colors={colors}
          anchor={picking}
          sessions={sessions}
          self={session}
          chosen={linksOf(session, 'after', 'out').filter((one) => one.deleted !== true).map((one) => one.id)}
          onChange={(after) => window.geckit.chat.link(session.id, 'after', after)}
          onClose={() => setPicking(undefined)}
        />
      )}
    </>
  )
}

/** New task's "Start after": the tasks a new one waits for, chosen before it exists. */
export function AfterChoice({ sessions, colors, value, onChange, disabled = false, className }: { readonly sessions: readonly ChatSession[]; readonly colors?: Settings['projectColors']; readonly value: readonly string[]; readonly onChange: (ids: readonly string[]) => void; readonly disabled?: boolean; readonly className: string }): React.JSX.Element {
  const [anchor, setAnchor] = useState<DOMRect | undefined>()
  const chosen = sessions.filter((one) => value.includes(one.id))
  const first = chosen[0]
  const label = first?.number === undefined ? 'None' : chosen.length === 1 ? `${LINK_KINDS.after.out} ${taskNumber(first.number)}` : `${LINK_KINDS.after.out} ${String(chosen.length)} tasks`
  return (
    <>
      <button type="button" className={className} disabled={disabled} aria-haspopup="menu" aria-expanded={anchor !== undefined} onClick={(event) => setAnchor(event.currentTarget.getBoundingClientRect())}>
        {label}
        <Icon name="down" size={11} />
      </button>
      {anchor === undefined ? null : <StartAfterPicker anchor={anchor} sessions={sessions} colors={colors} self={undefined} chosen={value} onChange={onChange} onClose={() => setAnchor(undefined)} />}
    </>
  )
}

/** Why a link change was refused, as the service said it, without the transport's wrapping. */
const refusal = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/**
 * The details panel's Links: every link of the task, out of it and into it, a group per kind and way ("Parent",
 * "Child", "Blocked by", "Blocks"), each with its remove button, and "Add related". A link into it is kept on the other task,
 * so adding or removing one changes that task's list.
 */
export function TaskLinks({ session, sessions, colors, onGo }: { readonly session: ChatSession; readonly sessions: readonly ChatSession[]; readonly colors?: Settings['projectColors']; readonly onGo: (id: string) => void }): React.JSX.Element {
  const [adding, setAdding] = useState<DOMRect | undefined>()
  const [swiped, setSwiped] = useState<string | undefined>()
  const [acting, setActing] = useState<{ readonly kind: LinkKind; readonly way: SessionLink['way']; readonly id: string; readonly at: DOMRect } | undefined>()
  const [picking, setPicking] = useState<{ readonly kind: LinkKind; readonly way: SessionLink['way']; readonly at: DOMRect } | undefined>()
  const [failed, setFailed] = useState<string | undefined>()
  const outOf = (id: string, kind: LinkKind): readonly string[] => linksOf(sessions.find((one) => one.id === id) ?? {}, kind, 'out').map((one) => one.id)
  // A link into this task is the other task's link out: its list changes.
  const set = (kind: LinkKind, way: SessionLink['way'], other: string, on: boolean): Promise<unknown> =>
    way === 'out'
      ? window.geckit.chat.link(session.id, kind, on ? [...linksOf(session, kind, 'out').map((one) => one.id), other] : linksOf(session, kind, 'out').map((one) => one.id).filter((id) => id !== other))
      : window.geckit.chat.link(other, kind, on ? (LINK_KINDS[kind].one ? [session.id] : [...outOf(other, kind), session.id]) : outOf(other, kind).filter((id) => id !== session.id))
  const remove = (kind: LinkKind, way: SessionLink['way'], other: string): void => {
    setFailed(undefined)
    void set(kind, way, other, false).catch((error: unknown) => setFailed(refusal(error)))
  }
  const groups = LINK_KIND_NAMES.flatMap((kind) => (['out', 'in'] as const).map((way) => ({ kind, way, refs: linksOf(session, kind, way) }))).filter((group) => group.refs.length > 0)
  const stateOf = (id: string, size: number, className: string): React.JSX.Element | null => {
    const there = sessions.find((one) => one.id === id)
    if (there === undefined) return null
    const said = childSaid(there)
    return (
      <span className={`${className} state-said ${said.tone}`} role="img" aria-label={said.words} title={said.words}>
        <Icon name={said.icon} size={size} />
      </span>
    )
  }
  // A linked task in In progress that waits on the person: asking, unread, stopped or awaiting approval.
  const waitsOnYou = (id: string): boolean => ((there) => there !== undefined && inProgress(there.status) && needsYou(there))(sessions.find((one) => one.id === id))
  // A linked task's checklist as a count, its current item in the tooltip, Done tasks included; none without items.
  const progressOf = (id: string, className: string): React.JSX.Element | null => {
    const there = sessions.find((one) => one.id === id)
    if (there === undefined) return null
    const checklist = there.checklist !== undefined && there.checklist.items.length > 0 ? there.checklist : undefined
    // A task started with a plain goal, before checklists, counts as a one-item checklist, as its board card shows it.
    const goal = there.goal?.condition ?? there.goalMet
    if (checklist === undefined && goal === undefined) return null
    const { passed, all } = checklist === undefined ? { passed: goalMet(there) ? 1 : 0, all: 1 } : checklistProgress(checklist)
    if (all === 0) return null
    const asks = checklist !== undefined && awaitingApproval(checklist) !== undefined
    const met = checklist === undefined ? goalMet(there) : checklistDone(checklist)
    const said = checklist === undefined ? (met ? `Goal reached: ${goal ?? ''}` : (goal ?? '')) : checklistLabel(checklist, checklistStopped(there.status))
    return (
      <span className={`${className}${asks ? ' asks' : met ? ' met' : ''}`} title={said}>
        {met ? <Icon name="done" size={11} /> : null}
        {asks ? 'Approve ' : ''}{passed}/{all}
      </span>
    )
  }
  const sheets = (
    <>
      {acting === undefined ? null : (
        <Menu
          anchor={acting.at}
          choices={[{ value: 'remove', label: 'Remove link' }]}
          onPick={() => {
            remove(acting.kind, acting.way, acting.id)
            setActing(undefined)
          }}
          onClose={() => setActing(undefined)}
        />
      )}
      {adding === undefined ? null : (
        <Menu
          anchor={adding}
          title="Add related"
          choices={LINK_KIND_NAMES.flatMap((kind) => (['out', 'in'] as const).map((way) => ({ value: `${kind}:${way}`, label: `${LINK_KINDS[kind][way]}...` })))}
          onPick={(value) => {
            const [kind, way] = value.split(':') as [LinkKind, SessionLink['way']]
            setPicking({ kind, way, at: adding })
            setAdding(undefined)
          }}
          onClose={() => setAdding(undefined)}
        />
      )}
      {picking === undefined ? null : (
        <StartAfterPicker
          colors={colors}
          anchor={picking.at}
          sessions={sessions}
          self={session}
          kind={picking.kind}
          way={picking.way}
          chosen={linksOf(session, picking.kind, picking.way).map((one) => one.id)}
          onChange={async (next) => {
            const before = linksOf(session, picking.kind, picking.way).map((one) => one.id)
            if (picking.way === 'out') return window.geckit.chat.link(session.id, picking.kind, next)
            for (const id of next.filter((one) => !before.includes(one))) await set(picking.kind, 'in', id, true)
            for (const id of before.filter((one) => !next.includes(one))) await set(picking.kind, 'in', id, false)
            return undefined
          }}
          onClose={() => setPicking(undefined)}
        />
      )}
    </>
  )
  // The phone's drawer: a row a link, its kind under the title, a tap to open it and a swipe left to remove it.
  if (ON_PHONE) {
    return (
      <>
        <div className="phone-head">Related</div>
        <div className="phone-group">
          {groups.flatMap(({ kind, way, refs }) =>
            refs.map((ref) => {
              const key = `${kind}:${way}:${ref.id}`
              return (
                <SwipeRow
                  key={key}
                  open={swiped === key}
                  onOpen={(on) => setSwiped(on ? key : undefined)}
                  onTap={() => {
                    if (ref.deleted !== true) onGo(ref.id)
                  }}
                  onDelete={() => {
                    setSwiped(undefined)
                    remove(kind, way, ref.id)
                  }}
                >
                  <span className="phone-related-row">
                    {stateOf(ref.id, 18, 'phone-related-state')}
                    <span className="phone-row-text">
                      <span className="phone-row-title">{ref.deleted === true ? 'A deleted task' : ref.title}</span>
                      <span className="phone-row-said">{LINK_KINDS[kind][way]}</span>
                    </span>
                    {progressOf(ref.id, 'phone-related-progress')}
                  </span>
                </SwipeRow>
              )
            }),
          )}
          <Cell label="Add related" icon="plus" accent onPress={() => setAdding(new DOMRect())} />
        </div>
        {failed === undefined ? null : <div className="phone-note trouble" role="alert">{failed}</div>}
        {groups.length === 0 ? null : <div className="phone-note">Tap a task to open it. Swipe left to remove a link.</div>}
        {sheets}
      </>
    )
  }
  return (
    <section className="task-links" aria-label="Related">
      <h3>Related</h3>
      {groups.map(({ kind, way, refs }) => (
        <div key={`${kind}-${way}`} className="task-links-group">
          <span className="task-links-word">{LINK_KINDS[kind][way]}</span>
          <div className="task-links-rows">
            {refs.map((ref) => {
              const named = ref.deleted === true ? 'A deleted task' : `${ref.number === undefined ? '' : `${taskNumber(ref.number)} `}${ref.title}`
              return (
                <div
                  key={ref.id}
                  className={`task-links-row${ref.deleted === true ? ' lost' : ''}${acting?.id === ref.id ? ' on' : ''}${waitsOnYou(ref.id) ? ' needs' : ''}`}
                  title={ref.deleted === true ? 'Right-click to remove' : undefined}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    // The context-menu key or Shift+F10 gives no pointer: the menu opens under the row instead.
                    const keyed = event.clientX === 0 && event.clientY === 0
                    setActing({ kind, way, id: ref.id, at: keyed ? event.currentTarget.getBoundingClientRect() : new DOMRect(event.clientX, event.clientY, 0, 0) })
                  }}
                >
                  {ref.deleted === true ? <span className="task-links-open">{named}</span> : (
                    <button type="button" className="task-links-open" title={`Open ${named}`} onClick={() => onGo(ref.id)}>
                      {stateOf(ref.id, 13, 'task-links-state')}
                      <span className="task-links-title">{ref.title}</span>
                      {waitsOnYou(ref.id) ? <span className="task-links-needs">Needs you</span> : null}
                      {progressOf(ref.id, 'task-links-progress')}
                    </button>
                  )}
                  {kind === 'from' && ref.deleted !== true ? ((child) => {
                    // Parent: this task reporting up. Child: that task reporting here. Off unless turned on.
                    const reports = (way === 'out' ? session : sessions.find((one) => one.id === child))?.parentFollowed === true
                    return (
                      <button
                        type="button"
                        className={`task-links-follow${reports ? ' on' : ''}`}
                        aria-pressed={reports}
                        aria-label={way === 'out' ? `Report to ${named}` : `Get updates from ${named}`}
                        title={reports ? `${way === 'out' ? 'Reports to the parent' : 'Reports here'} when it stops, fails or asks. Click to stop` : `Not reporting${way === 'out' ? ' to the parent' : ' here'}. Click to turn on`}
                        onClick={() => window.geckit.chat.followParent(child, !reports)}
                      >
                        <Icon name={reports ? 'eye' : 'hidden'} size={12} />
                      </button>
                    )
                  })(way === 'out' ? session.id : ref.id) : null}
                </div>
              )
            })}
          </div>
        </div>
      ))}
      <button type="button" className={`quiet task-tags-add task-links-add${adding === undefined && picking === undefined ? '' : ' on'}`} aria-haspopup="menu" onClick={(event) => setAdding(event.currentTarget.getBoundingClientRect())}>
        <Icon name="plus" size={11} />
        Add related
      </button>
      {failed === undefined ? null : <div className="task-links-failed" role="alert">{failed}</div>}
      {sheets}
    </section>
  )
}

/** How many links the panel lists before Show all. */
const LINKS_SHOWN = 8

/** The links said in the conversation, the newest first, under the checklist in the details panel: each by what it points to. */
export function ConversationLinks({ links }: { readonly links: readonly Link[] }): React.JSX.Element | null {
  const [all, setAll] = useState(false)
  const [copied, setCopied] = useState<string>()
  if (links.length === 0) return null
  const shown = all ? links : links.slice(0, LINKS_SHOWN)
  return (
    <section className="task-tags task-links-list" aria-label="Links">
      <h3>Links <span>{links.length}</span></h3>
      <ul>
        {shown.map((link) => {
          const { name, site, github } = linkName(link)
          return (
            <li key={link.url}>
              <button type="button" className="conversation-link" title={link.url} onClick={() => window.geckit.chat.openLink(link.url)}>
                <Icon name={github ? 'github' : 'globe'} size={13} />
                <span>{name}</span>
                {site === '' || site === name ? null : <small>{site}</small>}
              </button>
              <button type="button" className="conversation-link-copy" aria-label={`Copy ${link.url}`} title={copied === link.url ? 'Copied' : 'Copy link'} onClick={() => { window.geckit.copy(link.url, link.url); setCopied(link.url) }}>
                <Icon name={copied === link.url ? 'check' : 'copy'} size={12} />
              </button>
            </li>
          )
        })}
      </ul>
      {links.length <= LINKS_SHOWN ? null : (
        <button type="button" className="task-links-more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${String(links.length)}`}</button>
      )}
    </section>
  )
}
