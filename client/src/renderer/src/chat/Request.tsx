import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { LINK_KINDS, START_LINK_KINDS, parentOf } from '../../../shared/task-links'

import { homeOf, taskNumber } from '../../../shared/api'
import type { ChatSession, Lineup, SessionItem } from '../../../shared/api'
import { projectColor } from '../../../shared/project-color'
import { ON_PHONE } from '../on-phone'
import { Icon } from '../ui/Icon'
import { Menu } from '../ui/Menu'
import { projectName, tint } from './project'
import { startedFrom } from './started'
import type { Chat } from './useChat'

/**
 * Conversations Claude asked GeckIt to start, shown in the conversation that
 * asked. Rows fold to a title so a batch is approved at a glance; the prompt,
 * the goal and a note are one press away, and nothing starts until the button.
 */

/** The window, for what a request row needs of it: the conversations it started, and opening them. */
export const RequestChat = createContext<Chat | undefined>(undefined)

export const conversations = (count: number): string => (count === 1 ? 'a conversation' : `${String(count)} conversations`)

/** How a started conversation stands, in the words its row and the asker's board card use. */
export function childSaid(session: ChatSession): { readonly words: string; readonly tone: string; readonly icon: string } {
  if (session.state === 'asks') return { words: 'asking you', tone: 'said-asks', icon: 'info' }
  if (session.state === 'working') return { words: 'working', tone: 'said-working', icon: 'spinner' }
  if (session.waits === true) return { words: 'queued', tone: '', icon: 'clock' }
  if (session.status === 'todo') return { words: 'to do', tone: '', icon: 'todo' }
  if (session.status === 'blocked') return { words: 'blocked', tone: 'said-asks', icon: 'blocked' }
  if (session.status === 'done') return { words: 'done', tone: 'said-done', icon: 'done' }
  if (session.status === 'archived') return { words: 'archived', tone: '', icon: 'archived' }
  return { words: 'in progress', tone: '', icon: 'progress' }
}

const HERE = ON_PHONE ? 'phone' : 'mac'

type RequestItem = Extract<SessionItem, { kind: 'request' }>

export function Request({ item }: { readonly item: RequestItem }): React.JSX.Element {
  const chat = useContext(RequestChat)
  const color = (project: string, root?: string): React.CSSProperties | undefined => {
    const home = root ?? chat?.settings.projects.find((one) => projectName(one) === project)
    return home === undefined || chat === undefined ? undefined : tint(projectColor(home, chat.settings))
  }
  if (item.answer !== undefined) return <Answered item={item} chat={chat} color={color} />
  return <Waiting item={item} color={color} lineup={chat?.full === true ? chat.lineup : undefined} sessions={chat?.sessions ?? []} />
}

