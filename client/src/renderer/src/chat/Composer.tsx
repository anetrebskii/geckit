import { modelLabel } from '../provider-models'
import { typed } from '../time-marks'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import { modelName, programLine, SESSION_MODES } from '../../../shared/api'
import type { ChatSession, ClaudeModel, QueuedMessage, ReasoningEffort, SessionImage, SessionMode, SessionProvider } from '../../../shared/api'
import { resolvedModel } from '../../../shared/model-details'
import { isCodexProvider, llmProviderInfo, providerModes, selectableProviders } from '../../../shared/providers'
import { commandAt, commandsFor } from '../../../shared/commands'
import { mentionAt, pathsFor } from '../../../shared/paths'
import { ON_PHONE } from '../on-phone'
import { usePairAgain } from './PairAgain'
import { tap } from '../tap'
import { Icon } from '../ui/Icon'
import { Menu, Picker } from '../ui/Menu'
import { Sheet } from '../ui/Sheet'
import { canStartChecklistGoal, checklistLabel, shownChecklist, TaskChecklistEditor } from './TaskChecklist'
import { awaitingApproval, checklistStopped, currentItem } from '../../../shared/checklists'
import { MOD } from '../ui/Shortcuts'
import { hostOf, isRemote } from '../../../shared/hosts'
import { HostDot } from './HostParts'
import { CommentRows } from './ChatComments'
import type { ChatComment } from './comments'
import { DictatingStrip, fitField, KeptRecording, PhoneDictationStatus, SendControls, useDictation } from './MessageControls'
import { computerName, needsComputer } from './PhoneHosts'
import { Preview } from './Preview'
import { Tasks } from './Tasks'
import type { Choice } from '../ui/Menu'
import { projectLabel } from './project'
import { queueWhy } from './Queued'
import { WaitNote } from './TaskRefs'
import { waitingLinks } from '../../../shared/task-links'
import { voiceSendBlocked } from '../../../shared/voice-turn'
import type { Chat, SendFrom } from './useChat'
import { MOST_PICTURES } from './useChat'
import { useComposerKey } from './composer-keys'
import { StartVoiceMode, VoiceConversation } from './VoiceConversation'
import { TableChip } from './ContextMenus'
import { keepTable, namedTables, pastedPicture, pastedPictures, pastedRows, withPictures } from './paste'

const DESKTOP_FILE_PICKER = !ON_PHONE && !document.documentElement.classList.contains('remote-workspace-page')

/** A path offered after @, as its name and the folder it is in. */
// A queued picture is drawn as a small square and fills the screen when pressed; each size is asked for once.
const SQUARE = 44 * 3
const WHOLE = 1200
const queuedPictures = new Map<string, Promise<string | undefined>>()

function queuedPicture(session: string, queued: string, index: number, width: number): Promise<string | undefined> {
  const key = `${session}\n${queued}\n${String(index)}\n${String(width)}`
  let held = queuedPictures.get(key)
  if (held === undefined) {
    held = window.geckit.chat
      .queuedPicture(session, queued, index, width)
      .then((one: SessionImage | undefined) => (one === undefined ? undefined : `data:${one.media};base64,${one.data}`))
      .catch(() => undefined)
    queuedPictures.set(key, held)
    if (queuedPictures.size > 40) queuedPictures.delete(queuedPictures.keys().next().value ?? '')
  }
  return held
}

function QueuedPicture({
  session,
  queued,
  index,
  onLook,
}: {
  readonly session: string
  readonly queued: string
  readonly index: number
  readonly onLook: (src: string) => void
}): React.JSX.Element {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    let gone = false
    void queuedPicture(session, queued, index, SQUARE).then((got) => {
      if (!gone) setSrc(got)
    })
    return () => {
      gone = true
    }
  }, [session, queued, index])
  return (
    <button
      type="button"
      className="queued-picture"
      aria-label="See this picture"
      title="See this picture"
      onClick={() => {
        if (src !== undefined) void queuedPicture(session, queued, index, WHOLE).then((whole) => onLook(whole ?? src))
      }}
    >
      {src === undefined ? null : <img src={src} alt="" />}
    </button>
  )
}

const pictures = (count: number): string => (count === 1 ? '1 picture' : `${String(count)} pictures`)

function Offered({ path }: { readonly path: string }): React.JSX.Element {
  const folder = path.endsWith('/')
  const bare = folder ? path.slice(0, -1) : path
  const cut = bare.lastIndexOf('/')
  return (
    <>
      <Icon name={folder ? 'folder' : 'file'} size={13} />
      <span className="name">{`${bare.slice(cut + 1)}${folder ? '/' : ''}`}</span>
      <span className="in">{cut < 0 ? '' : bare.slice(0, cut)}</span>
    </>
  )
}

/** What opens the background tasks rather than going to Claude, as in a terminal. */
const TASKS = /^\s*\/(tasks|bashes)\s*$/
const GOAL = /^\s*\/goal(\s|$)/
const COMPACT = /^\s*\/compact(\s|$)/

function checklistHasFocus(): boolean {
  return document.activeElement?.closest('.task-checklist-panel') != null
}

/**
 * The field a message is written in, with what it will be sent to under it.
 *
 * Whose plan is about to answer is said here and not in a settings page,
 * because here is where the question is asked.
 */
