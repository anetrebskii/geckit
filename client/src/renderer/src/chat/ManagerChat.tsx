import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { ChatSession, SessionItem, SessionItems, Settings } from '../../../shared/api'
import { useModelLabel } from '../provider-models'
import { columnOf } from '../../../shared/api'
import { parentOf } from '../../../shared/task-links'
import type { ManagerDecision, ManagerThread, ManagerView } from '../../../shared/manager'
import { MANAGER_MAIN_THREAD } from '../../../shared/manager'
import { llmProviderInfo } from '../../../shared/providers'
import { updatedItems } from '../../../shared/transcript-items'
import { ON_PHONE } from '../on-phone'
import { Icon } from '../ui/Icon'
import { Menu } from '../ui/Menu'
import type { Choice } from '../ui/Menu'
import { Files } from './Prose'
import { childSaid } from './Request'
import { checklistDone, checklistProgress } from '../../../shared/checklists'
import { Transcript } from './Transcript'
import { ManagerHistory } from './ManagerHistory'
import { ManagerComposer } from './ManagerComposer'
import { NEW_CONVERSATION } from './manager-drafts'
import { managerAssistant } from './manager-label'
import { COMPACT_ASK, ManagerStatus, cantCompact } from './ManagerStatus'
import { money } from '../../../shared/provider-usage'
import { tokens } from './Status'
import { ago } from './time'

interface InspectionRead extends Pick<SessionItems, 'id' | 'items'> { readonly attempt: number; readonly left: number }
const EMPTY: readonly SessionItem[] = []
const SIDE_WIDTH = 272
const WORK_WIDTH = 300
const noop = (): void => undefined

function Decision({ decision, session, disabled }: { readonly decision: ManagerDecision; readonly session: string; readonly disabled: boolean }): React.JSX.Element {
  const [sending, setSending] = useState(false)
  const pending = useRef(false)
  const [error, setError] = useState('')
  const answer = (choice: string): void => {
    if (pending.current || disabled) return
    pending.current = true
    setSending(true)
    setError('')
    void window.geckit.manager.answer({ session, id: decision.id, choice }).then((result) => { setError(result.answer === 'This request is no longer pending. Use /status to see current requests.' ? 'This request is no longer pending.' : result.answer) }, (caught: Error) => { setError(caught.message) }).finally(() => { pending.current = false; setSending(false) })
  }
  return <div className="card manager-decision"><div className="card-title">{decision.title}</div>{decision.choices.length === 0 ? <p>Open GeckIt on your computer to answer this request.</p> : <div className="card-actions">{decision.choices.map((choice) => <button key={choice.value} type="button" className="quiet" disabled={disabled || sending} onClick={() => answer(choice.value)}>{choice.label}</button>)}</div>}{error === '' ? null : <p role="status">{error}</p>}</div>
}

type VoiceHistory = Pick<SessionItems, 'id' | 'items'>

