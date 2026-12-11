import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { awaitingApproval } from '../../../shared/checklists'
import { flushSync } from 'react-dom'

import { taskTerminal } from '../../../shared/background-tasks'
import type { BackgroundTask, ChatSession, TaskOutput } from '../../../shared/api'
import { inProgress, providerOf } from '../../../shared/api'
import { parentOf } from '../../../shared/task-links'
import { llmProviderInfo } from '../../../shared/providers'
import { ON_PHONE } from '../on-phone'
import { Icon } from '../ui/Icon'
import { Sheet } from '../ui/Sheet'
import { Code } from './Code'
import { Prose } from './Prose'
import { afterSays, waitsForDeleted } from './TaskRefs'

/** The sections of the terminal's `/tasks`, in its order, under the words this window uses. */
const GROUPS: readonly { readonly title: string; readonly kind: string }[] = [
  { title: 'Commands', kind: 'local_bash' },
  { title: 'Watches', kind: 'monitor' },
  { title: 'Helpers', kind: 'local_agent' },
  { title: 'Helpers in the cloud', kind: 'remote_agent' },
  { title: 'Workflows', kind: 'local_workflow' },
]

/** How much of a helper's conversation is shown, the last of it, as the terminal shows its recent messages. */
const RECENT = 12

export const running = (task: BackgroundTask): boolean => task.status === 'running'

const scripted = (task: BackgroundTask): boolean => task.kind === 'local_bash' || task.kind === 'monitor'
export const helping = (task: BackgroundTask): boolean => running(task) && !scripted(task)

/** How many commands and watches it has running, said as the card says it, or undefined when none. */
export function scripts(session: ChatSession): string | undefined {
  const count = session.tasks?.filter((task) => running(task) && scripted(task)).length ?? 0
  return count === 0 ? undefined : count === 1 ? 'a command running' : `${count} commands running`
}

/** Whether its turn is over but a helper or a workflow it started still runs, which wakes it again when it ends; a command or a watch may run for hours and does not count. */
export function waitsOnHelpers(session: ChatSession): boolean {
  return (session.state === 'idle' || session.state === 'unread') && (session.tasks?.some(helping) ?? false)
}

/** A conversation's dot in a list: working while Claude or a command typed after ! is, then a breathing ring while something it started in the background still runs. */
export function Dot({ session }: { readonly session: ChatSession }): React.JSX.Element {
  const shell = session.state === 'idle' && session.runs !== undefined
  const background = session.state === 'idle' && !shell && (session.tasks?.some(running) ?? false)
  return (
    <span
      className={`state ${shell ? (session.typing === true ? 'asks' : 'working') : session.state}${background ? ' background' : ''}`}
      {...(shell ? { title: `Running !${session.runs ?? ''}` } : background ? { title: 'Running in the background' } : {})}
    />
  )
}

/** What the card says is happening in it, in the words the rest of the window uses. */
export function cardSays(session: ChatSession): { readonly words: string; readonly tone: string } | undefined {
  const assistant = llmProviderInfo(providerOf(session.id), session.transport).shortName
  const children = session.tasks?.filter((task) => !scripted(task)) ?? []
  if (session.state === 'working' && children.some(running) && /^\d+ helpers? working$/.test(session.stands)) return { words: session.stands, tone: 'said-working' }
  if (session.state === 'asks' && session.stands === 'Helper waiting for input or permission') return { words: 'Helper waiting for input or permission', tone: 'said-asks' }
  if ((session.state === 'idle' || session.state === 'unread') && children.some((task) => task.status === 'unknown')) return { words: 'Helper activity unconfirmed', tone: '' }
  if (session.state === 'working') return { words: `${assistant} is working`, tone: 'said-working' }
  if (session.state === 'asks') return { words: 'Asking you', tone: 'said-asks' }
  if (awaitingApproval(session.checklist) !== undefined) return { words: 'Waiting for your approval', tone: 'said-asks' }
  const waiting = afterSays(session)
  if (waiting !== undefined) return { words: waiting, tone: '' }
  if (session.waits === true) return { words: 'Waiting for a slot', tone: '' }
  if (waitsOnHelpers(session)) {
    const count = session.tasks?.filter(helping).length ?? 0
    return { words: `${assistant} is waiting on ${count === 1 ? 'a helper' : `${count} helpers`}`, tone: 'said-working' }
  }
  if (session.state === 'unread') return { words: scripts(session) === undefined ? 'Waiting for you' : `Waiting for you, ${scripts(session)}`, tone: 'said-unread' }
  if (session.state === 'failed') return { words: 'Stopped by an error', tone: 'said-failed' }
  if (session.state === 'limit') return { words: 'Out of the plan for now', tone: 'said-failed' }
  if (session.runs !== undefined && session.typing === true) return { words: `!${session.runs} waits for you to type`, tone: 'said-asks' }
  if (session.runs !== undefined) return { words: `Running !${session.runs}`, tone: 'said-working' }
  const script = scripts(session)
  if (session.state === 'idle' && script !== undefined) return { words: script.charAt(0).toUpperCase() + script.slice(1), tone: 'said-working' }
  return undefined
}