function Answered({
  item,
  chat,
  color,
}: {
  readonly item: RequestItem
  readonly chat: Chat | undefined
  readonly color: (project: string, root?: string) => React.CSSProperties | undefined
}): React.JSX.Element {
  const answer = item.answer
  const count = item.tasks.length
  const started = item.tasks.filter((task) => task.started !== undefined).length
  const queued = item.tasks.filter((task) => chat?.sessions.find((one) => one.id === task.started)?.waits === true).length
  const running = started - queued
  const withdrawn = answer?.how === 'withdrawn'
  const head = withdrawn
    ? 'Claude stopped waiting for these'
    : started === 0 && queued === 0
      ? count === 1
        ? 'Refused'
        : `Refused all ${String(count)}`
      : queued > 0
        ? running === 0
          ? `Queued ${String(queued)}`
          : `Started ${String(running)}, queued ${String(queued)}`
        : started === count
          ? `Started ${String(started)}`
          : `Started ${String(started)} of ${String(count)}`
  const elsewhere = !withdrawn && answer?.where !== undefined && answer.where !== HERE ? ` on the ${answer.where === 'mac' ? 'Mac' : 'phone'}` : ''
  return (
    <div className="card request">
      <div className="request-head">
        <span className={`request-glyph ${started + queued > 0 ? 'done' : 'gone'}`}>
          <Icon name={started + queued > 0 ? 'check' : 'close'} size={12} />
        </span>
        <div className="request-heading">
          <div className="card-title">
            {head}
            {elsewhere}
          </div>
          {withdrawn ? <div className="request-sub">Nothing was started.</div> : null}
        </div>
      </div>
      <div className="request-rows">
        {item.tasks.map((task, index) => {
          const child = task.started === undefined ? undefined : chat?.sessions.find((one) => one.id === task.started)
          const said = child === undefined ? undefined : childSaid(child)
          const line = (
            <>
              <span className="request-title">{task.title}</span>
              <span className="request-project tinted" style={color(task.project, child === undefined ? undefined : homeOf(child))}>
                {task.project}
              </span>
            </>
          )
          return (
            <div key={index} className="request-row">
              <div className="request-line">
                {child === undefined ? (
                  <span className="request-open">{line}</span>
                ) : (
                  <button type="button" className="request-open" title="Open this conversation" onClick={() => chat?.goTo(child.id)}>
                    {line}
                  </button>
                )}
                {task.started === undefined ? (
                  <span className="request-said refused">{withdrawn ? 'not started' : 'refused'}</span>
                ) : said === undefined ? null : (
                  <span className={`request-said state-said ${said.tone}`}>
                    <span className="state-dot" />
                    {said.words}
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {answer?.reply === undefined ? null : <div className="request-replied">You replied: {answer.reply}</div>}
    </div>
  )
}

function Waiting({
  item,
  color,
  lineup,
  sessions,
}: {
  readonly item: RequestItem
  /** The board, to name the tasks one starts after. */
  readonly sessions: readonly ChatSession[]
  readonly color: (project: string) => React.CSSProperties | undefined
  /** As many working as the limit allows, so what starts here waits in the queue. */
  readonly lineup: Lineup | undefined
}): React.JSX.Element {
  const count = item.tasks.length
  const one = count === 1
  const [ticked, setTicked] = useState<readonly boolean[]>(() => item.tasks.map(() => true))
  const [open, setOpen] = useState<readonly boolean[]>(() => item.tasks.map(() => false))
  const [notes, setNotes] = useState<readonly string[]>(() => item.tasks.map(() => ''))
  const [replying, setReplying] = useState(false)
  const [reply, setReply] = useState('')
  const [sending, setSending] = useState(false)
  const primary = useRef<HTMLButtonElement>(null)
  const chosen = ticked.filter(Boolean).length
  // Opened from a notice or from the board, the one press most answers need is where Enter goes.
  useEffect(() => primary.current?.focus({ preventScroll: false }), [])

  const answer = (start: readonly boolean[]): void => {
    if (sending) return
    setSending(true)
    void window.geckit.chat.answerRequest(item.id, { start, notes, reply, where: HERE })
  }
  const submit = (): void => {
    if (chosen > 0) answer(ticked)
  }
  const fieldKeys = (event: React.KeyboardEvent): void => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
    event.preventDefault()
    submit()
  }
  const at = <T,>(list: readonly T[], index: number, value: T): readonly T[] => list.map((was, where) => (where === index ? value : was))
  // A program asking outside any conversation names itself; in a conversation it is the assistant there.
  const asker = item.app ?? 'Claude'

  return (
    <div className="card request" role="group" aria-label={`${asker} wants to start ${conversations(count)}`}>
      <div className="request-head">
        <span className="request-glyph">
          <Icon name="plus" size={12} />
        </span>
        <div className="request-heading">
          <div className="card-title">{asker} wants to start {conversations(count)}</div>
          <div className="request-sub">
            {lineup !== undefined
              ? `${String(lineup.working)} of ${String(lineup.limit)} working, so ${one ? 'this waits' : 'these wait'} in the queue.`
              : one
                ? 'Nothing starts until you press Start.'
                : 'Untick any you do not want. Nothing starts until you press Start.'}
          </div>
        </div>
      </div>
      <div className="request-rows">
        {item.tasks.map((task, index) => {
          // One task has nothing to choose between, so what it says is shown at once.
          const shown = one || open[index] === true
          const line = (
            <>
              <span className="request-title">{task.title}</span>
              <span className="request-project tinted" style={color(task.project)}>
                {task.project}
              </span>
            </>
          )
          return (
            <div
              key={index}
              className={`request-row${shown ? ' open' : ''}${ticked[index] === true ? '' : ' off'}${one ? ' alone' : ''}`}
            >
              <div className="request-line">
                {one ? (
                  <span className="request-open">{line}</span>
                ) : (
                  <>
                    <input
                      type="checkbox"
                      checked={ticked[index] === true}
                      aria-label={`Start ${task.title}`}
                      onChange={(event) => setTicked(at(ticked, index, event.target.checked))}
                    />
                    <button
                      type="button"
                      className="request-open"
                      aria-expanded={shown}
                      title={shown ? 'Hide the first message and the goal' : 'Show the first message and the goal'}
                      onClick={() => setOpen(at(open, index, !shown))}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                          event.preventDefault()
                          setOpen(at(open, index, event.key === 'ArrowRight'))
                        }
                      }}
                    >
                      {line}
                      <Icon name="right" size={12} className="chevron" />
                    </button>
                  </>
                )}
              </div>
              {requestLinks(task, item.tasks, sessions, ticked).map((said) => <div key={said} className="request-link">{said}</div>)}
              {shown ? (
                <Details
                  task={task}
                  note={notes[index] ?? ''}
                  onNote={(note) => setNotes(at(notes, index, note))}
                  onKeyDown={fieldKeys}
                />
              ) : null}
            </div>
          )
        })}
      </div>
      <div className="request-foot">
        {replying ? (
          <input
            type="text"
            className="request-reply"
            placeholder="Reply to Claude (optional)"
            value={reply}
            autoFocus
            onChange={(event) => setReply(event.target.value)}
            onKeyDown={fieldKeys}
          />
        ) : (
          <>
            <button type="button" className="request-reply-add" onClick={() => setReplying(true)}>
              <Icon name="chat" size={11} />
              Reply to Claude
            </button>
            <span className="spacer" />
          </>
        )}
        <button type="button" className="quiet" disabled={sending} onClick={() => answer(item.tasks.map(() => false))}>
          {one ? 'Refuse' : 'Refuse all'}
        </button>
        <button type="button" className="primary" ref={primary} disabled={chosen === 0 || sending} onClick={submit}>
          {`${lineup === undefined ? 'Start' : 'Queue'}${one ? '' : chosen === count ? ' all' : ` ${String(chosen)} of ${String(count)}`}`}
        </button>
      </div>
    </div>
  )
}

/**
 * Its links, a line of each kind, under a requested task's row: "Blocked by T-140 Fix login", or "Blocked by 1 Fix the API" for an
 * earlier task of the same request. An earlier task left unticked will not start, so the task is not linked to it, and the line says so.
 */
export function requestLinks(task: RequestItem['tasks'][number], tasks: RequestItem['tasks'], sessions: readonly ChatSession[], ticked: readonly boolean[]): readonly string[] {
  return START_LINK_KINDS.flatMap((kind) => {
    const named = (task.linked ?? []).filter((one) => one.kind === kind).map((one) => {
      if ('task' in one) return { said: `${String(one.task)} ${tasks[one.task - 1]?.title ?? ''}`, unticked: ticked[one.task - 1] !== true ? String(one.task) : undefined }
      const there = sessions.find((session) => session.id === one.id)
      return { said: there?.number === undefined ? (there?.title ?? 'a task') : `${taskNumber(there.number)} ${there.title}`, unticked: undefined }
    })
    const first = named[0]
    if (first === undefined) return []
    const rule = LINK_KINDS[kind]
    const unticked = named.flatMap((one) => (one.unticked === undefined ? [] : [one.unticked]))
    const dropped = unticked.length === 0 ? '' : `. ${rule.waits ? 'Not waiting for' : `Not ${rule.out.toLowerCase()}`} ${unticked.join(', ')}: unticked`
    return [`${rule.out} ${first.said}${named.length > 1 ? ` and ${String(named.length - 1)} more` : ''}${dropped}`]
  })
}

/** What a task would start with and run to, and a note to add, under its row. */
function Details({
  task,
  note,
  onNote,
  onKeyDown,
}: {
  readonly task: RequestItem['tasks'][number]
  readonly note: string
  readonly onNote: (note: string) => void
  readonly onKeyDown: (event: React.KeyboardEvent) => void
}): React.JSX.Element {
  const [noting, setNoting] = useState(note !== '')
  return (
    <div className="request-body">
      <div className="request-message">{task.text}</div>
      {task.checklist !== undefined && task.checklist.items.length > 0 ? (
        <ol className="request-checklist" aria-label={task.checklist.from === undefined ? 'Checklist' : `Checklist: ${task.checklist.from.name}`}>
          {task.checklist.items.map((one) => <li key={one.id}>{one.title}</li>)}
        </ol>
      ) : (
        <div className={`request-goal${task.goal === undefined ? ' none' : ''}`}>
          <Icon name="goal" size={11} />
          <span>{task.goal ?? 'No goal. It stops after its first answer.'}</span>
        </div>
      )}
      {noting ? (
        <label className="request-note">
          <Icon name="pencil" size={11} />
          <input
            type="text"
            placeholder="Note for this conversation, added under the message"
            value={note}
            autoFocus
            onChange={(event) => onNote(event.target.value)}
            onKeyDown={onKeyDown}
          />
        </label>
      ) : (
        <button type="button" className="request-note-add" onClick={() => setNoting(true)}>
          <Icon name="pencil" size={11} />
          Add a note
        </button>
      )}
    </div>
  )
}

export function originFor(chat: Pick<Chat, 'sessions'>, session: ChatSession): ChatSession | undefined {
  const up = parentOf(session)
  if (session.managerManaged === true || up === 'manager') return undefined
  return up === undefined ? undefined : chat.sessions.find((one) => one.id === up && one.manager !== true)
}

/** "From Manager · Slack · Maria Ivanova": the one Manager thread that tracks a managed conversation. */
export function managerFrom(session: Pick<ChatSession, 'managerThread'>): string | undefined {
  if (session.managerThread === undefined) return undefined
  return `From Manager${session.managerThread.said === 'GeckIt' ? '' : ` · ${session.managerThread.said}`}`
}

/** Who it reports to and what its channel said about it, one per line. */
export function managerTrace(session: Pick<ChatSession, 'managerThread' | 'labels'>): readonly string[] {
  return [
    ...(session.managerThread === undefined ? [] : [`Reports to: ${session.managerThread.said}`]),
    ...Object.entries(session.labels ?? {}).map(([key, value]) => `${key}: ${value}`),
  ]
}

/** "From <parent title>": the conversation that asked for this one, while it is still there. Its card works it out, so a card drawn again does not hand over the whole list. */
export function From({
  parent,
  session,
  className,
  onGo,
}: {
  readonly parent: Pick<ChatSession, 'id' | 'title' | 'number'> | undefined
  readonly session: ChatSession
  readonly className: string
  readonly onGo: (id: string) => void
}): React.JSX.Element | null {
  const manager = managerFrom(session)
  if (parent === undefined && manager !== undefined) return <div className={className} title={managerTrace(session).join('\n')}>{manager}</div>
  if (parent === undefined) return null
  return (
    <div className={className}>
      {LINK_KINDS.from.out}{' '}
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation()
          onGo(parent.id)
        }}
      >
        {parent.number === undefined ? parent.title : `${taskNumber(parent.number)} ${parent.title}`}
      </button>
      {session.parentFollowed === true ? ' · reporting' : null}
    </div>
  )
}