const History = memo(function History({ view, connected, onReady, onVoice }: { readonly onVoice?: ((history: VoiceHistory) => void) | undefined; readonly view: ManagerView; readonly connected: boolean; readonly onReady: (id: string, ready: boolean) => void }): React.JSX.Element {
  const [read, setRead] = useState<InspectionRead>()
  const [failure, setFailure] = useState<Pick<InspectionRead, 'id' | 'attempt'> & { readonly text: string }>()
  const [retry, setRetry] = useState(0)
  const [answerError, setAnswerError] = useState('')
  const answering = useRef(false)
  const id = view.session?.id
  useEffect(() => {
    if (id === undefined || !connected) return
    let here = true
    let loading = true
    const buffered: SessionItems[] = []
    const api = window.geckit.manager
    const off = api.onItems((items) => {
      if (!here || items.id !== id) return
      if (loading) buffered.push(items)
      else setRead((held) => held?.id !== id || held.attempt !== retry ? held : { ...held, items: updatedItems(held.items, [items]) })
    })
    void Promise.resolve().then(() => { if (here) onReady(id, false); return (api.turns === undefined ? Promise.reject(new Error('No pages.')) : api.turns(id)).catch(async () => ({ ...await api.inspect(id), left: 0 })) }).then((snapshot) => {
      if (!here || snapshot.id !== id) return
      loading = false
      setFailure(undefined)
      setRead({ id, attempt: retry, left: snapshot.left, items: updatedItems(snapshot.items, buffered) })
      onReady(id, true)
    }, (caught: Error) => { if (here) { loading = false; setFailure({ id, attempt: retry, text: caught.message }); onReady(id, false) } })
    return () => { here = false; off() }
  }, [id, retry, connected, onReady])
  const error = failure?.id === id && failure?.attempt === retry ? failure.text : ''
  const root = view.session?.root ?? ''
  const file = useCallback((path: string): void => { if (root !== '') window.geckit.chat.openFile(root, path) }, [root])
  const files = useMemo(() => ({ root, onFile: file }), [root, file])
  const answer = useCallback(async (card: string, value: string): Promise<boolean> => {
    if (answering.current || id === undefined || !connected || view.appChat !== true || !view.config.enabled || view.state === 'paused' || view.state === 'blocked') return false
    answering.current = true
    setAnswerError('')
    try {
      const accepted = await window.geckit.manager.answerCard(id, card, value)
      if (!accepted) setAnswerError('This request is no longer pending.')
      return accepted
    } catch (caught) { setAnswerError(caught instanceof Error ? caught.message : String(caught)); return false }
    finally { answering.current = false }
  }, [id, connected, view.appChat, view.config.enabled, view.state])
  const items = read !== undefined && read.id === id && read.attempt === retry ? read.items : EMPTY
  const left = read !== undefined && read.id === id && read.attempt === retry ? read.left : 0
  // Reuse the selected transcript for live speech without a second IPC subscription.
  useEffect(() => {
    if (id !== undefined) onVoice?.({ id, items })
  }, [id, items, onVoice])
  const first = items[0]?.id
  const earlier = useCallback(async (): Promise<void> => {
    const before = window.geckit.manager.before
    if (id === undefined || first === undefined || before === undefined) return
    const piece = await before(id, first)
    setRead((held) => held?.id !== id || held.items[0]?.id !== first ? held : { ...held, left: piece.left, items: [...piece.items, ...held.items] })
  }, [id, first])
  const disabled = !connected || view.appChat !== true || !view.config.enabled || view.state === 'paused' || view.state === 'blocked'
  if (error !== '' && items.length === 0) return <div className="manager-inspection-empty"><Icon name="blocked" size={20} /><p className="manager-error" role="alert">Could not load the Manager session.</p><p className="manager-inspection-hint">{error}</p><button type="button" className="quiet" onClick={() => setRetry((value) => value + 1)}>Try again</button></div>
  if (id !== undefined && (read === undefined || read.id !== id || read.attempt !== retry) && connected) return <div className="manager-inspection-empty" role="status"><Icon name="spinner" size={20} /><p>Loading the Manager session...</p></div>
  const footer = <>
    {items.length === 0 ? <div className="manager-inspection-empty"><Icon name="chat" size={20} /><p>What would you like Manager to do?</p></div> : null}
    {answerError === '' ? null : <p className="manager-answer-error" role="alert">{answerError}</p>}
    {view.decisions.length === 0 ? null : <div className="manager-decisions">{view.decisions.filter((decision) => !(decision.session === id && items.some((item) => item.kind === 'card' && item.id === decision.card))).map((decision) => <Decision key={decision.id} decision={decision} session={id ?? ''} disabled={disabled} />)}</div>}
    {(view.requests ?? []).every((request) => request.state === 'sent') ? null : <div className="manager-queued" aria-label="Queued messages">{view.requests?.filter((request) => request.state !== 'sent').map((request) => <div key={request.id}><p>{request.source === 'desktop' && request.text.startsWith('[User request]\n') ? request.text.slice('[User request]\n'.length) : request.text}</p><span>{request.state === 'queued' ? 'Queued' : 'Sending...'}</span></div>)}</div>}
  </>
  return <div className="manager-history"><Files value={files}><Transcript at={id ?? 'manager'} items={items} readOnly={disabled} manager working={view.state === 'working'} onAnswer={answer} onAgain={noop} onFile={file} onStopShell={noop} onTypeShell={noop} onBackground={noop} onContinue={noop} onRetry={noop} tasks={undefined} onTasks={noop} footer={footer} earlier={left} onEarlier={earlier} /></Files></div>
})

/** What the window shows for one thread: its own session, requests, decisions and state, with Manager-wide off and paused kept. */
export function threadView(view: ManagerView, thread: ManagerThread | undefined): ManagerView {
  if (thread === undefined || thread.id === MANAGER_MAIN_THREAD && (view.threads ?? []).length === 0) return view
  const main = thread.id === MANAGER_MAIN_THREAD
  const { session: _session, error: _error, historyPending: _pending, historyRevision: _revision, ...rest } = view
  const session = main ? view.session : thread.conversation
  const error = main ? view.error : thread.error
  const state = view.state === 'off' || view.state === 'paused' || main && view.state === 'blocked' ? view.state : thread.state === 'failed' ? 'blocked' : thread.state === 'working' ? 'working' : 'idle'
  return { ...rest, historyRevision: thread.historyRevision, ...(thread.historyPending === undefined ? {} : { historyPending: thread.historyPending }), ...(session === undefined ? {} : { session }), ...(error === undefined ? {} : { error }), state, requests: (view.requests ?? []).filter((request) => request.session === thread.session), decisions: view.decisions.filter((decision) => (decision.thread ?? MANAGER_MAIN_THREAD) === thread.id) }
}