/** Whether a conversation in In progress waits on the person: asking, finished and unread, stopped, or marked Blocked. */
export function needsYou(session: ChatSession): boolean {
  if (session.state === 'working' || session.waits === true || waitsOnHelpers(session)) return false
  if (session.runs !== undefined) return session.typing === true
  return session.state === 'asks' || session.state === 'unread' || session.state === 'failed' || session.state === 'limit' || session.status === 'blocked' || awaitingApproval(session.checklist) !== undefined || waitsForDeleted(session)
}

/** By parent, the task it started that waits on the person longest, so the parent is drawn as needing them too. */
export function childrenNeedingYou(sessions: readonly ChatSession[]): ReadonlyMap<string, ChatSession> {
  const found = new Map<string, ChatSession>()
  for (const one of sessions) {
    const up = parentOf(one)
    if (up === undefined || !inProgress(one.status) || !needsYou(one)) continue
    const was = found.get(up)
    if (was === undefined || one.at < was.at) found.set(up, one)
  }
  return found
}

/** The task a conversation started that waits on the person longest, for one row; a board uses childrenNeedingYou. */
export const childNeedingYou = (session: ChatSession, sessions: readonly ChatSession[]): ChatSession | undefined =>
  sessions.filter((one) => parentOf(one) === session.id && inProgress(one.status) && needsYou(one)).sort((one, other) => one.at - other.at)[0]

/** What a parent's card says while a task it started waits on the person. */
export const childNeedsLine = (child: ChatSession): string => `${child.number === undefined ? `"${child.title}"` : `T-${String(child.number)}`} needs you`

/** Whether its turn is over and read but a command, a watch or a helper it started still runs in the background. */
export function inBackground(session: ChatSession): boolean {
  return session.state === 'idle' && (session.tasks?.some(running) ?? false)
}

/** Whether a conversation in In progress is working now: Claude, a command typed after !, a helper it is waiting on, or anything it left running in the background. */
export function working(session: ChatSession): boolean {
  return session.state === 'working' || (session.runs !== undefined && session.typing !== true) || waitsOnHelpers(session) || inBackground(session)
}

/**
 * The conversations of In progress drawn over the others because they need the person, the one waiting longest first.
 * One that stops needing them while it is open stays until it is closed, so it does not jump away while being read.
 */
export function useNeedsYou(rows: readonly ChatSession[], open: string | undefined, sessions: readonly ChatSession[]): readonly ChatSession[] {
  const [held, setHeld] = useState<string | undefined>()
  const parents = useMemo(() => childrenNeedingYou(sessions), [sessions])
  const needing = (one: ChatSession): boolean => needsYou(one) || parents.has(one.id)
  const lifted = open !== undefined && rows.some((one) => one.id === open && needing(one))
  if (lifted && held !== open) setHeld(open)
  if (!lifted && held !== undefined && held !== open) setHeld(undefined)
  return rows.filter((one) => needing(one) || (one.id === open && one.id === held)).sort((one, other) => one.at - other.at)
}