export function Composer({ chat, visibleSession, onContinue, onChecklist, onComment, checklistShown = false }: {
  readonly chat: Chat
  readonly visibleSession?: string | undefined
  readonly onContinue?: (queued?: QueuedMessage) => void
  /** On the desktop the checklist opens in the panel beside the conversation, not a dialog. */
  readonly onChecklist?: (() => void) | undefined
  /** Opens a comment waiting over the field, at the words it is on. */
  readonly onComment?: ((comment: ChatComment) => void) | undefined
  readonly checklistShown?: boolean
}): React.JSX.Element {
  const providerInfo = llmProviderInfo(chat.provider, chat.transport, chat.settings.providerPlugins)
  const providers = selectableProviders(chat.settings)
  const assistant = providerInfo.shortName
  const field = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const offered = useRef<HTMLDivElement>(null)
  // Where the caret is, so the @ being typed can be found; and where to put it once a path is in.
  const [caret, setCaret] = useState(0)
  const putCaret = useRef<number | undefined>(undefined)
  // Shift with V pastes plain text, a table included.
  const plainPaste = useRef(false)
  // The tables the draft names, shown as chips with the pictures; the field holds only their names.
  const draftTables = useMemo(() => namedTables(chat.draft), [chat.draft])
  const [files, setFiles] = useState<{ readonly root: string; readonly paths: readonly string[] } | undefined>()
  const [at, setAt] = useState(0)
  // Escape puts the list away for the @ it was up for.
  const [closed, setClosed] = useState<number | undefined>()
  // What Claude Code says may follow a / here, and what was typed when Escape put the list away, until more is typed.
  const [commands, setCommands] = useState<{ readonly root: string; readonly names: readonly string[] } | undefined>()
  const [slashClosed, setSlashClosed] = useState<string | undefined>()
  const [editing, setEditing] = useState<{ readonly id: string; readonly text: string } | undefined>()
  const [queueDrag, setQueueDrag] = useState<{ readonly id: string; readonly target: string; readonly after: boolean }>()
  const queueDragRef = useRef<{ readonly id: string; readonly target: string; readonly after: boolean } | undefined>(undefined)
  const queueStart = useRef<number | undefined>(undefined)
  const queueList = useRef<HTMLDivElement>(null)
  const [sendingQueued, setSendingQueued] = useState<Pick<ChatSession, 'id'> & { readonly queued: QueuedMessage['id'] }>()
  const queueFocus = useRef<string | undefined>(undefined)
  const queueNeighbor = useRef<string | undefined>(undefined)
  const injecting = chat.session?.injecting ?? (sendingQueued?.id === chat.session?.id ? sendingQueued?.queued : undefined)
  const queueLocked = injecting !== undefined
  useLayoutEffect(() => {
    queueFocus.current = undefined
    queueNeighbor.current = undefined
  }, [chat.session?.id])
  const [dropping, setDropping] = useState<string | undefined>()
  const [editingGoal, setEditingGoal] = useState<string | undefined>()
  // The phrase a long press or a right click is on, asked about before it goes.
  const [unphrasing, setUnphrasing] = useState<{ readonly phrase: string; readonly at: DOMRect } | undefined>()
  const phraseHeld = useRef<{ timer: number; held: boolean }>({ timer: 0, held: false })
  const [looking, setLooking] = useState<string | undefined>()
  const sentFrom = useRef<SendFrom | undefined>(undefined)
  const dictation = useDictation({
    settings: chat.settings,
    draft: chat.draft,
    setDraft: chat.setDraft,
    field,
    place: chat.session?.id ?? chat.root ?? '',
    session: chat.session?.id,
    onHeard: (next) => {
      putCaret.current = next.length
      setCaret(next.length)
    },
    autoSend: () => {
      const from = sentFrom.current
      const still = from === undefined || (from.shown.kind === 'session' ? from.shown.id === chat.session?.id : chat.session === undefined)
      if (!still) chat.send(undefined, undefined, from)
      else if (!cannot && shownAway === undefined && !chat.checkingIp) submit()
    },
    // Taken as the countdown starts, so it still reaches this conversation once it is closed or another is opened.
    ...(chat.captureSend === undefined ? {} : {
      sendLater: () => {
        const from = chat.captureSend?.()
        const go = chat.send
        sentFrom.current = from
        return () => go(undefined, undefined, from)
      },
    }),
  })
  const { recorder, hearing, listening, writing } = dictation
  const [voiceSession, setVoiceSession] = useState<string>()
  const voiceAvailable = !ON_PHONE && visibleSession !== undefined && visibleSession === chat.session?.id && window.geckit.vad && window.geckit.cartesia
  const talking = Boolean(voiceAvailable && voiceSession === visibleSession)
  useComposerKey('voice', field, () => {
    if (talking) setVoiceSession(undefined)
    else if (!(cannot || dictation.capturing || chat.loadingTranscript || shownAway !== undefined)) setVoiceSession(visibleSession)
  }, Boolean(voiceAvailable))
  const submit = (): void => {
    if (COMPACT.test(chat.draft)) {
      chat.setCompacting('typed')
      return
    }
    if (!TASKS.test(chat.draft)) {
      chat.send()
      return
    }
    chat.setDraft('')
    chat.showTasks(true)
  }

  // What Up brings back, newest first: what was said in this conversation, and the commands typed after !.
  const said = useMemo(() => {
    const all: string[] = []
    for (const item of chat.items) {
      const text = item.kind === 'mine' ? item.text : item.kind === 'shell' ? `!${item.command}` : ''
      if (text.trim() !== '' && all.at(-1) !== text) all.push(text)
    }
    return all.reverse()
  }, [chat.items])
  // How far back Up has gone, and what was in the field before it did, which Down past the newest puts back.
  const recall = useRef<{ readonly at: number; readonly kept: string } | undefined>(undefined)
  useEffect(() => {
    recall.current = undefined
  }, [chat.shown])

  const root = chat.root
  const mention = root === undefined ? undefined : mentionAt(chat.draft, caret)
  const mentioning = mention !== undefined && mention.from !== closed
  // Codex has no commands of its own to offer.
  const slash = root === undefined || isCodexProvider(chat.provider) ? undefined : commandAt(chat.draft, caret)
  const slashing = slash !== undefined && slashClosed !== chat.draft
  const offer = mentioning ? mention : slashing ? slash : undefined
  const found = mentioning
    ? files !== undefined && files.root === root ? pathsFor(files.paths, mention.asked) : undefined
    : slashing && commands !== undefined && commands.root === root ? commandsFor(commands.names, slash.asked) : undefined
  const here = Math.min(at, Math.max(0, (found?.length ?? 0) - 1))

  // Asked again whenever an @ is begun, so a file written since is there.
  useEffect(() => {
    if (!mentioning || root === undefined) return
    let current = true
    void window.geckit.chat.files(root).then((paths) => {
      if (current) setFiles({ root, paths })
    })
    return () => {
      current = false
    }
  }, [mentioning, root])

  // Asked again whenever a / is begun, so a skill added since is there once the tool has started again.
  useEffect(() => {
    if (!slashing || root === undefined) return
    let current = true
    void window.geckit.chat.commands(root).then((names) => {
      if (current) setCommands({ root, names })
    })
    return () => {
      current = false
    }
  }, [slashing, root])

  useEffect(() => {
    offered.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' })
  }, [here])

  const put = (path: string): void => {
    if (offer === undefined) return
    const before = chat.draft.slice(0, offer.from)
    // A folder is left open, so what is in it is offered next.
    const said = slashing ? `/${path} ` : `@${path}${path.endsWith('/') ? '' : ' '}`
    chat.setDraft(`${before}${said}${chat.draft.slice(caret)}`)
    putCaret.current = before.length + said.length
    setCaret(before.length + said.length)
    setAt(0)
  }

  // On the phone a focused field is a keyboard over half the conversation, so it waits for a tap.
  useEffect(() => {
    if (!ON_PHONE && !checklistHasFocus()) field.current?.focus()
  }, [chat.focusSeed])

  // Once /compact is answered, the caret is back in the field, where a no leaves what was typed.
  useEffect(() => {
    if (chat.compacting === undefined && !ON_PHONE && !checklistHasFocus()) field.current?.focus()
  }, [chat.compacting])

  useLayoutEffect(() => {
    const area = field.current
    if (area === null) return
    fitField(area, chat.draft)
    if (putCaret.current !== undefined) {
      area.setSelectionRange(putCaret.current, putCaret.current)
      putCaret.current = undefined
    }
  }, [chat.draft, chat.shown])

  const models: readonly Choice[] = [
    { value: '', label: 'Default', says: `as ${chat.provider} is set up` },
    ...(Array.isArray(chat.models)
      ? chat.models.map((one) =>
          one.disabled === true
            ? { value: one.value, label: one.name, disabled: true, ...(one.says === undefined ? {} : { says: one.says }) }
            : { value: one.value, label: one.name, ...(one.id === undefined ? {} : { says: modelName(one.id) }) },
        )
      : [
          {
            value: '__asking',
            label: chat.models === 'asking' ? `Asking ${chat.provider}...` : `${chat.provider} did not say which models it has`,
          },
        ]),
  ]

  const named = modelLabel(chat.models, chat.model)
  const catalog: readonly ClaudeModel[] | undefined = Array.isArray(chat.models) ? chat.models : undefined
  const reasoningModel = resolvedModel(catalog, chat.model || chat.session?.model)
  const showReasoning = isCodexProvider(chat.provider) || reasoningModel?.reasoning?.length
    || chat.reasoning !== '' || (catalog === undefined && (chat.provider === 'claude' || chat.provider === 'plugin:claude-tmux'))
  const defaultEffort = reasoningModel?.defaultReasoning
  const efforts: readonly Choice[] = [{ value: '', label: defaultEffort === undefined ? 'Default' : `Default (${defaultEffort === 'xhigh' ? 'Extra high' : defaultEffort.charAt(0).toUpperCase() + defaultEffort.slice(1)})` }, ...(reasoningModel?.reasoning ?? []).map((one) => ({ value: one.value, label: one.value === 'xhigh' ? 'Extra high' : one.value.charAt(0).toUpperCase() + one.value.slice(1), says: one.says }))]

  // On a host it is that host's Claude Code that answers, not this computer's, so only its connection decides.
  const host = chat.root === undefined ? undefined : chat.hosts.find((one) => one.id === hostOf(chat.root ?? ''))

  // Another model has no cache of this conversation, so it reads all of it again.
  const again = 'Another model reads the whole conversation again at your next message'
  const used = chat.session?.spend?.used
  const cost =
    chat.session === undefined || chat.models === 'asking' || chat.models === 'unasked'
      ? undefined
      : used === undefined
        ? `${again}.`
        : `${again}: about ${(Math.round(used / 1000) * 1000).toLocaleString('en-US')} tokens from your plan.`
  // Which Claude Code named these: this computer's for a local project, that host's for one on a host, since an older one names fewer.
  const program = host === undefined ? programLine(chat.account, chat.provider) : host.version === undefined ? undefined : `Claude Code ${host.version}`
  const note = [program === undefined ? undefined : `${program}.`, cost].filter((line) => line !== undefined).join('\n')
  const away =
    host === undefined
      ? undefined
      : host.state === 'lost'
        ? `Reconnecting to ${host.name}`
        : host.state === 'needs' || host.state === 'missing' || host.state === 'signin'
          ? `${host.name} needs you, above`
          : host.state === 'connecting'
            ? `Connecting to ${host.name}`
            : undefined
  // The phone has no room in the field for the words, so there the buttons stay, held, and the words go on a line over it.
  const held = ON_PHONE && away !== undefined
  const shownAway = held ? undefined : away
  const { needed: readOnly } = usePairAgain()
  const cannot =
    readOnly ||
    (isCodexProvider(chat.provider) && chat.root !== undefined && isRemote(chat.root)) ||
    held ||
    chat.uploading ||
    chat.root === undefined ||
    (host === undefined && isRemote(chat.root)) ||
    (host === undefined && (chat.account?.here === false || chat.account?.signedIn === false || chat.account?.key === true))

  const { addFiles } = chat

  const goal = chat.session?.goal
  const goalState = goal?.state === 'stopped' ? 'Goal stopped' : goal?.state === 'paused' ? 'Goal paused' : undefined
  const goalPicker = `picker goal-picker goal-control${goalState === undefined ? '' : ' inactive'}`
  const taskList = shownChecklist(chat.session?.checklist, goal?.condition, chat.session?.goalMet)
  const approval = ON_PHONE || !checklistShown ? awaitingApproval(chat.session?.checklist) : undefined
  const approve = (): void => {
    const session = chat.session
    if (session?.checklist === undefined || approval === undefined) return
    chat.setChecklist(session.id, { ...session.checklist, items: session.checklist.items.map((one) => (one.id === approval.id ? { ...one, state: 'passed' as const } : one)) })
  }
  const command = chat.root !== undefined && chat.draft.trim().startsWith('!')
  // A first message, or one to a conversation not working, waits in the queue where as many are working as the limit allows.
  const idle = chat.shown.kind !== 'session' || (chat.session !== undefined && chat.session.state !== 'working' && chat.session.state !== 'asks')
  // A task that starts after others keeps what is sent until they are Done.
  const startsAfter = chat.session !== undefined && waitingLinks(chat.session).length > 0
  const queues = !command && idle && (startsAfter || (chat.full && chat.session?.question !== true) || (chat.session?.queued?.length ?? 0) > 0)
  const checked =
    goal === undefined
      ? ''
      : isCodexProvider(chat.provider)
        ? 'Codex keeps working until this holds.'
        : goal.checks === 0
          ? 'Not checked yet. Each time Claude would stop, a check reads the conversation and sends it back to work until this holds.'
        : `Checked ${String(goal.checks)} ${goal.checks === 1 ? 'time' : 'times'}, and it does not hold yet${goal.reason === undefined ? '.' : `: ${goal.reason}`}`

  const queued = useMemo(() => chat.session?.queued ?? [], [chat.session?.queued])
  useLayoutEffect(() => {
    if (queueFocus.current === undefined || queueLocked) return
    const rows = [...(queueList.current?.querySelectorAll<HTMLDivElement>('[data-queued-id]') ?? [])]
    const retained = rows.find((row) => row.dataset.queuedId === queueFocus.current) ?? rows.find((row) => row.dataset.queuedId === queueNeighbor.current)
    const action = retained?.querySelector<HTMLButtonElement>('button[data-inject]:not(:disabled)') ?? retained?.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? queueList.current?.querySelector<HTMLButtonElement>('button[data-inject]:not(:disabled)')
    queueFocus.current = undefined
    queueNeighbor.current = undefined
    if (checklistHasFocus()) return
    if (action !== undefined && action !== null) action.focus()
    else field.current?.focus()
  }, [queued, queueLocked])
  const session = chat.session?.id
  const phrases = chat.settings.phrases.filter((one) => one.trim() !== '')
  const draft = chat.draft.trim()
  // Each press adds its phrase on a line of its own, so a few presses make the message.
  const addPhrase = (phrase: string): void => {
    const text = draft === '' ? phrase.trim() : `${chat.draft.trimEnd()}\n${phrase.trim()}`
    chat.setDraft(text)
    putCaret.current = text.length
    setCaret(text.length)
    if (!ON_PHONE) field.current?.focus()
  }
  const keepable = draft !== '' && !draft.includes('\n') && !phrases.some((one) => one.trim() === draft)
  const dropped = queued.find((one) => one.id === dropping)

  const pointQueue = (id: string, y: number): void => {
    const list = queueList.current
    if (list === null) return
    const box = list.getBoundingClientRect()
    if (y < box.top + 24) list.scrollTop -= 12
    if (y > box.bottom - 24) list.scrollTop += 12
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-queued-id]')).filter((row) => row.dataset.queuedId !== id)
    const row = rows.reduce<HTMLElement | undefined>((nearest, candidate) => {
      if (nearest === undefined) return candidate
      const distance = (item: HTMLElement): number => {
        const bounds = item.getBoundingClientRect()
        return Math.abs(y - (bounds.top + bounds.bottom) / 2)
      }
      return distance(candidate) < distance(nearest) ? candidate : nearest
    }, undefined)
    const target = row?.dataset.queuedId
    if (row === undefined || target === undefined) return
    const bounds = row.getBoundingClientRect()
    const next = { id, target, after: y >= (bounds.top + bounds.bottom) / 2 }
    if (queueDragRef.current?.target === next.target && queueDragRef.current.after === next.after) return
    queueDragRef.current = next
    flushSync(() => setQueueDrag(next))
  }

  return (
    <div className="composer">
      {chat.session !== undefined && editingGoal === chat.session.id ? (
        <TaskChecklistEditor
          canStart={!cannot && canStartChecklistGoal(chat.session)}
          stopped={checklistStopped(chat.session.status)}
          checklist={taskList}
          goal={goalState === undefined ? goal?.condition : undefined}
          personItem={chat.session.personItem}
          saveAs={{ settings: chat.settings, change: chat.change, title: chat.session.title, root: chat.session.root }}
          onSave={(next, edit) => { if (chat.session !== undefined) chat.setChecklist(chat.session.id, next, edit) }}
          onClear={() => { if (chat.session !== undefined) chat.setChecklist(chat.session.id, { items: [] }); if (goal !== undefined) chat.say('/goal clear'); setEditingGoal(undefined) }}
          onClose={() => setEditingGoal(undefined)}
        />
      ) : null}
      {dropped === undefined ? null : ON_PHONE ? (
        <Sheet title="Cancel this message?" onClose={() => setDropping(undefined)} cancel={false}>
          <p className="branch-quote">{dropped.text}</p>
          <div className="sheet-list">
            <button
              type="button"
              className="sheet-option danger"
              onClick={() => {
                chat.unqueue(dropped.id)
                setDropping(undefined)
              }}
            >
              <span className="sheet-words">
                <span className="label">Cancel message</span>
                <span className="says">It will not be sent</span>
              </span>
            </button>
          </div>
          <div className="sheet-list sheet-keep">
            <button type="button" className="sheet-option sheet-cancel" onClick={() => setDropping(undefined)}>
              Keep it
            </button>
          </div>
        </Sheet>
      ) : (
        <div className="dialog-scrim" onMouseDown={() => setDropping(undefined)}>
          <div className="dialog" onMouseDown={(event) => event.stopPropagation()}>
            <h2>Cancel this message?</h2>
            <p className="branch-quote">{dropped.text}</p>
            <div className="dialog-actions">
              <button type="button" className="quiet" onClick={() => setDropping(undefined)}>
                Keep it
              </button>
              <button
                type="button"
                className="primary danger"
                autoFocus
                title="It will not be sent"
                onClick={() => {
                  chat.unqueue(dropped.id)
                  setDropping(undefined)
                }}
              >
                Cancel message
              </button>
            </div>
          </div>
        </div>
      )}
      {approval === undefined ? null : (
        <div className="approval-bar" role="status">
          <span className="approval-bar-text">Waiting for your approval: <strong>{approval.title.trim()}</strong></span>
          <button type="button" className="primary" onClick={approve}>Approve</button>
        </div>
      )}
      {chat.session === undefined ? null : <WaitNote key={chat.session.id} session={chat.session} sessions={chat.everyone} colors={chat.settings.projectColors} />}
      {chat.trouble === '' ? null : <p className="composer-trouble" role="alert">{chat.trouble}</p>}
      {queued.length === 0 ? null : (
        <div className="queued">
          <div className="queued-head">
            {queued.length === 1 ? '1 queued' : `${String(queued.length)} queued`}
            {chat.session?.goalPause !== undefined
              ? ', waiting until the goal is resumed'
              : chat.session?.waits === true
              ? `, waiting for a slot: ${String(chat.lineup.working)} of ${String(chat.lineup.limit)} conversations working, the limit in Settings. The first goes when one of them stops`
              : `, each sent once ${assistant} answers the one before`}
          </div>
          <div className="queued-list" ref={queueList}>
          {queued.map((one) => (
            <div key={one.id} data-queued-id={one.id} className={`queued-one${queueDrag?.id === one.id ? ' lifting' : ''}${queueDrag?.target === one.id ? queueDrag.after ? ' land-after' : ' land-before' : ''}`}>
              {queued.length < 2 ? null : (
                <button
                  type="button"
                  className="queued-grip"
                  disabled={queueLocked}
                  aria-label={`Reorder queued message ${String(queued.indexOf(one) + 1)} of ${String(queued.length)}`}
                  title="Drag to reorder. Use Up and Down when focused"
                  onPointerDown={(event) => {
                    if (event.button !== 0 || queueLocked) return
                    event.currentTarget.setPointerCapture(event.pointerId)
                    queueStart.current = event.clientY
                    queueDragRef.current = { id: one.id, target: one.id, after: false }
                    setQueueDrag(queueDragRef.current)
                  }}
                  onPointerMove={(event) => {
                    if (queueLocked) return
                    if (queueDragRef.current?.id === one.id && queueStart.current !== undefined && Math.abs(event.clientY - queueStart.current) > 6) pointQueue(one.id, event.clientY)
                  }}
                  onPointerUp={() => {
                    const moved = queueDragRef.current
                    queueDragRef.current = undefined
                    queueStart.current = undefined
                    setQueueDrag(undefined)
                    if (!queueLocked && moved !== undefined && moved.target !== moved.id) chat.reorderQueued(moved.id, moved.target, moved.after)
                  }}
                  onPointerCancel={() => {
                    queueDragRef.current = undefined
                    queueStart.current = undefined
                    setQueueDrag(undefined)
                  }}
                  onKeyDown={(event) => {
                    if (queueLocked) return
                    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                    event.preventDefault()
                    const index = queued.findIndex((item) => item.id === one.id)
                    const target = queued[index + (event.key === 'ArrowUp' ? -1 : 1)]
                    if (target !== undefined) chat.reorderQueued(one.id, target.id, event.key === 'ArrowDown')
                  }}
                >
                  <span aria-hidden="true">⋮⋮</span>
                </button>
              )}
              {session === undefined
                ? null
                : Array.from({ length: Math.min(one.images, 3) }, (_none, index) => (
                    <QueuedPicture key={index} session={session} queued={one.id} index={index} onLook={setLooking} />
                  ))}
              {editing?.id === one.id ? (
                <textarea
                  className="queued-edit"
                  disabled={queueLocked}
                  value={editing.text}
                  autoFocus
                  rows={1}
                  ref={(box) => {
                    if (box === null) return
                    box.style.height = 'auto'
                    box.style.height = `${String(box.scrollHeight)}px`
                  }}
                  onChange={(event) => setEditing({ id: one.id, text: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') setEditing(undefined)
                    if (event.key !== 'Enter' || event.shiftKey) return
                    event.preventDefault()
                    setEditing(undefined)
                    chat.requeue(one.id, editing.text)
                  }}
                  onBlur={() => {
                    setEditing(undefined)
                    if (!queueLocked) chat.requeue(one.id, editing.text)
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="queued-text"
                  disabled={queueLocked}
                  title="Press to say it in other words"
                  onClick={() => setEditing({ id: one.id, text: one.text })}
                >
                  {one.text === '' ? <span className="queued-bare">{pictures(one.images)}</span> : one.text}
                </button>
              )}
              {one.images <= 3 ? null : <span className="queued-more">+{String(one.images - 3)}</span>}
              {(chat.session?.canInject !== true && injecting !== one.id) || one.command === true ? null : (
                <button
                  type="button"
                  className="icon-button queue-inject"
                  data-inject={one.id}
                  disabled={queueLocked || editing !== undefined}
                  aria-label={injecting === one.id ? 'Sending this message into the current work' : 'Send this message into the current work'}
                  title="Send this message into the current work"
                  onClick={() => {
                    if (queueFocus.current !== undefined || queueLocked) return
                    queueFocus.current = one.id
                    const at = queued.findIndex((row) => row.id === one.id)
                    queueNeighbor.current = queued[at + 1]?.id ?? queued[at - 1]?.id
                    setSendingQueued({ id: chat.session?.id ?? '', queued: one.id })
                    void chat.injectQueued(one.id).finally(() => setSendingQueued((pending) => pending?.queued === one.id ? undefined : pending))
                  }}
                >
                  <Icon name={injecting === one.id ? 'spinner' : 'send'} size={16} />
                </button>
              )}
              <button
                type="button"
                className="icon-button"
                disabled={queueLocked || onContinue === undefined}
                aria-label="Create child task with this message"
                title="Create child task with this message"
                onClick={() => onContinue?.(one)}
              >
                <Icon name="child" size={12} />
              </button>
              <button
                type="button"
                className="icon-button"
                disabled={queueLocked}
                aria-label="Cancel this message"
                title="Cancel: it will not be sent"
                onClick={() => setDropping(one.id)}
              >
                <Icon name="close" size={11} />
              </button>
            </div>
          ))}
          </div>
        </div>
      )}
      {session === undefined || onComment === undefined ? null : <CommentRows comments={chat.comments} onEdit={onComment} onDrop={(id) => chat.dropComment(session, id)} />}
      {chat.root === undefined || (phrases.length === 0 && !keepable) ? null : (
        <div className="phrases">
          {phrases.map((phrase, at) => (
            <button
              key={at}
              type="button"
              className="phrase"
              title="Add to the message. Hold or right-click to remove it"
              onContextMenu={(event) => {
                event.preventDefault()
                setUnphrasing({ phrase, at: event.currentTarget.getBoundingClientRect() })
              }}
              onPointerDown={(event) => {
                const at = event.currentTarget.getBoundingClientRect()
                phraseHeld.current.held = false
                phraseHeld.current.timer = window.setTimeout(() => {
                  phraseHeld.current.held = true
                  tap('light')
                  setUnphrasing({ phrase, at })
                }, 450)
              }}
              onPointerUp={() => window.clearTimeout(phraseHeld.current.timer)}
              onPointerLeave={() => window.clearTimeout(phraseHeld.current.timer)}
              onClick={() => {
                if (!phraseHeld.current.held) addPhrase(phrase)
              }}
            >
              {phrase}
            </button>
          ))}
          {keepable ? (
            <button
              type="button"
              className="phrase keep"
              aria-label="Keep as a phrase"
              title="Keep what is typed as a phrase, one press away. Settings, Phrases changes or removes it"
              onClick={() => chat.change({ phrases: [...chat.settings.phrases, draft] })}
            >
              <Icon name="plus" size={11} />
            </button>
          ) : null}
        </div>
      )}
      {unphrasing === undefined ? null : (
        <Menu
          anchor={unphrasing.at}
          title={`Remove "${unphrasing.phrase}"?`}
          choices={[{ value: 'remove', label: 'Remove phrase', says: 'Only the button goes; nothing sent is changed', danger: true }]}
          onPick={() => chat.change({ phrases: chat.settings.phrases.filter((one) => one !== unphrasing.phrase) })}
          onClose={() => setUnphrasing(undefined)}
        />
      )}
      <div className={command ? 'composer-inner command' : 'composer-inner'}>
        {chat.pictures.length === 0 && draftTables.length === 0 ? null : (
          <div className="pending">
            {draftTables.map((one) => (
              <TableChip
                key={one.name}
                rows={one.rows}
                onRemove={() => chat.setDraft(chat.draft.replace(` ${one.name} `, ' ').replace(one.name, ''))}
              />
            ))}
            {chat.pictures.map((one, at) => (
              <span key={`${String(at)}:${one.data.slice(0, 16)}`} className="pending-one">
                <img src={`data:${one.media};base64,${one.data}`} alt="" onClick={() => setLooking(`data:${one.media};base64,${one.data}`)} />
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Take this picture off"
                  title="Take this picture off"
                  onClick={() => chat.dropPicture(at)}
                >
                  <Icon name="close" size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        {looking === undefined ? null : <Preview src={looking} onClose={() => setLooking(undefined)} />}
        {found === undefined ? null : (
          <div className="mentions" role="listbox" ref={offered}>
            {found.length === 0 ? (
              <div className="empty">
                {!slashing
                  ? `Nothing in ${projectLabel(root ?? '')} by that name`
                  : commands?.names.length === 0
                    ? `${llmProviderInfo(chat.provider).name} lists its commands and skills once it has started here`
                    : 'No command or skill by that name'}
              </div>
            ) : (
              found.map((path, index) => (
                <div
                  key={path}
                  role="option"
                  aria-selected={index === here}
                  className={`mention${index === here ? ' on' : ''}`}
                  // Drawn at once, rather than left to React for later, so the choice keeps up with the pointer.
                  onMouseMove={() => {
                    if (index !== here) flushSync(() => setAt(index))
                  }}
                  onMouseDown={(event) => {
                    event.preventDefault()
                    put(path)
                  }}
                >
                  {slashing ? <span className="name">/{path}</span> : <Offered path={path} />}
                </div>
              ))
            )}
          </div>
        )}
        {ON_PHONE || DESKTOP_FILE_PICKER ? (
          <input
            ref={fileInput}
            type="file"
            accept={ON_PHONE ? 'image/*' : undefined}
            multiple
            hidden
            onChange={(event) => {
              const input = event.currentTarget
              if (input.files?.length) addFiles([...input.files])
              input.value = ''
            }}
          />
        ) : null}
        {ON_PHONE ? (
          <button
            type="button"
            className="photo-pick"
            disabled={chat.root === undefined}
            aria-label="Add a photo"
            onClick={() => fileInput.current?.click()}
          >
            <Icon name="photo" size={18} />
          </button>
        ) : null}
        <textarea
          ref={field}
          rows={1}
          enterKeyHint={ON_PHONE ? 'enter' : undefined}
          value={chat.draft}
          placeholder={
            chat.root === undefined
              ? 'Add a folder first'
              : approval !== undefined && !recorder.recording && !hearing && listening === undefined && !writing
                ? 'Or write what to change'
                : dictation.placeholder(
                    ON_PHONE
                      ? chat.working
                        ? 'Queue a message, or ! and a command'
                        : 'Message, or ! and a command'
                      : chat.working
                        ? `Send more: it waits until ${assistant} finishes. ! runs a command now`
                        : `Ask ${llmProviderInfo(chat.provider).name}. @ picks a file, ! runs a command`,
                  )
          }
          disabled={chat.root === undefined}
          readOnly={dictation.capturing}
          onChange={(event) => {
            typed(session)
            recall.current = undefined
            chat.setDraft(event.target.value)
            setCaret(event.target.selectionStart)
            setAt(0)
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          onPaste={(event) => {
            const files = [...event.clipboardData.files]
            if (files.length > 0) {
              event.preventDefault()
              addFiles(files)
              return
            }
            const plain = plainPaste.current
            plainPaste.current = false
            const html = plain ? '' : event.clipboardData.getData('text/html')
            const rows = pastedRows(html)
            const area = event.currentTarget
            if (rows === undefined) {
              const rich = pastedPictures(html, MOST_PICTURES)
              if (rich === undefined) return
              event.preventDefault()
              const [start, end] = [area.selectionStart, area.selectionEnd]
              void Promise.all(rich.sources.map((src) => pastedPicture(src, window.geckit.webPicture))).then((read) => {
                const names = chat.addPictures(read.filter((one) => one !== undefined))
                let next = 0
                const named = read.map((one) => (one === undefined ? undefined : names[next++]))
                area.focus()
                area.setSelectionRange(start, end)
                document.execCommand('insertText', false, withPictures(rich.text, named))
              })
              return
            }
            event.preventDefault()
            // The field holds the table's name, a word apart from the text around it; the message gets the table itself.
            const before = area.value.slice(0, area.selectionStart)
            const after = area.value.slice(area.selectionEnd)
            const lead = before === '' || /\s$/.test(before) ? '' : ' '
            const tail = /^\s/.test(after) ? '' : ' '
            // insertText keeps the paste on the field's own undo stack and fires onChange.
            document.execCommand('insertText', false, `${lead}${keepTable(rows)}${tail}`)
          }}
          onKeyDown={(event) => {
            plainPaste.current = event.shiftKey && event.code === 'KeyV'
            if (ON_PHONE && event.key === 'Enter') return
            if (dictation.keyDown(event)) return
            if (found !== undefined && offer !== undefined) {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                setAt(event.key === 'ArrowDown' ? Math.min(here + 1, found.length - 1) : Math.max(here - 1, 0))
                return
              }
              const path = found[here]
              // A command typed out in full is sent by Enter, as in the terminal, rather than put in again.
              const typed = slashing && event.key === 'Enter' && path === slash.asked
              if ((event.key === 'Enter' || event.key === 'Tab') && path !== undefined && !typed) {
                event.preventDefault()
                put(path)
                return
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                if (slashing) setSlashClosed(chat.draft)
                else setClosed(offer.from)
                return
              }
            }
            // Up on the first line goes back through what was said, and Down on the last comes forward again.
            if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey && !event.altKey && !event.metaKey) {
              const area = event.currentTarget
              const up = event.key === 'ArrowUp'
              const edge =
                area.selectionStart === area.selectionEnd &&
                !(up ? area.value.slice(0, area.selectionStart) : area.value.slice(area.selectionEnd)).includes('\n')
              const next = up ? (recall.current?.at ?? -1) + 1 : (recall.current?.at ?? 0) - 1
              if (edge && (up ? next < said.length : recall.current !== undefined)) {
                event.preventDefault()
                const kept = recall.current?.kept ?? chat.draft
                const text = next < 0 ? kept : (said[next] ?? kept)
                recall.current = next < 0 ? undefined : { at: next, kept }
                chat.setDraft(text)
                putCaret.current = text.length
                setCaret(text.length)
                return
              }
            }
            if (event.key !== 'Enter' || event.shiftKey) return
            event.preventDefault()
            // While Claude works a message waits its turn; a command after ! runs at once, as the terminal lets it.
            submit()
          }}
        />
        {talking && visibleSession && window.geckit.vad && window.geckit.cartesia && (
          <VoiceConversation key={visibleSession} api={window.geckit.cartesia} vad={window.geckit.vad}
            device={chat.settings.microphoneDeviceId} items={chat.itemsFor === visibleSession ? chat.items : []}
            working={chat.working} send={(text) => chat.send(undefined, text)} end={() => setVoiceSession(undefined)}
            blocked={cannot || shownAway !== undefined || chat.itemsFor !== visibleSession || chat.checkingIp ||
              voiceSendBlocked(chat.session)} />
        )}
        <DictatingStrip dictation={dictation} />
        <div className="composer-bar">
          {DESKTOP_FILE_PICKER ? (
            <button
              type="button"
              className="icon-button"
              disabled={chat.root === undefined}
              title="Attach files"
              aria-label="Attach files"
              onClick={() => fileInput.current?.click()}
            >
              <Icon name="paperclip" size={15} />
            </button>
          ) : null}
          {!chat.showProviders ? null : (
            <Picker className="picker assistant-picker" label={providerInfo.name} title="Assistant" chosen={chat.provider} disabled={chat.session !== undefined} choices={providers.map((one) => ({ value: one.family, label: one.name, icon: one.icon, ...(one.localOnly ? { disabled: chat.root !== undefined && isRemote(chat.root) } : {}), ...(one.family === 'codex' ? { says: ON_PHONE ? 'Your ChatGPT plan, on the paired host' : 'Your ChatGPT plan, on this computer' } : {}) }))} onPick={(value) => chat.setProvider(value as SessionProvider)} />
          )}
          <Picker
            label={SESSION_MODES.find((one) => one.mode === chat.mode)?.label ?? 'Ask'}
            choices={providerModes(providerInfo).map((one) => ({ value: one.mode, label: one.label, says: one.why }))}
            chosen={chat.mode}
            title="What it may do"
            explained
            onPick={(value) => chat.setMode(value as SessionMode)}
          />
          <Picker
            label={named}
            choices={models}
            chosen={chat.model}
            title="Model"
            {...(note === '' ? {} : { note })}
            onOpen={() => chat.askModels()}
            onPick={(value) => {
              if (value !== '__asking') chat.setModel(value)
            }}
          />
          {!showReasoning ? null : <Picker label={efforts.find((one) => one.value === chat.reasoning)?.label ?? 'Default'} tip="Reasoning level" choices={efforts} chosen={chat.reasoning} title="Reasoning level for the next message" onOpen={() => chat.askModels()} onPick={(value) => chat.setReasoning(value as ReasoningEffort | '')} />}
          <Tasks
            session={chat.session?.id}
            tasks={chat.session?.tasks ?? []}
            canStop={chat.session?.canStopTasks === true}
            open={chat.tasksShown}
            onOpen={() => chat.showTasks(true)}
            onClose={() => chat.showTasks(false)}
            onStop={chat.stopTask}
            onClear={chat.clearTask}
          />
          {chat.root === undefined ? null : taskList.items.length === 0 ? (
            <button
              type="button"
              className="picker goal-control"
              disabled={cannot || chat.session === undefined}
              title="Results this task works through, one goal at a time"
              aria-expanded={onChecklist === undefined ? undefined : checklistShown} onClick={() => { if (onChecklist !== undefined) onChecklist(); else setEditingGoal(chat.session?.id) }}
            >
              Checklist
            </button>
          ) : chat.session?.checklist === undefined && goal !== undefined ? (
            <button type="button" className={goalPicker} title={goalState === undefined ? `Until ${goal.condition.replace(/[.\s]+$/, '')}. ${checked}` : `${goalState}: ${goal.condition}`} aria-expanded={onChecklist === undefined ? undefined : checklistShown} onClick={() => { if (onChecklist !== undefined) onChecklist(); else setEditingGoal(chat.session?.id) }}>
              {goalState === undefined ? <span className="remote-dot" /> : <span className="goal-state">{goalState}</span>}
              <span className="goal-text">{goalState === undefined ? `Goal: ${goal.condition}` : `· ${goal.condition}`}</span>
              <Icon name="down" size={11} />
            </button>
          ) : (
            <button
              type="button"
              className={`${goalPicker}${currentItem(taskList)?.state === 'approval' ? ' approval' : ''}`}
              title={goal === undefined ? checklistLabel(taskList, checklistStopped(chat.session?.status)) : goalState === undefined ? `Now: ${goal.condition.replace(/[.\s]+$/, '')}. ${checked}` : `${goalState}: ${goal.condition}`}
              aria-expanded={onChecklist === undefined ? undefined : checklistShown} onClick={() => { if (onChecklist !== undefined) onChecklist(); else setEditingGoal(chat.session?.id) }}
            >
              {goalState !== undefined ? <span className="goal-state">{goalState}</span> : goal === undefined ? null : <span className="remote-dot" />}
              <span className="goal-text">{goalState === undefined ? '' : '· '}{checklistLabel(taskList, checklistStopped(chat.session?.status))}</span>
              <Icon name="down" size={11} />
            </button>
          )}
          {chat.root !== undefined && goal === undefined && GOAL.test(chat.draft) ? (
            <span className="composer-hint">{assistant} keeps working until this holds</span>
          ) : null}
          {queues && !startsAfter ? <span className="composer-hint">{queueWhy(chat.lineup)}</span> : null}
          {command ? (
            <span className="composer-hint command">
              Runs in {projectLabel(chat.root)}. {assistant} sees what it prints with your next message
            </span>
          ) : null}
          <KeptRecording dictation={dictation} />
          <div className="spacer" />
          <div className="composer-tail">
          {shownAway === undefined ? null : (
            <span className={`host-waiting ${host?.state ?? ''}`}>
              {host === undefined ? null : <HostDot state={host.state} />}
              {away}
            </span>
          )}
          {ON_PHONE || chat.session === undefined || onContinue === undefined ? null : (
            <button
              type="button"
              className="icon-button"
              title="Create child task"
              aria-label="Create child task"
              onClick={(event) => {
                event.currentTarget.focus()
                onContinue()
              }}
            >
              <Icon name="child" size={15} />
            </button>
          )}
          {voiceAvailable && !talking && (
            <StartVoiceMode disabled={cannot || dictation.capturing || chat.loadingTranscript || shownAway !== undefined}
              start={() => setVoiceSession(visibleSession)} />
          )}
          <SendControls
            dictation={dictation}
            typed={chat.draft.trim() !== '' || chat.comments.length > 0}
            pictures={chat.pictures.length}
            working={chat.working}
            cannot={cannot}
            checkingIp={chat.checkingIp}
            hidden={shownAway !== undefined}
            micDisabled={chat.root === undefined || talking}
            queue={`Queue it: it goes when ${assistant} finishes`}
            queues={queues}
            onSend={submit}
            onStop={chat.stop}
            stopTitle={chat.settings.chatView === 'board' ? `Stop (${MOD}+.)` : `Stop (Esc, ${MOD}+.)`}
          />
          </div>
        </div>
        <PhoneDictationStatus dictation={dictation} />
        {/* The chip row has no room for the hint, so on the phone it has a line of its own over the field. */}
        {held && host !== undefined ? (
          <div className="phone-hint away">
            {host.state === 'lost'
              ? `${host.name} is out of reach. What is typed stays until it is back`
              : host.state === 'connecting'
                ? away
                : needsComputer(host, chat.prompts)
                  ? `${host.name} needs you on ${computerName()}${host.problem === undefined ? '.' : `: ${host.problem}`}`
                  : `${host.name} needs you`}
          </div>
        ) : ON_PHONE && command ? (
          <div className="phone-hint command">Runs in {projectLabel(chat.root)} now. Claude sees what it prints with your next message</div>
        ) : ON_PHONE && queues && !startsAfter ? (
          <div className="phone-hint">{queueWhy(chat.lineup)}</div>
        ) : ON_PHONE && chat.working && (draft !== '' || chat.pictures.length > 0) ? (
          <div className="phone-hint">Waits its turn: it goes once Claude has answered</div>
        ) : null}
      </div>
    </div>
  )
}