/** Those needing an answer first, then the newest. */
export function threadOrder(threads: readonly ManagerThread[]): readonly ManagerThread[] {
  return threads.toSorted((a, b) => Number(b.state === 'asks') - Number(a.state === 'asks') || b.at - a.at)
}

export const threadName = (thread: ManagerThread): string => thread.id === MANAGER_MAIN_THREAD && thread.named !== true ? 'GeckIt' : thread.title
export const threadFrom = (thread: ManagerThread): string => thread.id === MANAGER_MAIN_THREAD ? 'Manager chat' : thread.place === undefined ? 'GeckIt' : [thread.place, thread.from].filter((part) => part !== undefined && part !== '').join(' · ')

export function Threads({ threads, picked, workers, onPick, onNew, onMenu }: { readonly threads: readonly ManagerThread[]; readonly picked: string; readonly workers: ManagerView['workers']; readonly onPick: (id: string) => void; readonly onNew?: (() => void) | undefined; readonly onMenu?: ((thread: ManagerThread, at: DOMRect) => void) | undefined }): React.JSX.Element {
  return <nav className="manager-threads" aria-label="Manager threads">{onNew === undefined ? null : <button type="button" className="manager-thread manager-thread-new" onClick={onNew}><Icon name="compose" size={14} /><span className="manager-thread-text"><strong>New conversation</strong></span></button>}{threads.map((thread) => {
    const working = workers.filter((one) => one.state === 'working' && thread.owns.includes(one.id)).length
    return <button key={thread.id} type="button" className="manager-thread" aria-current={thread.id === picked ? 'true' : undefined} onClick={() => onPick(thread.id)}
      onContextMenu={onMenu === undefined || thread.id === NEW_CONVERSATION ? undefined : (event) => { event.preventDefault(); onMenu(thread, new DOMRect(event.clientX, event.clientY, 0, 0)) }}
      onKeyDown={onMenu === undefined || thread.id === NEW_CONVERSATION ? undefined : (event) => { if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') { event.preventDefault(); const at = event.currentTarget.getBoundingClientRect(); onMenu(thread, new DOMRect(at.left + 24, at.bottom, 0, 0)) } }}>
      <span className="manager-thread-text"><strong>{threadName(thread)}</strong><span>{threadFrom(thread)}</span></span>
      {thread.state === 'idle' ? null : <span className="manager-thread-dot" data-state={thread.state} aria-label={thread.state === 'asks' ? 'Needs your answer' : thread.state === 'failed' ? 'Stopped' : 'Working'} />}
      {working === 0 ? null : <span className="manager-thread-count" aria-label={`${String(working)} working`}>{working}</span>}
    </button>
  })}</nav>
}

const workSays = (one: ChatSession): string => [one.status === 'blocked' ? 'Blocked' : columnOf(one.status).title, one.stands].filter((part) => part !== '').join(' · ')

/** The tasks in the order shown: each one under the task that started it, where that task is in the list too. */
export function workTree(owns: readonly ChatSession[]): readonly { readonly one: ChatSession; readonly depth: number }[] {
  const ids = new Set(owns.map((one) => one.id))
  const top = (one: ChatSession): boolean => { const parent = parentOf(one); return parent === undefined || !ids.has(parent) || parent === one.id }
  const out: { one: ChatSession; depth: number }[] = []
  const seen = new Set<string>()
  const add = (one: ChatSession, depth: number): void => {
    if (seen.has(one.id)) return
    seen.add(one.id)
    out.push({ one, depth })
    for (const child of owns) if (child.id !== one.id && parentOf(child) === one.id) add(child, depth + 1)
  }
  for (const one of owns) if (top(one)) add(one, 0)
  // A loop of parents has no top: show what is left flat.
  for (const one of owns) add(one, 0)
  return out
}

function WorkList({ thread, owns, connected, onOpen, onClose = noop }: { readonly thread: ManagerThread; readonly owns: readonly ChatSession[]; readonly connected: boolean; readonly onOpen?: ((id: string) => void) | undefined; readonly onClose?: () => void }): React.JSX.Element {
  const [now] = useState(() => Date.now())
  const [leaving, setLeaving] = useState<string>()
  const [error, setError] = useState('')
  const [menu, setMenu] = useState<{ readonly id: string; readonly at: DOMRect }>()
  const stop = (id: string): void => {
    setLeaving(id)
    setError('')
    const last = owns.length === 1
    void window.geckit.manager.unfollow(thread.id, id).then(() => { if (last) document.querySelector<HTMLElement>('.manager-toolbar [aria-label="Details"]')?.focus() }, (caught: Error) => setError(caught.message)).finally(() => setLeaving(undefined))
  }
  const open = (id: string): void => { onClose(); onOpen?.(id) }
  return <>
    {workTree(owns).map(({ one, depth }) => {
      const said = childSaid(one)
      const list = one.checklist !== undefined && one.checklist.items.length > 0 ? one.checklist : undefined
      const progress = list === undefined ? undefined : checklistProgress(list)
      return <div key={one.id} className={`manager-work-row${leaving === one.id ? ' is-leaving' : ''}`} data-nested={depth === 0 ? undefined : 'true'} style={{ '--depth': depth } as React.CSSProperties}
        // On the computer a tracked task is let go from its own menu, as a card on the board is acted on.
        onContextMenu={ON_PHONE ? undefined : (event) => { event.preventDefault(); setMenu({ id: one.id, at: new DOMRect(event.clientX, event.clientY, 0, 0) }) }}>
        <button type="button" className="menu-item manager-work-open" disabled={onOpen === undefined} title={`${one.title}\n${workSays(one)}`} onClick={() => open(one.id)}
          onKeyDown={ON_PHONE ? undefined : (event) => { if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') { event.preventDefault(); const at = event.currentTarget.getBoundingClientRect(); setMenu({ id: one.id, at: new DOMRect(at.left + 24, at.bottom, 0, 0) }) } }}>
          <span className={`manager-work-state ${said.tone}`} role="img" aria-label={said.words}><Icon name={said.icon} size={14} /></span>
          <span className="manager-work-text">
            <span className="manager-work-line">
              <span className="manager-work-title">{one.title}</span>
              {list === undefined || progress === undefined ? null : <span className={`manager-work-checklist${checklistDone(list) ? ' met' : ''}`} title={list.items.map((item, at) => `${item.state === 'passed' ? '✓' : String(at + 1)} ${item.title}`).join('\n')} aria-label={`Checklist ${String(progress.passed)} of ${String(progress.all)}`}>{`${String(progress.passed)}/${String(progress.all)}`}</span>}
              <time className="manager-work-at" dateTime={new Date(one.at).toISOString()}>{ago(one.at, now)}</time>
            </span>
            <span className="manager-work-says">{one.stands === '' ? workSays(one) : one.stands}</span>
          </span>
        </button>
        {ON_PHONE ? <button type="button" className="icon-button manager-work-stop" aria-label={`Stop tracking ${one.title}`} title="Stop tracking" disabled={!connected || leaving !== undefined} onClick={() => stop(one.id)}><Icon name={leaving === one.id ? 'spinner' : 'unlink'} size={14} /></button> : null}
      </div>
    })}
    {error === '' ? null : <p className="manager-work-error" role="alert">{error}</p>}
    {menu === undefined ? null : <Menu anchor={menu.at} choices={[{ value: 'open', label: 'Open', disabled: onOpen === undefined }, { value: 'stop', label: 'Stop tracking', icon: 'unlink', disabled: !connected || leaving !== undefined, divided: true }]} onPick={(value) => { const id = menu.id; setMenu(undefined); if (value === 'open') open(id); else stop(id) }} onClose={() => setMenu(undefined)} />}
  </>
}

/** A side panel's width as last left, kept in this window as the checklist panel's is. */
function useWidth(key: string, usual: number): readonly [number, (width: number, done: boolean) => void] {
  const [width, setWidth] = useState(() => { try { return Number(localStorage.getItem(key)) || usual } catch { return usual } })
  const set = useCallback((next: number, done: boolean): void => {
    setWidth(next)
    if (done) try { localStorage.setItem(key, String(next)) } catch { /* a window without storage just forgets */ }
  }, [key])
  return [width, set]
}

/** The line between a side panel and the chat: drag to resize, double-click for the usual width. The panel is the grip's neighbour on its side. */
function Grip({ side, label, width, usual, onWidth }: { readonly side: 'start' | 'end'; readonly label: string; readonly width: number; readonly usual: number; readonly onWidth: (width: number, done: boolean) => void }): React.JSX.Element {
  const [dragging, setDragging] = useState(false)
  const fit = (next: number): number => Math.round(Math.min(Math.max(next, 200), 480))
  const at = (grip: HTMLElement, x: number): number => {
    const panel = (side === 'start' ? grip.previousElementSibling : grip.nextElementSibling)?.getBoundingClientRect()
    if (panel === undefined) return usual
    return fit(side === 'start' ? x - panel.left : panel.right - x)
  }
  // Arrows move the line itself, so Right widens a panel on the left and narrows one on the right.
  const key = (event: React.KeyboardEvent): void => {
    const step = event.key === 'ArrowRight' ? 16 : event.key === 'ArrowLeft' ? -16 : 0
    if (step === 0) return
    event.preventDefault()
    onWidth(fit(width + (side === 'start' ? step : -step)), true)
  }
  return <div className={`panel-grip${dragging ? ' on' : ''}`} role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={width} aria-valuemin={200} aria-valuemax={480} tabIndex={0} title="Drag to resize, double-click for the usual width" onKeyDown={key}
    onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); setDragging(true) }}
    onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) onWidth(at(event.currentTarget, event.clientX), false) }}
    onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) onWidth(at(event.currentTarget, event.clientX), true) }}
    onLostPointerCapture={() => setDragging(false)}
    onDoubleClick={() => onWidth(usual, true)} />
}