/** How long something ran, as short as a row allows: 12s, 3m 4s, 1h 2m. */
function lasted(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${String(seconds)}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${String(minutes)}m ${String(seconds % 60)}s`
  return `${String(Math.floor(minutes / 60))}h ${String(minutes % 60)}m`
}

function standing(task: BackgroundTask, stopping: boolean): string {
  if (!taskTerminal(task) && stopping) return 'Stop requested'
  if (running(task)) return 'Running'
  if (task.status === 'asks') return 'Waiting for input or permission'
  // shortcut: read at render, so it moves only when the dialog redraws.
  if (task.status === 'unknown') return `Not heard from for ${lasted(Date.now() - (task.observedAt ?? task.started))}; it may have stopped`
  if (task.status === 'stopped') return 'Stopped'
  const code = task.exit === undefined || task.exit === 0 ? '' : `, exit code ${String(task.exit)}`
  return `${task.status === 'failed' ? 'Failed' : 'Finished'}${code}`
}

function Glyph({ task }: { readonly task: BackgroundTask }): React.JSX.Element {
  if (running(task)) {
    return (
      <span className="glyph spinning">
        <Icon name="spinner" size={11} />
      </span>
    )
  }
  if (!taskTerminal(task)) return <span className="glyph"><Icon name="minus" size={11} /></span>
  const name = task.status === 'completed' ? 'check' : task.status === 'failed' ? 'close' : 'stop'
  return (
    <span className={`glyph ${task.status}`}>
      <Icon name={name} size={11} />
    </span>
  )
}

/** The time, told again every second while something runs. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!ticking) return undefined
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [ticking])
  return now
}

/**
 * What Claude Code has in the background for the conversation, as `/tasks`
 * has it in a terminal. A button under the field while there is any, and a
 * dialog with each one by kind, where one is opened to read what it printed,
 * stopped while it runs, and cleared once it has ended.
 */
export function Tasks({
  session,
  tasks,
  open,
  onOpen,
  onClose,
  onStop,
  onClear,
  canStop = true,
}: {
  readonly session: string | undefined
  readonly tasks: readonly BackgroundTask[]
  readonly open: boolean
  readonly onOpen: () => void
  readonly onClose: () => void
  readonly canStop?: boolean
  readonly onStop: (task: string) => void
  readonly onClear: (task: string) => void
}): React.JSX.Element {
  const count = tasks.filter(running).length
  const silent = tasks.filter((task) => task.status === 'unknown').length
  return (
    <>
      {tasks.length === 0 ? null : (
        <button
          type="button"
          className="picker"
          title="What Claude Code has in the background. Typing /tasks opens it too"
          onClick={onOpen}
        >
          {count > 0 ? `${String(count)} in the background` : silent > 0 ? `${silent === 1 ? '1 helper' : `${String(silent)} helpers`} not heard from` : tasks.some((task) => !taskTerminal(task)) ? 'Background activity' : `${String(tasks.length)} finished in the background`}
        </button>
      )}
      {open ? <Background session={session} tasks={tasks} canStop={canStop} onClose={onClose} onStop={onStop} onClear={onClear} /> : null}
    </>
  )
}

function Background({
  session,
  tasks,
  onClose,
  onStop,
  onClear,
  canStop = true,
}: {
  readonly session: string | undefined
  readonly tasks: readonly BackgroundTask[]
  readonly onClose: () => void
  readonly canStop?: boolean
  readonly onStop: (task: string) => void
  readonly onClear: (task: string) => void
}): React.JSX.Element {
  const [opened, setOpened] = useState<string | undefined>()
  const [at, setAt] = useState(0)
  const [stopping, setStopping] = useState<ReadonlySet<string>>(new Set())
  const box = useRef<HTMLDivElement>(null)
  const now = useNow(tasks.some(running))

  const stillStopping = new Set([...stopping].filter((id) => tasks.some((task) => task.id === id && !taskTerminal(task))))
  if (stillStopping.size !== stopping.size) setStopping(stillStopping)

  const known = new Set(GROUPS.map((group) => group.kind))
  const groups = [
    ...GROUPS.map((group) => ({ title: group.title, tasks: tasks.filter((task) => task.kind === group.kind) })),
    { title: 'Other', tasks: tasks.filter((task) => !known.has(task.kind)) },
  ].filter((group) => group.tasks.length > 0)
  const order = groups.flatMap((group) => group.tasks)
  const here = Math.min(at, order.length - 1)
  const shown = tasks.find((task) => task.id === opened)

  const act = (task: BackgroundTask): void => {
    if (!taskTerminal(task)) {
      if (!canStop) return
      setStopping(new Set([...stopping, task.id]))
      onStop(task.id)
    } else {
      onClear(task.id)
      if (task.id === opened) setOpened(undefined)
    }
  }

  // It takes the keys while it is open, and gives the field back what it had.
  useEffect(() => {
    const before = document.activeElement
    box.current?.focus()
    return () => {
      if (before instanceof HTMLElement) before.focus()
    }
  }, [])

  // Taken first, so the Escape that closes it does not also stop the answer behind it.
  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const onButton = event.target instanceof HTMLButtonElement
      const task = shown ?? order[here]
      const take = (): void => {
        event.preventDefault()
        event.stopPropagation()
      }
      if (event.key === 'Escape') {
        take()
        onClose()
      } else if (event.key === 'x' && task !== undefined) {
        take()
        act(task)
      } else if (shown !== undefined) {
        if (event.key === 'ArrowLeft') {
          take()
          setOpened(undefined)
        }
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        take()
        setAt(Math.max(0, Math.min(here + (event.key === 'ArrowDown' ? 1 : -1), order.length - 1)))
      } else if (event.key === 'Enter' && !onButton && task !== undefined) {
        take()
        setOpened(task.id)
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })

  const list =
    order.length === 0 ? (
      <p>Nothing is running in the background.</p>
    ) : (
      groups.map((group) => (
        <section key={group.title}>
          <h3>{group.title}</h3>
          {group.tasks.map((task) => {
            const index = order.indexOf(task)
            return (
              <div
                key={task.id}
                className={`task-row${index === here ? ' on' : ''}`}
                role="button"
                tabIndex={-1}
                // Drawn at once, rather than left to React for later, so the choice keeps up with the pointer.
                onMouseMove={() => {
                  if (index !== here) flushSync(() => setAt(index))
                }}
                onClick={() => setOpened(task.id)}
              >
                <Glyph task={task} />
                <span className="what">{task.what || task.id}{task.activityTool === undefined ? '' : ` · ${task.activity === 'browser' ? 'Browser' : task.activity === 'computer' ? 'Computer' : 'Tool'}: ${task.activityTool}`}</span>
                <span className="lasted">{lasted((task.ended ?? now) - task.started)}</span>
                <span className={`how ${task.status}`}>{standing(task, stopping.has(task.id))}</span>
              </div>
            )
          })}
        </section>
      ))
    )

  // On the phone a dialog the size of the screen leaves nothing to tap outside it, so it is a sheet: dragged down or Done.
  if (ON_PHONE) {
    return (
      <Sheet title="Background" onClose={onClose} cancel={false} className="tasks-sheet">
        {shown === undefined || session === undefined ? (
          <>
            <div className="dialog tasks">{list}</div>
            <div className="sheet-list">
              <button type="button" className="sheet-option sheet-cancel" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <div className="dialog tasks one">
            <Details
              session={session}
              canStop={canStop}
              task={shown}
              now={now}
              stopping={stopping.has(shown.id)}
              onBack={() => setOpened(undefined)}
              onAct={() => act(shown)}
              onClose={onClose}
            />
          </div>
        )}
      </Sheet>
    )
  }

  return (
    <div className="dialog-scrim" onMouseDown={onClose}>
      <div
        className={`dialog tasks${shown === undefined ? '' : ' one'}`}
        ref={box}
        tabIndex={-1}
        role="dialog"
        aria-label="Background"
        onMouseDown={(event) => event.stopPropagation()}
      >
        {shown === undefined || session === undefined ? (
          <>
            <h2>Background</h2>
            {list}
            <div className="dialog-actions">
              {order.length === 0 ? null : (
                <span className="task-keys">Up and Down to choose, Enter to open, X to stop or clear</span>
              )}
              <button type="button" className="primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <Details
            session={session}
            canStop={canStop}
            task={shown}
            now={now}
            stopping={stopping.has(shown.id)}
            onBack={() => setOpened(undefined)}
            onAct={() => act(shown)}
            onClose={onClose}
          />
        )}
      </div>
    </div>
  )
}

/** One task opened: how it stands, what it runs, and what it printed, read again every second while it runs. */
function Details({
  session,
  task,
  now,
  stopping,
  canStop,
  onBack,
  onAct,
  onClose,
}: {
  readonly session: string
  readonly task: BackgroundTask
  readonly now: number
  readonly stopping: boolean
  readonly canStop: boolean
  readonly onBack: () => void
  readonly onAct: () => void
  readonly onClose: () => void
}): React.JSX.Element {
  const [output, setOutput] = useState<TaskOutput | undefined>()
  const printed = useRef<HTMLDivElement>(null)
  const live = running(task)

  useEffect(() => {
    let gone = false
    const read = (): void => {
      void window.geckit.chat.taskOutput(session, task.id).then((read) => {
        if (!gone) setOutput(read)
      })
    }
    read()
    const timer = live ? setInterval(read, 1000) : undefined
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [session, task.id, live])

  // What it prints next is followed, unless the person has scrolled up to read what came before.
  const text = output?.kind === 'printed' ? output.text : ''
  const following = useRef(true)
  useLayoutEffect(() => {
    const pre = printed.current?.querySelector('pre')
    if (pre !== null && pre !== undefined && following.current) pre.scrollTop = pre.scrollHeight
  }, [text])

  const lines = output?.kind === 'helper' ? output.lines : []
  const asked = lines.find((line) => line.who === 'asked')
  const said = lines.filter((line) => line.who !== 'asked')
  const recent = said.slice(-RECENT)

  return (
    <>
      <h2>{task.what || task.id}</h2>
      <dl className="task-facts">
        <div><dt>Helper ID</dt><dd>{task.id}</dd></div>
        <div><dt>Source</dt><dd>{llmProviderInfo(providerOf(session)).shortName} · {task.kind}</dd></div>
        {task.activityTool === undefined ? null : <div><dt>Latest activity</dt><dd>{task.activity ?? 'tool'} · {task.activityTool}</dd></div>}
        <div>
          <dt>Status</dt>
          <dd className={`how ${task.status}`}>{standing(task, stopping)}</dd>
        </div>
        <div>
          <dt>Runtime</dt>
          <dd>{lasted((task.ended ?? now) - task.started)}</dd>
        </div>
        {task.progress === undefined ? null : (
          <div>
            <dt>So far</dt>
            <dd>
              {`${task.progress.tools.toLocaleString()} ${task.progress.tools === 1 ? 'tool use' : 'tool uses'}, ${task.progress.tokens.toLocaleString()} tokens`}
              {live && task.progress.doing !== '' ? `. ${task.progress.doing}` : ''}
            </dd>
          </div>
        )}
      </dl>
      {task.command === undefined ? null : (
        <>
          <h3>Runs</h3>
          <Code detail>{task.command}</Code>
        </>
      )}
      {asked === undefined ? null : (
        <>
          <h3>Asked</h3>
          <p className="task-asked">{asked.text}</p>
        </>
      )}
      {output === undefined ? null : output.kind === 'printed' ? (
        <>
          <h3>Output</h3>
          {text === '' ? (
            <p>{live ? 'Nothing printed yet.' : 'It printed nothing.'}</p>
          ) : (
            <div
              className="task-printed"
              ref={printed}
              onScrollCapture={(event) => {
                const pre = event.target
                if (pre instanceof HTMLPreElement) following.current = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 24
              }}
            >
              <Code detail>{text}</Code>
            </div>
          )}
        </>
      ) : (
        <>
          <h3>Lately</h3>
          {recent.length === 0 ? (
            <p>{live ? 'Nothing said or done yet.' : 'It said and did nothing.'}</p>
          ) : (
            <ol className="task-lines">
              {recent.map((line) =>
                line.who === 'said' ? (
                  <li key={line.id} className="task-said">
                    <Prose text={line.text} />
                  </li>
                ) : (
                  <li key={line.id} className="task-did">
                    {line.text}
                  </li>
                ),
              )}
            </ol>
          )}
          {said.length > RECENT ? <p className="task-more">{`The last ${String(RECENT)} of ${String(said.length)}`}</p> : null}
        </>
      )}
      <div className="dialog-actions">
        <button type="button" className="quiet" onClick={onBack}>
          Back
        </button>
        {ON_PHONE ? null : <span className="task-keys">Left to go back, X to {taskTerminal(task) ? 'clear' : 'request stop'}</span>}
        <button type="button" className="quiet" disabled={!taskTerminal(task) && (stopping || !canStop)} title={!taskTerminal(task) && !canStop ? 'Inspect or stop this helper in its native parent runtime' : undefined} onClick={onAct}>
          {taskTerminal(task) ? 'Clear' : 'Request stop'}
        </button>
        <button type="button" className="primary" onClick={onClose}>
          Done
        </button>
      </div>
    </>
  )
}