// What needs the person first, then what moves, then what rests.
const STANDING = ['asking you', 'blocked', 'working', 'queued', 'in progress', 'to do', 'archived']

/** "3/10 done · 1 asking you · 6 in progress": how the conversations one asked for stand, for its board card. */
export function startedLine(sessions: readonly ChatSession[], id: string): string | undefined {
  const children = sessions.filter((one) => parentOf(one) === id)
  if (children.length === 0) return undefined
  const counts = new Map<string, number>()
  for (const child of children) {
    const words = childSaid(child).words
    counts.set(words, (counts.get(words) ?? 0) + 1)
  }
  const rest = STANDING.flatMap((words) => ((count) => (count === undefined ? [] : [`${String(count)} ${words}`]))(counts.get(words)))
  return [`${String(counts.get('done') ?? 0)}/${String(children.length)} done`, ...rest].join(' · ')
}

/** The list "Started 3" opens on the Mac, from the head or the board card: a row a conversation, pressed to open it. */
export function StartedMenu({
  chat,
  id,
  anchor,
  onClose,
}: {
  readonly chat: Pick<Chat, 'sessions' | 'settings' | 'goTo' | 'followParent'>
  readonly id: string
  readonly anchor: DOMRect
  readonly onClose: () => void
}): React.JSX.Element {
  return (
    <Menu anchor={anchor} choices={[]} title="Children" onPick={() => undefined} onClose={onClose}>
      {startedFrom(chat.sessions, id).map(({ session, depth }) => {
        const said = childSaid(session)
        const reports = session.parentFollowed === true
        return (
          <div key={session.id} className="started-item">
          <button
            type="button"
            role="menuitem"
            className="menu-item started-row"
            style={{ '--depth': Math.min(depth, 2) } as React.CSSProperties}
            onClick={() => {
              onClose()
              chat.goTo(session.id)
            }}
          >
            <span className={`state-said ${said.tone}`}>
              <span className="state-dot" />
            </span>
            <span className="started-words">
              <span className="started-title">{session.title}</span>
              <span className="started-meta">
                <span className="tinted" style={tint(projectColor(homeOf(session), chat.settings))}>
                  {projectName(homeOf(session))}
                </span>
                {' · '}
                <span className={`state-said ${said.tone}`}>{said.words}</span>
                {reports ? ' · reporting' : null}
              </span>
            </span>
          </button>
          <button
            type="button"
            className={`started-follow${reports ? '' : ' off'}`}
            aria-pressed={reports}
            aria-label={reports ? `Stop updates from ${session.title}` : `Get updates from ${session.title}`}
            title={reports ? 'Reports here when it stops, fails or asks. Click to stop' : 'Not reporting here. Click to get its updates'}
            onClick={() => chat.followParent(session.id, !reports)}
          >
            <Icon name={reports ? 'eye' : 'hidden'} size={13} />
          </button>
          </div>
        )
      })}
    </Menu>
  )
}