/** On the computer, the tasks the open thread tracks, in a panel on the right of its chat. */
function WorkPanel({ thread, workers, connected, onOpen, width }: { readonly thread: ManagerThread; readonly workers: ManagerView['workers']; readonly connected: boolean; readonly onOpen?: ((id: string) => void) | undefined; readonly width: number }): React.JSX.Element | null {
  const owns = workers.filter((one) => thread.owns.includes(one.id))
  if (owns.length === 0) return null
  return <aside className="manager-work" aria-label="Tasks tracked by this thread" style={{ inlineSize: width }}>
    <div className="manager-work-head"><h3>Tasks</h3><span className="manager-work-count">{owns.length}</span></div>
    <div className="manager-work-list"><WorkList key={thread.id} thread={thread} owns={owns} connected={connected} onOpen={onOpen} /></div>
  </aside>
}

/** On the phone, the tasks the thread tracks, in a menu from its bar. */
function Tasks({ thread, workers, connected, onOpen }: { readonly thread: ManagerThread; readonly workers: ManagerView['workers']; readonly connected: boolean; readonly onOpen?: ((id: string) => void) | undefined }): React.JSX.Element | null {
  const [anchor, setAnchor] = useState<DOMRect>()
  const owns = workers.filter((one) => thread.owns.includes(one.id))
  if (owns.length === 0) return null
  const close = (): void => setAnchor(undefined)
  return <>
    <button type="button" className="phone-nav-started" aria-haspopup="menu" aria-expanded={anchor !== undefined} onClick={(event) => setAnchor(event.currentTarget.getBoundingClientRect())}>
      {owns.some((one) => one.state === 'asks') ? <span className="manager-thread-dot" data-state="asks" aria-label="Needs your answer" /> : null}
      {owns.length} {owns.length === 1 ? 'task' : 'tasks'}
    </button>
    {anchor === undefined ? null : <Menu anchor={anchor} title="Tracked by this thread" autoFocus choices={[]} onPick={noop} onClose={close}>
      <WorkList thread={thread} owns={owns} connected={connected} onOpen={onOpen} onClose={close} />
    </Menu>}
  </>
}

/** The open thread's name in its toolbar; pressed, it is edited in place: Enter or leaving keeps it, Escape puts it back. */
function ThreadTitle({ thread, editing, disabled, onEdit, onRename }: { readonly thread: ManagerThread; readonly editing: boolean; readonly disabled: boolean; readonly onEdit: (editing: boolean) => void; readonly onRename: (name: string) => void }): React.JSX.Element {
  const name = threadName(thread)
  // Enter or Escape has settled the edit, so the blur that follows as the field goes keeps nothing.
  const settled = useRef(false)
  if (!editing) return <h3 title={name} className={disabled ? undefined : 'renamable'}>{disabled ? name : <button type="button" className="manager-title-button" title="Rename" aria-label={`${name}, rename`} onClick={() => onEdit(true)}>{name}</button>}</h3>
  const done = (field: HTMLInputElement, keep: boolean): void => {
    if (settled.current) return
    settled.current = true
    onEdit(false)
    const next = field.value.replace(/\s+/g, ' ').trim()
    if (keep && next !== '' && next !== name) onRename(next)
  }
  return <input className="manager-title-edit" aria-label="Conversation name" defaultValue={name} maxLength={120} autoFocus onFocus={(event) => { settled.current = false; event.currentTarget.select() }}
    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); done(event.currentTarget, true) } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); done(event.currentTarget, false) } }}
    onBlur={(event) => done(event.currentTarget, true)} />
}

function Details({ rows, actions = [], onAction = noop }: { readonly rows: readonly (readonly [string, string])[]; readonly actions?: readonly Choice[]; readonly onAction?: (value: string) => void }): React.JSX.Element {
  const [anchor, setAnchor] = useState<DOMRect>()
  return <>
    <button type="button" className="icon-button" aria-label="Details" title="Details" aria-haspopup="dialog" aria-expanded={anchor !== undefined} onClick={(event) => setAnchor(event.currentTarget.getBoundingClientRect())}><Icon name="info" /></button>
    {anchor === undefined ? null : <Menu anchor={anchor} title="Details" choices={[]} onPick={noop} onClose={() => setAnchor(undefined)}>
      <dl className="manager-details in-menu">{rows.map(([key, value]) => <Fragment key={key}><dt>{key}</dt><dd>{value}</dd></Fragment>)}</dl>
      {actions.map((action, index) => <button key={action.value} type="button" role="menuitem" className={`sheet-option${action.danger === true ? ' danger' : ''}${index === 0 ? ' divided' : ''}`} disabled={action.disabled === true} onClick={() => { setAnchor(undefined); onAction(action.value) }}><span className="sheet-words"><span className="label">{action.label}</span>{action.says === undefined ? null : <span className="says">{action.says}</span>}</span></button>)}
    </Menu>}
  </>
}

export function ManagerChat({ view: all, settings, connected = true, onSettings, onOpen, onBack, head, tail, initial = MANAGER_MAIN_THREAD, renameFirst = false }: { readonly initial?: string; readonly renameFirst?: boolean; readonly onBack?: (() => void) | undefined; readonly view: ManagerView; readonly settings: Settings; readonly connected?: boolean; readonly onSettings?: (() => void) | undefined; readonly onOpen?: ((id: string) => void) | undefined; readonly head?: React.ReactNode; readonly tail?: React.ReactNode }): React.JSX.Element {
  const drop = useRef<(files: File[]) => void>(null)
  const [chosen, setChosen] = useState(initial)
  const [sideWidth, setSideWidth] = useWidth('managerThreadsWidth', SIDE_WIDTH)
  const [workWidth, setWorkWidth] = useWidth('managerTasksWidth', WORK_WIDTH)
  const [draftModel, setDraftModel] = useState<string>()
  const [made, setMade] = useState<string>()
  // A new conversation is opened once its first message made it on the computer.
  const arrived = chosen === NEW_CONVERSATION && made !== undefined ? all.threads?.find((one) => one.session === made) : undefined
  const picked = arrived?.id ?? chosen
  const [voice, setVoice] = useState<VoiceHistory>()
  const setPicked = useCallback((id: string): void => {
    if (id === picked) return
    setVoice(undefined)
    setMade(undefined)
    setChosen(id)
  }, [picked])
  const drafting = picked === NEW_CONVERSATION
  const fresh = useMemo((): ManagerThread | undefined => drafting ? { id: NEW_CONVERSATION, title: 'New conversation', provider: all.config.provider, model: draftModel ?? all.config.chatModel, labels: {}, state: 'idle', at: 0, owns: [] } : undefined, [drafting, all.config.provider, all.config.chatModel, draftModel])
  const threads = useMemo(() => [...(fresh === undefined ? [] : [fresh]), ...threadOrder(all.threads ?? [])], [all.threads, fresh])
  const thread = threads.find((one) => one.id === picked) ?? threads.find((one) => one.id === MANAGER_MAIN_THREAD) ?? threads[0]
  const view = useMemo(() => threadView(all, thread), [all, thread])
  const activeSession = view.session?.id
  useEffect(() => {
    window.geckit.time?.watchManager(activeSession)
    return () => window.geckit.time?.watchManager(undefined)
  }, [activeSession])
  const channel = thread?.place !== undefined
  const talking = voice !== undefined && !channel && (thread?.id ?? MANAGER_MAIN_THREAD) === picked &&
    (voice.id === '' || voice.id === activeSession)
  const start = useCallback((): void => { setDraftModel(undefined); setPicked(NEW_CONVERSATION) }, [setPicked])
  useEffect(() => {
    const sent = (event: Event): void => { if (event instanceof CustomEvent && typeof event.detail === 'string') setMade(event.detail) }
    window.addEventListener('manager:sent', sent)
    return () => window.removeEventListener('manager:sent', sent)
  }, [])
  useEffect(() => {
    if (ON_PHONE) return
    const key = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'n') return
      event.preventDefault()
      event.stopImmediatePropagation()
      start()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [start])
  const pickModel = (model: string): void => {
    if (thread === undefined) return
    if (thread.id === NEW_CONVERSATION) { setDraftModel(model); return }
    setError('')
    void window.geckit.manager.setModel(thread.id, model).catch((caught: Error) => setError(caught.message))
  }
  const [renaming, setRenaming] = useState<string | undefined>(renameFirst ? initial : undefined)
  const [threadMenu, setThreadMenu] = useState<{ readonly thread: ManagerThread; readonly at: DOMRect }>()
  const rename = (id: string, name: string): void => { setError(''); void window.geckit.manager.rename(id, name).catch((caught: Error) => setError(caught.message)) }
  const [error, setError] = useState('')
  const [history, setHistory] = useState<{ readonly id: string; readonly ready: boolean }>()
  const historyRead = useCallback((id: string, ready: boolean): void => setHistory({ id, ready }), [])
  const recover = (): void => {
    setError('')
    void (view.state === 'paused' ? window.geckit.manager.resume() : window.geckit.manager.retry()).catch((caught: Error) => setError(caught.message))
  }
  const assistant = thread?.provider ?? managerAssistant(view)
  const model = useModelLabel(assistant, thread?.model ?? view.session?.model ?? '')
  const assistantName = llmProviderInfo(assistant, undefined, settings.providerPlugins).name
  const [clearAsked, setClearAsked] = useState(0)
  const [askCompact, setAskCompact] = useState(false)
  const cant = drafting ? 'This thread has no Manager session yet.' : cantCompact(view, thread, connected, assistantName)
  const compact = (): void => {
    setError('')
    void window.geckit.manager.compact(thread?.id ?? MANAGER_MAIN_THREAD).catch((caught: Error) => setError(caught.message))
  }
  const clear = (): void => setClearAsked((count) => count + 1)
  const spend = drafting ? undefined : view.session?.spend
  const spendRows: (readonly [string, string])[] = spend?.used === undefined ? [] : [['Context', spend.window === undefined ? `${tokens(spend.used)} tokens` : `${tokens(spend.used)} / ${tokens(spend.window)}`], ...(spend.cost === undefined ? [] : [[spend.costKind === 'billed' ? 'Billed cost' : 'API equivalent', money(spend.cost, spend.currency)] as const])]
  const naming: readonly Choice[] = drafting || thread === undefined ? [] : [{ value: 'rename', label: 'Rename', disabled: !connected }, ...(thread.named === true ? [{ value: 'original', label: 'Use original name', disabled: !connected }] : [])]
  const phoneActions: readonly Choice[] = [...naming, ...(drafting || view.session === undefined ? [] : [{ value: 'compact', label: 'Compact', says: cant ?? 'Summarise it so far to free up its context', disabled: cant !== undefined }, { value: 'clear', label: 'Clear', says: 'Remove its messages and context', danger: true, disabled: !connected || view.appChat !== true }])]
  const details: (readonly [string, string])[] = [['Assistant', assistantName], ['Model', model], ['Managed workers', String(all.workers.length)], ...Object.entries(thread?.labels ?? {})]
  const status = view.state === 'working' ? view.session?.retryNotice ?? (connected ? thread?.note : undefined) : undefined
  const progress = connected && (view.state === 'working' || view.state === 'idle') && thread?.skills?.length
    ? [status, ...thread.skills].filter(Boolean).join('\n') : status
  const notices = [
    !view.config.enabled ? <p key="off">{ON_PHONE && view.session === undefined ? 'Set up Manager on your computer, then chat here.' : 'Manager disabled. History is kept.'}</p> : view.state === 'paused' ? <p key="paused">Manager paused</p> : view.state === 'blocked' ? <p key="blocked">Manager unavailable</p> : null,
    view.error === undefined ? null : <p key="error" className="manager-error" role="status">{view.error}</p>,
    error === '' ? null : <p key="recover" className="manager-error" role="alert">{error}</p>,
    progress ? <p key="progress" className="manager-progress" role="status">{progress}</p> : null,
  ].filter((one) => one !== null)
  const recoverable = connected && view.config.enabled && (view.state === 'paused' || view.state === 'blocked')
  const setUp = !view.config.enabled && onSettings !== undefined
  const toolbar = <div className="manager-toolbar">
    {thread === undefined || threads.length === 0 ? head : <div className="manager-toolbar-title">
      <ThreadTitle key={thread.id} thread={thread} editing={renaming === thread.id} disabled={drafting || !connected} onEdit={(on) => setRenaming(on ? thread.id : undefined)} onRename={(name) => rename(thread.id, name)} />
      <p><span>{threadFrom(thread)}</span></p>
    </div>}
    <div className="manager-toolbar-actions">
      {!channel || thread.link === undefined ? null : <button type="button" className="icon-button" aria-label={`Open in ${thread.place ?? 'channel'}`} title={`Open in ${thread.place ?? 'channel'}`} onClick={() => { if (thread.link !== undefined) window.geckit.chat.openLink(thread.link) }}><Icon name="external" /></button>}
      <Details rows={details} />
      {drafting ? null : <ManagerHistory view={view} thread={thread} connected={connected} clearAsked={clearAsked} onDeleted={() => setPicked(MANAGER_MAIN_THREAD)} />}
      {tail}
    </div>
  </div>
  // On the phone, a conversation's own bar: Back, the name with where it is from under it, and two buttons.
  const phoneBar = thread === undefined || onBack === undefined ? undefined : <div className="phone-nav manager-phone-nav">
    <button type="button" className="phone-back" onClick={onBack}><Icon name="left" size={22} />Back</button>
    <div className="phone-nav-title">
      {!drafting && renaming === thread.id ? <ThreadTitle key={thread.id} thread={thread} editing disabled={false} onEdit={(on) => setRenaming(on ? thread.id : undefined)} onRename={(name) => rename(thread.id, name)} /> : <b>{drafting ? 'New conversation' : threadName(thread)}</b>}
      {drafting ? null : <span>
        {!channel || thread.link === undefined ? threadFrom(thread) : <button type="button" className="phone-nav-started" aria-label={`Open in ${thread.place ?? 'channel'}`} onClick={() => { if (thread.link !== undefined) window.geckit.chat.openLink(thread.link) }}>{threadFrom(thread)}</button>}
        {!all.workers.some((one) => thread.owns.includes(one.id)) ? null : <>{' · '}<Tasks thread={thread} workers={all.workers} connected={connected} onOpen={onOpen} /></>}
      </span>}
    </div>
    <span className="phone-nav-end manager-toolbar-actions">
      <Details rows={[...details.slice(0, 2), ...spendRows, ...details.slice(2)]} actions={phoneActions} onAction={(action) => { if (action === 'rename') setRenaming(thread.id); else if (action === 'original') rename(thread.id, ''); else if (action === 'compact') setAskCompact(true); else if (action === 'clear') clear() }} />
      {drafting ? null : <ManagerHistory view={view} thread={thread} connected={connected} clearAsked={clearAsked} onDeleted={() => setPicked(MANAGER_MAIN_THREAD)} />}
    </span>
  </div>
  const chat = <div className="manager-chat" onDragOver={(event) => {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault()
  }} onDrop={(event) => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.stopPropagation()
    drop.current?.(Array.from(event.dataTransfer.files))
  }}>
    {ON_PHONE && phoneBar !== undefined ? phoneBar : toolbar}
    {notices.length === 0 && !recoverable && !setUp ? null : <div className="manager-inspection-info">
      {notices}
      {recoverable ? <button type="button" className="quiet small" onClick={recover}>{view.state === 'paused' ? 'Resume' : 'Try again'}</button> : null}
      {setUp ? <button type="button" className="quiet small" onClick={onSettings}>Open Manager in Team</button> : null}
    </div>}
    <History key={view.session?.id ?? thread?.id ?? 'manager'} view={view} connected={connected} onReady={historyRead} onVoice={talking ? setVoice : undefined} />
    <ManagerComposer key={`${thread?.id ?? MANAGER_MAIN_THREAD}:${view.historyRevision ?? ''}`} drop={drop} voiceItems={talking ? voice.items : undefined}
      onVoice={(on) => setVoice(on ? { id: activeSession ?? '', items: EMPTY } : undefined)}
      view={view} settings={settings} connected={connected} historyReady={view.session === undefined
        ? thread?.session === undefined && !(drafting && made !== undefined)
        : history?.id === view.session.id && history.ready} closed={!channel ? undefined : thread.closed ?? (thread.session === undefined ? 'This thread has no Manager session yet.' : undefined)} posted={channel ? `Manager's answer is also posted to ${thread.place ?? 'the channel'}.` : undefined} thread={thread} onModel={pickModel} />
    {ON_PHONE || drafting ? null : <ManagerStatus view={view} cant={cant} onCompact={compact} onClear={clear} />}
    {!askCompact ? null : <Menu anchor={new DOMRect()} title="Compact this thread?" note={COMPACT_ASK} choices={[{ value: 'compact', label: 'Compact' }]} onPick={compact} onClose={() => setAskCompact(false)} />}
  </div>
  if (ON_PHONE) return chat
  const menu = threadMenu === undefined ? null : <Menu anchor={threadMenu.at} choices={[{ value: 'rename', label: 'Rename' }, ...(threadMenu.thread.named === true ? [{ value: 'original', label: 'Use original name' }] : [])]} onPick={(value) => { const one = threadMenu.thread; setThreadMenu(undefined); if (value === 'original') rename(one.id, ''); else { setPicked(one.id); setRenaming(one.id) } }} onClose={() => setThreadMenu(undefined)} />
  const work = thread === undefined || !all.workers.some((one) => thread.owns.includes(one.id)) ? null : <><Grip side="end" label="Resize tasks" width={workWidth} usual={WORK_WIDTH} onWidth={setWorkWidth} /><WorkPanel thread={thread} workers={all.workers} connected={connected} onOpen={onOpen} width={workWidth} /></>
  if (threads.length === 0) return work === null ? chat : <div className="manager-chat-threads">{chat}{work}</div>
  return <div className="manager-chat-threads"><div className="manager-side" style={{ inlineSize: sideWidth }}>{head === undefined ? null : <div className="manager-side-head">{head}</div>}<Threads threads={threads} picked={thread?.id ?? MANAGER_MAIN_THREAD} workers={all.workers} onPick={setPicked} onNew={all.config.enabled && connected ? start : undefined} onMenu={connected ? (one, at) => setThreadMenu({ thread: one, at }) : undefined} /></div><Grip side="start" label="Resize threads" width={sideWidth} usual={SIDE_WIDTH} onWidth={setSideWidth} />{chat}{work}{menu}</div>
}
