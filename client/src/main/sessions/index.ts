import { currentSkills, footed, jobLines, liveSkills, skillFooter, withFooters, withSkill } from './skill-history'
import type { SkillHistory, SkillJob, SkillRun } from './skill-history'
import { observedGoalChecks, waitingForCI } from './goal-safeguard'
import type { GoalSafeguard } from './goal-safeguard'
import type { TimeMessageInput } from '../../shared/time'
import type { ManagerRequestSource } from '../../shared/manager'
import { assertProviderAvailable, prepareProvider, providerPreparing } from '../provider-changes'
import { mergeTasks, taskTerminal } from '../../shared/background-tasks'
import type { Employee, EmployeeConversation } from '../../shared/employees'
import { createHash, randomUUID } from 'node:crypto'
import { managerContext, managerHistoryItem, managerMessage, managerNote, managerVisibleItem } from '../manager-protocol'
import { MANAGER_CHAT_GUIDANCE } from '../../shared/manager'
import type { Actor } from '../../shared/account'
import { raterOf } from '../../shared/ratings'
import type { AnswerRating, AnswerRecord, RatingKind, RatingReason, RatingRecord, RatingRole } from '../../shared/ratings'
import { identityMap } from '../../core/identities'
import type { Identities } from '../../core/identities'
import { namedItems, withSaid } from '../../shared/said-by'
import type { SaidBy } from '../../shared/said-by'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename } from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'

import { letGo, taken } from '../lineup'
import { LINK_KIND_NAMES, LINK_KINDS, START_LINK_KINDS, noteLinks, openSubtasks, relinked, withLinked } from '../../shared/task-links'
import type { KeptLinks, LinkKind, LinkRule, RefusedLink, StartLinksAnswered, TaskLink } from '../../shared/task-links'
import type { ChecklistEdit, ChecklistItem, TaskChecklist } from '../../shared/checklists'
import { awaitingApproval, checklistDone, checklistMet, checklistStopped, currentItem, goalChecklist, isPersonGoal, nextCondition, personTurn, taskChecklist } from '../../shared/checklists'
import { importedNote } from '../session-migration'
import type { Standing } from '../lineup'

import type {
  BackgroundTask,
  ClaudeTransport,
  CardAnswer,
  ChatFound,
  ChatSession,
  PreparedConversationDraft,
  ConversationSnapshot,
  Lineup,
  HiddenChat,
  HiddenFolder,
  HiddenReason,
  ClaudeAccount,
  ClaudeModel,
  ClaudeProgram,
  CutOff,
  ManagerLabels,
  ManagerThreadName,
  PlanUsage,
  ReasoningEffort,
  RequestChoice,
  TeamAnswer,
  TeamChoice,
  RequestTask,
  SessionGoal,
  SessionImage,
  SessionCard,
  SessionItem,
  SessionItems,
  SessionMessage,
  SessionMode,
  SessionProvider,
  Settings,
  SessionNotice,
  SessionDeliveryReceipt,
  SessionState,
  SessionSpend,
  SessionStatus,
  StatusAttribution,
  StatusMove,
  ShellCommand,
  TaskOutput,
  WorkItem,
  TaskRef,
} from '../../shared/api'
import { ESTIMATED_CACHE_MS, SESSION_STATUSES, numberAsked, providerOf, sessionMode, taskNumber } from '../../shared/api'
import { VPN_IP_CANCELLED_ERROR, VPN_IP_UNAVAILABLE_ERROR, retryableVpnIpError, vpnIpPausedError } from '../../shared/vpn-ip'
import { VpnSessionMonitor } from './vpn-monitor'
import { HOOK_BLOCKED } from './claude-read'
import { providerQuotas } from '../../shared/provider-usage'
import { instructionsFor, isCodexProvider, modelSelection } from '../../shared/providers'
import { browserBridge } from '../guide'
import { isRemote, pathOf } from '../../shared/hosts'
import type { Link } from '../../shared/links'
import { linksIn } from '../../shared/links'
import { ConversationItems, sameWork } from '../../shared/work-items'
import type { holdClaude } from './claude'
import type { CodexSessions } from './codex'
import { standsIn } from './disk'
import type { everyClaude } from './disk'
import type { GoalRead } from './claude-read'
import type { Conversation } from './disk'
import { cardId } from './heard'
import type { Driver, Heard, Signal } from './heard'
import { heldDriver, llmProvider } from './provider'
import { nativeSessionGoal, stoppedCodexGoal } from './codex-protocol'
import { ProviderMeasurements } from './provider-usage'
import { validateTaskUsage } from '../../shared/task-usage'
import type { TaskUsagePage, TaskUsageQuery } from '../../shared/task-usage'
import type { LlmProvider, ProviderRow } from './provider'
import type { SessionListStatus } from '../../shared/session-list'
import { elicitationAnswer } from '../../shared/elicitation'
import type { Wanted } from './rule'
import { asksToType, runInTerminal, runShell, toldClaude, wantsKeyboard } from './shell'
import type { Running } from './shell'
import { taskFile, taskOutput } from './tasks'
import type { Usage } from './usage'
import { changedTags } from '../../shared/tags'
import {
  answeredLine,
  cardFor,
  FAILED,
  firstLine,
  limitStands,
  limitText,
  noAutoMode,
  saidLine,
  shown,
  STOPPED,
  waitingFor,
} from './wording'

/**
 * Every conversation this application is holding, across every project.
 *
 * Each provider keeps its conversations. This keeps the state the provider
 * cannot say back: mode, transport, display state, and pending answers.
 */

/** One reader of a conversation, and when the answer they read last was finished. */
export interface ReadMark { readonly by: Actor; readonly at: number }

export interface SessionNote extends KeptLinks, SkillHistory {
  /** Who started it, and who sent each message. People are kept by ID alone, and named by `core/identities.ts` as rows and messages go out. */
  readonly by?: Actor
  readonly said?: readonly SaidBy[]
  /** The ratings of its answers that hold now, one per rater and answer (`docs/ux/answer-ratings.md`). */
  readonly ratings?: readonly AnswerRating[]
  readonly boardRow?: Pick<Row, 'root' | 'project' | 'title' | 'at' | 'driven'>
  readonly goalSafeguard?: GoalSafeguard | undefined
  readonly employeeId?: Employee['id']
  /** Whom it is for, by their account's ID. */
  readonly assignee?: string
  /** The person's tags on it, by id, in the order added. */
  readonly tags?: readonly string[]
  /** Its number on the board, given once and never again. */
  readonly number?: number
  /** Deleted by the person, kept only so its number is not given again and tasks waiting for it can say so. */
  readonly deleted?: true
  readonly employeeRoot?: ChatSession['root']
  readonly prepared?: Pick<SessionMessage, 'text'>
  readonly preparedDestination?: ChatSession['id']
  readonly delivery?: SessionDeliveryReceipt
  readonly managerPrompt?: string
  readonly managerBegun?: true
  /** Which instructions an assistant without a system prompt was last given in the conversation, and the most context it has held since: less means it was compacted and needs them again. */
  readonly managerPromptSent?: { readonly hash: string; readonly used: number }
  readonly fileDeliveries?: readonly { readonly thread: string; readonly path: string; readonly digest: string; readonly state: 'waiting' | 'uncertain' | 'accepted' }[]
  readonly managerOwner?: string
  /** The one Manager thread that tracks it and gets its updates, GeckIt's own when absent. */
  readonly managerThread?: string
  readonly managerRequestSource?: ManagerRequestSource
  /** Its tracking thread let it go, so no thread gets its updates until one follows it. */
  readonly managerUntracked?: true
  /** It reports to the conversation that started it; off unless turned on. */
  readonly parentFollowed?: true
  /** What the channel that started it says about it. */
  readonly labels?: ManagerLabels
  readonly managerOperation?: string
  readonly workItems?: readonly WorkItem[]
  readonly heldOperation?: HeldOperation
  readonly guardError?: string
readonly guardItems?: readonly SessionItem[]
readonly vpnPaused?: true | undefined
readonly vpnGoalPaused?: true | undefined
  readonly importedFrom?: string
  readonly importedMetadata?: number
  readonly title?: string
  /** The person named it themselves, so Claude Code is told the name and a terminal and the phone show it too. */
  readonly renamed?: boolean
  readonly mode?: SessionMode
  readonly transport?: ClaudeTransport
  readonly model?: string
  readonly reasoning?: SessionMessage['reasoning']
  /** Started in this application rather than in a terminal. */
  readonly here?: boolean
  readonly unread?: boolean
  readonly answeredAt?: number
  /** Who read its last answer, and which one. */
  readonly reads?: readonly ReadMark[]
  readonly hidden?: boolean
  /** Brought onto the board by hand, though a program started it. */
  readonly shown?: boolean
  /** When it was last in front in the window, for the search to offer what was used last. */
  readonly seen?: number
  readonly status?: SessionStatus
  readonly goal?: SessionGoal | undefined
  /** The goal that held; cleared when another goal is set. */
  readonly goalMet?: string | undefined
  readonly checklist?: TaskChecklist | undefined
  /** The person's item the assistant was sent to work on; when its turn ends, the item waits for Approve. */
  readonly personItem?: string | undefined
  /** The assistant's last request in it and the context it held then: the provider's cache is counted from it, across restarts too. */
  readonly lastMessage?: { readonly at: number; readonly root: string; readonly used?: number; readonly compact?: true }
  /** A turn is running, where and since when; still here on a start, it was cut off by GeckIt closing. */
  readonly cut?: { readonly root: string; readonly at: number }
  /** Messages waiting for the turn before them, kept so a restart does not lose them. */
  readonly queued?: readonly Queued[]
  /** Begun with a message that waits for a slot, and so nothing on disk yet: the project it is in. */
  readonly unborn?: string
  /** When GeckIt first wrote anything about it. */
  readonly created?: number
  /** Every move between columns, oldest first, so what was done can be told with when. */
  readonly moves?: readonly Move[]
  /** A general question, kept here so a restart does not lose it. */
  readonly question?: boolean
  /** When a general question that has gone quiet is deleted. */
  readonly goes?: number
  /** A general question kept for good rather than deleted a day after its last answer. */
  readonly stays?: boolean
  /** What a general question last said, its second line in the menu after a restart. */
  readonly stands?: string
  /** What it asked for with `geckit start` and how each was answered, which the tool's own file has no place for. */
  readonly requests?: readonly Kept[]
}

export type Move = StatusMove

/**
 * The note as it is to be kept: when it was first written and every change of
 * column carried over from the one before, whatever the change left out, and a
 * move added where the column is not the one it was in.
 */
export function withMoves(was: SessionNote | undefined, note: SessionNote, at: number, attribution: StatusAttribution = { executor: 'system', origin: 'unknown' }): SessionNote {
  const now = note.status ?? 'progress'
  const before = was === undefined && note.status === undefined ? undefined : (was?.status ?? 'progress')
  const moves = was?.moves ?? []
  const created = was === undefined ? at : was.created
  return {
    ...note,
    ...(created === undefined ? {} : { created }),
    ...(now === before ? (moves.length === 0 ? {} : { moves }) : { moves: [...moves, { status: now, at, ...(before === undefined ? {} : { before }), attribution }] }),
  }
}

/** The move someone makes by what they send; what an assistant or a timetable sends stays GeckIt's own. */
const movedBy = ({ by, timeSource }: Pick<SessionMessage, 'by' | 'timeSource'>): StatusAttribution | undefined =>
  by === undefined ? undefined : { executor: 'user', origin: timeSource?.source === 'desktop' || timeSource?.source === 'phone' ? timeSource.source : 'geckit', by }

interface Queued {
  readonly id: string
  readonly message: SessionMessage
  readonly linkCompletion?: true
  /** When it was queued, which is where a conversation started with it copies this one up to. */
  readonly at?: number
}

export interface NotesStore {
  all(): Readonly<Record<string, SessionNote>>
  set(id: string, note: SessionNote, attribution?: StatusAttribution): void
  replace(notes: Readonly<Record<string, SessionNote>>): void
}

export function memoryNotes(): NotesStore {
  let kept: Record<string, SessionNote> = {}
  return {
    all: () => kept,
    set: (id, note, attribution) => {
      kept[id] = withMoves(kept[id], note, Date.now(), attribution)
    },
    replace: (notes) => { kept = { ...notes } },
  }
}

interface Row extends Pick<ChatSession, 'tasks'>, Pick<SessionSpend, 'window' | 'cost' | 'currency' | 'costKind'> {
  readonly id: string
  readonly root: string
  /** The project it is listed under, where it was started in a folder below. */
  readonly project?: string
  readonly title: string
  readonly stands: string
  readonly at: number
  readonly driven: boolean
  readonly model?: string
  readonly actualReasoning?: ReasoningEffort
  /** Tokens in the context after the last answer. */
  readonly used?: number
  readonly work?: WorkItem
  readonly workItems?: readonly WorkItem[]
}

export type { SessionNotice } from '../../shared/api'

export interface SessionsDeps {
  /** Who the IDs on the notes are; nobody known when absent. */
  readonly people?: Identities
  readonly messageAccepted?: (session: string, message: TimeMessageInput) => void
  /** A final answer finished, with how it was made; and a rating given, changed or taken back. */
  readonly answered?: (record: AnswerRecord) => void
  readonly rated?: (record: RatingRecord) => void
  readonly validateEmployee?: (id: Employee['id']) => void
  readonly beforeSend?: () => Promise<void> | void
  readonly vpnMonitor?: () => string | undefined
  readonly codex?: Pick<CodexSessions, 'account' | 'models' | 'create' | 'list' | 'read' | 'turns' | 'search' | 'delete' | 'rename' | 'hold' | 'dispose' | 'goal' | 'setGoal' | 'clearGoal' | 'correct'> & Partial<Pick<CodexSessions, 'pauseGoal' | 'resumeGoal' | 'repairList' | 'recent'>>
  readonly notes: NotesStore
  readonly changed: (sessions: readonly ChatSession[]) => void
  readonly listStatus?: (status: readonly SessionListStatus[]) => void
  readonly items: (items: SessionItems) => void
  readonly account: (account: ClaudeAccount) => void
  /** How much of the plan is spent, each time a turn says so. */
  readonly plan?: (plan: PlanUsage) => void
  /** Said only where the chat window is not showing that conversation. */
  readonly notify: (notice: SessionNotice) => void
  /** Points the window at a conversation it is not showing, without bringing it forward. */
  readonly show?: (id: string, previous: string) => void
  /** The commands and skills a project's tool says it has, each time one starts there. */
  readonly commands?: (root: string, names: readonly string[]) => void
  /** How many conversations may work at once; nought, or none given, is no limit. */
  readonly autoCompactIdle?: () => boolean
  readonly goalWorkMinutes?: () => number
  readonly limit?: () => number
  /** The assistants turned on in Settings; a list is read only from these. All when absent. */
  readonly enabled?: () => readonly SessionProvider[]
  /** In progress as it was dragged into order on the board, which is who a free slot goes to first. */
  readonly order?: () => readonly string[]
  /** How full the conversations working are, each time it may have changed. */
  readonly lineup?: (lineup: Lineup) => void
  readonly later?: (run: () => void, ms: number) => () => void
  // What follows is the outside world, replaceable so the rules can be tested without it.
  readonly claude?: typeof holdClaude
  readonly plugins?: readonly LlmProvider[]
  readonly transport?: () => ClaudeTransport
  readonly disk?: {
    list(root: string): Promise<readonly (Omit<Row, 'root' | 'project'> & { readonly below?: string })[]>
    read(root: string, id: string): Promise<Conversation | undefined>
    recent?(root: string, id: string, count: number): Promise<SessionItem[] | undefined>
    has(root: string, id: string): Promise<boolean>
    delete?(root: string, id: string): Promise<boolean>
    goal?(root: string, id: string): Promise<GoalRead>
    forkPoint?(root: string, id: string, at: number): Promise<string | undefined>
    links?(root: string, id: string): Promise<Link[]>
    every?: typeof everyClaude
  }
  readonly there?: (path: string) => Promise<boolean>
  readonly claudeAccount?: () => Promise<ClaudeAccount>
  /** The models the tool has, for a project's own root where one is given: a host's may not be this computer's. */
  readonly claudeModels?: (root?: string) => Promise<ClaudeModel[] | undefined>
  readonly claudeProgram?: () => Promise<ClaudeProgram | undefined>
  readonly usage?: (models: readonly string[]) => Promise<Usage>
  readonly search?: (roots: readonly string[], asked: string) => Promise<ChatFound[]>
  readonly shell?: typeof runShell
  /** What a task in the background printed, where it is not on this computer to read. */
  readonly taskOutput?: (root: string, session: string, task: BackgroundTask) => Promise<TaskOutput | undefined>
  /** Opens a terminal in the folder with the command typed in, for one that wants a keyboard. Without it, it is run here anyway. `status` is where it is to write the exit code once the command is done, for one that wants a keyboard. */
  readonly terminal?: (root: string, command: string, status?: string) => void
  readonly now?: () => number
}

/** Something said about a session that the tool's own file will not say back. */
export interface Kept {
  /** The item it was under, so it goes back where it was. */
  readonly after: string | undefined
  readonly item: SessionItem
}

type HeldOperation =
  | { readonly kind: 'message'; readonly message: SessionMessage; readonly go: boolean; readonly queued?: Queued['id'] | undefined; readonly delegateFrom?: Live['id'] | undefined }
  | { readonly kind: 'answer'; readonly card: string; readonly answer: CardAnswer | string }
  | { readonly kind: 'allowed'; readonly ask: string; readonly wanted: Wanted }
  | { readonly kind: 'inject'; readonly queued: Queued['id'] }
  | { readonly kind: 'delegate'; readonly queued: Queued['id']; readonly history: boolean }
  | { readonly kind: 'mode'; readonly mode: SessionMode }
  | { readonly kind: 'remote' }
  | { readonly kind: 'background'; readonly item: SessionItem['id'] }
  | { readonly kind: 'continue' }

interface DeliveryAttempt { receipt: SessionDeliveryReceipt }

class GuardRefused extends Error {}
class GuardCancelled extends Error {}

type GuardOwner = Readonly<Pick<Live, 'guardGeneration'>> & { readonly live: Live }
type GuardAttempt = GuardOwner & { readonly deadline: number; readonly destination?: GuardOwner }

interface Live {
  skillTurn?: string
  skillReply?: string
  /** The turn in hand as it began, and the tool calls and cards it has shown, for its answer's record. */
  turnMade?: { readonly at: number; readonly cost: number | undefined; readonly asker?: Actor; readonly tools: Set<string>; readonly cards: Set<string> }
  retryNotice?: ChatSession['retryNotice']
  checkingIp: boolean
  guardGeneration: number
  readonly guardCancels: Set<() => void>
  vpnPaused: boolean
  vpnGoalPaused: boolean
  vpnGoalPause: Promise<void> | undefined
  retrying: boolean
  heldOperation: HeldOperation | undefined
  guardError: string | undefined
  id: string
  readonly root: string
  title: string
  mode: SessionMode
  transport: ClaudeTransport
  backend: LlmProvider
  pendingBackend: LlmProvider | undefined
  ranTransport: ClaudeTransport
  closing: Promise<void> | undefined
  driver: Driver | undefined
  /** The mode the process was started in, which for Claude Code cannot change without starting it again. */
  runs: SessionMode
  /** The model chosen under the field, as the tool is handed it. Nothing is Default. */
  chosen: string | undefined
  reasoning: SessionMessage['reasoning']
  ranReasoning: SessionMessage['reasoning']
  actualReasoning: ReasoningEffort | undefined
  /** The model the process was started with, which cannot change without starting it again either. */
  ran: string | undefined
  /** The tool has a conversation under this id, so it is picked up rather than begun. */
  begun: boolean
  messages: number
  items: ConversationItems
  kept: Kept[]
  /** The line of a thing being asked about, taken down while its card is up. */
  held: Map<string, SessionItem>
  state: SessionState
  stands: string
  said: string
  at: number
  model: string | undefined
  /** Tokens in the context after the last answer. */
  used: number | undefined
  /** What it cost in the runs of the tool its file counts, and in the run holding it now. */
  spent: number | undefined
  running: number | undefined
  window?: number | undefined
  currency?: SessionSpend['currency']
  costKind?: SessionSpend['costKind']
  asks: Map<string, Wanted>
  grants: Set<string>
  /** The message the turn in hand was started with, for the turn that does not finish. */
  last: string | undefined
  idleCompact?: { timer: NodeJS.Timeout; deadline?: number; readonly expires: number }
  summarising?: boolean
  contextMeasuredAt?: number
  quiet: NodeJS.Timeout | undefined
  /** Remote Control is on, and where the conversation is on claude.ai. The process is kept while it is. */
  remote: string | undefined
  /** Commands typed after `!` that have finished since the last message, for the next one to hand to Claude. */
  told: { readonly id: string; readonly blocks: readonly string[] }[]
  /** Commands still running, by the item showing them. */
  commands: Map<string, Running>
  /** The item of a command that has stopped on a question, until it prints again or is typed to. */
  typing: string | undefined
  /** What the tool has had in the background, running or ended, until the person clears what ended. */
  tasks: readonly BackgroundTask[]
  /** The name Claude Code was last told, so it is told again after a start or a change. */
  named: string | undefined
  back: NodeJS.Timeout | undefined
  /** When the plan's limit that stopped it ends, in milliseconds, while it stands. */
  limitUntil: number | undefined
  /** A Manager compaction turn in hand: its end settles this instead of reaching Manager as an answer. */
  compaction?: { readonly resolve: () => void; readonly reject: (error: Error) => void } | undefined
  stopping: NodeJS.Timeout | undefined
  /** Set with /goal, as the tool's file last said or as it was just sent. */
  goal: SessionGoal | undefined
  goalClock?: { at: number; readonly timer: NodeJS.Timeout }
  goalPauseRequest?: Promise<void>
  goalStopDone?: () => void
  goalTurnStarted?: number
  goalReply?: string
  checkedReply?: string
  goalSignIn?: { readonly link: string; readonly expires: number }
  /** How its goal ended while a turn ran, and what it was, applied once the turn stops. */
  goalStatus: { readonly ended: 'met' | 'blocked'; readonly condition: string } | undefined
  checklistPending: boolean
  /** The goal was cleared while the turn ran, and the tool is told once it has stopped. */
  clearing: boolean
  /** Messages sent while it worked, oldest first. */
  queued: Queued[]
  injecting: Queued['id'] | undefined
  injectionEchoes: { readonly item: Extract<SessionItem, { kind: 'mine' }>; readonly text: SessionMessage['text']; native: SessionItem['id'] | undefined }[]
  /** Its turn ended in a failure, so its queued messages are left for the person rather than sent. */
  parked: boolean
  /** Started as a copy of another conversation, which its first run is told. */
  fork: { readonly from: string; readonly at?: string } | undefined
  /** A general question, which is never listed and is thrown away a day after it has gone quiet. */
  readonly question: boolean
  /** When the question is thrown away, counted from when it last went quiet. */
  goes: number | undefined
  /** A question kept for good, which is never thrown away. */
  stays: boolean
}

/** `/goal <condition>` sets one, and `/goal clear` or one of the tool's other words for it ends it early. */
const GOAL = /^\/goal\s+([\s\S]+)$/
const CLEAR_GOAL = new Set(['clear', 'stop', 'off', 'reset', 'none', 'cancel'])

/** The condition a message sets as the goal, `''` where it clears the goal, and nothing where it is not about one. */
function goalSent(text: string): string | undefined {
  const goal = GOAL.exec(text.trim())?.[1]?.trim()
  return goal === undefined || !CLEAR_GOAL.has(goal.toLowerCase()) ? goal : ''
}

/** How long an idle session keeps its process. */
const QUIET = 10 * 60_000
const IDLE_WARNING = 50 * 60_000
const SKIP_WINDOW = 2 * 60_000
const KEPT_LIST_FOR = 30_000
const BACKGROUND_LIST_BATCH = 8

/** How long a general question is kept once it has gone quiet. */
const QUESTION_KEPT = 24 * 60 * 60_000
/** A job done, the queue is looked at after a pause somewhere in here, so a conversation answered straight away keeps going. Approved tasks start this far apart too. */
const PAUSE = { least: 3_000, most: 10_000 }

/** How long "Don't wait" can be undone before the task's messages go (the composer note keeps Undo this long). */
const UNDO_WAIT = 5_000

const pause = (): number => PAUSE.least + Math.random() * (PAUSE.most - PAUSE.least)

/** How long a checklist edit rests before its goal is set: long enough for typing to finish. */
const CHECKLIST_SETTLE = 3_000

/** How long a checklist saved while its item is still being typed waits for the person to leave the field before its goal is set anyway. */
const CHECKLIST_TYPING = 60_000

function after(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms)
  return () => clearTimeout(timer)
}

const running = (task: BackgroundTask): boolean => task.status === 'running'

/** A parent process ending does not confirm that its helpers stopped. */
const ended = (tasks: readonly BackgroundTask[]): readonly BackgroundTask[] =>
  tasks.map((task) => taskTerminal(task) ? task : task.kind === 'local_bash' || task.kind === 'monitor' ? { ...task, status: 'stopped', ended: Date.now() } : { ...task, status: 'unknown' })

/** How long Stop waits to be heard before the process is ended instead. */
const STOP_HEARD = 5_000

/** How long a command typed after ! has to say nothing, after a question, to be taken as waiting for an answer. */
const ASKS_AFTER = 1_500

/** How long the local Claude version is kept before checking again. */
const LOOKED_FOR = 60_000

/** How far back Hidden conversations reads before it is asked for older ones: what is looked for there is remembered as recent. */
const HIDDEN_FOR = 30 * 24 * 60 * 60_000

/** The nearest project a folder is in, where it is in one. */
const projectOf = (path: string, projects: readonly string[]): string | undefined =>
  projects
    .filter((one) => path === one || path.startsWith(`${one}/`))
    .sort((one, other) => other.length - one.length)[0]

const there = (path: string): Promise<boolean> =>
  stat(path).then(
    (found) => found.isDirectory(),
    () => false,
  )

/**
 * `below` as a host's own listing gives it back: a raw path on the host's
 * computer, since that is all a script run over ssh knows to say. Read here as
 * a project root is everywhere else, `ssh://<host><path>`, unless it is one already.
 */
export { belowRoot } from '../../shared/hosts'


/** What "for this session" is remembered under, or nothing where it cannot be. */
function grantKeys(wanted: Wanted): string[] {
  switch (wanted.kind) {
    case 'command':
      return [`command:${wanted.command}`]
    case 'write':
      return wanted.paths.map((path) => `write:${path}`)
    case 'read':
      return [`read:${wanted.path}`]
    case 'web':
      try {
        return [`web:${new URL(wanted.url).host}`]
      } catch {
        return [`web:${wanted.url}`]
      }
    case 'other':
      return [`other:${wanted.tool}`]
    case 'question':
    case 'start':
    case 'elicitation':
      return []
  }
}

/** A task in a request, with the folder it starts in. */
export interface Asking extends RequestTask {
  readonly root: string
}

/** How one task in a request was answered: what it became, its number, and what it was linked to, as `T-<n>` under each kind. */
export type RequestTaskAnswered = {
  readonly answer: 'started' | 'queued' | 'refused'
  readonly id?: string
  readonly number?: number
  readonly note?: string
  /** Earlier tasks of the request it was to be linked to that the person refused: it is not linked to them. */
  readonly refused?: readonly RefusedLink[]
} & StartLinksAnswered

/** How each task in a request was answered, in the order asked, and what the person said back. */
export interface RequestAnswered {
  readonly tasks: readonly RequestTaskAnswered[]
  readonly reply?: string
}

interface Pending {
  readonly session: string
  readonly roots: readonly string[]
  readonly mode: SessionMode
  readonly answered: (answered: RequestAnswered | undefined) => void
}

/**
 * GeckIt's own `geckit start`, run as itself: the request it makes is the
 * question, so Claude Code's own permission for it would ask the same thing
 * twice. A heredoc feeding it tasks is let through too, but nothing chained.
 * On Windows the path begins with a drive letter and goes on with forward
 * slashes, as GECKIT.md writes it there; a path with a space in it is quoted.
 */
const GECKIT_START = /^(?:(?:~|\$HOME|\/[^\s;&|<>`$"]*|[A-Za-z]:\/[^\s;&|<>`$"]*)\/\.geckit\/bin\/geckit(?:-local)?|"(?:~|\$HOME|\/[^;&|<>`$"\n]*|[A-Za-z]:\/[^;&|<>`$"\n]*)\/\.geckit\/bin\/geckit(?:-local)?") start(?: [^;&|<>`$\n]*?)?(?: <<-?'([A-Z_]+)')?$/

export function startsConversations(command: string): boolean {
  const [first = '', ...rest] = command.trim().split('\n')
  const matched = GECKIT_START.exec(first)
  if (matched === null) return false
  const tag = matched[1]
  return tag === undefined ? rest.length === 0 : rest.indexOf(tag) === rest.length - 1
}

const conversations = (count: number): string => (count === 1 ? 'a conversation' : `${String(count)} conversations`)

export class Sessions {
  #managerItems: ((items: SessionItems, note: string | undefined) => void) | undefined
  #managerOutput: ((id: string, text: string, reply?: string) => void) | undefined
  #managerSend: ((message: SessionMessage) => Promise<string>) | undefined
  readonly #managerMessages = new WeakSet<SessionMessage>()
  readonly #managerIds = new Set<string>()
  readonly #suspendedManagers = new Set<string>()
  readonly #deps: SessionsDeps
  readonly #providers: { codex: LlmProvider; readonly stream: LlmProvider; readonly plugins: Map<string, LlmProvider> }
  readonly #dispatching = new Set<string>()
  readonly #closingSessions = new Set<string>()
  readonly #settling = new Map<string, () => void>()
  readonly #settingChecklistGoal = new Set<string>()
  readonly #personSends = new WeakSet<SessionMessage>()
  readonly #preparedSending = new Set<string>()
  readonly #live = new Map<string, Live>()
  readonly #retiredProviders = new Set<LlmProvider>()
  /** Requests from `geckit start` waiting for an answer, by the item showing them. */
  readonly #requests = new Map<string, Pending>()
  readonly #answering = new Set<string>()
  /** Changes to the team asked for with `geckit employees`, by the item showing them; kept only in memory. */
  readonly #teamRequests = new Map<string, { readonly session: string; readonly answered: (answer: TeamAnswer | undefined) => void }>()
  /** The cards of requests made by a program rather than a conversation (`requestFromApp`). */
  readonly #holders = new Set<string>()
  readonly #rows = new Map<string, Row>()
  readonly #lists = new Map<string, Promise<ChatSession[]>>()
  /** When each project's conversations were last read from disk. */
  readonly #readAt = new Map<string, number>()
  #owner: string | undefined
  readonly #people: Identities
  readonly #providerLists = new Map<string, Promise<Awaited<ReturnType<LlmProvider['list']>> | undefined>>()
  readonly #listStatus = new Map<string, SessionListStatus>()
  readonly #listRetries = new Map<string, { timer: ReturnType<typeof setTimeout>; delay: number }>()
  readonly #emptySince = new Map<string, number>()
  readonly #backgroundPending = new Map<string, ProviderRow>()
  #disposed = false
  readonly #clearedTasks = new Map<string, Map<string, number>>()
  #watching: string | undefined
  /** Who has it in front. */
  #watcher: Actor | undefined
  #goalWatch: ReturnType<typeof setInterval> | undefined
  #vpnMonitor: VpnSessionMonitor | undefined
  #plan: PlanUsage | undefined
  /** Who is signed in, as last asked, for the list of plans that is drawn far more often than anyone signs in or out. */
  #account: ClaudeAccount | undefined
  /** How much context each model may hold, as the tool measures it; nothing for one it would not say. */
  readonly #measurements: ProviderMeasurements
  /** What the tool said it has, kept once said: a vendor ships a model far less often than a window is opened. */
  #models: Promise<ClaudeModel[] | undefined> | undefined
  /** The Claude Code that answers, as last looked at, and when. The models and windows above were asked of it. */
  #program: ClaudeProgram | undefined
  #looked = -Infinity
  #looking: Promise<void> | undefined
  /** Given a slot and not seen working yet, and since when. */
  /** The look at the queue waiting out its pause. */
  #glancing: (() => void) | undefined

  constructor(deps: SessionsDeps) {
    this.#deps = deps
    this.#people = deps.people ?? identityMap()
    for (const [id, note] of Object.entries(deps.notes.all())) {
      if (note.delivery?.status === 'pending') deps.notes.set(id, { ...note, delivery: { ...note.delivery, status: 'uncertain', reason: 'GeckIt closed before this attempt had a definitive receipt. Inspect current state; nothing was resent.' } })
    }
    if (deps.vpnMonitor !== undefined && deps.beforeSend !== undefined) this.#vpnMonitor = new VpnSessionMonitor({
      vpnMonitor: deps.vpnMonitor,
      beforeSend: deps.beforeSend,
      active: () => [...this.#live.values()].some((live) => this.#vpnActive(live)),
      failed: (explanation) => this.#pauseVpn(explanation),
    })
    this.#measurements = new ProviderMeasurements(() => this.#now(), (provider, limits) => {
      if (provider === 'claude' && limits.plan !== undefined) {
        this.#plan = limits.plan
        this.#deps.plan?.(limits.plan)
      }
      this.#changed()
    })
    this.#providers = {
      codex: llmProvider(deps, 'codex'),
      stream: llmProvider(deps, 'claude'),
      plugins: new Map(deps.plugins?.map((provider) => [provider.id, provider]) ?? []),
    }
    // Conversations begun with a message that was still waiting for a slot when GeckIt closed.
    for (const [id, note] of Object.entries(deps.notes.all())) {
      if (note.unborn === undefined || note.hidden === true || (note.prepared === undefined && (note.queued ?? []).length === 0 && note.heldOperation === undefined && note.shown !== true)) continue
      const provider = providerOf(id)
      if (provider !== 'claude' && provider !== 'codex' && !this.#providers.plugins.has(provider)) continue
      const live = this.#fresh(id, note.unborn, note.title ?? '', sessionMode(note.mode))
      live.queued = [...(note.queued ?? [])]
      live.chosen = note.model
      live.reasoning = note.reasoning
      if (note.prepared !== undefined) {
        live.at = note.created ?? live.at
        if (note.heldOperation === undefined) live.stands = 'Ready to send'
      }
    }
    // The general questions held when GeckIt last closed, each deleted when its day runs out.
    for (const [id, note] of Object.entries(deps.notes.all())) {
      if ((note.question !== true && note.stays !== true) || note.hidden === true) continue
      const live = this.#fresh(id, homedir(), note.title ?? '', sessionMode(note.mode), true)
      live.begun = note.managerPrompt === undefined || note.managerBegun === true
      live.chosen = note.model
      live.stays = note.stays === true
      live.at = note.seen ?? live.at
      live.stands = note.stands ?? ''
      // Kept before its last answer was written down: the transcript has it.
      if (note.stands === undefined) {
        void standsIn(live.root, id)
          .then((stands) => {
            if (stands === '' || live.stands !== '' || live.state !== 'idle') return
            live.stands = stands
            this.#keepNote(live)
            this.#changed()
          })
          .catch(() => undefined)
      }
      if (live.stays) continue
      live.goes = note.goes ?? live.at + QUESTION_KEPT
      live.quiet = setTimeout(() => void this.remove([id]), Math.max(0, live.goes - this.#now()))
    }
  }

  /** Writes down a general question as it stands, so a restart brings it back with the time it has left. */
  #keepNote(live: Live): void {
    const { goes: _goes, stays: _stays, ...note } = this.#deps.notes.all()[live.id] ?? {}
    this.#deps.notes.set(live.id, {
      ...note,
      question: true,
      title: live.title,
      seen: live.at,
      ...(live.stands === '' || live.state !== 'idle' ? {} : { stands: live.stands }),
      ...(live.stays ? { stays: true } : {}),
      ...(live.goes === undefined ? {} : { goes: live.goes }),
    })
  }

  #now(): number {
    return this.#deps.now?.() ?? Date.now()
  }

  #threadName: ((thread: string) => ManagerThreadName | undefined) | undefined

  managerOutput(heard: (id: string, text: string, reply?: string) => void): void {
    this.#managerOutput = heard
  }

  managerSend(send: (message: SessionMessage) => Promise<string>): void {
    this.#managerSend = send
  }

  managerItems(heard: (items: SessionItems, note: string | undefined) => void): void { this.#managerItems = heard }

  managerThreads(name: (thread: string) => ManagerThreadName | undefined): void { this.#threadName = name }

  #managerThreadsOf(note: SessionNote | undefined): Pick<ChatSession, 'managerThread'> {
    if (note?.managerOwner === undefined || note.managerUntracked === true || this.#threadName === undefined) return {}
    const owner = this.#threadName(note.managerThread ?? 'main') ?? this.#threadName('main')
    return owner === undefined ? {} : { managerThread: owner }
  }

  #named(id: string, items: readonly SessionItem[]): SessionItem[] {
    const notes = this.#deps.notes.all()
    return this.#withRatings(namedItems(withFooters(items, notes[id]), notes[id]?.said, this.#people.named), notes[id]?.ratings)
  }

  /** Each rated answer with its ratings, named on the way out. */
  #withRatings(items: readonly SessionItem[], ratings: readonly AnswerRating[] | undefined): SessionItem[] {
    if (ratings === undefined || ratings.length === 0) return [...items]
    return items.map((item) => {
      const its = item.kind === 'theirs' ? ratings.filter((one) => one.answer === item.id) : []
      return its.length === 0 ? item : { ...item, ratings: its.map((one) => ((by) => ({ kind: one.kind, ...(by === undefined ? {} : { by }) }))(this.#people.named(one.by))) }
    })
  }

  /** Writes how a final answer was made, once, as it was when it finished. */
  #answered(live: Live, answer: string, now: number): void {
    const note = this.#deps.notes.all()[live.id]
    const made = live.turnMade
    const provider = providerOf(live.id)
    const tool = provider === 'claude' ? this.#account?.program?.version : undefined
    const skills = (currentSkills(note)?.uses ?? []).map((use) => ({ name: use.name, kind: use.kind, ...(use.version === undefined ? {} : { version: use.version }), ...(use.inferred ? { inferred: true as const } : {}) }))
    const cost = made?.cost !== undefined && live.running !== undefined ? live.running - made.cost : live.running
    this.#deps.answered?.({
      type: 'answer', v: 1, at: now, session: live.id, answer, root: live.root, provider, mode: live.mode, skills,
      ...(live.model === undefined ? {} : { model: live.model }),
      ...(live.actualReasoning === undefined ? {} : { reasoning: live.actualReasoning }),
      ...(tool === undefined ? {} : { tool }),
      ...(note?.employeeId === undefined ? {} : { employee: note.employeeId }),
      ...(this.isManager(live.id) ? { manager: true as const } : {}),
      ...(made?.asker === undefined ? {} : { asker: made.asker }),
      ...(made === undefined ? {} : { turn: { ms: now - made.at, tools: made.tools.size, cards: made.cards.size } }),
      ...(cost === undefined ? {} : { cost: { amount: cost, ...(live.currency === undefined ? {} : { currency: live.currency }) } }),
      ...(live.used === undefined ? {} : { context: { used: live.used, ...(live.window === undefined ? {} : { window: live.window }) } }),
    })
  }

  /** Someone's rating of an answer: given, switched, or taken back with no kind. One per account, or per device with nobody signed in. */
  rate(id: string, answer: string, kind: RatingKind | undefined, reason: RatingReason | undefined, by: Actor): void {
    const note = this.#deps.notes.all()[id]
    if (note === undefined && !this.#live.has(id)) throw new Error('This conversation is not on this computer.')
    const rater = raterOf(by, this.#people.current)
    const user = by.user === undefined ? undefined : this.#people.current(by.user)
    const shown = this.#live.get(id)?.items.get(answer)
    const answeredAt = (shown?.kind === 'theirs' ? shown.at : undefined) ?? this.#now()
    // Who sent the last message before the answer asked for it.
    const asker = (note?.said ?? []).filter((one) => one.at <= answeredAt).at(-1)?.by
    const role: RatingRole = asker !== undefined && raterOf(asker, this.#people.current) === rater ? 'asker'
      : user !== undefined && note?.assignee !== undefined && this.#people.current(note.assignee) === user ? 'assignee' : 'other'
    const at = this.#now()
    const rating: AnswerRating | undefined = kind === undefined ? undefined : { answer, kind, ...(kind === 'down' && reason !== undefined ? { reason } : {}), by, role, at }
    const others = (note?.ratings ?? []).filter((one) => one.answer !== answer || raterOf(one.by, this.#people.current) !== rater)
    this.#note(id, { ratings: rating === undefined ? others : [...others, rating] })
    this.#deps.rated?.({ type: 'rating', v: 1, session: id, answer, kind: kind ?? null, ...(rating?.reason === undefined ? {} : { reason: rating.reason }), by, role, at })
    if (shown?.kind === 'theirs') this.#tellItems({ id, items: withFooters([shown], this.#deps.notes.all()[id]) })
  }

  #beginSkills(live: Live, turn: string, asker?: Actor): void {
    live.skillTurn = turn
    live.turnMade = { at: this.#now(), cost: live.running, ...(asker === undefined ? {} : { asker }), tools: new Set(), cards: new Set() }
    delete live.skillReply
    if (this.#deps.notes.all()[live.id]?.skillRuns?.length) this.#note(live.id, { skillTurn: turn })
  }

  /** Bind only the final visible answer. Keep the raw provider transcript and Manager commands untouched. */
  finishSkills(id: string, reply: string | undefined, jobs?: readonly SkillJob[]): string {
    const live = this.#live.get(id)
    if (!live || !reply || !live.skillTurn) return ''
    const item = live.items.get(reply)
    if (item?.kind !== 'theirs') return ''
    const notes = this.#deps.notes.all()
    const history = notes[id]
    const current = currentSkills(history)
    if (!current && !jobs?.length) return ''
    const runs = history?.skillRuns ?? []
    const uses = current?.uses ?? []
    const run: SkillRun = { turn: live.skillTurn, uses, reply, ...(jobs ? { jobs, lines: jobLines(jobs, key => notes[key], id, uses) } : {}) }
    const footer = skillFooter(run)
    if (!footer) return ''
    this.#note(id, { skillTurn: run.turn, skillRuns: [...(current ? runs.slice(0, -1) : runs), run] })
    this.#tellItems({ id, items: [footed(item, run)] })
    return footer
  }

  /** Keeps who sent a message, for when it is read back from the assistant's own file. */
  #saidBy(id: string, message: SessionMessage): void {
    if (message.by !== undefined) this.#note(id, { said: withSaid(this.#deps.notes.all()[id]?.said, message.text, message.by, this.#now()) })
  }

  #tellItems(items: SessionItems): void {
    if (this.isManager(items.id)) this.#managerItems?.({ ...items, items: items.items.map((item) => managerVisibleItem(managerHistoryItem(item))) }, items.items.flatMap((item) => item.kind === 'theirs' ? [managerNote(item.text)] : []).filter((note) => note !== undefined).at(-1))
    else this.#deps.items({ ...items, items: this.#withRatings(namedItems(items.items, this.#deps.notes.all()[items.id]?.said, this.#people.named), this.#deps.notes.all()[items.id]?.ratings) })
  }

  isManager(id: string): boolean { return this.#managerIds.has(id) || this.#deps.notes.all()[id]?.managerPrompt !== undefined }

  #ordinary(id: string): void { if (this.isManager(id)) throw new Error(MANAGER_CHAT_GUIDANCE) }

  protectManager(id: string): void { this.#managerIds.add(id) }

  activateManager(id: string): void { this.#suspendedManagers.delete(id) }

  suspendManager(id: string): readonly SessionMessage[] {
    this.#suspendedManagers.add(id)
    this.stop(id)
    const live = this.#live.get(id)
    const queued = live?.queued.map((one) => one.message) ?? []
    if (live !== undefined && queued.length > 0) { this.#queue(live, []); this.#changed() }
    return queued
  }

  sendManager(message: SessionMessage): Promise<string> {
    if (message.session === undefined || this.#deps.notes.all()[message.session]?.managerPrompt === undefined) return Promise.reject(new Error('Manager instructions are missing. Restart Manager to restore its session.'))
    if (this.#suspendedManagers.has(message.session)) return Promise.reject(new Error('This Manager session is paused or archived.'))
    if (message.goal !== undefined) return Promise.reject(new Error('Manager requests cannot set a permanent goal.'))
    if (message.provider !== undefined && providerOf(message.session) !== message.provider) return Promise.reject(new Error('The Manager session belongs to a different provider.'))
    this.#managerMessages.add(message)
    return this.send(message)
  }

  async managerSession(options: Pick<SessionMessage, 'root' | 'mode' | 'model' | 'provider'>, prompt: string): Promise<string> {
    const provider = options.provider ?? 'claude'
    assertProviderAvailable(provider)
    const backend = this.#provider(provider)
    if (!backend.available) throw new Error(`${backend.name} is unavailable. Restore its setup in Assistants.`)
    const id = await prepareProvider(provider, () => backend.create(options))
    assertProviderAvailable(provider)
    if (providerOf(id) !== provider) throw new Error(`${backend.name} returned a session ID without its provider prefix.`)
    this.protectManager(id)
    const live = this.#fresh(id, options.root, 'Manager', options.mode, true)
    live.stays = true
    live.chosen = options.model
    this.#note(id, { title: 'Manager', mode: options.mode, here: true, question: true, stays: true, managerPrompt: prompt, ...(options.model === undefined ? {} : { model: options.model }) })
    this.#changed()
    return id
  }

  /** Whether an assistant can compact a conversation when GeckIt asks. */
  compacts(family: SessionProvider): boolean {
    const backend = this.#providers.plugins.get(family) ?? (family === 'codex' ? this.#providers.codex : family === 'claude' ? this.#providers.stream : undefined)
    return backend?.compacts === true
  }

  /** Whether GeckIt can compact this conversation: its assistant says so, through its driver or as a built-in that takes `/compact`. */
  canCompact(id: string): boolean {
    const family = providerOf(id)
    if (!this.compacts(family)) return false
    return this.#provider(family).compactCommand !== undefined || this.#live.get(id)?.driver?.compact !== undefined
  }

  /** Compacts a Manager conversation while it is idle: the driver's own `compact`, or for the built-in assistants a `/compact` turn whose end is not Manager's answer. */
  async compactManager(id: string): Promise<void> {
    if (!this.isManager(id)) throw new Error('That is not a Manager session.')
    if (this.#suspendedManagers.has(id)) throw new Error('This Manager session is paused or archived.')
    if (this.busy(id)) throw new Error('Manager is working.')
    const family = providerOf(id)
    const backend = this.#provider(family)
    if (backend.compacts !== true) throw new Error(`${backend.name} can't compact conversations.`)
    const live = this.#live.get(id)
    if (backend.compactCommand === undefined && live?.driver?.compact !== undefined) { await live.driver.compact(); return }
    if (!backend.compactCommand) throw new Error(`${backend.name} can't compact conversations.`)
    const root = live?.root ?? this.#rows.get(id)?.root
    if (root === undefined) throw new Error('Manager session is not open.')
    const message: SessionMessage = { session: id, root, provider: family, mode: live?.mode ?? 'auto', text: backend.compactCommand }
    let settle: { readonly resolve: () => void; readonly reject: (error: Error) => void } | undefined
    const ended = new Promise<void>((resolve, reject) => { settle = { resolve, reject } })
    this.#managerMessages.add(message)
    const sending = this.send(message)
    const target = this.#live.get(id)
    if (target === undefined || settle === undefined) { await sending; throw new Error('Manager session is not open.') }
    target.compaction = settle
    try { await sending } catch (error) { target.compaction = undefined; throw error }
    return ended
  }

  updateManager(id: string, prompt: string): void {
    const previous = this.#deps.notes.all()[id]?.managerPrompt
    if (previous === undefined) throw new Error('That is not the manager session.')
    if (previous !== prompt) this.handOver(id)
    this.#note(id, { managerPrompt: prompt })
  }

  async startManaged(message: SessionMessage, owner: string, operation: string, parent = owner, authorized: () => boolean = () => true, ownership?: Pick<SessionNote, 'managerThread' | 'managerRequestSource' | 'labels'>): Promise<string> {
    const found = Object.entries(this.#deps.notes.all()).find(([, note]) => note.managerOwner === owner && note.managerOperation === operation)
    if (found !== undefined) return found[0]
    if (message.employeeId !== undefined) this.#deps.validateEmployee?.(message.employeeId)
    const provider = message.provider ?? 'claude'
    assertProviderAvailable(provider)
    const backend = this.#provider(provider)
    const id = await prepareProvider(provider, () => backend.create({ root: message.root, mode: message.mode, ...(message.model === undefined ? {} : { model: message.model }) }))
    if (!authorized()) {
      await backend.delete(message.root, id).catch(() => false)
      throw new Error('The originating request changed. No worker message was sent.')
    }
    // Follow-ups can arrive while the first message is still waiting for a slot.
    const live = this.#fresh(id, message.root, firstLine(message.text, 80), message.mode)
    live.chosen = message.model
    live.reasoning = message.reasoning
    this.#note(id, { ...ownership, ...modelSelection(message.model, message.reasoning), here: true, linked: [{ kind: 'from', to: parent }], managerOwner: owner, managerOperation: operation, ...(message.tags === undefined || message.tags.length === 0 ? {} : { tags: [...message.tags] }), ...(message.employeeId === undefined ? {} : { employeeId: message.employeeId, employeeRoot: message.root }), unborn: message.root, title: firstLine(message.text, 80) })
    return this.send({ ...message, session: id })
  }

  #provider(family: SessionProvider, _transport: ClaudeTransport = 'stream'): LlmProvider {
    if (family === 'codex') return this.#providers.codex
    if (family === 'claude') return this.#providers.stream
    const provider = this.#providers.plugins.get(family)
    if (provider === undefined) throw new Error(`Provider ${family} is not installed.`)
    return provider
  }

  /** The assistant behind a provider ID, for what is asked of it outside a conversation, such as signing in. */
  providerFor(family: SessionProvider): LlmProvider { return this.#provider(family) }

  addProvider(provider: LlmProvider): void {
    if (this.#providers.plugins.has(provider.id)) throw new Error(`${provider.name} is already installed.`)
    this.#providers.plugins.set(provider.id, provider)
    this.#changed()
  }

  replaceProvider(provider: LlmProvider): void {
    const previous = this.#providers.plugins.get(provider.id)
    if (previous === undefined) throw new Error(`${provider.name} is not installed.`)
    if (previous === provider) return
    this.#providers.plugins.set(provider.id, provider)
    this.#retiredProviders.add(previous)
    for (const live of this.#live.values()) {
      if (providerOf(live.id) !== provider.family) continue
      if (live.driver !== undefined || live.remote !== undefined || live.state === 'working' || live.state === 'asks' || live.injecting !== undefined) live.pendingBackend = provider
      else live.backend = provider
    }
    this.#disposeRetiredProviders()
    this.#changed()
  }

  #disposeRetiredProviders(): void {
    for (const provider of this.#retiredProviders) {
      if ([...this.#live.values()].some((live) => live.backend === provider || live.pendingBackend === provider)) continue
      this.#retiredProviders.delete(provider)
      provider.dispose()
    }
  }

  async #applyPendingProvider(live: Live): Promise<void> {
    const next = live.pendingBackend
    if (next === undefined || live.state === 'working' || live.state === 'asks' || live.remote !== undefined || live.injecting !== undefined) return
    const driver = live.driver
    live.pendingBackend = undefined
    live.backend = next
    live.injectionEchoes = []
    if (driver !== undefined) {
      live.driver = undefined
      live.tasks = ended(live.tasks)
      await driver.end()
    }
    this.#disposeRetiredProviders()
  }

  setInstructions(provider: SessionProvider, enabled: boolean, browserNames: Readonly<Record<string, string>>): Promise<void> {
    return this.#provider(provider).setInstructions(enabled, browserNames)
  }

  async setAllInstructions(settings: Pick<Settings, 'guideClaude' | 'guideCodex' | 'guidePlugins' | 'browserNames' | 'providerPlugins'>): Promise<void> {
    await this.#providers.stream.setInstructions(settings.guideClaude, settings.browserNames)
    await this.#providers.codex.setInstructions(settings.guideCodex, settings.browserNames)
    for (const info of settings.providerPlugins) {
      const provider = this.#providers.plugins.get(info.id)
      if (provider === undefined) continue
      const target = instructionsFor(info)
      const enabled = target === 'claude' ? settings.guideClaude
        : target === 'codex' ? settings.guideCodex
          : settings.guidePlugins[info.id] ?? true
      await provider.setInstructions(enabled, settings.browserNames, browserBridge())
    }
  }

  #for(live: Live): LlmProvider {
    return live.backend
  }

  /** The last completed checklist item moves the card to Done. A mark made by hand is left as it is. */
  #goalEnded(id: string, ended: 'met' | 'blocked', condition: string): void {
    if (ended === 'met') {
      const checklist = this.#deps.notes.all()[id]?.checklist
        ?? (condition !== '' && !this.isManager(id) && this.#live.get(id)?.question !== true ? goalChecklist(condition) : undefined)
      const ticked = checklist === undefined ? undefined : checklistMet(checklist, condition)
      const goalSafeguard = this.#deps.notes.all()[id]?.goalSafeguard
      this.#note(id, {
        goalMet: condition,
        ...(ticked === undefined ? {} : { checklist: ticked }),
        ...(goalSafeguard === undefined || goalSafeguard.pause !== undefined ? {} : {
          goalSafeguard: ticked === undefined || checklistDone(ticked) ? undefined : { elapsed: goalSafeguard.elapsed },
        }),
      })
      const waiting = ticked === undefined ? undefined : currentItem(ticked)
      if (waiting?.state === 'approval') this.#askApproval(id, waiting.title)
      if (ticked !== undefined && checklistDone(ticked)) this.#goalsMet(id)
      if (checklist !== undefined) (this.#deps.later ?? after)(() => this.#advance(id), pause())
    } else if (this.#deps.notes.all()[id]?.status === undefined) this.#note(id, { status: 'blocked' })
  }

  /** A typed goal edits a plain single item. Structured checklists are edited in the task's checklist panel. */
  #goalChecklistChange(live: Live, condition: string | undefined, clear: boolean): SessionNote {
    if (condition === undefined || live.question || this.isManager(live.id)) return {}
    const checklist = this.#deps.notes.all()[live.id]?.checklist
    const item = checklist?.items[0]
    if (condition === '') {
      return clear && checklist?.items.length === 1 && item?.id === 'goal' ? { checklist: undefined, goalMet: undefined } : {}
    }
    if (checklist !== undefined && nextCondition(checklist) === condition) return {}
    if (checklist !== undefined && (checklist.items.length !== 1 || item?.check !== 'none' || item.description?.trim() || item.final)) {
      throw new Error('Edit the goal in the task’s checklist.')
    }
    return { checklist: goalChecklist(condition), goalMet: undefined }
  }

  /** Every item of a task's checklist passed: it is finished, so it goes to Done, unless a mark already says where it stands. */
  #goalsMet(id: string, attribution?: StatusAttribution): void {
    // A task with open subtasks stays where it is until they are closed and it is closed by hand.
    if (this.#deps.notes.all()[id]?.status === undefined && this.#openSubtasks(id).length === 0) this.mark(id, 'done', attribution)
  }

  /** A person's item is reached: like a question, it waits on them, so they are told wherever they are. */
  #askApproval(id: string, item: string): void {
    const root = this.#live.get(id)?.root ?? this.#rows.get(id)?.root ?? this.#deps.notes.all()[id]?.unborn ?? ''
    const note = this.#deps.notes.all()[id]
    this.#deps.notify({ session: id, title: `Waiting for your approval - ${basename(root)}`, subtitle: note?.title ?? this.#rows.get(id)?.title ?? '', body: item, asks: true })
  }

  /** A checklist moves on by itself: once a conversation rests, the next item not passed becomes its goal. */
  #advance(id: string, again = false): void {
    const note = this.#deps.notes.all()[id]
    const checklist = note?.checklist
    if (note?.goalSafeguard?.pause !== undefined || checklist === undefined || checklistStopped(note?.status) || note?.prepared !== undefined || this.#settling.has(id) || this.#settingChecklistGoal.has(id)) return
    const live = this.#live.get(id)
    if (live !== undefined && (live.state === 'working' || live.state === 'asks' || live.queued.length > 0)) {
      live.checklistPending = true
      return
    }
    if (live !== undefined) live.checklistPending = false
    const now = currentItem(checklist)
    if (now?.check === 'person') {
      if (now.state === undefined && (again || note?.personItem !== now.id)) void this.#sendPerson(id, now).catch(() => undefined)
      return
    }
    const next = nextCondition(checklist)
    // Back from Done or Archived (`again`), the goal left set is sent once more, so the work starts again.
    if (next === undefined || !again && (live?.goal ?? note?.goal)?.condition === next && note?.goalMet !== next) return
    this.#settingChecklistGoal.add(id)
    void this.#sendGoal(id, next).catch(() => undefined).finally(() => {
      this.#settingChecklistGoal.delete(id)
      const latest = this.#deps.notes.all()[id]?.checklist
      if (this.#live.has(id) && latest !== undefined && nextCondition(latest) !== next) this.#advance(id)
    })
  }

  #handoffLost(live: Live): boolean {
    const note = this.#deps.notes.all()[live.id]
    return note?.checklist !== undefined && (note.goalMet !== undefined || (live.goal ?? note.goal) === undefined) && nextCondition(note.checklist) !== undefined
  }

  /** A person's item is worked as an ordinary turn, not a goal: whether it holds is theirs to say, which no goal check can wait for. */
  async #sendPerson(id: string, item: ChecklistItem): Promise<void> {
    const live = this.#live.get(id)
    const note = this.#deps.notes.all()[id]
    const root = live?.root ?? this.#rows.get(id)?.root ?? note?.unborn
    if (root === undefined) return
    const selection = live === undefined ? modelSelection(note?.model, note?.reasoning) : modelSelection(live.chosen, live.reasoning)
    const base = { session: id, root, mode: live?.mode ?? note?.mode ?? 'auto', ...selection } as const
    if ((live?.goal ?? note?.goal) !== undefined) await this.send({ ...base, text: '/goal clear' })
    this.#note(id, { personItem: item.id })
    const message: SessionMessage = { ...base, text: personTurn(item) }
    this.#personSends.add(message)
    await this.send(message)
  }

  /** A turn that ended by itself after the assistant was sent to the person's item: the item passes with no approval, and the checklist moves on. */
  #personTurnEnded(id: string): void {
    const note = this.#deps.notes.all()[id]
    const checklist = note?.checklist
    const now = checklist === undefined ? undefined : currentItem(checklist)
    if (checklist === undefined || now === undefined || now.check !== 'person' || now.state !== undefined || note?.personItem !== now.id) return
    const passed: TaskChecklist = { ...checklist, items: checklist.items.map((one) => (one.id === now.id ? { ...one, state: 'passed' as const } : one)) }
    this.#note(id, { personItem: undefined, checklist: passed })
    if (checklistDone(passed)) this.#goalsMet(id)
    const live = this.#live.get(id)
    if (live !== undefined) live.checklistPending = true
    this.#changed()
  }

  async #sendGoal(id: string, condition: string): Promise<void> {
    const live = this.#live.get(id)
    const note = this.#deps.notes.all()[id]
    const root = live?.root ?? this.#rows.get(id)?.root ?? note?.unborn
    if (root === undefined) return
    const selection = live === undefined ? modelSelection(note?.model, note?.reasoning) : modelSelection(live.chosen, live.reasoning)
    const base = { session: id, root, mode: live?.mode ?? note?.mode ?? 'auto', ...selection } as const
    await this.send(isCodexProvider(providerOf(id)) ? { ...base, text: '', goal: condition } : { ...base, text: `/goal ${condition}` })
  }

  /** The person's edit of a task's checklist: kept as is, and the goal moves to its current item once the conversation rests. While `typing`, the goal waits for the person to finish. */
  setChecklist(id: string, checklist: TaskChecklist, edit: ChecklistEdit = false, attribution?: StatusAttribution): void {
    this.#ordinary(id)
    const kept = taskChecklist(checklist)
    const note = this.#deps.notes.all()[id]
    const before = note?.checklist
    const condition = note?.prepared === undefined ? undefined : nextCondition(kept)
    const goal = condition === undefined ? undefined : { condition, checks: 0 }
    const previous = before === undefined ? undefined : currentItem(before)
    const current = currentItem(kept)
    const safeguard = note?.goalSafeguard
    const changedItem = before !== undefined && (current?.id !== previous?.id || nextCondition(kept) !== nextCondition(before))
    this.#note(id, {
      checklist: kept.items.length === 0 ? undefined : kept,
      ...(note?.prepared === undefined ? {} : { goal }),
      ...(safeguard === undefined || !changedItem || safeguard.browserSignIn ? {} : { goalSafeguard: {
        elapsed: safeguard.elapsed,
        ...(safeguard.resumeNative ? { resumeNative: true as const } : {}),
        ...(safeguard.pause === undefined ? {} : { pause: 'The checklist changed while paused. Resume to verify the revised result.' }),
      } }),
    })
    if (kept.items.length > 0 && checklistDone(kept) && (before === undefined || !checklistDone(before))) this.#goalsMet(id, attribution)
    if (before !== undefined && currentItem(before)?.state === 'approval' && (kept.items.length === 0 || currentItem(kept)?.state !== 'approval')) this.#deps.notify({ session: id, title: '', subtitle: '', body: '', asks: false })
    this.#changed()
    // The checklist saves as it is edited, so the goal follows only once the edits stop.
    this.#settling.get(id)?.()
    if (edit === 'start') {
      this.#settling.delete(id)
      this.#advance(id)
      return
    }
    this.#settling.set(id, (this.#deps.later ?? after)(() => { this.#settling.delete(id); this.#advance(id) }, edit ? CHECKLIST_TYPING : CHECKLIST_SETTLE))
  }

  /** A message to a task whose person's item waits for approval, or is still being worked, says it is not approved yet: the message is the next round of work on it, and when that turn ends the item waits for Approve again. */
  #onPersonItem(id: string): boolean {
    const checklist = this.#deps.notes.all()[id]?.checklist
    return checklist !== undefined && currentItem(checklist)?.check === 'person'
  }

  #sendBack(id: string): void {
    const checklist = this.#deps.notes.all()[id]?.checklist
    const now = checklist === undefined ? undefined : currentItem(checklist)
    if (checklist === undefined || now === undefined || now.check !== 'person') return
    const back: TaskChecklist = { ...checklist, items: checklist.items.map((one) => (one.id === now.id ? (({ state: _state, ...rest }) => rest)(one) : one)) }
    this.#note(id, { checklist: back, goalMet: undefined, personItem: now.id })
    if (now.state === 'approval') this.#deps.notify({ session: id, title: '', subtitle: '', body: '', asks: false })
    this.#changed()
  }

  /** The person approves the item their checklist waits on; false when it no longer waits on that item. */
  approveItem(id: string, item: string): boolean {
    const checklist = this.#deps.notes.all()[id]?.checklist
    if (checklist === undefined || awaitingApproval(checklist)?.id !== item) return false
    this.setChecklist(id, { ...checklist, items: checklist.items.map((one) => (one.id === item ? { ...one, state: 'passed' as const } : one)) })
    return true
  }

  /** A new task with a checklist: its first item is the goal; the rest follow one at a time. */
  async #startChecklist(message: SessionMessage, go: boolean, guardSource?: string, queued?: Queued['id'], delegateFrom?: Live['id'], guardAttempt?: GuardAttempt, delivery?: DeliveryAttempt): Promise<string> {
    const { checklist: given, ...rest } = message
    const checklist = taskChecklist(given ?? { items: [] })
    const first = currentItem(checklist)
    if (first?.check === 'person') {
      const sent = await this.send({ ...rest, text: [rest.text, personTurn(first)].filter((one) => one !== '').join('\n\n') }, go, guardSource, queued, delegateFrom, guardAttempt, delivery)
      this.#note(sent, { checklist, personItem: first.id })
      this.#changed()
      return sent
    }
    const goal = nextCondition(checklist)
    if (goal === undefined) {
      const waiting = await this.send(rest, go, guardSource, queued, delegateFrom, guardAttempt, delivery)
      if (checklist.items.length > 0) this.#note(waiting, { checklist })
      this.#changed()
      return waiting
    }
    const codex = rest.provider !== undefined && isCodexProvider(rest.provider)
    const sent = await this.send({ ...rest, ...(codex ? { goal } : {}) }, go, guardSource, queued, delegateFrom, guardAttempt, delivery)
    this.#note(sent, { checklist })
    if (!codex) {
      if (isCodexProvider(providerOf(sent))) await this.#sendGoal(sent, goal)
      else await this.send({ session: sent, root: rest.root, mode: rest.mode, text: `/goal ${goal}`, ...modelSelection(rest.model, rest.reasoning) })
    }
    this.#changed()
    return sent
  }

  #note(id: string, change: SessionNote, attribution?: StatusAttribution): void {
    if (this.#live.get(id)?.question === true && change.skillTurn === undefined && change.managerPrompt === undefined && this.#deps.notes.all()[id]?.managerPrompt === undefined) return
    this.#deps.notes.set(id, { ...this.#deps.notes.all()[id], ...change }, attribution)
  }

  #queue(live: Live, queued: Queued[]): void {
    live.guardGeneration += 1
    live.queued = queued
    for (const cancel of live.guardCancels) cancel()
    for (const held of this.#live.values()) {
      const operation = held.heldOperation
      if (operation === undefined || (operation.kind !== 'message' && operation.kind !== 'inject' && operation.kind !== 'delegate') || operation.queued === undefined) continue
      const source = operation.kind === 'message' ? operation.delegateFrom ?? held.id : held.id
      if (source !== live.id) continue
      const current = queued.find((one) => one.id === operation.queued)
      if (current === undefined) {
        if (operation.kind === 'message' && operation.message.again !== undefined) {
          held.items.delete(operation.message.again)
          held.kept = held.kept.filter((one) => one.item.id !== operation.message.again)
          this.#tellItems({ id: held.id, items: [], gone: [operation.message.again] })
        }
        this.#clearGuard(held)
      } else if (operation.kind === 'message' && operation.message.text !== current.message.text) {
        const updated: typeof operation = { ...operation, message: { ...operation.message, text: current.message.text } }
        held.heldOperation = updated
        const mine = operation.message.again === undefined ? undefined : held.items.get(operation.message.again)
        if (mine?.kind === 'mine' && mine.unsent === true) {
          const item = { ...mine, text: current.message.text }
          held.items.set(item.id, item)
          held.kept = held.kept.map((one) => one.item.id === item.id ? { ...one, item } : one)
          this.#tellItems({ id: held.id, items: [item] })
        }
        this.#note(held.id, { heldOperation: updated, guardItems: [...held.items.values()].filter((one) => one.id === 'vpn-ip-error' || (one.kind === 'mine' && one.unsent === true)) })
      }
    }
    if (live.question) return
    const { queued: _was, ...note } = this.#deps.notes.all()[live.id] ?? {}
    this.#deps.notes.set(live.id, queued.length === 0 ? note : { ...note, queued })
  }

  #keptHistory(id: string): boolean {
    if (providerOf(id) !== 'plugin:claude-tmux') return true
    const note = this.#deps.notes.all()[id]
    const live = this.#live.get(id)
    return note?.here === true || note?.shown === true || (live !== undefined && (live.question || live.messages > 0 || live.queued.length > 0))
  }

  // --- what the window asks ---------------------------------------------------

  async taskUsage(provider: SessionProvider, roots: readonly string[], query: TaskUsageQuery): Promise<TaskUsagePage | null> {
    const backend = this.#provider(provider)
    if (typeof backend.taskUsage !== 'function') return null
    validateTaskUsage(query)
    const include = provider === 'claude' ? (id: string) => !this.#keptHistory(`plugin:claude-tmux:${id}`)
      : provider === 'plugin:claude-tmux' ? (id: string) => this.#keptHistory(id) : undefined
    return backend.taskUsage(roots.filter((root) => !isRemote(root)), query, include)
  }

  async account(provider: SessionProvider = 'claude'): Promise<ClaudeAccount> {

    const backend = this.#provider(provider)
    const [account] = await Promise.all([backend.account(), provider === 'claude' ? Promise.resolve() : this.measure(provider)])
    const program = provider === 'claude' ? await this.#look() : account.program ?? await backend.program()
    const measured = this.#measurements.usage(provider)
    const usage = account.usage !== undefined && (measured.measuredAt ?? 0) <= (account.usage.measuredAt ?? Infinity) ? account.usage : measured
    const result = { ...account, provider, ...(program === undefined ? {} : { program }), usage }
    if (provider === 'claude') this.#account = result
    return result
  }

  async knownAccount(): Promise<ClaudeAccount> {
    return this.#account ?? this.account()
  }

  /**
   * Which Claude Code answers, looked at again at most once a minute: when the
   * plan is measured, and when the model menu is opened. Nothing else says it
   * was updated, and GeckIt may have been open for weeks.
   */
  async #look(): Promise<ClaudeProgram | undefined> {
    if (this.#looking === undefined && this.#now() - this.#looked >= LOOKED_FOR) {
      this.#looked = this.#now()
      this.#looking = this.#providers.stream.program()
        .then((program) => {
          if (program !== undefined) this.#took(program)
        })
        .catch(() => undefined)
        .finally(() => {
          this.#looking = undefined
        })
    }
    await this.#looking
    return this.#program
  }

  /**
   * Another version has other models and measures windows its own way: what
   * was asked of the one before is forgotten, asked again, and every window
   * is told which one answers now.
   */
  #took(program: ClaudeProgram): void {
    const before = this.#program?.version
    this.#program = program
    if (before === undefined || before === program.version) return
    this.#models = undefined
    this.#measurements.invalidate('claude')
    this.#changed()
    void this.measure().catch(() => undefined)
    void this.account().then((account) => this.#deps.account(account)).catch(() => undefined)
  }

  /**
   * The models the tool says it has, or nothing where it did not say.
   *
   * Asked when the menu under the composer is opened, which is a press, and
   * not when a window is: asking Claude Code means starting it. Every opening
   * asks here, and is answered from what was kept until another version of
   * Claude Code answers.
   */
  async models(root?: string, provider: SessionProvider = 'claude'): Promise<ClaudeModel[] | undefined> {

    if (provider !== 'claude') {
      const models = await this.#provider(provider).models(root)
      this.#measurements.models(provider, models)
      this.#changed()
      return models
    }
    // A host's own claude may name other models than this computer's, and is not kept the same way: it is asked fresh each time, and nothing is said where it cannot be asked cheaply.
    if (root !== undefined && isRemote(root)) return this.#providers.stream.models(root)
    await this.#look()

    if (this.#models === undefined) {
      this.#models = this.#providers.stream.models()
      // Not having said is not kept: the next opening of the menu asks again.
      void this.#models.then((said) => {
        if (said === undefined) this.#models = undefined
      })
    }
    const models = await this.#models
    this.#measurements.models(provider, models)
    this.#changed()
    return models
  }

  /** Every conversation about these projects, read again from where the tool keeps them. */
  async list(roots: readonly string[]): Promise<ChatSession[]> {
    return (await this.allForManager(roots)).filter((one) => !this.isManager(one.id))
  }

  #restoreBoard(roots: readonly string[]): void {
    const enabled = this.#deps.enabled?.()
    for (const [id, note] of Object.entries(this.#deps.notes.all())) {
      const row = note.boardRow
      if (row === undefined || note.hidden || note.deleted || this.#rows.has(id) || !roots.includes(row.project ?? row.root)) continue
      const family = providerOf(id)
      if (enabled !== undefined && !enabled.includes(family)) continue
      if (family !== 'claude' && family !== 'codex' && !this.#providers.plugins.has(family)) continue
      const restored = { ...row, id, stands: '' }
      this.#rows.set(id, restored)
      // Cached cards omit tasks. Keep Manager's last observation until discovery finishes.
      if (this.#providers.plugins.get(family)?.listBackgroundTasks !== undefined) this.#backgroundPending.set(id, restored)
    }
  }

  #saveBoard(roots: readonly string[], listed: readonly ChatSession[]): void {
    const notes = this.#deps.notes.all()
    const enabled = this.#deps.enabled?.()
    const next = { ...notes }
    let changed = false
    for (const [id, note] of Object.entries(notes)) {
      const row = note.boardRow
      if (row === undefined || !roots.includes(row.project ?? row.root) || this.#rows.has(id) || this.#live.has(id)) continue
      const family = providerOf(id)
      if (family !== 'claude' && family !== 'codex' && !this.#providers.plugins.has(family)) continue
      if (enabled !== undefined && !enabled.includes(family)) continue
      const { boardRow: _removed, ...rest } = note
      next[id] = rest
      changed = true
    }
    for (const { id } of listed) {
      const row = this.#rows.get(id)
      if (row === undefined || notes[id]?.deleted || this.isManager(id)) continue
      const { root, project, title, at, driven } = row
      const old = notes[id]?.boardRow
      if (old?.at === at && old.root === root && old.project === project && old.title === title && old.driven === driven) continue
      next[id] = { ...notes[id], boardRow: { root, title, at, driven, ...(project === undefined ? {} : { project }) } }
      changed = true
    }
    if (changed) this.#deps.notes.replace(next)
  }

  /** The list as already held once every project in it was read, so a client connecting is not kept waiting on disk; it is read again behind the answer at most every 30 s, and changes reach clients as chat:sessions. */
  async kept(roots: readonly string[]): Promise<ChatSession[]> {
    // The board's Retry uses the same read as opening it. Bypass the freshness window on failure.
    if (this.listStatus().some((status) => status.state === 'failed' && status.roots.some((root) => roots.includes(root)))) return this.list(roots)
    return (await this.keptForManager(roots)).filter((one) => !this.isManager(one.id))
  }

  /** As kept, with the Manager's own conversations. */
  async keptForManager(roots: readonly string[]): Promise<ChatSession[]> {
    const read = roots.map((root) => this.#readAt.get(root))
    if (read.some((at) => at === undefined)) {
      this.#restoreBoard(roots)
      const saved = this.#listed(roots)
      if (!saved.some((session) => this.#deps.notes.all()[session.id]?.boardRow !== undefined)) return this.allForManager(roots)
      if (!this.#lists.has(JSON.stringify([...roots].sort()))) void this.refresh(roots).catch(() => undefined)
      return saved
    }
    if (Date.now() - Math.min(...read as number[]) > KEPT_LIST_FOR) setTimeout(() => { void this.refresh(roots).catch(() => undefined) }, 0)
    return this.#listed(roots)
  }

  listStatus(): readonly SessionListStatus[] { return [...this.#listStatus.values()] }

  #readList(provider: LlmProvider, roots: readonly string[]): Promise<Awaited<ReturnType<LlmProvider['list']>> | undefined> {
    const key = JSON.stringify([provider.family, [...roots].sort()])
    const held = this.#providerLists.get(key)
    if (held !== undefined) return held
    const reading = this.#loadProvider(key, provider, roots).finally(() => this.#providerLists.delete(key))
    this.#providerLists.set(key, reading)
    return reading
  }

  #clearListFailures(provider: LlmProvider, roots: readonly string[], retrying?: string): void {
    for (const [id, status] of this.#listStatus) {
      if (status.provider !== provider.family || status.state !== 'failed') continue
      const remaining = status.roots.filter((root) => !roots.includes(root))
      if (remaining.length === 0) {
        this.#listStatus.delete(id)
        clearTimeout(this.#listRetries.get(id)?.timer)
        if (retrying !== id) this.#listRetries.delete(id)
      }
      else if (remaining.length !== status.roots.length) this.#listStatus.set(id, { ...status, roots: remaining })
    }
  }

  #retryList(key: string, provider: LlmProvider, roots: readonly string[], problem: string, minimum = 0): void {
    this.#listStatus.set(key, { provider: provider.family, roots, state: 'failed', problem })
    if (this.#disposed) return
    const previous = this.#listRetries.get(key)
    clearTimeout(previous?.timer)
    const delay = Math.max(minimum, Math.min((previous?.delay ?? 2500) * 2, 300_000))
    const timer = setTimeout(() => {
      const status = this.#listStatus.get(key)
      if (this.#disposed || status?.state !== 'failed') return
      void this.#readForManager(status.roots, provider.family).then(() => {
        if (!this.#disposed) this.#changed()
      }).catch(() => undefined)
    }, delay)
    timer.unref()
    this.#listRetries.set(key, { timer, delay })
  }

  async #loadProvider(key: string, provider: LlmProvider, roots: readonly string[]): Promise<Awaited<ReturnType<LlmProvider['list']>> | undefined> {
    this.#clearListFailures(provider, roots, key)
    this.#listStatus.set(key, { provider: provider.family, roots, state: 'loading' })
    this.#deps.listStatus?.(this.listStatus())
    try {
      let partial = false
      const include = provider.family === 'plugin:claude-tmux' && provider.listBackgroundTasks !== undefined ? (id: string) => this.#keptHistory(id) : undefined
      const result = await provider.list(roots, include, () => { partial = true })
      if (result.some((row) => providerOf(row.id) !== provider.family)) throw new Error('Unexpected provider in conversation list.')
      const seen = new Set(result.map((row) => row.id))
      const populated = new Set(result.map((row) => row.project ?? row.root))
      const missing = [...this.#rows.values()].filter((row) => providerOf(row.id) === provider.family && roots.includes(row.project ?? row.root) && !seen.has(row.id))
      const verify = new Set<string>()
      for (const root of roots) {
        const scope = JSON.stringify([provider.family, root])
        const since = this.#emptySince.get(scope)
        if (partial || populated.has(root) || !missing.some((row) => (row.project ?? row.root) === root) || (since !== undefined && Date.now() - since >= KEPT_LIST_FOR)) {
          this.#emptySince.delete(scope)
        } else {
          this.#emptySince.set(scope, since ?? Date.now())
          verify.add(root)
        }
      }
      if (partial || verify.size > 0) {
        this.#retryList(key, provider, roots, partial ? 'Incomplete conversation list.' : 'Checking an empty conversation list.', partial ? 0 : KEPT_LIST_FOR)
        return result.concat(missing.filter((row) => partial || verify.has(row.project ?? row.root)))
      }
      this.#clearListFailures(provider, roots)
      this.#listStatus.delete(key)
      clearTimeout(this.#listRetries.get(key)?.timer)
      this.#listRetries.delete(key)
      return result
    } catch (error) {
      this.#retryList(key, provider, roots, error instanceof Error ? error.message : String(error))
      return undefined
    } finally {
      this.#deps.listStatus?.(this.listStatus())
    }
  }

  allForManager(roots: readonly string[]): Promise<ChatSession[]> {
    const key = JSON.stringify([...roots].sort())
    const held = this.#lists.get(key)
    if (held !== undefined) return held
    if (roots.some((root) => !this.#readAt.has(root))) this.#restoreBoard(roots)
    const started = Date.now()
    const reading = this.#readForManager(roots).then((found) => { for (const root of roots) this.#readAt.set(root, started); return found }).finally(() => this.#lists.delete(key))
    this.#lists.set(key, reading)
    return reading
  }

  async #repairCodexList(roots: readonly string[], codex: NonNullable<SessionsDeps['codex']>, indexed: readonly ProviderRow[]): Promise<void> {
    await nextTurn()
    if (this.#disposed || !(this.#deps.enabled?.().includes('codex') ?? true)) return
    const repaired = await codex.repairList?.(roots.filter((root) => !isRemote(root)), indexed)
    if (repaired !== true || this.#disposed || !(this.#deps.enabled?.().includes('codex') ?? true)) return
    await this.#lists.get(JSON.stringify([...roots].sort()))
    if (!this.#disposed) await this.refresh(roots)
  }

  /** Whether its assistant keeps working toward an unmet goal after a turn ends (Codex's thread goals), rather than only inside a turn (Claude Code's /goal). */
  goalsCarryOn(id: string): boolean {
    try { return this.#provider(providerOf(id)).nativeGoals } catch { return false }
  }

  backgroundTasksPending(id: string): boolean {
    const row = this.#backgroundPending.get(id)
    return row !== undefined && this.#rows.get(id) === row
  }

  async checkedBackgroundTasks(id: string): Promise<ChatSession['tasks']> {
    const row = this.#backgroundPending.get(id)
    const provider = this.#providers.plugins.get(providerOf(id))
    if (row !== undefined && provider !== undefined && this.backgroundTasksPending(id)) await this.#loadBackgroundTasks(provider, [row])
    if (this.backgroundTasksPending(id)) throw new Error('Background task status is still being checked. Try again shortly.')
    const worker = this.#listed().find((one) => one.id === id)
    if (worker === undefined) throw new Error('The conversation is no longer available.')
    return worker.tasks
  }

  async #loadBackgroundTasks(provider: LlmProvider, rows: readonly ProviderRow[]): Promise<void> {
    const read = provider.listBackgroundTasks?.bind(provider)
    if (read === undefined || rows.length === 0) return
    await nextTurn()
    const priority = ({ id }: ProviderRow): number => Number(this.#watching === id || this.#live.get(id)?.driver !== undefined)
    const ordered = [...rows].sort((first, second) => priority(second) - priority(first) || second.at - first.at)
    const current = (row: ProviderRow): boolean => this.#backgroundPending.get(row.id) === row && this.#rows.get(row.id) === row && this.#keptHistory(row.id)
    for (let start = 0; start < ordered.length; start += BACKGROUND_LIST_BATCH) {
      if (this.#disposed || this.#providers.plugins.get(provider.family) !== provider) return
      const batch = ordered.slice(start, start + BACKGROUND_LIST_BATCH).filter(current)
      if (batch.length === 0) continue
      const tasks = await read(batch).catch(() => [])
      if (this.#disposed || this.#providers.plugins.get(provider.family) !== provider) return
      const byId = new Map(tasks.map((row) => [row.id, row.tasks]))
      let changed = false
      for (const row of batch) {
        const discovered = byId.get(row.id)
        if (!current(row) || discovered === undefined) continue
        this.#backgroundPending.delete(row.id)
        if (!isDeepStrictEqual(discovered, row.tasks ?? [])) {
          this.#rows.set(row.id, { ...row, tasks: discovered })
          changed = true
        } else if (this.#deps.notes.all()[row.id]?.managerOwner !== undefined) changed = true
      }
      if (changed) this.#changed()
    }
  }

  #enabled(provider: LlmProvider, roots: readonly string[]): boolean {
    const on = this.#deps.enabled?.().includes(provider.family) ?? true
    if (!on) this.#clearListFailures(provider, roots)
    return on
  }

  async #readForManager(roots: readonly string[], only?: SessionProvider): Promise<ChatSession[]> {
    // Every provider and project is read at once, then applied in the order below, which decides which row wins.
    const streamRoots = (only === undefined || only === 'claude') && this.#enabled(this.#providers.stream, roots) ? roots : []
    const streamReads = streamRoots.map((root) => this.#readList(this.#providers.stream, [root]))
    const codexRead = (only === undefined || only === 'codex') && this.#enabled(this.#providers.codex, roots) ? this.#readList(this.#providers.codex, roots) : undefined
    const pluginReads = [...this.#providers.plugins.values()].filter((provider) => (only === undefined || only === provider.family) && this.#enabled(provider, roots)).map((provider) => [provider, this.#readList(provider, roots)] as const)
    for (const [index, root] of streamRoots.entries()) {
      const found = await streamReads[index]
      if (found === undefined) continue
      for (const [id, row] of this.#rows) if (providerOf(id) === 'claude' && (row.project ?? row.root) === root) this.#rows.delete(id)
      for (const row of found) {
        // A folder below two projects is the nearer one's.
        const held = this.#rows.get(row.id)
        if (row.project !== undefined && held !== undefined && (held.project ?? held.root).length > root.length) continue
        this.#rows.set(row.id, row)
      }
    }
    const codexRows = await codexRead
    if (codexRows !== undefined) for (const [id, row] of this.#rows) if (providerOf(id) === 'codex' && roots.includes(row.project ?? row.root)) this.#rows.delete(id)
    const importedIds = new Map((codexRows ?? []).flatMap((row) => row.importedFrom === undefined ? [] : [[row.importedFrom, row.id] as const]))
    let imported = false
    const notes = { ...this.#deps.notes.all() }
    for (const row of codexRows ?? []) {
      const note = this.#deps.notes.all()[row.id]
      if (row.importedFrom !== undefined && note?.importedFrom === undefined) {
        const original = this.#deps.notes.all()[row.importedFrom]
        const migrated = importedNote(original ?? {}, note, row.importedFrom, importedIds)
        notes[row.id] = { ...migrated, importedMetadata: 0, here: migrated.here ?? false, shown: migrated.shown ?? false, hidden: migrated.hidden ?? false }
        imported = true
      }
      this.#rows.set(row.id, row)
    }
    if (imported) this.#deps.notes.replace(notes)
    for (const [provider, read] of pluginReads) {
      const found = await read
      if (found === undefined) continue
      const rows = found.filter((row) => providerOf(row.id) === provider.family && this.#keptHistory(row.id)).map((row) => {
        const tasks = provider.listBackgroundTasks === undefined ? undefined : this.#rows.get(row.id)?.tasks
        return row.tasks === undefined && tasks !== undefined ? { ...row, tasks } : row
      })
      for (const [id, row] of this.#rows) if (providerOf(id) === provider.family && roots.includes(row.project ?? row.root)) {
        this.#rows.delete(id)
        this.#backgroundPending.delete(id)
      }
      for (const row of rows) {
        this.#rows.set(row.id, row)
        if (provider.listBackgroundTasks !== undefined) this.#backgroundPending.set(row.id, row)
      }
      void this.#loadBackgroundTasks(provider, rows)
    }
    const goalRows = [...this.#rows.values()].filter((row) => {
      if (only !== undefined && providerOf(row.id) !== only) return false
      const note = this.#deps.notes.all()[row.id]
      return note?.prepared === undefined && this.#provider(providerOf(row.id)).nativeGoals && this.#live.get(row.id)?.driver === undefined && (note?.goal !== undefined || row.id === this.#watching)
    })
    const messages = goalRows.map((row) => this.#live.get(row.id)?.messages)
    const goals = await Promise.all(goalRows.map((row) => this.#provider(providerOf(row.id)).goal(row.root, row.id).catch(() => undefined)))
    for (const [index, row] of goalRows.entries()) {
      const goal = goals[index]
      const note = this.#deps.notes.all()[row.id]
      if (goal === undefined || note === undefined) continue
      const shown = nativeSessionGoal(goal.goal, goal.status)
      const live = this.#live.get(row.id)
      if (live?.messages !== messages[index] || live?.driver !== undefined || (live?.queued.length ?? 0) > 0) continue
      if (goal.status === 'complete' && live !== undefined && live.messages > 0 && live.goal === undefined) continue
      if (live !== undefined) live.goal = shown
      const blocked = stoppedCodexGoal(goal.status) && note.status === undefined && (note.goal?.state !== 'stopped' || note.goal.condition !== shown?.condition)
      this.#note(row.id, { goal: shown, ...(blocked ? { status: 'blocked' as const } : {}), ...(goal.status === 'active' && shown?.condition !== note.goalMet ? { goalMet: undefined } : {}) })
      if (goal.status === 'complete' && note.goal !== undefined && note.prepared === undefined) this.#goalEnded(row.id, 'met', note.goal.condition)
    }
    // A model not seen before is measured, so its rows can say how much context it holds.
    for (const provider of new Set([...this.#rows.values()].filter((row) => row.model !== undefined && !isRemote(row.root) && !this.#measurements.has(providerOf(row.id), row.model)).map((row) => providerOf(row.id)))) void this.measure(provider).catch(() => undefined)
    const codex = this.#deps.codex
    if (codexRows !== undefined && codex?.repairList !== undefined) void this.#repairCodexList(roots, codex, codexRows).catch(() => undefined)
    this.#numbered(this.#listed(roots))
    const listed = this.#listed(roots)
    if (!this.#disposed) this.#saveBoard(roots, listed)
    return listed
  }

  /** Reads a host's projects again once it comes up, and tells the windows: its conversations were not read while it was not connected. */
  async refresh(roots: readonly string[]): Promise<void> {
    await this.list(roots)
    this.#changed()
  }

  #turnCacheAt(live: Live): number | undefined {
    const message = live.last === undefined ? undefined : live.items.get(live.last)
    const sent = message?.kind === 'mine' ? message.at : undefined
    return sent === undefined ? live.contextMeasuredAt : Math.max(sent, live.contextMeasuredAt ?? sent)
  }

  #listed(roots?: readonly string[]): ChatSession[] {
    const ids = new Set([...this.#rows.keys(), ...this.#live.keys()])
    const sessions: ChatSession[] = []
    // The other end of each link, worked out once per list: a Done task no longer waits, so it is left off the Then line.
    const incoming = new Map<string, TaskLink[]>()
    for (const [id, note] of Object.entries(this.#deps.notes.all())) {
      if (note.hidden === true) continue
      for (const one of noteLinks(note)) {
        if (LINK_KINDS[one.kind].waits && (note.status === 'done' || note.status === 'archived')) continue
        const to = this.#current(one.to)
        incoming.set(to, [...(incoming.get(to) ?? []), { kind: one.kind, to: id }])
      }
    }
    for (const id of ids) {
      if (!this.#keptHistory(id)) continue
      const family = providerOf(id)
      if (family !== 'claude' && family !== 'codex' && !this.#providers.plugins.has(family)) continue
      const row = this.#rows.get(id)
      if (family === 'claude') {
        const canonical = `plugin:claude-tmux:${id}`
        const canonicalNote = this.#deps.notes.all()[canonical]
        const managed = this.#live.get(canonical)?.driver !== undefined || canonicalNote?.here === true || canonicalNote?.managerOwner !== undefined
        if (managed && ids.has(canonical) && (this.#rows.get(canonical)?.root ?? this.#live.get(canonical)?.root) === row?.root) continue
      }
      const live = this.#live.get(id)
      const note = this.#deps.notes.all()[id]
      const where = live?.root ?? row?.root
      const project = row?.project
      // A general question is in no project, and every list carries it, so a phone reading the list again keeps its questions.
      if (where === undefined || (roots !== undefined && !roots.includes(project ?? where) && live?.question !== true)) continue
      if (note?.hidden === true) continue
      if ((live === undefined || (providerOf(id) === 'codex' && !live.question)) && row?.driven === true && note?.here !== true && note?.shown !== true) continue
      // Held only because it was looked at, and the tool has nothing under that id any more.
      if (live !== undefined && row === undefined && !live.begun && live.state === 'idle' && live.last === undefined && live.items.size === 0 && live.queued.length === 0 && !live.checkingIp && note?.managerPrompt === undefined && note?.prepared === undefined && note?.shown !== true) {
        continue
      }
      const quiet = live === undefined || live.state === 'idle'
      const lastMessageAt = (live && note?.cut ? this.#turnCacheAt(live) : undefined) ?? note?.lastMessage?.at
      const model = live?.model ?? row?.model
      const used = live?.used ?? row?.used
      const window = live?.window ?? row?.window ?? (model === undefined || isRemote(where) ? undefined : this.#measurements.window(providerOf(id), model))
      const currency = live?.currency ?? row?.currency
      const costKind = live?.costKind ?? row?.costKind
      const cost = live?.spent === undefined && live?.running === undefined ? row?.cost : (live.spent ?? 0) + (live.running ?? 0)
      const chosen = live === undefined ? note?.model : live.chosen
      const reasoning = live === undefined ? note?.reasoning : live.reasoning
      const actualReasoning = live?.actualReasoning ?? row?.actualReasoning
      const runs = [...(live?.commands.keys() ?? [])].map((key) => live?.items.get(key)).find((item) => item?.kind === 'shell')
      const workItems = live?.items.workItems ?? note?.workItems ?? row?.workItems ?? (row?.work === undefined ? [] : [row.work])
      const work = workItems[0]
      const queued = live?.queued ?? note?.queued ?? []
      const asking = this.#asking(id)
      const teamAsking = [...this.#teamRequests.values()].some((pending) => pending.session === id)
      const safeguards = checklistStopped(note?.status) ? undefined : note?.goalSafeguard
      const goalPause = safeguards?.pause === undefined ? undefined : safeguards.browserSignIn && live?.goalSignIn === undefined
        ? `${safeguards.pause} Resume to request a new sign-in link.`
        : safeguards.pause
      const goal = live?.goal ?? note?.goal
      const moved = note?.moves?.at(-1)
      const tasks = mergeTasks([row?.tasks, live?.tasks], this.#deps.now?.() ?? Date.now()).filter((task) => !taskTerminal(task) || (this.#clearedTasks.get(id)?.get(task.id) ?? -Infinity) < (task.observedAt ?? task.ended ?? task.started))
      const helpers = tasks.filter((task) => task.kind !== 'local_bash' && task.kind !== 'monitor')
      const childState = helpers.some((task) => task.status === 'asks') ? 'asks' : helpers.some(running) ? 'working' : undefined
      const foreground = live?.state ?? 'idle'
      const state = foreground === 'idle' && childState !== undefined && goalPause === undefined ? childState : foreground
      const activeHelpers = helpers.filter(running).length
      const childStands = foreground !== 'idle' ? undefined : childState === 'asks' ? 'Helper waiting for input or permission' : childState === 'working' ? `${String(activeHelpers)} ${activeHelpers === 1 ? 'helper' : 'helpers'} working` : helpers.some((task) => task.status === 'unknown') ? 'Helper activity unconfirmed' : undefined
      sessions.push({
        id,
        ...(note?.employeeId === undefined ? {} : { employeeId: note.employeeId }),
        ...(note?.tags === undefined || note.tags.length === 0 || this.isManager(id) ? {} : { tags: note.tags }),
        ...(note?.number === undefined ? {} : { number: note.number }),
        ...((linked) => (linked.length === 0 ? {} : { linked }))([
          ...noteLinks(note).map((one) => ({ ...this.#ref(one.to), kind: one.kind, way: 'out' as const })),
          ...(incoming.get(id) ?? []).map((one) => ({ ...this.#ref(one.to), kind: one.kind, way: 'in' as const })),
        ]),
        ...(this.#waitsForTask(id) ? { waitsForTask: true as const } : {}),
        ...(note?.prepared === undefined ? {} : { prepared: true as const }),
        ...(live?.state !== 'working' || live.retryNotice === undefined ? {} : { retryNotice: live.retryNotice }),
        ...(live?.state === 'working' ? liveSkills(note) : {}),
        ...(note?.delivery === undefined ? {} : { delivery: note.delivery }),
        ...(this.isManager(id) ? { manager: true as const } : {}),
        ...(note?.managerOwner === undefined ? {} : { managerManaged: true as const }),
        ...this.#managerThreadsOf(note),
        ...(note?.labels === undefined || Object.keys(note.labels).length === 0 ? {} : { labels: note.labels }),
        ...(providerOf(id) === 'claude' ? {} : { provider: providerOf(id) }),
        root: where,
        ...(project === undefined ? {} : { project }),
        title: note?.title ?? live?.title ?? row?.title ?? '',
        stands:
          (safeguards?.pause !== undefined ? 'Goal paused'
            : safeguards?.warning !== undefined ? 'Goal may be stuck'
            : asking !== undefined
            ? `Wants to start ${conversations(asking)}`
            : teamAsking
            ? 'Wants to change the team'
            : childStands !== undefined
            ? childStands
            : quiet
            ? runs !== undefined
              ? live?.typing === runs.id
                ? `!${runs.command} waits for you to type`
                : `Running !${runs.command}`
              : note?.cut !== undefined
                ? 'Stopped when GeckIt closed'
                : live?.stands || row?.stands
            : live.stands) ?? '',
        state: asking !== undefined || teamAsking ? 'asks' : state === 'idle' && quiet && note?.unread === true ? 'unread' : state,
        at: Math.max(live?.at ?? 0, row?.at ?? 0),
        here: note?.here === true,
        mode: live?.mode ?? sessionMode(note?.mode),
        ...(providerOf(id) === 'claude' ? { transport: 'stream' } : {}),
        ...(model === undefined ? {} : { model }),
        ...(chosen === undefined ? {} : { chosen }),
        ...(reasoning !== undefined ? { reasoning } : this.#provider(providerOf(id), live?.transport).nativeGoals ? { reasoning: actualReasoning ?? '' } : {}),
        ...(actualReasoning === undefined ? {} : { actualReasoning }),
        ...(note?.answeredAt === undefined ? {} : { answeredAt: note.answeredAt }),
        ...this.#readBy(note),
        ...(note?.seen === undefined ? {} : { seen: note.seen }),
        ...(live?.remote === undefined ? {} : { remote: live.remote }),
        ...(tasks.length === 0 ? {} : { tasks }),
        ...(goal === undefined ? {} : { goal }),
        ...(goalPause === undefined ? {} : { goalPause }),
        ...(safeguards?.warning === undefined ? {} : { goalWarning: safeguards.warning }),
        ...(live?.goalSignIn === undefined ? {} : { goalSignInUntil: live.goalSignIn.expires }),
        ...(note?.goalMet === undefined ? {} : { goalMet: note.goalMet }),
        ...(note?.checklist === undefined ? {} : { checklist: note.checklist }),
        ...(note?.personItem === undefined ? {} : { personItem: note.personItem }),
        ...(moved === undefined ? {} : { since: moved.at }),
        ...(note?.moves === undefined ? {} : { moves: this.#people.moves(note.moves) }),
        ...((by) => (by === undefined ? {} : { by }))(this.#people.named(note?.by)),
        ...((assignee) => (assignee === undefined ? {} : { assignee }))(this.#people.person(note?.assignee)),
        ...(runs === undefined ? {} : { runs: runs.command }),
        ...(runs !== undefined && live?.typing === runs.id ? { typing: true } : {}),
        ...(work === undefined ? {} : { work }),
        ...(workItems.length === 0 ? {} : { workItems }),
        ...(note?.status === undefined ? {} : { status: note.status }),
        ...(queued.length === 0
          ? {}
          : { queued: queued.map(({ id: key, message }) => ({ id: key, text: message.text || (message.goal === undefined ? '' : `/goal ${message.goal}`), images: message.images?.length ?? 0, ...(message.again === undefined ? {} : { again: message.again }), ...(/^!|^\/[a-z][\w-]*(?:\s|$)/i.test(message.text.trim()) || message.goal?.trim() ? { command: true as const } : {}) })) }),
        ...(live?.state === 'working' && live.asks.size === 0 && live.stopping === undefined && live.driver?.inject !== undefined ? { canInject: true as const } : {}),
        ...(live?.driver?.control === undefined ? {} : { canStopTasks: true as const }),
        ...(live?.checkingIp === true ? { checkingIp: true as const } : {}),
        ...(live?.heldOperation === undefined ? {} : { heldSend: true as const }),
        ...(this.#vpnHeldNote(id, note) ? { vpnHeld: true as const } : {}),
        ...(live?.injecting === undefined ? {} : { injecting: live.injecting }),
        ...(live !== undefined && this.#waiting(live) ? { waits: true } : {}),
        ...(live?.driver === undefined ? {} : { held: true as const }),
        ...(live?.question === true ? { question: true } : {}),
        ...(live?.goes === undefined ? {} : { goes: live.goes }),
        ...(live?.stays === true ? { stays: true } : {}),
        ...((parent) => (parent === undefined ? {} : { parent: parent.to }))(noteLinks(note).find((one) => one.kind === 'from')),
        ...(note?.parentFollowed === true ? { parentFollowed: true as const } : {}),
        ...(note?.created === undefined ? {} : { created: note.created }),
        ...(live?.driver && !live.driver.compact ? { idleCompactUnavailable: true as const } : {}),
        ...(live?.idleCompact?.deadline === undefined ? {} : { idleCompactAt: live.idleCompact.deadline }),
        ...(lastMessageAt === undefined ? {} : { lastMessageAt }),
        ...(used === undefined && cost === undefined && window === undefined
          ? {}
          : {
              spend: {
                ...(used === undefined ? {} : { used }),
                ...(window === undefined ? {} : { window }),
                ...(cost === undefined ? {} : { cost }),
                ...(currency === undefined ? {} : { currency }),
                ...(costKind === undefined ? {} : { costKind }),
              },
            }),
      })
    }
    return sessions.sort((one, other) => other.at - one.at)
  }

  #changed(): void {
    for (const live of this.#live.values()) {
      this.#syncGoalClock(live)
      if (live.idleCompact && !this.#eligible(live)) this.#cancelCompact(live)
      const workItems = live.items.workItems
      if (!sameWork(this.#deps.notes.all()[live.id]?.workItems ?? [], workItems)) this.#note(live.id, { workItems })
    }
    this.#release()
    let all = this.#listed()
    if (this.#numbered(all)) all = this.#listed()
    this.#deps.changed(all)
    this.#deps.lineup?.({ working: taken(this.#standing(all)), limit: this.#deps.limit?.() ?? 0 })
    this.#vpnMonitor?.refresh()
  }

  hasActiveTurn(id: string): boolean { return this.#live.get(id)?.state === 'working' }

  #vpnActive(live: Live): boolean {
    return live.driver !== undefined && !live.vpnPaused && (live.state === 'working' || live.state === 'asks' || live.remote !== undefined || live.tasks.some(running))
  }

  #pauseVpn(explanation: string): void {
    const affected = [...this.#live.values()].filter((live) => this.#vpnActive(live) || live.queued.length > 0)
    const working = new Set(affected.filter((live) => this.#vpnActive(live)))
    for (const live of affected) {
      const active = this.#vpnActive(live)
      const first = live.queued[0]
      live.vpnPaused = true
      live.parked = true
      if (active && this.#for(live).nativeGoals && live.goal !== undefined) {
        live.vpnGoalPaused = true
        live.vpnGoalPause = this.#for(live).pauseGoal?.(live.id).catch(() => undefined)
      }
      let operation: HeldOperation | undefined = live.heldOperation
      if (operation?.kind === 'inject') {
        const selected = operation.queued
        const queued = live.queued.find((one) => one.id === selected)
        if (queued !== undefined) operation = { kind: 'message', message: queued.message, go: true, queued: queued.id }
      }
      operation ??= active ? { kind: 'continue' } : first === undefined ? undefined : { kind: 'message', message: first.message, go: true, queued: first.id }
      if (operation !== undefined) this.#blocked(live, operation, vpnIpPausedError(explanation, isRemote(live.root)))
    }
    for (const live of affected) {
      const driver = live.driver
      this.stop(live.id)
      if (driver === undefined) continue
      if (driver.control !== undefined) {
        for (const task of live.tasks.filter(running)) void driver.control({ subtype: 'stop_task', task_id: task.id }).catch(() => undefined)
        if (live.remote !== undefined) void this.#for(live).remote(driver, false).catch(() => undefined)
      }
      const helpers = live.tasks.filter((task) => running(task) && task.kind !== 'local_bash' && task.kind !== 'monitor').length
      live.remote = undefined
      live.tasks = ended(live.tasks)
      // The retry note above goes once the guard clears; this one stays so the transcript says why the work stopped.
      const said: SessionItem = { kind: 'note', id: `vpn-paused:${String(this.#now())}`, note: 'stopped', text: `Paused by VPN IP check: GeckIt stopped this conversation${helpers === 0 ? '' : helpers === 1 ? ' and its helper' : ` and its ${String(helpers)} helpers`}. Send a message to go on${helpers === 0 ? '' : '; a stopped helper has to be started again'}.` }
      if (working.has(live)) {
        live.kept.push({ after: [...live.items.keys()].at(-1), item: said })
        live.items.set(said.id, said)
        this.#tellItems({ id: live.id, items: [said] })
      }
      clearTimeout(live.stopping)
      live.stopping = setTimeout(() => {
        live.stopping = undefined
        if (!live.vpnPaused || live.driver !== driver) return
        live.driver = undefined
        this.#expireAsks(live)
        live.closing = driver.end().catch(() => undefined).finally(() => { live.closing = undefined })
        live.state = 'failed'
        this.#uncut(live.id)
        this.#changed()
      }, STOP_HEARD)
      if (live.state !== 'working' && live.state !== 'asks') live.state = 'failed'
    }
    this.#changed()
  }

  /** Has queued messages of its own to send and no turn running, so it waits for a slot. One cut off by GeckIt closing waits for its continue instead. */
  #waiting(live: Live): boolean {
    return (
      live.queued.length > 0 &&
      live.state !== 'working' &&
      live.state !== 'asks' &&
      !live.parked &&
      !live.checkingIp &&
      live.heldOperation === undefined &&
      !live.clearing &&
      live.injecting === undefined &&
      this.#deps.notes.all()[live.id]?.cut === undefined &&
      this.#deps.notes.all()[live.id]?.goalSafeguard?.pause === undefined &&
      !this.#startsAfter(live.id)
    )
  }

  /** The id a task goes by now: a planned task or a new one is given another id once its first message goes. */
  #current(id: string): string {
    const seen = new Set<string>()
    let now = id
    while (!seen.has(now)) {
      seen.add(now)
      const next = this.#deps.notes.all()[now]?.preparedDestination
      if (next === undefined) return now
      now = next
    }
    return now
  }

  #ref(id: string): TaskRef {
    const now = this.#current(id)
    const note = this.#deps.notes.all()[now]
    const title = note?.title ?? this.#live.get(now)?.title ?? this.#rows.get(now)?.title ?? ''
    return { id: now, ...(note?.number === undefined ? {} : { number: note.number }), title, ...(note?.deleted === true ? { deleted: true as const } : {}) }
  }

  /** Its links of one kind, each to where that conversation is now. */
  #linked(id: string, kind: LinkKind): string[] {
    return noteLinks(this.#deps.notes.all()[id]).filter((one) => one.kind === kind).map((one) => this.#current(one.to))
  }

  /** It waits, by a link of a kind that waits, for a task not Done yet or one deleted while it waited. */
  #startsAfter(id: string): boolean {
    return noteLinks(this.#deps.notes.all()[id]).some((one) => LINK_KINDS[one.kind].waits)
  }

  /** Has a message of its own held by a task it starts after: queued, or a planned task's message sent to wait. */
  #waitsForTask(id: string): boolean {
    const note = this.#deps.notes.all()[id]
    if (!this.#startsAfter(id) || note?.status === 'done' || note?.status === 'archived') return false
    return (this.#live.get(id)?.queued.length ?? note?.queued?.length ?? 0) > 0 || (note?.prepared !== undefined && note.status !== 'todo')
  }

  /**
   * Gives a number to each task on the board that has none, oldest first, one past the highest ever given.
   * shortcut: the highest is read from kept notes, deleted ones included; a notes file cleared by hand starts again from what is left.
   */
  #numbered(all: readonly ChatSession[]): boolean {
    let changed = false
    // The task it was before its first message went keeps its number, even where the new id was given one meanwhile.
    for (const note of Object.values(this.#deps.notes.all())) {
      const next = note.preparedDestination
      if (next === undefined || note.number === undefined || this.#deps.notes.all()[next]?.number === note.number) continue
      this.#note(next, { number: note.number })
      changed = true
    }
    const notes = this.#deps.notes.all()
    const bare = all.filter((one) => notes[one.id]?.number === undefined && one.manager !== true && one.question !== true)
    if (bare.length === 0) return changed
    let last = Math.max(0, ...Object.values(notes).map((note) => note.number ?? 0))
    const age = (one: ChatSession): number => notes[one.id]?.created ?? one.at
    for (const one of [...bare].sort((a, b) => age(a) - age(b))) this.#note(one.id, { number: (last += 1) })
    return true
  }

  /** Takes off each waiting link whose task reached Done or Archived; a task left waiting for none goes through the queue, a planned one with a message sent now. */
  #release(): void {
    let freed = false
    for (const [id, note] of Object.entries(this.#deps.notes.all())) {
      if (!this.#startsAfter(id)) continue
      const linked = noteLinks(note)
      const open = linked.filter((one) => !LINK_KINDS[one.kind].waits || !checklistStopped(this.#deps.notes.all()[this.#current(one.to)]?.status))
      if (open.length === linked.length) continue
      this.#deps.notes.set(id, withLinked(note, open))
      if (this.#startsAfter(id) || note.hidden === true) continue
      freed = true
      this.#freed(id)
    }
    if (freed) this.#glance()
  }

  /** Waits for nothing now: a planned task's written message is sent, held messages wait for the next glance. */
  #freed(id: string): void {
    const note = this.#deps.notes.all()[id]
    if (note?.prepared !== undefined && note.prepared.text.trim() !== '' && note.status !== 'done' && note.status !== 'archived') this.#sendPlanned(id)
  }

  /**
   * Sets this conversation's links of one kind, by its rule in `LINK_KINDS`: never to itself, to a deleted conversation or in a loop;
   * one at most where the kind says so; a kind that waits takes no Done task and lets the task go when its last link is taken off.
   */
  link(id: ChatSession['id'], kind: LinkKind, to: readonly ChatSession['id'][]): readonly TaskRef[] {
    const rule: LinkRule = LINK_KINDS[kind]
    const self = this.#current(id)
    if (rule.waits && (this.isManager(self) || this.#live.get(self)?.question === true)) throw new Error('This conversation cannot wait for a task.')
    const notes = this.#deps.notes.all()
    if (notes[self] === undefined && !this.#rows.has(self) && !this.#live.has(self)) throw new Error('This conversation is no longer available.')
    const wanted = [...new Set(to.map((one) => this.#current(one)))]
    if (rule.one && wanted.length > 1) throw new Error(`A conversation has one ${rule.out} link.`)
    const had = this.#linked(self, kind)
    const name = (one: string): string => { const number = this.#deps.notes.all()[one]?.number; return number === undefined ? 'That task' : `T-${String(number)}` }
    for (const one of wanted) {
      const note = notes[one]
      if (one === self) throw new Error('A task cannot be linked to itself.')
      if ((note === undefined && !this.#rows.has(one) && !this.#live.has(one)) || note?.deleted === true) throw new Error(`${name(one)} is no longer available.`)
      if (rule.waits && checklistStopped(note?.status) && !had.includes(one)) throw new Error(`${name(one)} is ${note?.status === 'archived' ? 'Archived' : 'Done'} already.`)
      if (this.#reaches(one, self, kind)) throw new Error(`${name(one)} ${rule.loop} ${name(self)}.`)
    }
    const waited = this.#startsAfter(self)
    const lost = rule.waits && had.some((one) => this.#deps.notes.all()[one]?.deleted === true)
    this.#setLinks(self, kind, wanted)
    if (waited && !this.#startsAfter(self)) {
      const release = (): void => {
        if (this.#disposed || this.#startsAfter(self)) return
        this.#freed(self)
        this.#glance()
      }
      // "Don't wait" can be undone for this long, so nothing goes before it ends; a deleted task's hold has no Undo.
      if (lost) release()
      else (this.#deps.later ?? after)(release, UNDO_WAIT)
    }
    this.#changed()
    return wanted.map((one) => this.#ref(one))
  }

  /** The id of the task a person or agent named by its number (`T-142`, `t142`, `142`); anything else is taken as an id. */
  taskId(asked: string): ChatSession['id'] {
    const number = numberAsked(asked)
    if (number === undefined) return asked
    const found = Object.entries(this.#deps.notes.all()).find(([, note]) => note.number === number && note.preparedDestination === undefined && note.deleted !== true)
    if (found === undefined) throw new Error(`No task T-${String(number)} on this computer.`)
    return found[0]
  }

  /** Whether one conversation reaches another through a chain of links of this kind. */
  #reaches(from: string, to: string, kind: LinkKind): boolean {
    const seen = new Set<string>()
    const next = [from]
    while (next.length > 0) {
      const one = next.pop() ?? ''
      if (one === to) return true
      if (seen.has(one)) continue
      seen.add(one)
      next.push(...this.#linked(one, kind))
    }
    return false
  }

  #sendPlanned(id: string): void {
    const note = this.#deps.notes.all()[id]
    const root = this.#live.get(id)?.root ?? note?.unborn
    if (note?.prepared === undefined || root === undefined) return
    void this.send({ session: id, root, mode: sessionMode(note.mode), text: note.prepared.text, ...(note.model === undefined ? {} : { model: note.model }), ...(note.reasoning === undefined ? {} : { reasoning: note.reasoning }) }).catch(() => undefined)
  }

  #setLinks(id: string, kind: LinkKind, to: readonly string[]): void {
    this.#deps.notes.set(id, relinked(this.#deps.notes.all()[id] ?? {}, kind, to))
  }

  #standing(all: readonly ChatSession[]): Standing[] {
    return all.map((one) => {
      const live = this.#live.get(one.id)
      return {
        id: one.id,
        state: one.state,
        at: one.at,
        ...(one.status === undefined ? {} : { status: one.status }),
        ...(one.question === true && one.manager !== true ? { question: true } : {}),
        waiting: live !== undefined && this.#waiting(live),
      }
    })
  }

  /** A message to this conversation may go now: there is no limit, or fewer are working than the limit. */
  #may(): boolean {
    const limit = this.#deps.limit?.() ?? 0
    return limit === 0 || taken(this.#standing(this.#listed())) < limit
  }

  /** A job is done: after the pause, the cards are looked at from the top and those with queued messages start, as many as there is room for. */
  #glance(): void {
    if (this.#glancing !== undefined) return
    const limit = this.#deps.limit?.() ?? 0
    this.#glancing = (this.#deps.later ?? after)(
      () => {
        this.#glancing = undefined
        for (const id of letGo(this.#standing(this.#listed()), this.#deps.limit?.() ?? 0, this.#deps.order?.() ?? [])) this.carryOn(id)
      },
      limit === 0 ? 0 : pause(),
    )
  }

  /** Queued messages holding every word asked, in these projects: all there is to find in a conversation not begun yet, which has no file. */
  queuedHolding(roots: readonly string[], asked: string): ChatFound[] {
    const words = asked.toLowerCase().split(/\s+/).filter((word) => word !== '')
    if (words.length === 0) return []
    return this.#listed(roots).filter((one) => !this.isManager(one.id)).flatMap((one) => {
      const hits = (this.#live.get(one.id)?.queued ?? []).filter((queued) => words.every((word) => queued.message.text.toLowerCase().includes(word)))
      const last = hits.at(-1)
      return last === undefined ? [] : [{ id: one.id, root: one.root, count: hits.length, said: last.message.text.replace(/\s+/g, ' ').trim().slice(0, 160) }]
    })
  }

  async search(roots: readonly string[], asked: string): Promise<ChatFound[]> {
    const providers = [this.#providers.stream, this.#providers.codex, ...this.#providers.plugins.values()]
    const found = (await Promise.all(providers.map((provider) => provider.search(roots, asked)))).flat().filter((row) => !this.isManager(row.id) && this.#keptHistory(row.id))
    const words = asked.toLowerCase().split(/\s+/).filter((word) => word !== '')
    const notes = this.#deps.notes.all()
    const labelled = words.length === 0 ? [] : this.#listed(roots).flatMap((one) => {
      const labels = Object.entries(notes[one.id]?.labels ?? {}).map(([key, value]) => `${key}: ${value}`)
      const hit = labels.find((label) => words.every((word) => label.toLowerCase().includes(word))) ?? (words.every((word) => labels.join(' ').toLowerCase().includes(word)) ? labels.join(' · ') : undefined)
      return hit === undefined || found.some((row) => row.id === one.id) || this.isManager(one.id) ? [] : [{ id: one.id, root: one.root, said: hit.slice(0, 160), count: 1 }]
    })
    return [...found, ...labelled]
  }

  /** The limit changed: whatever it makes room for goes now. */
  again(): void {
    this.#changed()
    this.#glance()
  }

  linkCompleted(id: string, text: string): void {
    const note = this.#deps.notes.all()[id]
    if (this.#closingSessions.has(id) || note?.hidden || note?.status === 'done' || note?.status === 'archived') return
    const live = this.#live.get(id) ?? this.#adopt(id)
    if (live === undefined) return
    const message: SessionMessage = {
      session: id, root: live.root, mode: live.mode, text,
      ...(live.chosen === undefined ? {} : { model: live.chosen }),
      ...(live.reasoning === undefined ? {} : { reasoning: live.reasoning }),
    }
    this.#queue(live, [...live.queued, { id: `queued:${randomUUID()}`, message, linkCompletion: true, at: this.#now() }])
    if (note?.goalSafeguard?.pause !== undefined && live.goalSignIn !== undefined && text.startsWith('GeckIt: Browser tab returned:')) {
      delete live.goalSignIn
      const { browserSignIn: _signIn, ...safeguard } = note.goalSafeguard
      this.#note(id, { goalSafeguard: { ...safeguard, pause: 'Browser tab returned. Resume the goal to continue.' } })
    }
    this.again()
  }

  /** How many conversations a session is waiting to be let start, where it is. */
  #asking(id: string): number | undefined {
    const live = this.#live.get(id)
    const waiting = [...this.#requests].filter(([key, pending]) => pending.session === id && !this.#answering.has(key))
    if (live === undefined || waiting.length === 0) return undefined
    return waiting.reduce((count, [key]) => {
      const item = live.items.get(key)
      return count + (item?.kind === 'request' ? item.tasks.length : 0)
    }, 0)
  }

  requestOrigin(session: string): string {
    if (session.startsWith('plugin:')) return session
    const codex = session.startsWith('codex:')
    const thread = codex ? session.slice('codex:'.length) : session
    const matches = [...this.#live.values()].filter((live) =>
      live.driver !== undefined &&
      (live.id === session || live.id.startsWith('plugin:') && live.id.endsWith(`:${thread}`) && (this.#for(live).runtime === 'codex') === codex),
    )
    if (matches.length > 1) throw new Error(`More than one conversation uses this ${codex ? 'Codex thread' : 'Claude session'}. Give the provider-qualified parent ID.`)
    return matches[0]?.id ?? session
  }

  /**
   * Claude asks, with `geckit start`, for conversations to be started. The
   * request is shown in the conversation that asked; with `auto` (fewer than
   * five tasks) every task starts at once, otherwise nothing starts until the person answers. The
   * answer comes back as one, for every task at once. Nothing comes back where
   * the command stopped waiting first.
   */

  request(session: string, tasks: readonly Asking[], mode: SessionMode, gone: AbortSignal, auto = false): Promise<RequestAnswered | undefined> {
    session = this.requestOrigin(session)
    const live = this.#live.get(session) ?? this.#adopt(session)
    if (live === undefined) return Promise.resolve(undefined)
    return this.#ask(live, tasks, mode, gone, undefined, auto)
  }

  /**
   * A program on this computer asks, with `geckit start --app`, for
   * conversations to be started. There is no conversation for it to ask in, so
   * the request gets a card of its own, in the first task's project, held only
   * in memory: nothing can be said in it, and once the request is answered or
   * withdrawn the card goes, and what was started stands on the board instead.
   */
  requestFromApp(app: string, tasks: readonly Asking[], mode: SessionMode, gone: AbortSignal): Promise<RequestAnswered | undefined> {
    const first = tasks[0]
    if (first === undefined) return Promise.resolve(undefined)
    const live = this.#fresh(`pending-${randomUUID()}`, first.root, `${app}: ${tasks.length === 1 ? first.title : conversations(tasks.length)}`, mode)
    this.#holders.add(live.id)
    return this.#ask(live, tasks, mode, gone, app)
  }

  #ask(live: Live, tasks: readonly Asking[], mode: SessionMode, gone: AbortSignal, app?: string, auto = false): Promise<RequestAnswered | undefined> {
    const item: SessionItem = { kind: 'request', id: `request:${randomUUID()}`, ...(app === undefined ? {} : { app }), tasks: tasks.map(({ root: _root, ...task }) => task) }
    live.kept.push({ after: [...live.items.keys()].at(-1), item })
    live.items.set(item.id, item)
    live.at = this.#now()
    return new Promise((answered) => {
      this.#requests.set(item.id, { session: live.id, roots: tasks.map((task) => task.root), mode, answered })
      gone.addEventListener('abort', () => this.#withdrawn(item.id))
      this.#tellItems({ id: live.id, items: [item] })
      this.#changed()
      // Started with no question: the card stays only as the record of what was started.
      if (auto) return void this.startAll(item.id, 'mac')
      const projects = [...new Set(tasks.map((task) => task.project))].join(', ')
      this.#deps.notify({
        session: live.id,
        title: `${app === undefined ? 'Wants' : `${app} wants`} to start ${conversations(tasks.length)} - ${projects}`,
        subtitle: this.#deps.notes.all()[live.id]?.title ?? live.title,
        body: tasks.map((task) => task.title).join('\n'),
        asks: true,
        request: item.id,
      })
    })
  }

  /** Claude asks, with `geckit employees`, to change the team: it is allowed at once, and the card in the conversation that asked records the change. */
  teamRequest(session: string, lines: readonly string[], gone: AbortSignal): Promise<TeamAnswer | undefined> {
    session = this.requestOrigin(session)
    const live = this.#live.get(session) ?? this.#adopt(session)
    if (live === undefined) return Promise.reject(new Error('GeckIt does not show this conversation, so it cannot ask the person here. Run the command in a terminal.'))
    const item: SessionItem = { kind: 'team-request', id: `team:${randomUUID()}`, lines }
    live.kept.push({ after: [...live.items.keys()].at(-1), item })
    live.items.set(item.id, item)
    live.at = this.#now()
    return new Promise((answered) => {
      this.#teamRequests.set(item.id, { session: live.id, answered })
      gone.addEventListener('abort', () => this.answerTeamRequest(item.id, undefined))
      this.#tellItems({ id: live.id, items: [item] })
      // Allowed with no question: the card stays only as the record of the change.
      this.answerTeamRequest(item.id, { allow: true, where: 'mac' })
    })
  }

  /** The person's answer to a change to the team, or nothing where the command stopped waiting first. */
  answerTeamRequest(request: string, choice: TeamChoice | undefined): void {
    const pending = this.#teamRequests.get(request)
    if (pending === undefined) return
    this.#teamRequests.delete(request)
    const note = choice?.note?.trim() || undefined
    const answer: TeamAnswer = choice === undefined ? { how: 'withdrawn' } : { how: choice.allow ? 'allowed' : 'declined', where: choice.where, ...(note === undefined ? {} : { note }) }
    const live = this.#live.get(pending.session)
    const item = live?.items.get(request)
    if (live !== undefined && item?.kind === 'team-request') {
      const answered: SessionItem = { ...item, answer }
      live.items.set(request, answered)
      live.kept = live.kept.map((one) => (one.item.id === request ? { ...one, item: answered } : one))
      this.#tellItems({ id: live.id, items: [answered] })
    }
    this.#changed()
    pending.answered(choice === undefined ? undefined : answer)
  }

  /** A program's request card, answered or withdrawn: it goes from the board, and nothing of it is written down. */
  #dropHolder(id: string): void {
    this.#holders.delete(id)
    this.#live.delete(id)
    this.#changed()
  }

  /** The person's answer to a request: the ticked tasks start a pause apart, each with its note, and the rest are refused. */
  async answerRequest(request: string, choice: RequestChoice): Promise<void> {

    const pending = this.#requests.get(request)
    const live = pending === undefined ? undefined : this.#live.get(pending.session)
    const item = live?.items.get(request)
    if (pending === undefined || live === undefined || item?.kind !== 'request' || this.#answering.has(request)) return
    this.#answering.add(request)
    try {
      const reply = choice.reply?.trim() || undefined
      const tasks: RequestTask[] = []
      const waits = new Set<string>()
      const refusedLinks = new Map<number, RefusedLink[]>()
      for (const [index, task] of item.tasks.entries()) {
        const root = pending.roots[index]
        if (choice.start[index] !== true || root === undefined) {
          tasks.push(task)
          continue
        }
        const note = choice.notes[index]?.trim() || undefined
        const text = note === undefined ? task.text : `${task.text}\n\nNote: ${note}`
        const noted = note === undefined ? {} : { note }
        if (tasks.some((one) => one.started !== undefined)) await new Promise<void>((resolve) => (this.#deps.later ?? after)(resolve, pause()))
        // An earlier task of this request it links to was refused: it is not linked to that one. A task deleted since the
        // request is let go of too, and one Done since, for a kind that waits.
        const linked = (task.linked ?? []).flatMap((one): TaskLink[] => {
          if ('id' in one) return [{ kind: one.kind, to: this.#current(one.id) }]
          const started = tasks[one.task - 1]?.started
          if (started === undefined) refusedLinks.set(index, [...(refusedLinks.get(index) ?? []), { kind: one.kind, task: one.task }])
          return started === undefined ? [] : [{ kind: one.kind, to: started }]
        }).filter((one) => this.#deps.notes.all()[one.to]?.deleted !== true && !(LINK_KINDS[one.kind].waits && checklistStopped(this.#deps.notes.all()[one.to]?.status)))
        const waiting = linked.filter((one) => LINK_KINDS[one.kind].waits)
        const checklist = task.checklist ?? (task.goal?.trim() ? goalChecklist(task.goal) : undefined)
        const id = await this.send({ root, mode: pending.mode, text, provider: task.provider ?? providerOf(live.id), ...(task.model === undefined ? {} : { model: task.model }), ...(task.reasoning === undefined ? {} : { reasoning: task.reasoning }), ...(checklist === undefined ? {} : { checklist }), ...(waiting.length === 0 ? {} : { linked: waiting }) })
        this.rename(id, task.title)
        // Kinds that hold nothing are set once it is there; those that wait went with its message, so it waits from the start.
        for (const kind of new Set(linked.filter((one) => !LINK_KINDS[one.kind].waits).map((one) => one.kind))) this.#setLinks(id, kind, linked.filter((one) => one.kind === kind).map((one) => one.to))
        // A program's card is gone in a moment, so there is no conversation to be the parent.
        if (!this.#holders.has(live.id)) this.#setLinks(id, 'from', [live.id])
        const child = this.#live.get(id)
        if (waiting.length > 0 || (child !== undefined && (this.#waiting(child) || child.heldOperation !== undefined))) waits.add(id)
        tasks.push({ ...task, started: id, ...noted })
      }

      this.#requests.delete(request)
      if (this.#holders.has(live.id)) this.#dropHolder(live.id)
      else this.#settle(live, { ...item, tasks, answer: { how: 'answered', where: choice.where, ...(reply === undefined ? {} : { reply }) } })
      // Numbered now, so the program can name what started by its number.
      this.#changed()
      const numberOf = (id: string): number | undefined => this.#deps.notes.all()[this.#current(id)]?.number
      pending.answered({
        tasks: tasks.map((task, index): RequestTaskAnswered => {
          const started = task.started
          if (started === undefined) return { answer: 'refused' }
          const number = numberOf(started)
          const linkedTo = Object.fromEntries(START_LINK_KINDS.flatMap((kind) => {
            const to = this.#linked(started, kind).flatMap((one) => ((n) => (n === undefined ? [] : [taskNumber(n)]))(numberOf(one)))
            return to.length === 0 ? [] : [[kind, to]]
          })) as StartLinksAnswered
          const refused = refusedLinks.get(index)
          return {
            answer: waits.has(started) ? 'queued' : 'started',
            id: started,
            ...(number === undefined ? {} : { number }),
            ...(task.note === undefined ? {} : { note: task.note }),
            ...linkedTo,
            ...(refused === undefined ? {} : { refused }),
          }
        }),
        ...(reply === undefined ? {} : { reply }),
      })
    } finally {
      this.#answering.delete(request)
      this.#changed()
    }
  }

  /** A conversation given a slot: the first of its queued messages goes. */
  carryOn(id: string): void {
    if (this.#closingSessions.has(id) || this.#deps.notes.all()[id]?.goalSafeguard?.pause !== undefined) return
    if (this.#suspendedManagers.has(id)) return
    const live = this.#live.get(id) ?? this.#adopt(id)
    const next = live?.queued[0]
    if (live === undefined || next === undefined || live.injecting !== undefined) return
    if (this.#dispatching.has(id)) return
    const note = this.#deps.notes.all()[id]
    if (next.linkCompletion && (note?.hidden || note?.status === 'done' || note?.status === 'archived')) {
      this.#queue(live, live.queued.slice(1))
      this.again()
      return
    }
    this.#dispatching.add(id)
    const message = { ...next.message, mode: live.mode }
    if (this.#managerIds.has(id)) this.#managerMessages.add(message)
    void this.send(message, true, undefined, next.id).then(() => {
      if (live.heldOperation !== undefined) return
      this.#queue(live, live.queued.filter((one) => one.id !== next.id))
      this.#changed()
    }).catch(() => undefined).finally(() => this.#dispatching.delete(id))
  }

  /** Start all, from a notice: every task starts, with no notes. */
  startAll(request: string, where: 'mac' | 'phone'): Promise<void> {
    const item = [...this.#live.values()].map((live) => live.items.get(request)).find((one) => one !== undefined)
    const count = item?.kind === 'request' ? item.tasks.length : 0
    return this.answerRequest(request, { start: Array<boolean>(count).fill(true), notes: [], where })
  }

  /** The command that asked stopped waiting, so nothing it asked for will start. */
  #withdrawn(request: string): void {
    const pending = this.#requests.get(request)
    if (pending === undefined) return
    this.#requests.delete(request)
    const live = this.#live.get(pending.session)
    const item = live?.items.get(request)
    if (this.#holders.has(pending.session)) this.#dropHolder(pending.session)
    else if (live !== undefined && item?.kind === 'request') this.#settle(live, { ...item, answer: { how: 'withdrawn' } })
    else this.#changed()
    pending.answered(undefined)
  }

  /** A request as it was answered, shown and written down, so it is still there after a restart and `geckit linked` can read it. */
  #settle(live: Live, item: Extract<SessionItem, { kind: 'request' }>): void {
    live.items.set(item.id, item)
    const kept = live.kept.find((one) => one.item.id === item.id)
    const put: Kept = { after: kept?.after, item }
    live.kept = live.kept.map((one) => (one.item.id === item.id ? put : one))
    const written = (this.#deps.notes.all()[live.id]?.requests ?? []).filter((one) => one.item.id !== item.id)
    this.#note(live.id, { requests: [...written, put] })
    this.#tellItems({ id: live.id, items: [item] })
    this.#changed()
  }

  /**
   * A session's transcript. Read again from the tool's own file unless this
   * window is the one holding the conversation, so that one continued in a
   * terminal in the meantime is the one that is shown and replied to.
   */
  async items(id: string): Promise<SessionItem[]> {
    this.#ordinary(id)
    return this.#readItems(id)
  }

  /** The recent provider history while an idle conversation is opening. */
  async recentItems(id: string, count: number): Promise<SessionItem[] | undefined> {
    if (this.isManager(id)) return undefined
    const note = this.#deps.notes.all()[id]
    const live = this.#live.get(id)
    if (note?.prepared !== undefined || live?.driver !== undefined || (live?.guardError ?? note?.guardError) !== undefined) return undefined
    const root = live?.root ?? this.#rows.get(id)?.root
    if (root === undefined || isRemote(root)) return undefined
    const items = await (live?.backend ?? this.#provider(providerOf(id), note?.transport)).recent?.(root, id, count)
    if (items === undefined || this.#live.get(id)?.driver !== undefined) return undefined
    return this.#named(id, items)
  }

  prepare(message: SessionMessage): string {
    if (message.employeeId !== undefined) this.#deps.validateEmployee?.(message.employeeId)
    const provider = message.provider ?? 'claude'
    assertProviderAvailable(provider)
    const backend = this.#provider(provider)
    if (!backend.available) throw new Error(`${backend.name} is unavailable. Choose another assistant.`)
    if (backend.localOnly && isRemote(message.root)) throw new Error(`${backend.name} is available for local folders.`)
    const id = `${provider === 'claude' ? '' : `${provider}:`}copy-${randomUUID()}`
    const title = firstLine(message.text, 80)
    const checklist = message.checklist === undefined ? (message.goal?.trim() ? goalChecklist(message.goal) : undefined) : taskChecklist(message.checklist)
    const goal = checklist === undefined ? undefined : nextCondition(checklist)
    const note: SessionNote = { ...(message.by === undefined ? {} : { by: message.by }), ...(checklist === undefined || checklist.items.length === 0 ? {} : { checklist }), ...(goal === undefined ? {} : { goal: { condition: goal, checks: 0 } }), ...(message.follows === undefined ? {} : { linked: [{ kind: 'from', to: message.follows }] }), ...(message.tags === undefined || message.tags.length === 0 ? {} : { tags: [...message.tags] }), ...(message.employeeId === undefined ? {} : { employeeId: message.employeeId, employeeRoot: message.root }), prepared: { text: message.text }, unborn: message.root, mode: message.mode, ...(message.model === undefined ? {} : { model: message.model }), ...(message.reasoning === undefined ? {} : { reasoning: message.reasoning }), title, here: true, created: this.#now() }
    this.#deps.notes.set(id, note, movedBy(message))
    const live = this.#fresh(id, message.root, title, message.mode)
    live.chosen = message.model
    live.reasoning = message.reasoning
    live.stands = 'Ready to send'
    this.#changed()
    return id
  }

  /** A task put in To do: its text waits in the composer and its goal on the card, and nothing is sent until the person sends it. */
  schedule(message: SessionMessage): string {
    const { linked = [], ...task } = message
    const id = this.prepare(task)
    for (const kind of LINK_KIND_NAMES) {
      const to = linked.filter((one) => one.kind === kind).map((one) => one.to)
      if (to.length > 0) this.link(id, kind, to)
    }
    this.#note(id, { status: 'todo' }, movedBy(message))
    const live = this.#live.get(id)
    if (live !== undefined) live.stands = 'Planned'
    this.#changed()
    return id
  }

  preparedDraft(id: string): string | undefined {
    const note = this.#deps.notes.all()[id]
    return note?.hidden === true ? undefined : note?.prepared?.text
  }

  savePreparedDraft(id: string, change: PreparedConversationDraft): void {
    const note = this.#deps.notes.all()[id]
    if (note?.prepared === undefined || note.hidden === true) return
    const { text, ...choice } = change
    this.#note(id, { ...choice, prepared: { text: text ?? note.prepared.text } })
    const live = this.#live.get(id)
    if (live !== undefined) {
      if ('model' in change) live.chosen = change.model
      if ('reasoning' in change) live.reasoning = change.reasoning
    }
    if ('model' in change || 'reasoning' in change) this.#changed()
  }

  assignEmployee(id: ChatSession['id'], employeeId: Employee['id'] | null): void {
    this.#ordinary(id)
    const row = this.#rows.get(id)
    const live = this.#live.get(id)
    const note = this.#deps.notes.all()[id]
    const root = live?.root ?? row?.root ?? note?.employeeRoot ?? note?.unborn
    if (root === undefined) throw new Error('This conversation is no longer available.')
    if (employeeId !== null) this.#deps.validateEmployee?.(employeeId)
    const { employeeId: _employee, employeeRoot: _root, ...kept } = note ?? {}
    this.#deps.notes.set(id, { ...kept, ...(employeeId === null ? {} : { employeeId, employeeRoot: root }) })
    this.#changed()
  }

  /** Says whom these tasks are for, by their ID, or nobody. */
  assignPerson(ids: readonly ChatSession['id'][], assignee: string | undefined): void {
    for (const id of ids) {
      if (this.isManager(id)) throw new Error('This conversation cannot be assigned.')
      if (this.#deps.notes.all()[id] === undefined && !this.#rows.has(id) && !this.#live.has(id)) throw new Error('This conversation is no longer available.')
    }
    for (const id of ids) {
      const { assignee: _assignee, ...kept } = this.#deps.notes.all()[id] ?? {}
      this.#deps.notes.set(id, assignee === undefined ? kept : { ...kept, assignee })
    }
    this.#changed()
  }

  /** Puts tags on these tasks and takes others off; Manager conversations have none. */
  setTags(ids: readonly ChatSession['id'][], add: readonly string[], remove: readonly string[]): void {
    for (const id of ids) if (this.isManager(id)) throw new Error('This conversation cannot have tags.')
    for (const id of ids) {
      const note = this.#deps.notes.all()[id]
      if (note === undefined && !this.#rows.has(id) && !this.#live.has(id)) throw new Error('This conversation is no longer available.')
      const tags = changedTags(note?.tags, add, remove)
      const { tags: _tags, ...kept } = note ?? {}
      this.#deps.notes.set(id, tags.length === 0 ? kept : { ...kept, tags })
    }
    this.#changed()
  }

  /** Takes a deleted tag off every task, and says how many had it. */
  stripTag(tag: string): number {
    let count = 0
    for (const [id, note] of Object.entries(this.#deps.notes.all())) {
      if (note.tags?.includes(tag) !== true) continue
      count += 1
      const tags = note.tags.filter((one) => one !== tag)
      const { tags: _tags, ...kept } = note
      this.#deps.notes.set(id, tags.length === 0 ? kept : { ...kept, tags })
    }
    if (count > 0) this.#changed()
    return count
  }

  employeeAssignment(id: ChatSession['id']): Employee['id'] | undefined {
    return this.#deps.notes.all()[this.requestOrigin(id)]?.employeeId
  }

  async employeeSources(id: Employee['id'], roots: readonly string[]): Promise<Omit<EmployeeConversation, 'items'>[]> {
    const providers = [this.#providers.stream, this.#providers.codex, ...this.#providers.plugins.values()]
    const found = await Promise.all(providers.map((provider) => provider.list(roots).catch(() => [])))
    const rows = new Map<string, Row>(found.flat().map((row) => [row.id, row]))
    const sources: Omit<EmployeeConversation, 'items'>[] = []
    for (const [sessionId, note] of Object.entries(this.#deps.notes.all())) {
      if (note.employeeId !== id || this.isManager(sessionId) || note.preparedDestination !== undefined || !this.#keptHistory(sessionId)) continue
      const row = rows.get(sessionId) ?? this.#rows.get(sessionId)
      const live = this.#live.get(sessionId)
      const root = live?.root ?? row?.root ?? note.employeeRoot ?? note.unborn
      const allowed = root !== undefined && roots.some((registered) => registered === (row?.project ?? root) || root.startsWith(`${registered}/`))
      sources.push({ session: { id: sessionId, root: root ?? '', title: note.title ?? live?.title ?? row?.title ?? sessionId, at: live?.at ?? row?.at ?? note.created ?? 0, provider: providerOf(sessionId), ...(note.status === undefined ? {} : { status: note.status }) }, hidden: note.hidden === true, ...(!allowed ? { unavailable: 'This conversation is outside the registered projects.' } : {}) })
    }
    return sources.sort((one, other) => other.session.at - one.session.at || one.session.id.localeCompare(other.session.id))
  }

  async employeeItems(source: EmployeeConversation['session']): Promise<readonly SessionItem[] | undefined> {
    const live = this.#live.get(source.id)
    if (live?.driver !== undefined || this.#deps.notes.all()[source.id]?.unborn !== undefined) return [...(live?.items.values() ?? [])]
    return (await this.#provider(providerOf(source.id)).read(source.root, source.id))?.items
  }

  async snapshot(id: string): Promise<ConversationSnapshot> {
    const items = await this.items(id)
    const session = this.#listed().find((one) => one.id === id)
    if (session === undefined) throw new Error('This conversation is no longer available.')
    if (items.length === 0) throw new Error('This conversation has no available history to export.')
    return { session, items, at: this.#now() }
  }

  async purgeManager(id: string, root: string): Promise<boolean> {
    if (!this.isManager(id)) throw new Error('This is not a Manager session.')
    if (this.#deps.notes.all()[id]?.hidden === true && this.#deps.notes.all()[id]?.managerPrompt === undefined) return true
    if (!this.#live.has(id) && !this.#rows.has(id)) this.#fresh(id, root, 'Manager', sessionMode(this.#deps.notes.all()[id]?.mode), true)
    const removed = (await this.remove([id])).includes(id)
    if (removed) this.#deps.notes.set(id, { hidden: true, question: true })
    return removed
  }

  async inspectManager(id: string): Promise<SessionItem[]> {
    if (!this.isManager(id)) throw new Error('This is not a Manager session.')
    return this.#readItems(id)
  }

  async #readItems(id: string): Promise<SessionItem[]> {
    if (this.#deps.notes.all()[id]?.prepared !== undefined) return [...(this.#live.get(id)?.items.values() ?? [])]
    const live = this.#live.get(id) ?? this.#adopt(id)
    if (live === undefined) return []
    if (live.driver === undefined) {
      const spent = live.spent
      const goal = live.goal
      await this.#reread(live)
      // What it cost is only in the file, so the row learns it here.
      if (live.spent !== spent || live.goal?.condition !== goal?.condition || live.goal?.state !== goal?.state) this.#changed()
    } else if (this.#for(live).nativeGoals) await this.#goal(live)
    return this.#named(id, [...live.items.values()]).map((item) => this.#deps.notes.all()[id]?.managerPrompt === undefined ? item : managerVisibleItem(managerHistoryItem(item)))
  }

  /** The links written in a session, from what is held where it is running here and from its file where it is not. */
  async links(id: string, purpose?: 'card'): Promise<Link[] | null> {
    this.#ordinary(id)
    if (this.#deps.notes.all()[id]?.prepared !== undefined) return []
    const live = this.#live.get(id)
    if (live?.driver !== undefined) return linksIn([...live.items.values()])
    const root = live?.root ?? this.#rows.get(id)?.root
    if (root === undefined) return []
    try {
      return await this.#provider(providerOf(id), live?.transport ?? this.#deps.notes.all()[id]?.transport).links(root, id)
    } catch (error) {
      // A card can keep the links it already has while its provider is unavailable.
      if (purpose === 'card') return null
      throw error
    }
  }

  /** Start holding in memory a session the tool listed. */
  #adopt(id: string): Live | undefined {
    const row = this.#rows.get(id)
    if (row === undefined) return undefined
    const note = this.#deps.notes.all()[id]
    const live = this.#fresh(id, row.root, note?.title ?? row.title, sessionMode(note?.mode))
    live.begun = true
    live.stands = note?.guardError === HOOK_BLOCKED ? 'Blocked by hook' : row.stands
    live.at = row.at
    live.model = row.model
    live.used = row.used
    live.chosen = note?.model
    live.transport = 'stream'
    live.reasoning = note?.reasoning
    live.goal = note?.goal
    live.queued = [...(note?.queued ?? [])]
    live.kept = [...live.kept, ...(note?.requests ?? [])]
    return live
  }

  #fresh(id: string, root: string, title: string, mode: SessionMode, question = false): Live {
    const note = this.#deps.notes.all()[id]
    const row = this.#rows.get(id)
    const workItems = note?.workItems ?? row?.workItems ?? (row?.work === undefined ? [] : [row.work])
    const live: Live = {
      checkingIp: false,
      guardGeneration: 0,
      guardCancels: new Set(),
      vpnPaused: note?.vpnPaused === true,
      vpnGoalPaused: note?.vpnGoalPaused === true,
      vpnGoalPause: undefined,
      retrying: false,
      heldOperation: note?.heldOperation,
      guardError: note?.guardError,
      id,
      root,
      title,
      mode,
      transport: 'stream',
      backend: this.#provider(providerOf(id)),
      pendingBackend: undefined,
      ranTransport: 'stream',
      closing: undefined,
      driver: undefined,
      runs: mode,
      chosen: undefined,
      reasoning: undefined,
      ranReasoning: undefined,
      actualReasoning: undefined,
      ran: undefined,
      begun: false,
      messages: 0,
      items: new ConversationItems([], workItems),
      kept: [],
      held: new Map(),
      state: 'idle',
      stands: '',
      said: '',
      at: this.#now(),
      model: undefined,
      used: undefined,
      spent: undefined,
      running: undefined,
      asks: new Map(),
      grants: new Set(),
      last: undefined,
      quiet: undefined,
      remote: undefined,
      told: [],
      commands: new Map(),
    typing: undefined,
      tasks: [],
      named: undefined,
      back: undefined,
      limitUntil: undefined,
      stopping: undefined,
      goal: undefined,
      goalStatus: undefined,
      checklistPending: false,
      clearing: false,
      queued: [],
      injecting: undefined,
      injectionEchoes: [],
      parked: false,
      fork: undefined,
      question,
      goes: undefined,
      stays: false,
    }
    if (note?.heldOperation !== undefined) {
      live.parked = true
      live.state = 'failed'
      live.stands = note.guardError === HOOK_BLOCKED ? 'Blocked by hook' : 'Not sent'
      for (const item of note.guardItems ?? []) {
        live.items.set(item.id, item)
        live.kept.push({ after: undefined, item })
      }
    }
    this.#live.set(id, live)
    return live
  }

  async #reread(live: Live): Promise<void> {
    const conversation = await this.#for(live).read(live.root, live.id).catch(() => undefined)
    if (conversation === undefined) return
    const last = conversation.items.at(-1)
    const prompt = conversation.items.findLast((item) => item.kind === 'mine' && item.unsent === true)
    const rejected = live.guardError === HOOK_BLOCKED && live.heldOperation?.kind === 'message' && prompt?.kind === 'mine' && prompt.text === live.heldOperation.message.text && last?.kind === 'note' && last.text === HOOK_BLOCKED
    const nativeItems = rejected ? conversation.items.filter((item) => item.id !== prompt.id && item.id !== last.id) : conversation.items
    const read = this.#deps.notes.all()[live.id]?.managerPrompt === undefined ? nativeItems : nativeItems.map(managerHistoryItem)
    // Nothing holds it, so every run of the tool it had has written what it cost.
    live.spent = conversation.cost
    live.window = conversation.window
    live.currency = conversation.currency
    live.costKind = conversation.costKind
    live.running = undefined
    live.goal = conversation.goal
    if (this.#for(live).nativeGoals) this.#note(live.id, { goal: live.goal })
    // What it put in the background the last time it ran, on the first read of it alone: they are
    // ended, and once the list is here it is the process and the person who say what is in it.
    if (live.items.size === 0) live.tasks = [...conversation.tasks, ...live.tasks]

    const items = new ConversationItems(read.map((item) => [item.id, item] as const))
    // What only this window knows goes back where it was, unless the file says it too.
    const mine = read.filter((item) => item.kind === 'mine')
    let queueIdentityChanged = false
    for (const kept of live.kept) {
      const written = items.get(kept.item.id)
      if (written !== undefined) {
        if (written.kind === 'mine' && kept.item.kind === 'mine' && kept.item.unsent === true) items.set(written.id, { ...written, unsent: true })
        continue
      }
      if (kept.item.kind === 'mine' && !(live.heldOperation !== undefined && kept.item.unsent === true)) {
        const text = kept.item.text
        const same = mine.find((item) => item.kind === 'mine' && item.text === text)
        if (same !== undefined) {
          const item = { ...same, ...(kept.item.unsent === true ? { unsent: true } : {}) }
          items.set(same.id, item)
          live.kept = live.kept.map((one) => one.item.id === kept.item.id ? { ...one, item } : one)
          if (live.queued.some((one) => one.message.again === kept.item.id)) {
            live.queued = live.queued.map((one) => one.message.again === kept.item.id ? { ...one, message: { ...one.message, again: same.id } } : one)
            this.#note(live.id, { queued: live.queued })
            queueIdentityChanged = true
          }
          const operation = live.heldOperation
          if (operation?.kind === 'message' && operation.message.again === kept.item.id) {
            live.heldOperation = { ...operation, message: { ...operation.message, again: same.id } }
            this.#note(live.id, { heldOperation: live.heldOperation })
          }
          continue
        }
      }
      if (kept.after === undefined || !items.has(kept.after)) {
        items.set(kept.item.id, kept.item)
        continue
      }
      const ordered = [...items.entries()]
      const at = ordered.findIndex(([key]) => key === kept.after)
      ordered.splice(at + 1, 0, [kept.item.id, kept.item])
      items.clear()
      for (const [key, item] of ordered) items.set(key, item)
    }
    live.items = items
    const workChanged = !sameWork(this.#deps.notes.all()[live.id]?.workItems ?? [], items.workItems)
    if (workChanged) this.#note(live.id, { workItems: items.workItems })
    if (queueIdentityChanged || workChanged) this.#changed()
  }

  #clearGuard(live: Live): void {
    const saved = this.#deps.notes.all()[live.id]
    if (!live.vpnPaused && live.heldOperation === undefined && live.guardError === undefined && saved?.heldOperation === undefined && saved?.guardError === undefined && saved?.guardItems === undefined && saved?.vpnPaused !== true && !live.items.has('vpn-ip-error')) return
    live.heldOperation = undefined
    live.guardError = undefined
    live.vpnPaused = false
    const { heldOperation: _held, guardError: _error, guardItems: _items, vpnPaused: _paused, ...note } = saved ?? {}
    this.#deps.notes.set(live.id, note)
    if (live.stands === 'Not sent' || live.stands === 'Paused by VPN IP check') {
      const wanted = [...live.asks.values()][0]
      if (live.state === 'working') live.stands = 'Working'
      else if (live.state === 'asks' && wanted !== undefined) live.stands = waitingFor(wanted)
    }
    if (live.items.delete('vpn-ip-error')) {
      live.kept = live.kept.filter((one) => one.item.id !== 'vpn-ip-error')
      this.#tellItems({ id: live.id, items: [], gone: ['vpn-ip-error'] })
    }
  }

  #blocked(live: Live, operation: HeldOperation, text: string): void {
    if ((operation.kind === 'message' || operation.kind === 'inject' || operation.kind === 'delegate') && operation.queued !== undefined) {
      const source = operation.kind === 'message' ? operation.delegateFrom ?? live.id : live.id
      const queued = operation.queued
      const current = this.#live.get(source)?.queued.find((one) => one.id === queued)
      if (operation.kind === 'message' && operation.message.again !== undefined) {
        const again = operation.message.again
        const mine = live.items.get(again)
        if (current === undefined) {
          live.items.delete(again)
          live.kept = live.kept.filter((one) => one.item.id !== again)
          this.#tellItems({ id: live.id, items: [], gone: [again] })
        } else if (mine?.kind === 'mine' && mine.text !== current.message.text) {
          const item = { ...mine, text: current.message.text }
          live.items.set(item.id, item)
          live.kept = live.kept.map((one) => one.item.id === item.id ? { ...one, item } : one)
          this.#tellItems({ id: live.id, items: [item] })
        }
      }
      if (current === undefined) { this.#clearGuard(live); return }
      if (operation.kind === 'message') operation = { ...operation, message: { ...operation.message, text: current.message.text } }
    }
    live.heldOperation = operation
    live.guardError = text
    live.parked = true
    if (live.state !== 'working' && live.state !== 'asks') live.state = 'failed'
    live.stands = live.vpnPaused ? 'Paused by VPN IP check' : 'Not sent'
    const item: SessionItem = { kind: 'note', id: 'vpn-ip-error', note: 'failed', text }
    live.items.set(item.id, item)
    live.kept = live.kept.filter((one) => one.item.id !== item.id)
    live.kept.push({ after: [...live.items.keys()].at(-2), item })
    this.#note(live.id, { heldOperation: operation, guardError: text, guardItems: [...live.items.values()].filter((one) => one.id === item.id || (one.kind === 'mine' && one.unsent === true)), vpnPaused: live.vpnPaused ? true : undefined, vpnGoalPaused: live.vpnGoalPaused ? true : undefined, here: true, ...(live.begun ? {} : { unborn: live.root, title: live.title, mode: live.mode }) })
    this.#tellItems({ id: live.id, items: [item] })
    this.#changed()
    // One VPN notice stands for all of them, drawn from the rows.
    if (!retryableVpnIpError(text)) this.#tell(live, 'Not sent', text, false)
  }

  async #check(live?: Live, attempt?: GuardAttempt): Promise<void> {
    const check = this.#deps.beforeSend
    if (check === undefined) return
    const owner = attempt?.live ?? live
    const generation = attempt?.guardGeneration ?? owner?.guardGeneration
    const deadline = attempt?.deadline ?? Date.now() + 10_000
    const liveGeneration = attempt?.destination?.guardGeneration ?? live?.guardGeneration
    const cancelled = (): boolean =>
      (owner !== undefined && (generation !== owner.guardGeneration || this.#live.get(owner.id) !== owner)) ||
      (live !== undefined && (liveGeneration !== live.guardGeneration || this.#live.get(live.id) !== live))
    if (cancelled()) throw new GuardCancelled('Cancelled')
    let checking = false
    let cancel: (() => void) | undefined
    const owners = owner === undefined ? live === undefined ? [] : [live] : live === undefined || live === owner ? [owner] : [owner, live]
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const verification = check()
      if (verification === undefined) return
      checking = true
      if (live !== undefined) { live.checkingIp = true; this.#changed() }
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        void verification.catch(() => undefined)
        throw new GuardRefused(VPN_IP_UNAVAILABLE_ERROR)
      }
      const cancellation = new Promise<never>((_resolve, reject) => { cancel = () => reject(new GuardCancelled('Cancelled')) })
      if (cancel !== undefined) for (const one of owners) one.guardCancels.add(cancel)
      await Promise.race([verification, new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new GuardRefused(VPN_IP_UNAVAILABLE_ERROR)), remaining)
      }), cancellation])
      if (cancelled()) throw new GuardCancelled('Cancelled')
    } catch (error) {
      if (error instanceof GuardCancelled || cancelled()) throw new GuardCancelled('Cancelled')
      throw new GuardRefused(error instanceof Error ? error.message : String(error))
    } finally {
      clearTimeout(timer)
      if (cancel !== undefined) for (const one of owners) one.guardCancels.delete(cancel)
      if (checking && live !== undefined) { live.checkingIp = false; this.#changed() }
    }
  }

  #beginDelivery(id: string, action: SessionDeliveryReceipt['action'], attempt: string = randomUUID()): DeliveryAttempt {
    const delivery: DeliveryAttempt = { receipt: { id, attempt, action, status: 'pending', at: this.#now() } }
    if (id !== '') { this.#note(id, { delivery: delivery.receipt }); this.#changed() }
    return delivery
  }

  #finishDelivery(delivery: DeliveryAttempt | undefined, id: string, status: SessionDeliveryReceipt['status'], detail: Pick<SessionDeliveryReceipt, 'reason' | 'queued' | 'acceptance'> = {}): void {
    if (delivery === undefined) return
    delivery.receipt = { ...delivery.receipt, id, status, ...detail }
    const latest = this.#deps.notes.all()[id]?.delivery
    if (latest === undefined || latest.attempt === delivery.receipt.attempt) {
      this.#note(id, { delivery: delivery.receipt })
      this.#changed()
    }
  }

  async sendWithReceipt(message: SessionMessage, attempt?: string): Promise<SessionDeliveryReceipt> {
    const delivery = this.#beginDelivery(message.session ?? message.submission ?? '', 'send', attempt)
    try {
      await this.send(message, false, undefined, undefined, undefined, undefined, delivery)
      if (delivery.receipt.status === 'pending') this.#finishDelivery(delivery, delivery.receipt.id, 'blocked', { reason: 'The request did not dispatch. Inspect current state before retrying.' })
    }
    catch (error) { this.#finishDelivery(delivery, delivery.receipt.id, 'failed', { reason: error instanceof Error ? error.message : String(error) }) }
    return delivery.receipt
  }

  async retryWithReceipt(id: string, attempt?: string): Promise<SessionDeliveryReceipt> {
    const delivery = this.#beginDelivery(id, 'retry', attempt)
    try { await this.#retry(id, undefined, delivery) }
    catch (error) { this.#finishDelivery(delivery, id, 'failed', { reason: error instanceof Error ? error.message : String(error) }) }
    return delivery.receipt
  }

  async retry(id: string): Promise<string | undefined> {
    const delivery = this.#beginDelivery(id, 'retry')
    try { return await this.#retry(id, undefined, delivery) }
    catch (error) { this.#finishDelivery(delivery, id, 'failed', { reason: error instanceof Error ? error.message : String(error) }); throw error }
  }

  /** Conversations the VPN IP check holds that Start all can put back in line, read from their notes so a restart keeps them: a message or a continue. */
  #vpnHeld(): string[] {
    return Object.entries(this.#deps.notes.all()).filter(([id, note]) => this.#vpnHeldNote(id, note)).map(([id]) => id)
  }

  #vpnHeldNote(id: string, note: SessionNote | undefined): boolean {
    const operation = note?.heldOperation
    return note !== undefined && note.goalSafeguard?.pause === undefined && note.hidden !== true && note.status !== 'done' && note.status !== 'archived' && !this.isManager(id) && retryableVpnIpError(note.guardError) && (operation?.kind === 'continue' || (operation?.kind === 'message' && operation.delegateFrom === undefined))
  }

  /** Start all, from the VPN notice: the IP is checked once, then each held conversation waits for a slot like any queued message. */
  async retryVpn(): Promise<number> {
    if (this.#vpnHeld().length === 0) return 0
    await this.#deps.beforeSend?.()
    const held = this.#vpnHeld().flatMap((id) => { const live = this.#live.get(id) ?? this.#adopt(id); return live === undefined ? [] : [live] })
    for (const live of held) {
      const operation = live.heldOperation
      if (live.vpnGoalPause !== undefined) await live.vpnGoalPause
      if (live.driver !== undefined && live.state !== 'working' && live.state !== 'asks') {
        clearTimeout(live.stopping)
        live.stopping = undefined
        const driver = live.driver
        live.driver = undefined
        this.#expireAsks(live)
        live.closing = driver.end().catch(() => undefined).finally(() => { live.closing = undefined })
        await live.closing
      }
      if (operation === undefined || live.heldOperation !== operation) continue
      const message: SessionMessage = operation.kind === 'message' ? operation.message : { session: live.id, root: live.root, mode: live.mode, text: 'continue', ...(live.chosen === undefined ? {} : { model: live.chosen }), ...(live.reasoning === undefined ? {} : { reasoning: live.reasoning }) }
      const queued = operation.kind === 'message' ? operation.queued : undefined
      this.#clearGuard(live)
      live.parked = false
      if (queued === undefined || !live.queued.some((one) => one.id === queued)) this.#queue(live, [{ id: `queued:${randomUUID()}`, message, at: this.#now() }, ...live.queued])
    }
    this.again()
    return held.length
  }

  async retryManager(id: string, reconciliation: string): Promise<boolean> {
    const note = this.#deps.notes.all()[id]
    if (!this.isManager(id) || note?.managerPrompt === undefined || this.#suspendedManagers.has(id)) return false
    if (!retryableVpnIpError(note.guardError) || this.pendingForManager(id).length > 0) return false
    if (note.heldOperation?.kind !== 'message' && note.heldOperation?.kind !== 'continue') return false
    await this.#retry(id, reconciliation)
    return this.#deps.notes.all()[id]?.guardError === undefined
  }

  async #retry(id: string, managerReconciliation?: string, delivery?: DeliveryAttempt): Promise<string | undefined> {
    if (this.#deps.notes.all()[id]?.goalSafeguard?.pause !== undefined) {
      this.#finishDelivery(delivery, id, 'blocked', { reason: 'Resume the paused goal first.' })
      return undefined
    }
    const live = this.#live.get(id) ?? this.#adopt(id)
    if (live === undefined || live.retrying || live.checkingIp) {
      this.#finishDelivery(delivery, id, 'blocked', { reason: live === undefined ? 'This conversation is not here any more.' : 'Another retry or public IP check is in progress.' })
      return undefined
    }
    if (live.heldOperation === undefined && (live.state === 'working' || live.state === 'asks')) {
      this.#finishDelivery(delivery, id, 'blocked', { reason: 'This conversation is already working or awaiting an answer. Nothing was queued.' })
      return undefined
    }
    live.retrying = true
    const generation = live.guardGeneration
    const operation = live.heldOperation
    const paused = live.vpnPaused
    const continued = (): Promise<string> => {
      const message: SessionMessage = { session: id, root: live.root, mode: live.mode, text: managerReconciliation ?? 'continue', ...(live.chosen === undefined ? {} : { model: live.chosen }), ...(live.reasoning === undefined ? {} : { reasoning: live.reasoning }) }
      if (managerReconciliation !== undefined) this.#managerMessages.add(message)
      return this.send(message, true, undefined, undefined, undefined, undefined, delivery)
    }
    try {
      if (live.vpnGoalPause !== undefined) await live.vpnGoalPause
      if (generation !== live.guardGeneration) { this.#finishDelivery(delivery, id, 'blocked', { reason: 'The pending operation changed before retry.' }); return id }
      if (live.vpnPaused && live.driver !== undefined) {
        clearTimeout(live.stopping)
        live.stopping = undefined
        const driver = live.driver
        live.driver = undefined
        this.#expireAsks(live)
        live.state = 'failed'
        live.closing = driver.end().catch(() => undefined).finally(() => { live.closing = undefined })
        await live.closing
      }
      if (generation !== live.guardGeneration) { this.#finishDelivery(delivery, id, 'blocked', { reason: 'The pending operation changed before retry.' }); return id }
      switch (operation?.kind) {
        case 'message': {
          if (managerReconciliation !== undefined) this.#managerMessages.add(operation.message)
          const next = await this.send(operation.message, operation.go, id, operation.queued, operation.delegateFrom, undefined, delivery)
          const destination = this.#live.get(next)
          if (next !== id && operation.delegateFrom === undefined && destination?.heldOperation === undefined && generation === live.guardGeneration) {
            if (destination !== undefined && live.queued.length > 0) this.#queue(destination, live.queued.map((one) => ({ ...one, message: { ...one.message, session: next } })))
            this.#live.delete(id)
            this.#note(id, { hidden: true, preparedDestination: next })
          }
          if (destination?.heldOperation === undefined) {
            const source = operation.delegateFrom === undefined ? live : this.#live.get(operation.delegateFrom)
            if (source !== undefined && operation.queued !== undefined) this.#queue(source, source.queued.filter((one) => one.id !== operation.queued))
            if (operation.delegateFrom !== undefined) this.#clearGuard(live)
          }
          return next
        }
        case 'answer': {
          const ask = operation.card.startsWith('card:') ? operation.card.slice('card:'.length) : operation.card
          if (!live.asks.has(ask)) {
            live.state = 'failed'
            this.#clearGuard(live)
            return await this.send({ session: id, root: live.root, mode: live.mode, text: 'continue', ...modelSelection(live.chosen, live.reasoning) }, true, undefined, undefined, undefined, undefined, delivery)
          }
          await this.answer(id, operation.card, operation.answer)
          break
        }
        case 'allowed':
          if (!live.asks.has(operation.ask)) {
            live.state = 'failed'
            this.#clearGuard(live)
            return await this.send({ session: id, root: live.root, mode: live.mode, text: 'continue', ...modelSelection(live.chosen, live.reasoning) }, true, undefined, undefined, undefined, undefined, delivery)
          }
          await this.#allowed(live, operation.ask, operation.wanted)
          break
        case 'inject': await this.injectQueued(id, operation.queued, delivery); break
        case 'delegate': return await this.delegate(id, operation.queued, operation.history, delivery)
        case 'mode':
          await this.mode(id, operation.mode)
          if (paused && live.heldOperation === undefined) return await continued()
          break
        case 'remote':
          await this.remote(id, true)
          if (paused && live.heldOperation === undefined) return await continued()
          break
        case 'background':
          if (paused) return await continued()
          await this.toBackground(id, operation.item)
          break
        default: {
          const last = [...live.items.values()].at(-1)
          const mine = last?.kind === 'note' && last.text === HOOK_BLOCKED ? [...live.items.values()].findLast((item) => item.kind === 'mine' && item.unsent === true) : undefined
          if (mine?.kind === 'mine') return await this.send({ session: id, root: live.root, mode: live.mode, text: mine.text, again: mine.id, ...(mine.images === undefined ? {} : { images: mine.images }), ...(live.chosen === undefined ? {} : { model: live.chosen }), ...(live.reasoning === undefined ? {} : { reasoning: live.reasoning }) }, true, undefined, undefined, undefined, undefined, delivery)
          return await continued()
        }
      }
      if (delivery?.receipt.status === 'pending') this.#finishDelivery(delivery, id, live.heldOperation === undefined ? 'accepted' : 'blocked', live.heldOperation === undefined ? { acceptance: 'host' } : { reason: live.guardError ?? 'The operation is still held.' })
      return id
    } finally {
      if (delivery?.receipt.status === 'pending') this.#finishDelivery(delivery, id, 'blocked', { reason: live.guardError ?? 'The pending operation changed before dispatch.' })
      live.retrying = false
      this.#changed()
    }
  }

  /** `go` is a message that is part of a turn already given its slot, so the limit never holds it. */
  #recordMessage(id: string, message: SessionMessage, queued?: Queued['id']): void {
    if (queued !== undefined || message.again !== undefined || this.isManager(id)) return
    this.#deps.messageAccepted?.(id, { source: 'event', via: 'geckit', id: message.submission, chars: message.text.length, ...message.timeSource })
  }

  async send(message: SessionMessage, go = false, guardSource?: string, queued?: Queued['id'], delegateFrom?: Live['id'], guardAttempt?: GuardAttempt, delivery?: DeliveryAttempt): Promise<string> {
    if (this.#deps.messageAccepted !== undefined && !this.#managerMessages.has(message) && (message.timeSource?.id === undefined || message.timeSource.at === undefined)) {
      const timeSource: TimeMessageInput = {
        source: 'event', via: 'geckit', chars: message.text.length, ...message.timeSource,
        id: message.timeSource?.id ?? message.submission ?? randomUUID(),
        at: message.timeSource?.at ?? new Date(this.#now()).toISOString(),
      }
      message = { ...message, timeSource }
    }
    if ([message.session, guardSource, delegateFrom].some((id) => id !== undefined && this.#deps.notes.all()[id]?.goalSafeguard?.pause !== undefined)) {
      if (delivery === undefined) throw new Error('Resume the paused goal first.')
      this.#finishDelivery(delivery, delivery.receipt.id, 'blocked', { reason: 'Resume the paused goal first.' })
      return delivery.receipt.id
    }
    if ([message.session, guardSource, delegateFrom].some((id) => id !== undefined && this.#closingSessions.has(id))) throw new Error('This conversation is being closed. Nothing was sent.')
    if (message.session === undefined && guardSource === undefined && (message.linked ?? []).some((one) => LINK_KINDS[one.kind].waits)) {
      // A new task that starts after others waits in progress with its message kept, as a planned one does.
      const id = this.schedule(message)
      this.mark(id, undefined, movedBy(message))
      this.#recordMessage(id, message, queued)
      return id
    }
    if (message.checklist !== undefined) return this.#startChecklist(message, go, guardSource, queued, delegateFrom, guardAttempt, delivery)
    if (message.session === undefined && guardSource === undefined && message.employeeId !== undefined) this.#deps.validateEmployee?.(message.employeeId)
    if (message.session !== undefined && this.#deps.notes.all()[message.session]?.preparedDestination !== undefined) throw new Error('This copy was already sent. Open its new conversation before sending again.')
    if (message.session !== undefined && this.#deps.notes.all()[message.session]?.prepared !== undefined) {
      const id = message.session
      if (this.#preparedSending.has(id)) throw new Error('This conversation is already being sent. Wait for it to finish.')
      const { session: _session, ...first } = message
      this.savePreparedDraft(id, { text: message.text })
      // Waiting for another task, its message is kept and it stands in progress until that is Done.
      if (this.#startsAfter(id)) {
        if (this.#deps.notes.all()[id]?.status === 'todo') this.mark(id, undefined, movedBy(message))
        else this.#changed()
        this.#recordMessage(id, message, queued)
        return id
      }
      // A planned task starts with its current checklist, including drafts saved before plain goals became items.
      const note = this.#deps.notes.all()[id]
      const goal = note?.goal?.condition
      const checklist = note?.checklist ?? (goal === undefined ? undefined : goalChecklist(goal))
      const provider = message.provider ?? providerOf(id)
      this.#preparedSending.add(id)
      try {
        const employeeId = this.#deps.notes.all()[id]?.employeeId
        const tags = this.#deps.notes.all()[id]?.tags
        return await this.send({ ...first, provider, ...(employeeId === undefined ? {} : { employeeId }), ...(tags === undefined || tags.length === 0 ? {} : { tags }), ...(checklist === undefined ? {} : { checklist }) }, go, id, queued, delegateFrom, guardAttempt, delivery)
      } finally { this.#preparedSending.delete(id) }
    }
    if (message.session !== undefined && this.#holders.has(message.session)) throw new Error('Answer the request first: nothing is said in its card.')
    const goalOnly = message.text === '' && Boolean(message.goal?.trim())
    if (message.session !== undefined && guardSource === undefined && queued === undefined && message.again === undefined && !goalOnly && !this.#personSends.has(message) && !this.isManager(message.session) && !/^[!/]/.test(message.text.trim()) && this.#onPersonItem(message.session)) {
      const id = message.session
      const stale = this.#live.get(id)?.goal ?? this.#deps.notes.all()[id]?.goal
      if (stale !== undefined && isPersonGoal(stale.condition)) await this.send({ session: id, root: message.root, mode: message.mode, text: '/goal clear', ...modelSelection(message.model, message.reasoning) })
      this.#sendBack(id)
    }
    if (message.session !== undefined && this.isManager(message.session) && !this.#managerMessages.has(message)) {
      if (this.#managerSend === undefined) this.#ordinary(message.session)
      else return this.#managerSend(message)
    }
    if (message.session !== undefined && this.isManager(message.session) && this.#deps.notes.all()[message.session]?.managerPrompt === undefined) throw new Error('Manager instructions are missing. Restart Manager to restore its session.')
    let target = message.session === undefined
      ? message.submission === undefined ? undefined : this.#live.get(message.submission)
      : (this.#live.get(message.session) ?? this.#adopt(message.session))
    target ??= guardSource === undefined ? undefined : this.#live.get(guardSource)
    const duplicate = message.again === undefined ? undefined : target?.queued.find((one) => one.message.again === message.again)
    if (!go && guardSource === undefined && duplicate !== undefined && target !== undefined) {
      this.#finishDelivery(delivery, target.id, 'queued', { queued: duplicate.id })
      return target.id
    }
    const saved = message.again === undefined ? undefined : target?.items.get(message.again)
    if (saved?.kind === 'mine') {
      const { text: _text, images: _images, ...submission } = message
      message = { ...submission, text: saved.text, ...(saved.images === undefined ? {} : { images: saved.images }) }
    }
    if (target?.heldOperation !== undefined && guardSource === undefined && message.again === undefined && !go && !target.checkingIp) {
      const entry: Queued = { id: `queued:${randomUUID()}`, message: { ...message, session: target.id }, at: this.#now() }
      this.#queue(target, [...target.queued, entry])
      this.#finishDelivery(delivery, target.id, 'queued', { queued: entry.id })
      this.#recordMessage(target.id, message, queued)
      this.#changed()
      return target.id
    }
    if (target?.checkingIp === true) throw new Error('Not sent: another public IP check is in progress. Try again when it finishes.')
    if (message.session === undefined && guardSource !== undefined) {
      const { employeeId: _employee, tags: _tags, ...request } = message
      const employeeId = this.#deps.notes.all()[guardSource]?.employeeId
      const tags = this.#deps.notes.all()[guardSource]?.tags
      message = { ...request, ...(employeeId === undefined ? {} : { employeeId }), ...(tags === undefined || tags.length === 0 ? {} : { tags }) }
      if (employeeId !== undefined) this.#deps.validateEmployee?.(employeeId)
    }
    const operation: Extract<HeldOperation, { kind: 'message' }> = { kind: 'message', message, go, queued, delegateFrom }
    const provisional = message.session === undefined && guardSource === undefined && this.#deps.beforeSend !== undefined
    if (target === undefined && provisional) {
      const provider = message.provider ?? 'claude'
      assertProviderAvailable(provider)
      const id = message.submission ?? `${provider === 'claude' ? '' : `${provider}:`}pending-${randomUUID()}`
      target = this.#fresh(id, message.question === true ? homedir() : message.root, firstLine(message.text, 80), message.mode, message.question === true)
      if (message.employeeId !== undefined) this.#note(id, { employeeId: message.employeeId, employeeRoot: target.root })
      if (message.tags !== undefined && message.tags.length > 0) this.#note(id, { tags: [...message.tags] })
      if (message.follows !== undefined) this.#setLinks(id, 'from', [message.follows])
    }
    const attempt: GuardAttempt | undefined = guardAttempt ?? (target === undefined ? undefined : { live: target, guardGeneration: target.guardGeneration, deadline: Date.now() + 10_000 })
    try {
      if (this.#deps.beforeSend !== undefined) await this.#check(target, attempt)
      const id = await this.#send(message, go, attempt, queued, delegateFrom, delivery)
      // A task goes by another id once its first message goes, and is still for the same person.
      const assignee = this.#deps.notes.all()[target?.id ?? guardSource ?? id]?.assignee
      if (assignee !== undefined && this.#deps.notes.all()[id]?.assignee === undefined) this.#note(id, { assignee })
      const live = this.#live.get(id)
      if (live !== undefined && live.guardError === undefined) this.#clearGuard(live)
      if (target !== undefined && id !== target.id && this.#deps.notes.all()[target.id]?.prepared !== undefined) {
        const note = this.#deps.notes.all()[target.id]
        // Whoever sends a planned task did not create it.
        const { by: _sender, ...begun } = this.#deps.notes.all()[id] ?? {}
        this.#deps.notes.set(id, { ...begun, ...(note?.by === undefined ? {} : { by: note.by }) })
        // Sent, a planned task is in progress.
        this.#note(id, { ...(note?.title === undefined ? {} : { title: note.title }), ...(note?.status === undefined || note.status === 'todo' ? {} : { status: note.status }) })
        // Its links go with it, and those to it already follow it through `#current`.
        if (noteLinks(note).length > 0) this.#deps.notes.set(id, withLinked(this.#deps.notes.all()[id] ?? {}, noteLinks(note)))
        this.#live.delete(target.id)
        const { prepared: _prepared, unborn: _unborn, ...retired } = note ?? {}
        this.#deps.notes.set(target.id, { ...retired, hidden: true, preparedDestination: id })
        this.#changed()
      }
      if (provisional && target !== undefined && id !== target.id) {
        this.#live.delete(target.id)
        this.#note(target.id, { hidden: true, preparedDestination: id })
        this.#changed()
      }
      return id
    } catch (error) {
      if (target !== undefined && this.#live.get(target.id) !== target) throw new Error('The conversation was released before dispatch. Nothing was sent.', { cause: error })
      const cancelled = error instanceof GuardCancelled
      if (!(error instanceof GuardRefused) && !cancelled) {
        if (provisional && target !== undefined) { this.#live.delete(target.id); this.#changed() }
        throw error
      }
      const text = cancelled ? VPN_IP_CANCELLED_ERROR : error.message
      if (target === undefined) {
        const provider = message.provider ?? (message.session === undefined ? 'claude' : providerOf(message.session))
        const id = `${provider === 'claude' ? '' : `${provider}:`}pending-${randomUUID()}`
        target = this.#fresh(id, message.question === true ? homedir() : message.root, firstLine(message.text, 80), message.mode, message.question === true)
      }
      const existing = message.again === undefined ? undefined : target.items.get(message.again)
      if (!goalOnly && existing?.kind !== 'mine' && !go && !(guardSource !== undefined && [...target.items.values()].some((one) => one.kind === 'mine' && one.unsent === true))) {
        const mine: Extract<SessionItem, { kind: 'mine' }> = { kind: 'mine', id: `mine:${randomUUID()}`, text: message.text, at: this.#now(), unsent: true, ...(message.images === undefined ? {} : { images: message.images }) }
        target.items.set(mine.id, mine)
        this.#tellItems({ id: target.id, items: [mine] })
      }
      const mine = goalOnly ? undefined : existing?.kind === 'mine' ? existing : [...target.items.values()].findLast((one) => one.kind === 'mine' && one.unsent === true)
      const retained: HeldOperation = { ...operation, message: { ...message, ...(mine === undefined || message.session === undefined ? {} : { again: mine.id }) } }
      if (cancelled) target.state = 'failed'
      this.#finishDelivery(delivery, target.id, 'blocked', { reason: text })
      this.#blocked(target, retained, text)
      return target.id
    }
  }

  async #send(message: SessionMessage, go: boolean, attempt?: GuardAttempt, queued?: Queued['id'], delegateFrom?: Live['id'], delivery?: DeliveryAttempt): Promise<string> {
    if (message.session !== undefined && this.#closingSessions.has(message.session)) throw new Error('This conversation is being closed. Nothing was sent.')
    let live = message.session === undefined ? undefined : (this.#live.get(message.session) ?? this.#adopt(message.session))
    if (live === undefined) {
      if (message.employeeId !== undefined) this.#deps.validateEmployee?.(message.employeeId)
      const root = message.question === true ? homedir() : message.root
      const provider = message.session === undefined ? message.provider ?? 'claude' : providerOf(message.session)
      assertProviderAvailable(provider)
      const transport: ClaudeTransport = 'stream'
      const backend = this.#provider(provider, transport)
      if (!backend.available) throw new Error('Codex is not available. Install Codex and run codex login in a terminal.')
      if (!backend.images && (message.images?.length ?? 0) > 0) {
        throw new Error(`${backend.name} accepts text only. Choose an assistant that supports images.`)
      }
      if (backend.localOnly && isRemote(root)) throw new Error(`${backend.name} is available for local folders. Choose Claude Code Stream for this host.`)

      const id = backend.nativeGoals && message.session !== undefined ? message.session : await prepareProvider(provider, () => backend.create({ root, mode: message.mode, ...(message.model === undefined ? {} : { model: message.model }) }))
      assertProviderAvailable(provider)
      if (providerOf(id) !== provider) throw new Error(`${backend.name} returned a session ID without its provider prefix.`)
      live =
        message.question === true
          ? this.#fresh(id, root, firstLine(message.text, 80), message.mode, true)
          : this.#fresh(id, root, firstLine(message.text, 80), message.mode)
      if (backend.nativeGoals && message.session !== undefined) {
        live.begun = true
        await this.#reread(live)
      }
      // First, as the note's first line is who began it.
      if (message.session === undefined && message.by !== undefined) this.#note(id, { by: message.by }, movedBy(message))
      if (message.employeeId !== undefined) this.#note(id, { employeeId: message.employeeId, employeeRoot: root })
      if (message.session === undefined && message.tags !== undefined && message.tags.length > 0) this.#note(id, { tags: [...message.tags] })
      if (message.session === undefined && message.follows !== undefined) this.#setLinks(id, 'from', [message.follows])
      if (live.question) this.#keepNote(live)
    } else {
      await this.#applyPendingProvider(live)
      if (live.closing !== undefined) await live.closing
      if (live.driver === undefined) await this.#reread(live)
    }

    if (this.#live.get(live.id) !== live || this.#closingSessions.has(live.id)) throw new Error('The conversation was released before dispatch. Nothing was sent.')
    assertProviderAvailable(providerOf(live.id))
    this.#clearGuard(live)
    if (attempt !== undefined) attempt = { ...attempt, destination: { live, guardGeneration: live.guardGeneration } }
    const backend = this.#for(live)
    if (!backend.images && (message.images?.length ?? 0) > 0) {
      throw new Error(`${backend.name} accepts text only. Choose an assistant that supports images.`)
    }
    const goalOnly = backend.nativeGoals && message.text === '' ? message.goal?.trim() || undefined : undefined
    const busy = live.state === 'working' || live.state === 'asks' || live.injecting !== undefined
    const held = !busy && !go && (!live.question || this.#managerIds.has(live.id)) && (live.queued.length > 0 || !this.#may() || this.#startsAfter(live.id))
    const commandGoal = goalSent(message.text)
    const nativeGoal = backend.nativeGoals ? goalOnly ?? commandGoal : undefined
    const isNativeControl = goalOnly === undefined && nativeGoal !== undefined && ['pause', 'resume'].includes(nativeGoal.toLowerCase())
    const condition = isNativeControl ? undefined : goalOnly ?? commandGoal
    const priorChecklist = this.#deps.notes.all()[live.id]?.checklist
    const checklistChange = this.#goalChecklistChange(live, condition, !go)
    if (nativeGoal !== undefined && (goalOnly === undefined ? !isNativeControl : !busy && !held)) {
      if ((await backend.account()).key === true) throw new Error('Sign in with your ChatGPT plan to change a Codex goal.')
      if (goalOnly !== undefined) {
        await this.#hold(live, attempt)
        await live.driver?.readyForGoal?.()
      }
      if (this.#deps.beforeSend !== undefined) await this.#check(live, attempt)
      if (this.#live.get(live.id) !== live || this.#closingSessions.has(live.id)) throw new Error('The conversation was released before dispatch. Nothing was sent.')
      assertProviderAvailable(providerOf(live.id))
      if (nativeGoal === '') {
        await backend.clearGoal(live.id)
        if (this.#live.get(live.id) !== live) throw new Error('The conversation was released during goal dispatch. Inspect the deletion receipt.')
        if (this.#deps.notes.all()[live.id]?.checklist === priorChecklist) this.#note(live.id, checklistChange)
        this.#signal(live, { kind: 'goal', goal: undefined })
      } else {
        const goal = await backend.setGoal(live.id, nativeGoal)
        if (this.#live.get(live.id) !== live) throw new Error('The conversation was released during goal dispatch. Inspect the deletion receipt.')
        if (this.#deps.notes.all()[live.id]?.checklist === priorChecklist) this.#note(live.id, checklistChange)
        if (this.#deps.notes.all()[live.id]?.status !== undefined) this.mark(live.id, undefined, movedBy(message))
        const reported = goal?.status === 'complete' ? { condition: nativeGoal, checks: 0 } : goal?.goal
        this.#signal(live, { kind: 'goal', goal: reported, ...(goal?.status === undefined ? {} : { status: goal.status }) })
      }
      live.vpnGoalPaused = false
      this.#note(live.id, { vpnGoalPaused: undefined })
      this.#finishDelivery(delivery, live.id, 'accepted', { acceptance: 'host' })
      this.#recordMessage(live.id, message, queued)
      return live.id
    }
    live.messages += 1
    live.goalStatus = undefined
    // Clearing a goal is no new work, so a Done task stays Done.
    if (this.#deps.notes.all()[live.id]?.status !== undefined && goalSent(message.text) !== '') this.mark(live.id, undefined, movedBy(message))
    // Written by the person, it is theirs again to be sent; a message waits behind the ones already queued, and for a slot.
    if (!go) live.parked = false
    if (busy || held) {
      // A goal keeps the turn going until it holds, so it is cleared by stopping the turn and clearing it once it has.
      if (busy && live.goal !== undefined && goalSent(message.text) === '') {
        live.goal = undefined
        this.#note(live.id, { ...checklistChange, goal: undefined })
        live.clearing = true
        this.stop(live.id)
        this.#changed()
        return live.id
      }
      // A goal waiting its turn stands on the row already, as one sent straight away does.
      const waiting = goalOnly === undefined ? message.goal?.trim() || (backend.nativeGoals ? undefined : goalSent(message.text)) : undefined
      if (waiting !== undefined && waiting !== '') live.goal = { condition: waiting, checks: 0 }
      if (message.goal?.trim()) this.#note(live.id, { goal: live.goal })
      const entry: Queued = { id: `queued:${randomUUID()}`, message: { ...message, session: live.id }, at: this.#now() }
      this.#queue(live, [...live.queued, entry])
      this.#finishDelivery(delivery, live.id, 'queued', { queued: entry.id })
      this.#recordMessage(live.id, message, queued)
      if (!live.begun && !this.#rows.has(live.id) && !live.question) this.#note(live.id, { title: live.title, mode: live.mode, unborn: live.root })
      this.#changed()
      // Queued with no turn running, it goes only if someone looks for a free slot.
      if (!busy) this.#glance()
      return live.id
    }
    if (this.#deps.notes.all()[live.id]?.unborn !== undefined) {
      const { unborn: _unborn, ...note } = this.#deps.notes.all()[live.id] ?? {}
      this.#deps.notes.set(live.id, note)
    }

    live.reasoning = message.reasoning
    live.mode = message.mode
    // A conversation begun with a command is named after what is first said in it, and so is the one carried on in after `/clear`, which has no name yet either.
    if ((!live.begun || live.title === '') && ![...live.items.values()].some((item) => item.kind === 'mine')) {
      live.title = firstLine(message.text, 80) || live.title
    }
    if (live.chosen !== message.model) {
      live.chosen = message.model
      // What the tool last said answers is not what will. It says again when the turn begins.
      live.model = undefined
    }
    clearTimeout(live.back)
    delete live.goalReply
    delete live.checkedReply
    // The goal holds from the moment it is sent; the file says the rest once the turn is over.
    const goal = message.goal?.trim() || (backend.nativeGoals ? undefined : goalSent(message.text))
    if (goal !== undefined) {
      live.goal = goal === '' ? undefined : { condition: goal, checks: 0 }
      const guard = this.#deps.notes.all()[live.id]?.goalSafeguard
      if (guard !== undefined) this.#note(live.id, { goalSafeguard: goal === '' && this.#deps.notes.all()[live.id]?.checklist === undefined ? undefined : { ...guard, seen: 0 } })
      if (!backend.nativeGoals) this.#note(live.id, { ...checklistChange, goal: live.goal })
      if (live.goal !== undefined) this.#observeGoal(live, live.goal)
    }

    // The message is in the transcript before anything can go wrong with it.
    const again = message.again === undefined ? undefined : live.items.get(message.again)
    const saying = again?.kind === 'mine' ? again : message
    const gone = [...live.items.values()]
      .filter((item) => item.kind === 'note' && (item.note === 'failed' || item.note === 'limit'))
      .map((item) => item.id)
    for (const id of gone) live.items.delete(id)
    live.kept = live.kept.filter((kept) => !gone.includes(kept.item.id) && kept.item.id !== again?.id)
    const mine: SessionItem =
      again?.kind === 'mine'
        ? {
            kind: 'mine',
            id: again.id,
            text: again.text,
            ...(again.images === undefined ? {} : { images: again.images }),
            at: this.#now(),
          }
        : {
            kind: 'mine',
            id: `mine:${randomUUID()}`,
            text: message.text,
            ...(message.images === undefined || message.images.length === 0 ? {} : { images: message.images }),
            at: this.#now(),
          }
    this.#saidBy(live.id, { ...message, text: mine.text })
    live.items.set(mine.id, mine)
    this.#cancelCompact(live)
    delete live.contextMeasuredAt
    live.summarising = message.text.trim().split(/\s/, 1)[0] === '/compact'
    live.last = mine.id
    this.#beginSkills(live, mine.id, message.by)

    // A session runs on a plan or not at all. Asked of the tool again here,
    // where something is about to be started, because what the window was told
    // is as old as its last look. A host's own claude is checked by starting
    // it, not by this computer's account: this computer may be signed in with
    // a key while the host it reaches is on a plan, or the other way round.
    if (backend.subscriptionOnly && live.driver === undefined && !isRemote(live.root) && (await this.account(providerOf(live.id))).key === true) {
      this.#tellItems({ id: live.id, items: [mine], gone })
      this.#finishDelivery(delivery, live.id, 'blocked', { reason: 'This assistant is signed in with an API key; a subscription is required.' })
      this.#ended(live, { kind: 'ended', how: 'offPlan' })
      return live.id
    }

    live.state = 'working'
    live.stands = 'Working'
    live.at = this.#now()
    live.goalTurnStarted = live.at

    try {
      await this.#hold(live, attempt)
      if (this.#deps.beforeSend !== undefined) await this.#check(live, attempt)
      const safeguard = this.#deps.notes.all()[live.id]?.goalSafeguard
      if (backend.nativeGoals && safeguard?.resumeNative) {
        await backend.resumeGoal?.(live.id)
        const { resumeNative: _resume, ...active } = safeguard
        if (this.#deps.notes.all()[live.id]?.goalSafeguard === safeguard) this.#note(live.id, { goalSafeguard: active })
      }
      if (backend.nativeGoals && live.vpnGoalPaused) {
        await backend.resumeGoal?.(live.id)
        live.vpnGoalPaused = false
        this.#note(live.id, { vpnGoalPaused: undefined })
      }
      if (backend.nativeGoals && message.goal?.trim()) await backend.setGoal(live.id, message.goal.trim())
      if (backend.nativeGoals && message.goal?.trim()) this.#note(live.id, { goal: live.goal })
    } catch (error) {
      if (this.#live.get(live.id) !== live) throw new Error('The conversation was released before dispatch. Nothing was sent.', { cause: error })
      if (error instanceof GuardRefused || error instanceof GuardCancelled) {
        const unsent = { ...mine, unsent: true }
        live.items.set(mine.id, unsent)
        this.#tellItems({ id: live.id, items: [unsent], gone })
        live.state = 'failed'
        this.#uncut(live.id)
        this.#finishDelivery(delivery, live.id, 'blocked', { reason: error instanceof Error ? error.message : String(error) })
        this.#blocked(live, { kind: 'message', message: { ...message, session: live.id, again: mine.id }, go, queued, delegateFrom }, error instanceof GuardCancelled ? VPN_IP_CANCELLED_ERROR : error.message)
        return live.id
      }
      this.#tellItems({ id: live.id, items: [mine], gone })
      this.#finishDelivery(delivery, live.id, 'failed', { reason: error instanceof Error ? error.message : String(error) })
      this.#ended(live, { kind: 'ended', how: 'failed', text: error instanceof Error ? error.message : String(error) })
      return live.id
    }

    if (this.#deps.beforeSend !== undefined) {
      try { await this.#check(live, attempt) } catch (error) {
        if (this.#live.get(live.id) !== live) throw new Error('The conversation was released before dispatch. Nothing was sent.', { cause: error })
        const unsent = { ...mine, unsent: true }
        live.items.set(mine.id, unsent)
        this.#tellItems({ id: live.id, items: [unsent] })
        live.state = 'failed'
        this.#uncut(live.id)
        this.#finishDelivery(delivery, live.id, 'blocked', { reason: error instanceof Error ? error.message : String(error) })
        this.#blocked(live, { kind: 'message', message: { ...message, session: live.id, again: mine.id }, go, queued, delegateFrom }, error instanceof GuardCancelled ? VPN_IP_CANCELLED_ERROR : error instanceof Error ? error.message : String(error))
        this.#changed()
        return live.id
      }
    }
    if (this.#live.get(live.id) !== live || this.#closingSessions.has(live.id)) throw new Error('The conversation was released before dispatch. Nothing was sent.')
    if (this.#deps.notes.all()[live.id]?.goalSafeguard?.pause !== undefined) throw new Error('Resume the paused goal first.')
    this.#note(live.id, {
      mode: live.mode,
      ...(this.#deps.notes.all()[live.id]?.managerPrompt === undefined ? {} : { managerBegun: true as const }),
      transport: live.transport,
      ...(live.chosen === undefined ? {} : { model: live.chosen }),
      reasoning: live.reasoning,
      here: this.#deps.notes.all()[live.id]?.here ?? !live.begun,
      title: this.#deps.notes.all()[live.id]?.title ?? live.title,
      ...(!live.question && !this.isManager(live.id) && !this.#rows.has(live.id) ? {
        boardRow: { root: live.root, title: live.title, at: live.at, driven: true },
      } : {}),
      // Written as the turn starts, since a crash leaves no chance to write anything as it ends.
      cut: { root: live.root, at: this.#now() },
    })
    this.#tellItems({ id: live.id, items: [mine], gone })
    this.#changed()
    live.begun = true

    // The tool's file has the commands from here on, with the message they went with.
    const told = live.told
    live.told = []
    live.kept = live.kept.filter((kept) => !told.some((one) => one.id === kept.item.id))
    const managerPrompt = this.#deps.notes.all()[live.id]?.managerPrompt
    if (live.driver === undefined) throw new Error('The assistant disconnected before dispatch.')
    const sent = this.#deps.notes.all()[live.id]?.managerPromptSent
    const hash = managerPrompt === undefined || this.#for(live).systemPrompt === true ? undefined : createHash('sha256').update(managerPrompt).digest('hex')
    const remind = hash !== undefined && saying.text !== '/compact' && (sent?.hash !== hash || live.used !== undefined && live.used < sent.used)
    try {
      live.driver.send(remind && managerPrompt !== undefined ? managerContext(managerPrompt, saying.text) : saying.text, saying.images, told.flatMap((one) => one.blocks))
      if (hash !== undefined) this.#note(live.id, { managerPromptSent: { hash, used: remind ? live.used ?? 0 : Math.max(sent?.used ?? 0, live.used ?? 0) } })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      this.#finishDelivery(delivery, live.id, 'failed', { reason })
      this.#ended(live, { kind: 'ended', how: 'failed', text: reason })
      return live.id
    }
    this.#finishDelivery(delivery, live.id, 'accepted', { acceptance: 'host' })
    this.#recordMessage(live.id, message, queued)
    return live.id
  }

  /**
   * A command typed after `!`: run in the project folder, shown in the
   * conversation, and handed to Claude with the next message, the way the
   * terminal's `!` is. One that wants a keyboard is opened in a terminal
   * instead, and waited for there.
   */
  async shell(asked: ShellCommand): Promise<string> {

    if (asked.session !== undefined && this.#deps.notes.all()[asked.session]?.managerPrompt !== undefined) throw new Error('Manager can operate GeckIt only through its restricted CLI interface.')

    let live = asked.session === undefined ? undefined : (this.#live.get(asked.session) ?? this.#adopt(asked.session))
    const command = asked.command.trim()
    if (live === undefined) {
      const provider = asked.session === undefined ? asked.provider ?? 'claude' : providerOf(asked.session)
      assertProviderAvailable(provider)
      const backend = this.#provider(provider, isRemote(asked.root) || process.platform === 'win32' ? 'stream' : this.#deps.transport?.())
      if (backend.localOnly && isRemote(asked.root)) throw new Error(`${backend.name} is available for local folders.`)
      if (this.#deps.beforeSend !== undefined) await this.#check(live)
      const id = backend.nativeGoals && asked.session !== undefined ? asked.session : await prepareProvider(provider, () => backend.create({ root: asked.root, mode: 'auto' }))
      assertProviderAvailable(provider)
      live = this.#fresh(id, asked.root, firstLine(`!${command}`, 80), sessionMode(undefined))
      if (backend.nativeGoals && asked.session !== undefined) {
        live.begun = true
        await this.#reread(live)
      } else this.#note(id, { here: true })
    } else if (live.driver === undefined) {
      await this.#reread(live)
    }
    const held = live
    const terminal = wantsKeyboard(command) ? this.#deps.terminal : undefined
    // In a conversation Claude has answered in, a command is answered as soon as it ends, so the turn goes on without being told to.
    const wanted = [...held.items.values()].some((one) => one.kind === 'theirs')
    const item: SessionItem = {
      kind: 'shell',
      id: `shell:${randomUUID()}`,
      command,
      output: '',
      at: this.#now(),
      running: true,
      ...(terminal === undefined ? {} : { terminal: true }),
    }
    held.kept.push({ after: [...held.items.keys()].at(-1), item })
    held.items.set(item.id, item)
    held.at = this.#now()
    this.#tellItems({ id: held.id, items: [item] })

    const show = (next: SessionItem): void => {
      if (this.#live.get(held.id) !== held) return
      held.items.set(next.id, next)
      held.kept = held.kept.map((kept) => (kept.item.id === next.id ? { ...kept, item: next } : kept))
      this.#tellItems({ id: held.id, items: [next] })
    }
    // What it prints is drawn a few times a second, not once a line.
    let printed = ''
    let drawing: NodeJS.Timeout | undefined
    let quiet: NodeJS.Timeout | undefined
    const typed = (asks: boolean): void => {
      if ((held.typing === item.id) === asks) return
      held.typing = asks ? item.id : held.typing === item.id ? undefined : held.typing
      this.#changed()
    }

    const running =
      terminal === undefined
        ? (this.#deps.shell ?? runShell)(held.root, command, (output) => {
            printed = output
            drawing ??= setTimeout(() => {
              drawing = undefined
              if (held.commands.has(item.id)) show({ ...item, output: printed })
            }, 100)
            typed(false)
            clearTimeout(quiet)
            quiet = setTimeout(() => {
              if (held.commands.has(item.id)) typed(asksToType(printed))
            }, ASKS_AFTER)
          })
        : runInTerminal(held.root, command, terminal)
    held.commands.set(item.id, running)
    this.#changed()
    void running.done.then((ran) => {
      clearTimeout(drawing)
      clearTimeout(quiet)
      if (held.typing === item.id) held.typing = undefined
      held.commands.delete(item.id)
      const { running: _running, ...rest } = item
      show({
        ...rest,
        output: ran.output,
        ...(ran.stopped ? { stopped: true } : ran.code !== undefined && ran.code !== 0 ? { code: ran.code } : {}),
      })
      held.told.push({ id: item.id, blocks: toldClaude(command, ran) })
      this.#changed()
      if (!wanted || ran.stopped || this.#live.get(held.id) !== held) return
      void this.send({
        session: held.id,
        root: held.root,
        mode: held.mode,
        text: 'I ran it.',
        ...(held.chosen === undefined ? {} : { model: held.chosen }),
        ...(held.reasoning === undefined ? {} : { reasoning: held.reasoning }),
      }).catch(() => undefined)
    })
    return held.id
  }

  stopShell(id: string, item: string): void {
    this.#live.get(id)?.commands.get(item)?.stop()
  }

  typeShell(id: string, item: string, text: string): void {
    const live = this.#live.get(id)
    live?.commands.get(item)?.write?.(text)
    if (live?.typing !== item) return
    live.typing = undefined
    this.#changed()
  }

  /** A command the tool is waiting on, sent on in the background: the turn goes on, and so does the command. */
  async toBackground(id: string, item: string): Promise<void> {
    const live = this.#live.get(id)
    if (live?.driver?.control === undefined || live.checkingIp) return
    if (this.#deps.beforeSend !== undefined) {
      try { await this.#check(live) } catch (error) {
        if (error instanceof GuardRefused) this.#blocked(live, { kind: 'background', item }, error.message)
        return
      }
      this.#clearGuard(live)
    }
    await live.driver.control({ subtype: 'background_tasks', tool_use_id: item }).catch(() => undefined)
  }

  stopTask(id: string, task: string): void {
    void this.#live.get(id)?.driver?.control?.({ subtype: 'stop_task', task_id: task }).catch(() => undefined)
  }

  /** Takes one that has ended off the list, as x does in the terminal's `/tasks`. */
  clearTask(id: string, task: string): void {
    const live = this.#live.get(id)
    const one = mergeTasks([this.#rows.get(id)?.tasks, live?.tasks], this.#deps.now?.() ?? Date.now()).find((one) => one.id === task)
    if (one === undefined || !taskTerminal(one)) return
    const cleared = this.#clearedTasks.get(id) ?? new Map<string, number>()
    cleared.set(task, one.observedAt ?? one.ended ?? one.started)
    this.#clearedTasks.set(id, cleared)
    if (live !== undefined) live.tasks = live.tasks.filter((one) => one.id !== task)
    this.#changed()
  }

  /** What a task in the background has printed so far, or what a helper has said and done. */
  async taskOutput(id: string, task: string): Promise<TaskOutput | undefined> {
    const live = this.#live.get(id)
    const row = this.#rows.get(id)
    const root = live?.root ?? row?.root
    const one = mergeTasks([row?.tasks, live?.tasks], this.#deps.now?.() ?? Date.now()).find((each) => each.id === task)
    if (root === undefined || one === undefined) return undefined
    const elsewhere = this.#deps.taskOutput
    if (elsewhere !== undefined) {
      const read = await elsewhere(root, id, one)
      if (read !== undefined) return read
      // A host not reached for it is not a reason to read this computer's own files instead: there is nothing of this task's here.
      if (isRemote(root)) return undefined
    }
    return taskOutput(root, one.output ?? (await taskFile(root, id, one.id)), one.kind)
  }

  /** Have a process holding the conversation, started the way its mode needs. */
  async #hold(live: Live, attempt?: GuardAttempt): Promise<void> {

    if (this.#managerIds.has(live.id) && (this.#deps.notes.all()[live.id]?.managerPrompt === undefined || this.#suspendedManagers.has(live.id))) throw new Error('Manager cannot start without its active session instructions.')

    clearTimeout(live.quiet)
    if (live.closing !== undefined) await live.closing

    // The tool takes its model when a conversation is taken up, and is told how it may act when it starts, so
    // another model or a change of mind is a new start. Let go of before it is ended, so Remote Control carries over.
    if (live.driver !== undefined && (live.ran !== live.chosen || live.runs !== live.mode || live.ranReasoning !== live.reasoning || live.ranTransport !== live.transport)) {

      const old = live.driver
      live.driver = undefined
      live.injectionEchoes = []
      live.tasks = ended(live.tasks)
      const closing = old.end().finally(() => { if (live.closing === closing) live.closing = undefined })
      live.closing = closing
      if (this.#for(live).waitForExit) await closing
      else void closing.catch(() => undefined)
    }

    if (live.driver !== undefined) return

    live.injectionEchoes = []

    const backend = this.#for(live)
    const resume = live.begun || (await backend.has(live.root, live.id))
    // A new run counts from nothing, so the one before it is counted in with the earlier ones.
    if (live.running !== undefined) live.spent = (live.spent ?? 0) + live.running
    live.running = undefined
    live.runs = live.mode
    live.ranTransport = live.transport
    live.ran = live.chosen
    live.ranReasoning = live.reasoning

    if (this.#deps.beforeSend !== undefined) await this.#check(live, attempt)
    if (this.#live.get(live.id) !== live || this.#closingSessions.has(live.id)) throw new Error('The conversation was released before dispatch. Nothing was sent.')
    assertProviderAvailable(providerOf(live.id))
    let assignedDriver: Driver | undefined = undefined
    const driver = backend.hold(
      {
        root: live.root,
        id: live.id,
        resume,
        mode: live.mode,
        ...(this.#deps.notes.all()[live.id]?.managerPrompt === undefined ? {} : { managerPrompt: this.#deps.notes.all()[live.id]?.managerPrompt }),
        ...(live.chosen === undefined ? {} : { model: live.chosen }),
        ...(live.reasoning === undefined ? {} : { reasoning: live.reasoning }),
        ...(resume || live.fork === undefined ? {} : { fork: live.fork }),
      },
      (heard) => {
        if (assignedDriver !== undefined && live.driver !== assignedDriver) return
        this.#hear(live, heard)
      },
      () => {
        if (assignedDriver === undefined || live.driver !== assignedDriver) return
        live.driver = undefined
        live.injectionEchoes = []
        // What ran in the background went with the process. What it printed is still there to read.
        if (live.remote === undefined && !live.tasks.some(running)) return
        live.remote = undefined
        live.tasks = ended(live.tasks)
        this.#changed()
      },
    )
    assignedDriver = heldDriver(backend, driver)
    live.driver = assignedDriver
    if (live.remote !== undefined) void this.#remoteOn(live).catch(() => this.#remoteOff(live))
  }

  /**
   * Remote Control for one conversation: on, it can be continued from claude.ai
   * or the Claude app, and the process holding it here stays up until it is
   * turned off. Says where it is on claude.ai, or why the tool would not.
   */
  async remote(id: string, on: boolean): Promise<{ readonly url?: string; readonly error?: string }> {
    if (this.#deps.notes.all()[id]?.managerPrompt !== undefined) return { error: 'Use Telegram to talk to Manager.' }
    const live = this.#live.get(id) ?? this.#adopt(id)
    if (live === undefined) return { error: 'This conversation is not here any more.' }
    if (!this.#for(live).remoteControl) return { error: 'Remote Control is available in Stream mode.' }
    if (!on) {
      if (live.driver !== undefined) await this.#for(live).remote(live.driver, false).catch(() => undefined)
      this.#remoteOff(live)
      return {}
    }
    // This computer's own account is what a local session runs on; a host's is its own, and is not asked here.
    if (!isRemote(live.root) && (await this.account()).key === true) {
      return { error: 'That claude is signed in with an API key, and GeckIt only runs sessions on a plan.' }
    }
    try {
      const attempt: GuardAttempt = { live, guardGeneration: live.guardGeneration, deadline: Date.now() + 10_000 }
      await this.#hold(live, attempt)
      const url = await this.#remoteOn(live, attempt)
      this.#clearGuard(live)
      return { url }
    } catch (error) {
      if (error instanceof GuardRefused) this.#blocked(live, { kind: 'remote' }, error.message)
      this.#remoteOff(live)
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }

  async #remoteOn(live: Live, attempt?: GuardAttempt): Promise<string> {
    const driver = live.driver
    if (driver === undefined) throw new Error('Claude Code is not running for this conversation.')
    if (this.#deps.beforeSend !== undefined) await this.#check(live, attempt)
    assertProviderAvailable(providerOf(live.id))
    const url = await this.#for(live).remote(driver, true, this.#deps.notes.all()[live.id]?.title ?? live.title) ?? ''
    live.remote = url
    this.#changed()
    return url
  }

  #remoteOff(live: Live): void {
    if (live.remote === undefined) return
    live.remote = undefined
    this.#rest(live)
    this.#changed()
  }

  readonly #managerRequests = new WeakMap<Live, Map<string, string>>()

  #managerFingerprint(live: Live, ask: string): string | undefined {
    const revision = this.#managerRequests.get(live)?.get(ask)
    const wanted = live.asks.get(ask)
    return revision === undefined || wanted === undefined ? undefined : `${revision}:${createHash('sha256').update(JSON.stringify(wanted)).digest('hex')}`
  }

  pendingForManager(id: string): readonly { readonly id: string; readonly fingerprint: string; readonly card: SessionCard }[] {
    const live = this.#live.get(id)
    if (live?.driver === undefined) return []
    return [...live.asks].map(([ask, wanted]) => ({ id: cardId(ask), fingerprint: this.#managerFingerprint(live, ask) ?? '', card: cardFor(wanted, pathOf(live.root)) }))
  }

  async answerForManager(id: string, card: string, answer: string, fingerprint: string, current: () => boolean): Promise<boolean> {
    return this.#answer(id, card, answer, fingerprint, current)
  }

  async answer(id: string, card: string, answer: CardAnswer | string): Promise<boolean> {
    this.#ordinary(id)
    return this.#answer(id, card, answer)
  }

  async #answer(id: string, card: string, answer: CardAnswer | string, expected?: string, current: () => boolean = () => true): Promise<boolean> {
    const live = this.#live.get(id)
    const ask = card.startsWith('card:') ? card.slice('card:'.length) : card
    const wanted = live?.asks.get(ask)
    const driver = live?.driver
    if (driver === undefined || !current() || live === undefined || wanted === undefined || (expected !== undefined && this.#managerFingerprint(live, ask) !== expected)) return false

    const elicitation = wanted.kind === 'elicitation' ? elicitationAnswer(answer, wanted) : undefined
    if (wanted.kind === 'elicitation' && elicitation === undefined) return false

    if (answer !== 'no' && (elicitation === undefined || elicitation.action === 'accept') && this.#deps.beforeSend !== undefined) {
      if (live.checkingIp) return false
      try { await this.#check(live) } catch (error) {
        if (error instanceof GuardRefused) this.#blocked(live, { kind: 'answer', card, answer }, error.message)
        return false
      }
      if (this.#live.get(id) !== live || live.asks.get(ask) !== wanted || (expected !== undefined && this.#managerFingerprint(live, ask) !== expected)) return false
    }
    if (!current() || live.driver !== driver || this.#live.get(id) !== live || live.asks.get(ask) !== wanted) return false
    this.#clearGuard(live)
    live.asks.delete(ask)
    this.#managerRequests.get(live)?.delete(ask)

    if (answer === 'session') for (const key of grantKeys(wanted)) live.grants.add(key)
    if (wanted.kind === 'start' && answer !== 'no') {
      // The tool leaves plan mode by itself once the plan is let go ahead.
      live.mode = 'manual'
      live.runs = 'manual'
      this.#note(live.id, { mode: 'manual' })
    }

    const before = [...live.items.keys()]
    // The tool names paths on its own computer, so a card about a host is read against that, not the `ssh://` root that names it.
    const folder = pathOf(live.root)
    const folded: SessionItem = {
      kind: 'card',
      id: cardId(ask),
      card: { ...cardFor(wanted, folder), answered: answeredLine(wanted, answer, folder) },
    }
    live.items.set(folded.id, folded)
    live.kept.push({ after: before[before.indexOf(folded.id) - 1], item: folded })
    // What was allowed goes on under the line that says so, which is the order it happened in.
    const line = live.held.get(ask)
    live.held.delete(ask)
    const on = answer === 'no' || line === undefined ? [] : [line]
    for (const item of on) live.items.set(item.id, item)
    this.#tellItems({ id: live.id, items: [folded, ...on] })

    if (live.asks.size === 0) {
      const doing = on[0]?.kind === 'did' ? on[0].what : ''
      live.state = 'working'
      live.stands = doing === '' ? 'Working' : `Working - ${doing.charAt(0).toLowerCase()}${doing.slice(1)}`
    } else {
      live.stands = waitingFor([...live.asks.values()][0] ?? wanted)
    }
    this.#changed()
    driver.answer(ask, answer)
    return true
  }

  /**
   * A mode chosen under the field holds from now, not from the next message:
   * Claude Code is moved between Manual and Auto as it runs, and what is
   * waiting when it goes into Auto is handed back, so its own check decides it.
   * Plan is still a new start at the next message.
   */
  async mode(id: string, mode: SessionMode): Promise<void> {
    const live = this.#live.get(id)
    if (live === undefined || live.mode === mode) return
    if (mode === 'auto' && this.#deps.beforeSend !== undefined && this.#deps.notes.all()[id]?.prepared === undefined) {
      if (live.checkingIp) return
      try { await this.#check(live) } catch (error) {
        if (error instanceof GuardRefused) this.#blocked(live, { kind: 'mode', mode }, error.message)
        return
      }
      this.#clearGuard(live)
    }

    live.mode = mode
    this.#note(live.id, { mode })

    if (live.driver?.permit !== undefined && live.runs !== 'plan' && mode !== 'plan' && live.runs !== mode) {
      live.runs = mode
      const again =
        mode === 'auto'
          ? [...live.asks].filter(([, wanted]) => wanted.kind !== 'question' && wanted.kind !== 'start' && wanted.kind !== 'elicitation').map(([ask]) => ask)
          : []
      for (const ask of again) {
        live.asks.delete(ask)
        this.#managerRequests.get(live)?.delete(ask)
        live.held.delete(ask)
        live.items.delete(cardId(ask))
      }
      if (again.length > 0) {
        const next = [...live.asks.values()][0]
        live.state = next === undefined ? 'working' : 'asks'
        live.stands = next === undefined ? 'Working' : waitingFor(next)
        this.#tellItems({ id: live.id, items: [], gone: again.map(cardId) })
      }

      live.driver.permit(mode, again)
    }
    this.#changed()
  }

  /** Select how the same Claude conversation is held on its next turn. */
  transport(id: string, transport: ClaudeTransport): void {
    const live = this.#live.get(id) ?? this.#adopt(id)
    if (live === undefined || providerOf(id) !== 'claude' || live.transport === transport || transport !== 'stream') return
    if (live.state === 'working' || live.state === 'asks' || live.remote !== undefined) return
    if (this.#provider('claude', transport).localOnly && (isRemote(live.root) || process.platform === 'win32')) return
    live.transport = transport
    this.#note(id, { transport })
    if (live.driver !== undefined) {
      const old = live.driver
      live.driver = undefined
      live.closing = old.end().finally(() => { live.closing = undefined })
    }
    this.#changed()
  }

  stop(id: string): void {
    const live = this.#live.get(id)
    if (live !== undefined) {
      live.guardGeneration += 1
      for (const cancel of live.guardCancels) cancel()
      if (live.checkingIp) {
        live.checkingIp = false
        this.#changed()
        if (live.driver === undefined) return
      }
    }
    for (const running of live?.commands.values() ?? []) running.stop()
    if (live === undefined || (live.state !== 'working' && live.state !== 'asks')) return
    if (live.driver === undefined) {
      this.#ended(live, { kind: 'ended', how: 'stopped' })
      return
    }
    live.driver.stop()
    if (live.state !== 'working' && live.state !== 'asks') return
    // A tool that does not answer Stop is stopped the other way.
    if (live.stopping !== undefined) return
    live.stopping = setTimeout(() => {
      if (live.state !== 'working' && live.state !== 'asks') return
      const driver = live.driver
      live.driver = undefined
      if (driver !== undefined) {
        const closing = driver.end().catch(() => undefined).finally(() => { if (live.closing === closing) live.closing = undefined })
        live.closing = closing
      }
      this.#ended(live, { kind: 'ended', how: 'stopped' })
    }, STOP_HEARD)
    this.#changed()
  }

  async steer(id: string, text: string, attempt?: string): Promise<SessionDeliveryReceipt> {
    const delivery = this.#beginDelivery(id, 'steer', attempt)
    const live = this.#live.get(id)
    const blocked = (reason: string, status: 'blocked' | 'unsupported' = 'blocked'): SessionDeliveryReceipt => {
      this.#finishDelivery(delivery, id, status, { reason })
      return delivery.receipt
    }
    if (!text.trim()) return blocked('Enter a correction before steering.')
    if (live !== undefined && live.asks.size > 0) return blocked('Answer the assistant before sending this message.')
    if (/^!|^\/[a-z][\w-]*(?:\s|$)/i.test(text.trim())) return blocked('Commands and goals wait until the current work finishes.')
    if (live === undefined || live.state !== 'working' || live.vpnPaused || live.heldOperation !== undefined || live.stopping !== undefined) return blocked('The assistant is not working. Nothing was queued.')
    if (live.injecting !== undefined || live.checkingIp || this.#dispatching.has(id)) return blocked('Another delivery or public IP check is in progress. Nothing was queued.')
    if (live.driver?.inject === undefined) return blocked('This assistant cannot receive a message while working.', 'unsupported')
    const selected: Queued = { id: `steer:${delivery.receipt.attempt}`, at: this.#now(), message: { session: id, root: live.root, mode: live.mode, text } }
    try { await this.#inject(live, selected, true, delivery) }
    catch (error) {
      const reason = (error instanceof Error ? error.message : String(error)).replace('Your message is still queued.', 'Nothing was queued.')
      this.#finishDelivery(delivery, id, error instanceof GuardRefused || error instanceof GuardCancelled ? 'blocked' : 'failed', { reason })
    }
    return delivery.receipt
  }

  async injectQueued(id: string, queued: string, delivery?: DeliveryAttempt): Promise<void> {
    const live = this.#live.get(id)
    const selected = live?.queued.find((one) => one.id === queued)
    if (live === undefined || selected === undefined || live.injecting !== undefined || this.#dispatching.has(id)) {
      this.#finishDelivery(delivery, id, 'blocked', { reason: 'The queued message changed or another delivery is in progress.' })
      return
    }
    await this.#inject(live, selected, false, delivery)
  }

  async #inject(live: Live, selected: Queued, direct: boolean, delivery?: DeliveryAttempt): Promise<void> {
    const queued = selected.id
    const driver = live.driver
    if (driver?.inject === undefined) throw new Error('This assistant cannot receive a message while working.')
    if (live.state !== 'working' || live.stopping !== undefined) throw new Error('The assistant is no longer working. Your message is still queued.')
    if (live.asks.size > 0) throw new Error('Answer the assistant before sending this message.')
    if (/^!|^\/[a-z][\w-]*(?:\s|$)/i.test(selected.message.text.trim()) || selected.message.goal?.trim()) throw new Error('Commands and goals wait until the current work finishes.')
    if (this.#deps.beforeSend !== undefined) {
      if (live.checkingIp) { if (direct) throw new GuardRefused('Another public IP check is in progress. Nothing was queued.'); return }
      try { await this.#check(live) } catch (error) {
        if (direct) throw error
        this.#finishDelivery(delivery, live.id, 'blocked', { reason: error instanceof Error ? error.message : String(error) })
        if (error instanceof GuardRefused) this.#blocked(live, { kind: 'inject', queued }, error.message)
        return
      }
      if (live.driver !== driver || live.state !== 'working' || live.stopping !== undefined || live.asks.size > 0 || (!direct && live.queued.find((one) => one.id === queued) !== selected)) {
        if (direct) throw new GuardCancelled('The working turn changed. Nothing was queued.')
        this.#finishDelivery(delivery, live.id, 'blocked', { reason: 'The working turn or queued message changed before dispatch.' })
        return
      }
      this.#clearGuard(live)
    }
    const generation = live.guardGeneration
    const before = [...live.told]
    const item: Extract<SessionItem, { kind: 'mine' }> = {
      kind: 'mine', id: `mine:${randomUUID()}`, text: selected.message.text, at: this.#now(),
      ...(selected.message.images === undefined || selected.message.images.length === 0 ? {} : { images: selected.message.images }),
    }
    const echo: Live['injectionEchoes'][number] = { item, text: [...before.flatMap((one) => one.blocks), selected.message.text].join('\n\n'), native: undefined }
    this.#saidBy(live.id, selected.message)
    live.injecting = queued
    live.injectionEchoes.push(echo)
    this.#changed()
    try {
      await driver.inject(selected.message.text, selected.message.images, before.flatMap((one) => one.blocks))
      const current = this.#live.get(live.id) === live && live.driver === driver && generation === live.guardGeneration
      if (!direct) this.#queue(live, live.queued.filter((one) => one.id !== queued))
      this.#finishDelivery(delivery, live.id, 'steered', { acceptance: 'runtime' })
      if (current) {
        live.parked = false
        live.told = live.told.filter((one) => !before.includes(one))
        live.kept = live.kept.filter((kept) => !before.some((one) => one.id === kept.item.id))
      }
      live.items.set(item.id, item)
      live.last = item.id
      live.at = this.#now()
      this.#tellItems({ id: live.id, items: [item] })
    } catch (error) {
      live.injectionEchoes = live.injectionEchoes.filter((one) => one !== echo)
      if (!direct) live.parked = true
      throw error
    } finally {
      live.injecting = undefined
      this.#changed()
      if (live.state !== 'working' && live.state !== 'asks') this.#glance()
    }
  }

  /** A message taken out of the queue before it went, to be cancelled or typed again. */
  unqueue(id: string, queued: string): SessionMessage | undefined {
    const live = this.#live.get(id) ?? this.#adopt(id)
    const taken = live?.queued.find((one) => one.id === queued)
    if (live === undefined || taken === undefined || live.injecting !== undefined) return undefined
    this.#queue(live, live.queued.filter((one) => one !== taken))
    this.#changed()
    return taken.message
  }

  /** A picture that waits with a queued message, whole. */
  queuedPicture(id: string, queued: string, index: number): SessionImage | undefined {
    const live = this.#live.get(id) ?? this.#adopt(id)
    return live?.queued.find((one) => one.id === queued)?.message.images?.[index]
  }

  /** A message waiting in the queue, said again in other words. Its place in the queue and its pictures stay. */
  requeue(id: string, queued: string, text: string): void {
    const live = this.#live.get(id) ?? this.#adopt(id)
    const at = live?.queued.findIndex((one) => one.id === queued) ?? -1
    const said = text.trim()
    if (live === undefined || at === -1 || said === '' || live.injecting !== undefined) return
    const was = live.queued[at]
    if (was === undefined) return
    this.#queue(
      live,
      live.queued.map((one, index) => (index === at ? { id: one.id, message: { ...was.message, text: said } } : one)),
    )
    this.#changed()
  }

  reorderQueued(id: string, queued: string, target: string, after: boolean): void {
    const live = this.#live.get(id) ?? this.#adopt(id)
    if (live === undefined || queued === target || live.injecting !== undefined) return
    const moved = live.queued.find((one) => one.id === queued)
    if (moved === undefined || !live.queued.some((one) => one.id === target)) return
    const next = live.queued.filter((one) => one !== moved)
    const at = next.findIndex((one) => one.id === target)
    next.splice(at + (after ? 1 : 0), 0, moved)
    if (next.every((one, index) => one === live.queued[index])) return
    this.#queue(live, next)
    this.#changed()
  }

  /**
   * A message taken out of the queue and started as a conversation of its own, in the same project and mode:
   * empty, or with this one's history as it stood when the message was queued.
   */
  async delegate(id: string, queued: string, history = false, delivery?: DeliveryAttempt): Promise<string | undefined> {
    const from = this.#live.get(id) ?? this.#adopt(id)
    const at = from?.queued.find((one) => one.id === queued)?.at ?? this.#now()
    const taken = from?.queued.find((one) => one.id === queued)?.message

    if (taken === undefined || from === undefined || from.injecting !== undefined || this.#dispatching.has(id)) return undefined
    this.#dispatching.add(id)
    const generation = from.guardGeneration
    const attempt: GuardAttempt = { live: from, guardGeneration: generation, deadline: Date.now() + 10_000 }
    try {
      const { session: _from, again: _again, ...message } = taken
      const mode = from.mode
      if (this.#deps.beforeSend !== undefined) {
        try { await this.#check(from, attempt) } catch (error) {
          if (error instanceof GuardRefused) this.#blocked(from, { kind: 'delegate', queued, history }, error.message)
          return undefined
        }
      }
      if (!history) {
        const started = await this.send({ ...message, mode, provider: providerOf(id) }, false, id, queued, id, attempt, delivery)
        if (this.#live.get(started)?.heldOperation === undefined) {
          this.unqueue(id, queued)
          this.#clearGuard(from)
        }
        return started
      }
      const forked = await this.#for(from).fork(from.root, id, at, mode, from.chosen)
      if (generation !== from.guardGeneration || !from.queued.some((one) => one.id === queued)) return undefined
      const live = this.#fresh(forked.id, from.root, firstLine(message.text, 80), mode)
      live.begun = forked.begun
      live.fork = forked.fork
      for (const item of forked.items) live.items.set(item.id, item)
      if (forked.begun) this.#note(forked.id, { here: true })
      const started = await this.send({ ...message, mode, session: forked.id }, false, id, queued, id, attempt, delivery)
      if (this.#live.get(started)?.heldOperation === undefined) {
        this.unqueue(id, queued)
        this.#clearGuard(from)
      }
      return started
    } finally {
      this.#dispatching.delete(id)
    }
  }

  /** On a start, the conversations a closed GeckIt left with queued messages wait for a slot again, top of the board first. */
  async resumeQueues(): Promise<void> {
    for (const [id, note] of Object.entries(this.#deps.notes.all())) {
      const first = note.queued?.[0]
      if (first === undefined || this.#live.has(id)) continue
      if (!this.#rows.has(id)) await this.list([first.message.root])
      // Its turn is not continued: what was queued behind it goes instead, when a slot is free.
      this.#uncut(id)
      this.#adopt(id)
    }
    this.#changed()
    this.#glance()
  }

  /**
   * Marked in review, blocked or done; nothing takes the mark off. A task closes only once every task started under it
   * is closed, or with them when `subtasks` says so; a closed one opened again opens the closed tasks above it.
   */
  mark(id: string, status: SessionStatus | undefined, attribution?: StatusAttribution, how: { readonly subtasks?: boolean; readonly restart?: boolean } = {}): void {
    if (status !== undefined && !SESSION_STATUSES.some((one) => one.status === status)) throw new Error('Invalid task status.')
    if (checklistStopped(status)) {
      const open = this.#openSubtasks(id)
      if (open.length > 0 && how.subtasks !== true) throw new Error(`Close its subtasks first: ${open.map((one) => this.#said(one)).join(', ')}.`)
      // A parent comes before what it started, so closing it has closed those already.
      for (const one of open) if (!checklistStopped(this.#deps.notes.all()[one]?.status)) this.mark(one, status, attribution, { subtasks: true })
    }
    const { status: was, cut, ...note } = this.#deps.notes.all()[id] ?? {}
    // Marked, it is dealt with, and no longer waits to be continued; put back into progress, it still does.
    this.#deps.notes.set(id, status === undefined ? { ...note, ...(cut === undefined ? {} : { cut }) } : { ...note, status }, attribution)
    this.#changed()
    if (status === undefined && checklistStopped(was) && how.restart !== false) this.#advance(id, true)
    if (checklistStopped(status) && !checklistStopped(was)) this.#stopGoal(id)
    if (!checklistStopped(status) && checklistStopped(was)) {
      const parent = noteLinks(note).find((one) => one.kind === 'from')
      const above = parent === undefined ? undefined : this.#current(parent.to)
      // Opened again only to hold its subtask: its work is not started again by itself.
      if (above !== undefined && checklistStopped(this.#deps.notes.all()[above]?.status)) this.mark(above, status, attribution, { restart: false })
    }
  }

  /** The tasks started under this one, at any depth, that are still open; deleted and hidden ones are not on the board. */
  #openSubtasks(id: string): string[] {
    const children = new Map<string, { id: string; status?: string }[]>()
    for (const [child, note] of Object.entries(this.#deps.notes.all())) {
      if (note.deleted === true || note.hidden === true) continue
      const parent = noteLinks(note).find((one) => one.kind === 'from')
      if (parent === undefined) continue
      const to = this.#current(parent.to)
      children.set(to, [...(children.get(to) ?? []), { id: child, ...(note.status === undefined ? {} : { status: note.status }) }])
    }
    return openSubtasks(id, (parent) => children.get(parent) ?? []).map((one) => one.id)
  }

  /** "T-12", or the title where a task has no number yet. */
  #said(id: string): string {
    const note = this.#deps.notes.all()[id]
    return note?.number === undefined ? `"${note?.title ?? this.#rows.get(id)?.title ?? id}"` : taskNumber(note.number)
  }

  /** A task closed as Done or Archived works toward nothing: its goal is cleared, and sent again if it goes back into progress. */
  #stopGoal(id: string): void {
    const live = this.#live.get(id)
    if (live?.goal !== undefined) void this.send({ session: id, root: live.root, mode: live.mode, text: '/goal clear', ...modelSelection(live.chosen, live.reasoning) }, true).catch(() => undefined)
    else if (this.#deps.notes.all()[id]?.goal !== undefined) this.#note(id, { goal: undefined })
  }

  /** The conversations whose turn was running when GeckIt last closed, newest first. */
  /**
   * Conversations still running on their hosts from before GeckIt last closed,
   * held again as working: their runs are picked up where they were read to.
   */
  async reattach(runs: readonly { readonly id: string; readonly root: string }[]): Promise<void> {
    for (const run of runs) {
      if (this.#live.has(run.id)) continue

      const note = this.#deps.notes.all()[run.id]
      const live = this.#fresh(run.id, run.root, note?.title ?? '', sessionMode(note?.mode))
      live.begun = true
      live.chosen = note?.model
      live.transport = 'stream'
      live.reasoning = note?.reasoning
      // Working only where a turn was running when GeckIt closed; the rest of what it says comes on the stream.
      live.state = note?.cut === undefined ? 'idle' : 'working'
      live.queued = [...(note?.queued ?? [])]
      // What was said before is read from the file first; the stream then carries on from where it was read to.
      await this.#reread(live).catch(() => undefined)
      try { await this.#hold(live) } catch (error) {
        if (!(error instanceof GuardRefused)) throw error
        live.state = 'failed'
        this.#blocked(live, { kind: 'message', message: { session: live.id, root: live.root, mode: live.mode, text: 'continue', ...modelSelection(live.chosen, live.reasoning) }, go: true }, error.message)
        continue
      }
      if (note?.goalSafeguard?.pause !== undefined && live.state === 'working') this.stop(run.id)
      else this.#uncut(run.id)
      this.#changed()
    }
  }

  cutOff(): CutOff[] {
    return Object.entries(this.#deps.notes.all())
      .flatMap(([id, note]) =>
        this.isManager(id) || note.goalSafeguard?.pause !== undefined || note.cut === undefined || note.hidden === true || this.#live.has(id) || (note.queued?.length ?? 0) > 0
          ? []
          : [{ id, root: note.cut.root, title: note.title ?? '', at: note.cut.at }],
      )
      .sort((one, other) => other.at - one.at)
  }

  /** Sends "continue" to one that was cut off, in the mode and with the model it had. */
  async proceed(id: string): Promise<void> {
    if (this.#deps.notes.all()[id]?.goalSafeguard?.pause !== undefined) return
    const note = this.#deps.notes.all()[id]
    const cut = note?.cut
    if (note === undefined || cut === undefined) return
    // Another profile's project is not read yet, and without its row the message would start a new conversation.
    if (!this.#rows.has(id) && !this.#live.has(id)) await this.list([cut.root])

    if (!this.#rows.has(id) && !this.#live.has(id)) {
      this.#uncut(id)
      return
    }
    // It carries on a turn that had its slot when GeckIt closed, so it goes ahead of what was queued behind that turn.
    await this.send(
      {
        session: id,
        root: cut.root,
        mode: sessionMode(note.mode),
        text: 'continue',
        ...(note.model === undefined ? {} : { model: note.model }),
        ...(note.reasoning === undefined ? {} : { reasoning: note.reasoning }),
      },
      true,
    )
  }

  #uncut(id: string): void {
    const { cut, ...note } = this.#deps.notes.all()[id] ?? {}
    if (cut !== undefined) this.#deps.notes.set(id, note)
  }

  rename(id: string, title: string): void {
    const name = title.trim()
    if (name === '') return
    this.#note(id, { title: name, renamed: true })
    const live = this.#live.get(id)
    if (this.#deps.notes.all()[id]?.prepared === undefined && this.#provider(providerOf(id)).nativeGoals) void this.#provider(providerOf(id)).rename(id, name)
    if (live !== undefined) {
      live.title = name
      this.#name(live)
    }
    this.#changed()
  }

  /**
   * The name Claude Code itself keeps for the conversation, which is what a
   * terminal and the phone show. `host` is the tool's word for a name the
   * person gave in the application holding it, and is what has it pushed to
   * Remote Control as well; without a process there is nothing to tell, so it
   * is told at the next start.
   */
  #name(live: Live): void {
    const note = this.#deps.notes.all()[live.id]
    const title = note?.title
    if (note?.renamed !== true || title === undefined || live.driver?.control === undefined) return
    live.named = title
    void this.#for(live).rename(live.id, title, live.driver)
      .catch(() => (live.named = undefined))
  }

  /**
   * What the tool kept and no board lists: hidden by hand, started by a
   * program, or in a folder that is no project. The last 30 days, or what is
   * older than that. A general question asked here is in no project and is not
   * one of them.
   */
  async hidden(projects: readonly string[], older: boolean): Promise<HiddenFolder[]> {
    const notes = this.#deps.notes.all()
    const edge = this.#now() - HIDDEN_FOR
    const listed = (id: string): boolean => {
      const row = this.#rows.get(id)
      const note = notes[id]
      if (note?.hidden === true) return false
      return note?.here === true || note?.shown === true || (row !== undefined && !row.driven)
    }
    const found = (await Promise.all([this.#providers.stream, ...this.#providers.plugins.values()].map((provider) => provider.hidden(older ? 0 : edge, older ? edge : Infinity, (id) => !this.isManager(id) && this.#keptHistory(id) && !listed(id))))).flat().filter((row) => !this.isManager(row.id) && this.#keptHistory(row.id))
    for (const row of this.#rows.values()) {
      if (this.isManager(row.id) || providerOf(row.id) !== 'codex' || listed(row.id) || row.at < (older ? 0 : edge) || row.at >= (older ? edge : Infinity)) continue
      found.push({ ...row, cwd: row.root })
    }
    // Which reason, if any, keeps each row worth showing, before a folder is even asked for: figured once per row so a folder shared by several rows is asked about only once below.
    const candidates = found
      .map((row) => {
        const where = row.cwd ?? ''
        const project = projectOf(where, projects)
        const note = notes[row.id]
        // A program's conversation in the home folder is a general question asked here, which is never listed.
        if (row.driven && where === homedir() && note?.hidden !== true) return undefined
        const reason: HiddenReason | undefined =
          note?.hidden === true
            ? 'hidden'
            : row.driven && note?.here !== true && note?.shown !== true
              ? 'driven'
              : project === undefined && note?.here !== true
                ? 'terminal'
                : undefined
        return reason === undefined ? undefined : { row, where, note, reason }
      })
      .filter((one): one is NonNullable<typeof one> => one !== undefined)
    const ask = this.#deps.there ?? there
    const folderNames = [...new Set(candidates.map((one) => one.where))]
    const standing = new Map(await Promise.all(folderNames.map(async (where): Promise<[string, boolean]> => [where, await ask(where)])))
    const folders = new Map<string, HiddenChat[]>()
    for (const { row, where, note, reason } of candidates) {
      if (standing.get(where) !== true) continue
      const chats = folders.get(where) ?? []
      chats.push({ id: row.id, title: note?.title ?? row.title, stands: row.stands, at: row.at, reason })
      folders.set(where, chats)
    }
    return [...folders]
      .map(([path, chats]) => {
        const project = projectOf(path, projects)
        return { path, ...(project === undefined ? {} : { project }), chats }
      })
      .sort((one, other) => (other.chats[0]?.at ?? 0) - (one.chats[0]?.at ?? 0))
  }

  /** Put a conversation from Hidden conversations on the board. */
  bring(id: string): void {
    this.#ordinary(id)
    this.#note(id, { hidden: false, shown: true })
    this.#changed()
  }

  /** Keeps a general question for good, or lets it go a day after its last answer again. */
  keep(id: string, stays: boolean): void {
    const live = this.#live.get(id)
    if (live?.question !== true || live.stays === stays) return
    live.stays = stays
    if (stays) {
      live.goes = undefined
      if (live.driver === undefined) clearTimeout(live.quiet)
      this.#keepNote(live)
      this.#changed()
    } else if (live.state === 'idle') {
      this.#rest(live)
    } else {
      this.#keepNote(live)
      this.#changed()
    }
  }

  /** Whether its updates go to the conversation that started it. */
  followParent(id: string, on: boolean): void {
    const { parentFollowed: _on, ...note } = this.#deps.notes.all()[id] ?? {}
    this.#deps.notes.set(id, on ? { ...note, parentFollowed: true } : note)
    this.#changed()
  }

  hide(id: string): void {
    this.#note(id, { hidden: true })
    void this.#letGo(id)
    this.#changed()
  }

  /**
   * Every conversation's id held here, live or only listed, whose root a test
   * says yes to - a host going for good, say, asking what else that keeps
   * track of one by id (favorites) should let go of too. Only what has already
   * been read into memory this run: one never listed here is not among these.
   */
  ids(matches: (root: string) => boolean): string[] {
    const ids = new Set<string>()
    for (const [id, row] of this.#rows) if (matches(row.root)) ids.add(id)
    for (const [id, live] of this.#live) if (matches(live.root)) ids.add(id)
    return [...ids]
  }

  /**
   * Throw conversations away, the files the tool keeps them in and all, and say which files went.
   *
   * There is no copy of them anywhere, which is why the window asks first. The list is sent once, after the last of them.
   */
  async remove(ids: readonly string[]): Promise<string[]> {
    const gone: string[] = []
    for (const id of ids) {
      // A program's request card deleted is the request refused, which takes the card away.
      if (this.#holders.has(id)) {
        const asked = [...this.#requests].find(([, pending]) => pending.session === id)?.[0]
        if (asked === undefined) this.#dropHolder(id)
        else await this.answerRequest(asked, { start: [], notes: [], where: 'mac' })
        continue
      }
      const root = this.#live.get(id)?.root ?? this.#rows.get(id)?.root
      if (this.#closingSessions.has(id)) throw new Error('Deletion of this conversation is already in progress. Inspect the original operation before trying again.')
      if (root === undefined) continue
      this.#closingSessions.add(id)
      try {
        const live = this.#live.get(id)
        const note = this.#deps.notes.all()[id]
        const hostOnly = note?.prepared !== undefined || (note?.unborn !== undefined || note?.managerPrompt !== undefined && note.managerBegun !== true) && live?.begun !== true && live?.driver === undefined
        await this.#cancelWork(id, root, 'Runtime shutdown was not confirmed. Provider deletion was not attempted; queued messages were canceled. Inspect the worker before trying again.')
        const backend = this.#provider(providerOf(id), note?.transport)
        const noTranscript = hostOnly && !await backend.has(root, id).catch(() => true)
        const hostRecordOnly = noTranscript && (note?.prepared !== undefined || backend === this.#providers.stream)
        // A provider that kept no transcript (a turn that never wrote one) has nothing left to delete, so the card goes too.
        const removed = hostRecordOnly || await backend.delete(root, id).catch(() => false) || !await backend.has(root, id).catch(() => true)
        if (!removed) {
          if (hostOnly) this.#note(id, { shown: true })
          this.#adopt(id)
          continue
        }
        gone.push(id)
        this.#rows.delete(id)
        const { boardRow: _boardRow, prepared: _prepared, unborn: _unborn, managerOwner: _owner, managerThread: _thread, managerRequestSource: _telegramSource, managerUntracked: _untracked, managerOperation: _operation, skillRuns: _skills, skillTurn: _turn, ...kept } = this.#deps.notes.all()[id] ?? {}
        try { this.#deps.notes.set(id, { ...kept, hidden: true, deleted: true }) } catch (error) {
          this.#changed()
          throw new Error('The provider confirmed deletion, but local cleanup could not be saved. Do not repeat deletion; inspect the host notes store.', { cause: error })
        }
      } finally {
        this.#closingSessions.delete(id)
      }
    }
    this.#changed()
    return gone
  }

  async archive(id: string, attribution?: StatusAttribution): Promise<void> {
    const root = this.#live.get(id)?.root ?? this.#rows.get(id)?.root
    if (root === undefined) throw new Error('The conversation is unavailable. Nothing was archived.')
    if (this.#closingSessions.has(id)) throw new Error('This conversation is already closing. Inspect its current operation.')
    const open = this.#openSubtasks(id)
    if (open.length > 0) throw new Error(`Close its subtasks first: ${open.map((one) => this.#said(one)).join(', ')}.`)
    this.#closingSessions.add(id)
    try {
      await this.#cancelWork(id, root, 'Runtime shutdown was not confirmed. The conversation was not archived; queued messages were canceled. Inspect the worker before trying again.')
      this.mark(id, 'archived', attribution)
    } finally {
      this.#closingSessions.delete(id)
      this.#changed()
    }
  }

  async #cancelWork(id: string, root: string, shutdownError: string): Promise<void> {
    const live = this.#live.get(id)
    if (live !== undefined) {
      this.#rows.set(id, { ...this.#rows.get(id), id, root, title: live.title, stands: live.stands, at: live.at, driven: true, tasks: ended(live.tasks) })
      this.#queue(live, [])
      this.#clearGuard(live)
    }
    const { queued: _queued, heldOperation: _held, guardError: _guard, guardItems: _items, vpnPaused: _paused, vpnGoalPaused: _goalPaused, cut: _cut, ...stopped } = this.#deps.notes.all()[id] ?? {}
    this.#deps.notes.set(id, stopped)
    try { await this.#letGo(id) } catch (error) {
      this.#adopt(id)
      this.#changed()
      throw new Error(shutdownError, { cause: error })
    }
  }

  /** Stop holding a session, leaving whatever the tool has on disk alone. */
  async #letGo(id: string): Promise<void> {
    const live = this.#live.get(id)
    if (live === undefined) return
    this.#cancelCompact(live)
    this.#checkpointGoal(live)
    clearInterval(live.goalClock?.timer)
    delete live.goalClock
    clearTimeout(live.quiet)
    clearTimeout(live.back)
    clearTimeout(live.stopping)
    live.guardGeneration += 1
    for (const cancel of live.guardCancels) cancel()
    for (const running of live.commands.values()) running.stop()
    const ended = live.driver?.end()
    live.driver = undefined
    this.#live.delete(id)
    await Promise.all([ended, live.closing])
    this.#disposeRetiredProviders()
  }

  /**
   * Let go of a session about to be continued in a terminal, or let go from
   * its card before the quiet time is up.
   *
   * The process holding it keeps the conversation in memory and would answer
   * the next message from where it stood, without whatever was said in the
   * terminal; taken up again from the tool's own file, it has all of it. A
   * turn that is running is left to run.
   */
  handOver(id: string): void {
    const live = this.#live.get(id)
    if (live?.driver === undefined || live.state === 'working' || live.state === 'asks' || live.remote !== undefined || live.tasks.some(running)) return
    clearTimeout(live.quiet)
    const driver = live.driver
    live.driver = undefined
    live.closing = driver.end().catch(() => undefined).finally(() => { live.closing = undefined })
    this.#changed()
  }

  /** The session the chat window is showing while it is in front, or none. */
  /** The folder of the conversation in front, and which one it is: links said in it are about that folder's computer. */
  watched(): { readonly id: string; readonly root: string } | undefined {
    const id = this.#watching
    if (id === undefined) return undefined
    const root = this.#live.get(id)?.root ?? this.#rows.get(id)?.root
    return root === undefined ? undefined : { id, root }
  }

  watching(id: string | undefined, by?: Actor): void {
    if (id !== undefined && this.isManager(id)) return
    this.#watcher = by
    clearInterval(this.#goalWatch)
    this.#goalWatch = undefined
    this.#watching = id
    if (id === undefined) return
    const family = providerOf(id)
    if (family !== 'claude' && family !== 'codex' && !this.#providers.plugins.has(family)) return
    const unread = this.#deps.notes.all()[id]?.unread === true
    this.#note(id, { seen: this.#now(), ...(unread ? { unread: false, ...this.#readNow(id, by) } : {}) })
    if (unread) this.#changed()
    if (this.#deps.notes.all()[id]?.prepared !== undefined) return
    if (this.#provider(providerOf(id)).nativeGoals) {
      const refresh = (): void => {
        const live = this.#live.get(id) ?? this.#adopt(id)
        if (live !== undefined) void this.#goal(live).catch(() => undefined)
      }
      refresh()
      this.#goalWatch = setInterval(refresh, 2_000)
    }
  }

  /** Taken as read without being opened: the mark on the row is pressed. */
  read(id: string, by?: Actor): void {
    if (this.#deps.notes.all()[id]?.unread !== true) return
    this.#note(id, { unread: false, ...this.#readNow(id, by) })
    this.#changed()
  }

  /** That someone reads its last answer now; nothing where an assistant asked, who is no one. */
  #readNow(id: string, by: Actor | undefined, at = this.#deps.notes.all()[id]?.answeredAt): Pick<SessionNote, 'reads'> {
    return by === undefined || at === undefined ? {} : { reads: this.#people.marked(this.#deps.notes.all()[id]?.reads, { by, at }) }
  }

  /** Who is signed in on this computer, by their ID, whose reading here and on their other devices is one. */
  setOwner(user: string | undefined): void {
    if (this.#owner === user) return
    this.#owner = user
    this.#changed()
  }

  /** Who read its last answer, told by email as every client looks for its own; what is read here the owner read, also from before they signed in. */
  #readBy(note: SessionNote | undefined): Pick<ChatSession, 'readBy'> {
    if (note?.reads === undefined && this.#owner === undefined) return {}
    const reads = this.#people.reads(note?.reads)
    if (this.#owner !== undefined && note?.answeredAt !== undefined && note.unread !== true) reads.set(this.#people.current(this.#owner), note.answeredAt)
    const told = [...reads].flatMap(([user, at]): [string, number][] => ((one) => (one === undefined ? [] : [[one.email, at]]))(this.#people.person(user)))
    return told.length === 0 ? {} : { readBy: Object.fromEntries(told) }
  }

  /** What someone signed in read on another device of theirs: each conversation, and the answer they read. */
  readAs(by: Actor & Required<Pick<Actor, 'user'>>, reads: readonly (readonly [string, number])[]): void {
    const who = this.#people.current(by.user)
    const owns = this.#owner !== undefined && who === this.#people.current(this.#owner)
    let changed = false
    for (const [id, at] of reads) {
      const note = this.#deps.notes.all()[id]
      const known = this.#people.reads(note?.reads)
      // An answer finished since is still to be read.
      if (note?.answeredAt === undefined || at > note.answeredAt || at <= (known.get(who) ?? -1)) continue
      this.#note(id, { ...this.#readNow(id, by, at), ...(owns && at === note.answeredAt ? { unread: false } : {}) })
      changed = true
    }
    if (changed) this.#changed()
  }

  /** Someone's name, email or ID changed, which rows carry. */
  renamed(): void { this.#changed() }

  /** The plan's windows as last reported, for a window opened since. */
  plan(): PlanUsage | undefined {
    return this.#plan
  }

  /**
   * Ask the tool, without a turn, how much of the plan is spent and how much
   * context the models in the list may hold. Claude's plan is asked at most once in
   * ten minutes however often a window comes to the front; a model not measured
   * yet is asked about whenever it turns up, after the one being asked now.
   */
  async measure(provider: SessionProvider = 'claude'): Promise<void> {

    const models = new Set<string>()
    for (const row of this.#rows.values()) if (providerOf(row.id) === provider && !isRemote(row.root) && row.model !== undefined) models.add(row.model)
    for (const live of this.#live.values()) if (providerOf(live.id) === provider && !isRemote(live.root) && live.model !== undefined) models.add(live.model)
    if (provider === 'claude') await this.#look()

    return this.#measurements.measure(this.#provider(provider), [...models])
  }

  /** How many sessions have stopped to ask or have answered unseen, for the badge on the Dock. */
  wanting(): number {
    return this.#listed().filter((one) => one.question !== true && (one.state === 'asks' || one.state === 'unread')).length
  }

  /** In the middle of a turn, or waiting for an answer in one. */
  /** When the plan's limit a conversation is stopped by ends, while it is; undefined where the tool gave no time. */
  limitUntil(id: string): number | undefined {
    const live = this.#live.get(id)
    return live?.state === 'limit' ? live.limitUntil : undefined
  }

  busy(id: string): boolean {
    const state = this.#live.get(id)?.state
    return state === 'working' || state === 'asks'
  }

  /** What quitting would stop. A conversation on a host keeps running there, and does not hold a restart back. */
  working(): string[] {
    return [...this.#live.values()]
      .filter((live) => (live.state === 'working' || live.state === 'asks') && !isRemote(live.root))
      .map((live) => this.#deps.notes.all()[live.id]?.title ?? live.title)
  }

  providerInUse(provider: SessionProvider): readonly string[] {
    if (providerPreparing(provider)) return ['A provider runtime is being prepared.']
    return [...this.#live.values()].filter((live) => providerOf(live.id) === provider && (live.driver !== undefined || live.closing !== undefined || live.state === 'working' || live.state === 'asks' || live.queued.length > 0 || live.checkingIp || live.heldOperation !== undefined || live.commands.size > 0 || live.tasks.some((task) => task.status === 'running' || task.status === 'unknown'))).map((live) => live.id)
  }

  hasPendingWork(): boolean {
    return [...this.#live.values()].some((live) => live.state === 'working' || live.state === 'asks' || live.queued.length > 0 || live.checkingIp || live.heldOperation !== undefined || live.commands.size > 0 || live.tasks.some((task) => task.status === 'running'))
  }

  /** Everything is going. Every process goes with it, and the conversations stay where the tool keeps them. */
  dispose(): void {
    this.#disposed = true
    for (const retry of this.#listRetries.values()) clearTimeout(retry.timer)
    this.#listRetries.clear()
    this.#backgroundPending.clear()
    this.#glancing?.()
    this.#glancing = undefined
    this.#vpnMonitor?.dispose()
    clearInterval(this.#goalWatch)
    for (const live of this.#live.values()) {
      clearTimeout(live.quiet)
      this.#checkpointGoal(live)
      clearInterval(live.goalClock?.timer)
      this.#cancelCompact(live)
      clearTimeout(live.back)
      clearTimeout(live.stopping)
      for (const running of live.commands.values()) running.stop()
      // A run on a host is left going there, and picked up on the next start.
      if (live.driver?.leave === undefined) void live.driver?.end()
      else live.driver.leave()
    }
    this.#live.clear()
    this.#watching = undefined
    this.#providers.codex.dispose()
    for (const provider of this.#providers.plugins.values()) provider.dispose()
    for (const provider of this.#retiredProviders) provider.dispose()
    this.#retiredProviders.clear()
  }

  // --- what the tool says -----------------------------------------------------

  #hear(live: Live, heard: Heard): void {
    if (this.#live.get(live.id) !== live) return
    if (this.#deps.notes.all()[live.id]?.managerPrompt !== undefined) heard = { ...heard, items: heard.items.map(managerHistoryItem) }
    const workBefore = live.items.workItems
    if (heard.items.some((item) => item.kind === 'note' && item.note === 'summarised')) live.summarising = true
    if (live.idleCompact && heard.items.some((item) => item.kind === 'mine' || item.kind === 'theirs' || (item.kind === 'note' && item.note === 'summarised'))) {
      this.#cancelCompact(live)
      this.#changed()
    }
    const now = this.#now()
    // The stream does not say when; an answer is dated by when it first arrived here.
    const items = heard.items.filter((item) => {
      if (item.kind !== 'mine') return true
      const echo = live.injectionEchoes.find((one) => (one.native === undefined || one.native === item.id) && (item.text === one.text || item.text === one.item.text) && (item.images?.length ?? 0) === (one.item.images?.length ?? 0) && (one.item.images ?? []).every((image, at) => image.media === item.images?.[at]?.media && image.data === item.images?.[at]?.data))
      if (echo === undefined) return true
      echo.native = item.id
      return false
    }).map((item): SessionItem => {
      if (item.kind !== 'theirs' || item.at !== undefined) return item
      const was = live.items.get(item.id)
      return { ...item, at: was?.kind === 'theirs' && was.at !== undefined ? was.at : now }
    })
    if (heard.signals.some(signal => signal.kind === 'begun') && live.state !== 'working' && live.state !== 'asks') this.#beginSkills(live, randomUUID())
    for (const id of heard.gone) {
      live.items.delete(id)
      if (live.skillReply === id) delete live.skillReply
    }
    for (const item of items) {
      if (item.kind === 'theirs' && item.phase !== 'commentary' && item.text.trim()) live.skillReply = item.id
      if (item.kind === 'did') live.turnMade?.tools.add(item.id)
      if (item.kind === 'card') live.turnMade?.cards.add(item.id)
    }
    for (const item of items) live.items.set(item.id, item)
    // What a turn says as it goes does not date the conversation: two of them
    // working would trade places in the list every second. A message sent, a
    // turn begun or over, and a card put up are what move a row.
    if (items.length > 0 || heard.gone.length > 0) {
      this.#tellItems({ id: live.id, items, ...(heard.gone.length > 0 ? { gone: heard.gone } : {}) })
    }
    const previousSkills = this.#deps.notes.all()[live.id]?.skillRuns
    for (const signal of heard.signals) this.#signal(live, signal)
    const ended = heard.signals.find((signal) => signal.kind === 'ended')
    if (live.compaction !== undefined && ended?.kind === 'ended') {
      const settle = live.compaction
      live.compaction = undefined
      if (ended.how === 'done') settle.resolve()
      else settle.reject(new Error(ended.text ?? `Compaction ended: ${ended.how}.`))
    } else if (this.#deps.notes.all()[live.id]?.managerPrompt !== undefined && ended?.kind === 'ended' && ended.how === 'done') {
      const all = [...live.items.values()]
      const last = all.findLastIndex((item) => item.kind === 'mine')
      const output = all.slice(last + 1).filter(item => item.kind === 'theirs')
      const reply = output.findLast(item => item.phase !== 'commentary' && managerMessage(item.text) !== '')
      this.#managerOutput?.(live.id, output.map(item => item.text).join('\n\n'), reply?.id)
    }
    const note = this.#deps.notes.all()[live.id]
    const progress = !ended && previousSkills !== note?.skillRuns && (note?.managerOwner === 'manager' || note?.managerPrompt !== undefined)
    if (progress || !sameWork(workBefore, live.items.workItems)) this.#changed()
  }

  /**
   * `/clear` does not empty a conversation: the tool leaves it on disk and
   * carries on in a new one. So the window is moved to that one, with nothing
   * in it, and the conversation cleared away stays in the list as it stands.
   */
  #cleared(live: Live, id: string): void {
    const was = live.id
    // It is on disk, but nothing has read it from there yet, so it is written
    // down here: it was in the list a moment ago and it is not to go missing now.
    if (!this.#rows.has(was)) {
      this.#rows.set(was, {
        id: was,
        root: live.root,
        title: this.#deps.notes.all()[was]?.title ?? live.title,
        stands: live.stands,
        at: live.at,
        driven: true,
        ...(live.model === undefined ? {} : { model: live.model }),
        ...(live.used === undefined ? {} : { used: live.used }),
      })
    }
    this.#live.delete(was)
    live.id = id
    live.items.clear()
    this.#note(id, { workItems: [] })
    live.kept = []
    live.held.clear()
    live.asks.clear()
    this.#managerRequests.delete(live)
    live.grants.clear()
    live.told = []
    live.tasks = []
    // The tool has written a file under this id, so a process started again resumes it.
    live.begun = true
    live.title = ''
    live.stands = ''
    live.said = ''
    live.last = undefined
    this.#beginSkills(live, randomUUID())
    live.used = undefined
    live.spent = undefined
    live.window = undefined
    live.currency = undefined
    live.costKind = undefined
    live.running = undefined
    live.goal = undefined
    live.goalStatus = undefined
    live.named = undefined
    this.#live.set(id, live)
    // Started by this application: without that it is taken for another program's and left out of the list.
    this.#note(id, { here: true, mode: live.mode, ...(live.chosen === undefined ? {} : { model: live.chosen }) })
    if (this.#watching === was) this.#watching = id
    // The list first, so the window has the row before it is sent to it.
    this.#changed()
    if (!this.isManager(id)) this.#deps.show?.(id, was)
  }

  #signal(live: Live, signal: Signal): void {
    if ((signal.kind === 'doing' || signal.kind === 'held' || signal.kind === 'asks' || signal.kind === 'resolved') && this.#deps.notes.all()[live.id]?.goalSafeguard?.pause !== undefined) return
    if (live.vpnPaused && (signal.kind === 'started' || signal.kind === 'doing' || signal.kind === 'said' || signal.kind === 'begun' || signal.kind === 'held' || signal.kind === 'asks' || signal.kind === 'resolved' || signal.kind === 'task')) return
    switch (signal.kind) {
      case 'skill': {
        if (live.vpnPaused || live.summarising || (live.state !== 'working' && live.state !== 'asks')) return
        live.skillTurn ??= randomUUID()
        const changed = withSkill(this.#deps.notes.all()[live.id], live.skillTurn, live.root, signal.use, this.#now())
        if (!changed) return
        this.#note(live.id, changed)
        this.#changed()
        return
      }
      case 'started':
        // The tool's own word for what it is answering on, which knows about a
        // key helper in its settings where `auth status` does not.
        if (signal.key) {
          live.driver?.end()
          live.driver = undefined
          this.#ended(live, { kind: 'ended', how: 'offPlan' })
          return
        }
        // `/clear` leaves the conversation where it is and carries on in another, which the tool says by naming a different one here.
        if (signal.session !== '' && signal.session !== live.id) {
          if (this.#for(live).nativeGoals) {
            const was = live.id
            const note = this.#deps.notes.all()[was]
            this.#live.delete(was)
            this.#rows.delete(was)
            this.#deps.notes.set(was, { hidden: true })
            live.id = signal.session
            live.queued = live.queued.map((one) => ({ ...one, message: { ...one.message, session: live.id } }))
            this.#live.set(live.id, live)
            this.#note(live.id, { ...note, here: true, queued: live.queued })
            if (this.#watching === was) this.#watching = live.id
            this.#changed()
            if (!this.isManager(live.id)) this.#deps.show?.(live.id, was)
          } else this.#cleared(live, signal.session)
        }
        if (signal.commands !== undefined) this.#deps.commands?.(live.root, signal.commands)
        if (this.#deps.notes.all()[live.id]?.title !== live.named) this.#name(live)
        if (live.mode === 'auto' && signal.mode !== undefined && signal.mode !== 'auto') this.#noAuto(live, signal.model)
        if (live.model !== signal.model || (signal.reasoning !== undefined && live.actualReasoning !== signal.reasoning)) {
          live.model = signal.model
          live.actualReasoning = signal.reasoning ?? live.actualReasoning
          this.#changed()
          if (!isRemote(live.root) && signal.model !== undefined && !this.#measurements.has(providerOf(live.id), signal.model)) void this.measure(providerOf(live.id)).catch(() => undefined)
        }
        return
      case 'doing':
        if (live.state !== 'working') return
        delete live.goalReply
        delete live.checkedReply
        live.stands = `Working - ${signal.what}`
        this.#changed()
        return
      case 'said':
        if (live.goal !== undefined) live.goalReply = signal.text.trim()
        live.said = saidLine(signal.text)
        return
      case 'retry':
        if (live.retryNotice === signal.text) return
        live.retryNotice = signal.text
        this.#changed()
        return
      case 'writing':
        return
      case 'mode':
        // It can start in auto and give it up a moment later, once it has checked.
        if (live.mode === 'auto' && signal.mode !== 'auto') this.#noAuto(live, live.model)
        return
      case 'model':
        if (live.model !== signal.model) {
          live.model = signal.model
          this.#changed()
        }
        return
      case 'reasoning':
        if (live.actualReasoning !== signal.effort) {
          live.actualReasoning = signal.effort
          this.#changed()
        }
        return
      case 'spend':
        if (signal.window !== undefined) {
          live.window = signal.window
          if (!isRemote(live.root) && live.model !== undefined) this.#measurements.setWindow(providerOf(live.id), live.model, signal.window)
        }
        if (signal.used !== undefined) {
          live.used = signal.used
          if (live.state === 'working') live.contextMeasuredAt = this.#now()
        }
        if (signal.cost !== undefined) live.running = signal.cost
        if (signal.currency !== undefined) live.currency = signal.currency
        if (signal.costKind !== undefined) live.costKind = signal.costKind
        // Said while it works; the row is drawn again when the turn ends, which is soon enough.
        if (live.state === 'idle') this.#changed()
        return
      case 'usage':
        this.#measurements.setUsage(providerOf(live.id), signal.usage)
        void this.account(providerOf(live.id)).then((account) => this.#deps.account(account)).catch(() => undefined)
        return
      case 'plan':
        if (isRemote(live.root)) return
        if (providerOf(live.id) === 'claude') {
          this.#plan = { ...this.#plan, ...signal.plan }
          this.#measurements.setUsage('claude', { quotas: providerQuotas({ plan: this.#plan }) ?? [] }, signal.plan.fiveHour !== undefined && signal.plan.sevenDay !== undefined)
          this.#deps.plan?.(this.#plan)
        } else {
          this.#measurements.setUsage(providerOf(live.id), { quotas: providerQuotas({ plan: signal.plan }) ?? [] })
          void this.account(providerOf(live.id)).then((account) => this.#deps.account(account)).catch(() => undefined)
        }
        return
      case 'task': {
        const { task } = signal
        live.tasks = mergeTasks([live.tasks, [task]], this.#deps.now?.() ?? Date.now())
        // The process was kept for them, and with none left running an idle one may go again.
        const idle = live.state !== 'working' && live.state !== 'asks'
        if (!running(task) && !live.tasks.some(running) && idle) this.#rest(live)
        this.#changed()
        return
      }
      case 'begun':
        if (this.#goalSafeguard(live).pause !== undefined) {
          live.state = 'working'
          this.stop(live.id)
          return
        }
        if (live.state === 'working' || live.state === 'asks') return
        clearTimeout(live.quiet)
        live.state = 'working'
        live.stands = 'Working'
        live.last = undefined
        live.at = this.#now()
        live.goalTurnStarted = live.at
        this.#changed()
        return
      case 'held':
        if (live.goal === undefined || signal.hook !== live.goal.condition) return
        live.goal = { condition: live.goal.condition, checks: live.goal.checks + 1, reason: signal.reason }
        this.#observeGoal(live, live.goal)
        this.#changed()
        return
      case 'goal': {
        const previous = live.goal
        const stopped = stoppedCodexGoal(signal.status)
        const terminal = signal.status === 'complete' || stopped
        if (terminal && previous === undefined && signal.goal === undefined && live.messages > 0) return
        const goal = nativeSessionGoal(signal.goal ?? (stopped ? previous : undefined), signal.status)
        if (stopped && previous?.state === 'stopped' && goal?.condition === previous.condition) return
        live.goal = goal
        if (!terminal && goal !== undefined) this.#observeGoal(live, goal)
        this.#note(live.id, { goal })
        if (terminal) {
          const condition = signal.goal?.condition ?? previous?.condition ?? ''
          if (previous !== undefined) {
            const item: SessionItem = { kind: 'note', id: `goal:${String(this.#now())}`, note: 'goal', text: signal.status === 'complete' ? `Goal met: ${condition}` : `Goal stopped: ${condition}` }
            live.items.set(item.id, item)
            this.#tellItems({ id: live.id, items: [item] })
          }
          const ended = signal.status === 'complete' ? 'met' : 'blocked'
          if (live.state === 'working' || live.state === 'asks') {
            live.goalStatus = live.queued.length === 0 ? { ended, condition } : undefined
          } else if (live.queued.length === 0) {
            this.#goalEnded(live.id, ended, condition)
          }
        } else {
          live.goalStatus = undefined
          if (goal !== undefined && goal.condition !== previous?.condition) this.#note(live.id, { goalMet: undefined })
        }
        this.#changed()
        return
      }
      case 'asks':
        this.#asked(live, signal.ask, signal.wanted, signal.line)
        return
      case 'resolved':
        live.asks.delete(signal.ask)
        this.#managerRequests.get(live)?.delete(signal.ask)
        live.held.delete(signal.ask)
        if (live.asks.size === 0 && live.state === 'asks') {
          live.state = 'working'
          live.stands = 'Working'
          this.#changed()
        }
        return
      case 'ended':
        this.#ended(live, signal)
    }
  }

  /** Some providers run as in Manual without saying so when Auto is unavailable. */
  #noAuto(live: Live, model: string | undefined): void {
    live.mode = 'manual'
    live.runs = 'manual'
    this.#note(live.id, { mode: 'manual' })
    const said: SessionItem = { kind: 'note', id: `mode:${String(this.#now())}`, note: 'mode', text: noAutoMode(model, this.#for(live)) }
    live.kept.push({ after: [...live.items.keys()].at(-1), item: said })
    live.items.set(said.id, said)
    this.#tellItems({ id: live.id, items: [said] })
    this.#changed()
  }

  #asked(live: Live, ask: string, wanted: Wanted, line?: string): void {
    const keys = grantKeys(wanted)
    const granted = keys.length > 0 && keys.every((key) => live.grants.has(key))
    const automatic = granted || (wanted.kind === 'command' && startsConversations(wanted.command))
    if (automatic) {
      // Already allowed for this session, so it is answered without a card. The
      // public IP check still runs and holds it when the address is not approved.
      void this.#allowed(live, ask, wanted)
      return
    }

    // A session that only reads and wants to write is proposing to start.
    const folder = pathOf(live.root)
    const put: Wanted =
      live.mode === 'plan' && wanted.kind === 'write'
        ? { kind: 'start', plan: `Change ${wanted.paths.map((path) => shown(folder, path)).join(', ')}` }
        : wanted
    live.asks.set(ask, put)
    let revisions = this.#managerRequests.get(live)
    if (revisions === undefined) { revisions = new Map(); this.#managerRequests.set(live, revisions) }
    revisions.set(ask, randomUUID())
    const card: SessionItem = { kind: 'card', id: cardId(ask), card: cardFor(put, folder) }
    // The tool says "running" before it asks whether it may. Nothing is running
    // while the card is up, and left where it was the line would end up above
    // the answer that let it run.
    const drawn = line === undefined ? undefined : live.items.get(line)
    const gone = drawn !== undefined && drawn.kind === 'did' && drawn.live === true ? [drawn.id] : []
    if (drawn !== undefined && gone.length > 0) {
      live.items.delete(drawn.id)
      live.held.set(ask, drawn)
    }
    live.items.set(card.id, card)
    live.state = 'asks'
    live.stands = waitingFor(put)
    live.at = this.#now()
    this.#tellItems({ id: live.id, items: [card], ...(gone.length > 0 ? { gone } : {}) })
    this.#changed()

    this.#tell(live, 'Needs an answer', live.stands, true)
  }

  /**
   * Something already allowed for this session, answered without a card.
   *
   * The card is never drawn, so the conversation never says it is asking: what it
   * would have asked is answered on the spot. The public IP check still runs, and
   * a refused check holds the answer for a retry, as it does for a card.
   */
  async #allowed(live: Live, ask: string, wanted: Wanted): Promise<void> {
    const driver = live.driver
    if (driver === undefined) return
    // The ask is kept while it is decided, so a refused check can be retried.
    live.asks.set(ask, wanted)
    if (this.#deps.beforeSend !== undefined) {
      if (live.checkingIp) return
      try { await this.#check(live) } catch (error) {
        if (error instanceof GuardRefused) this.#blocked(live, { kind: 'allowed', ask, wanted }, error.message)
        return
      }
      if (this.#live.get(live.id) !== live || live.driver !== driver) return
    }
    if (this.#live.get(live.id) !== live || live.driver !== driver) return
    this.#clearGuard(live)
    live.asks.delete(ask)
    this.#managerRequests.get(live)?.delete(ask)
    driver.answer(ask, 'once')
    this.#changed()
  }

  #tell(live: Live, what: string, body: string, asks: boolean): void {
    const delivery = this.#deps.notes.all()[live.id]?.delivery
    this.#deps.notify({
      session: live.id,
      ...(delivery === undefined ? {} : { delivery }),
      title: `${what} - ${basename(live.root)}`,
      subtitle: this.#deps.notes.all()[live.id]?.title ?? live.title,
      body,
      asks,
    })
  }

  #expireAsks(live: Live): void {
    const gone = [...live.asks.keys()].map(cardId)
    for (const id of gone) live.items.delete(id)
    live.asks.clear()
    this.#managerRequests.delete(live)
    live.held.clear()
    if (gone.length > 0) this.#tellItems({ id: live.id, items: [], gone })
  }

  #ended(live: Live, signal: Extract<Signal, { kind: 'ended' }>): void {
    this.#checkpointGoal(live)
    if (signal.how === 'signedOut' && this.#tracksGoal(live)) {
      const provider = this.#for(live)
      this.#holdGoal(live, provider.loginCommand ? `Sign in to ${provider.name} with ${provider.loginCommand}, then resume the goal.` : `Sign in to ${provider.name}, then resume the goal.`, false)
    }
    const handoffLost = this.#handoffLost(live)
    clearTimeout(live.stopping)
    live.stopping = undefined
    live.goalStopDone?.()
    this.#uncut(live.id)
    if (live.vpnPaused) {
      this.#expireAsks(live)
      live.state = 'failed'
      live.stands = 'Paused by VPN IP check'
      live.parked = true
      const driver = live.driver
      live.driver = undefined
      if (driver !== undefined) live.closing = driver.end().catch(() => undefined).finally(() => { live.closing = undefined })
      this.#changed()
      return
    }
    if (this.#deps.notes.all()[live.id]?.goalSafeguard?.pause !== undefined) {
      this.#expireAsks(live)
      live.state = 'idle'
      live.stands = 'Goal paused'
      live.parked = true
      live.tasks = ended(live.tasks)
      live.remote = undefined
      const driver = live.driver
      live.driver = undefined
      if (driver !== undefined) live.closing = driver.end().catch(() => undefined).finally(() => { live.closing = undefined })
      this.#changed()
      this.#glance()
      return
    }
    const now = this.#now()
    const completedTurn = signal.how === 'done' && (live.state === 'working' || live.state === 'asks') && !live.summarising
    if (completedTurn && !this.isManager(live.id)) this.finishSkills(live.id, live.skillReply)
    if (completedTurn && live.skillReply !== undefined) this.#answered(live, live.skillReply, now)
    const items: SessionItem[] = []
    // A card nobody answered is not waiting on anybody any more.
    const gone = [...live.asks.keys()].map(cardId)
    for (const id of gone) live.items.delete(id)
    live.asks.clear()
    this.#managerRequests.delete(live)
    live.held.clear()

    const under = (item: SessionItem, keep: boolean): void => {
      if (keep) live.kept.push({ after: [...live.items.keys()].at(-1), item })
      live.items.set(item.id, item)
      items.push(item)
    }

    switch (signal.how) {
      case 'done': {
        live.state = 'idle'
        live.stands = live.said
        this.#note(live.id, { answeredAt: now, unread: this.#watching !== live.id, ...(this.#watching === live.id ? this.#readNow(live.id, this.#watcher, now) : {}) })
        this.#tell(live, 'Finished', live.said === '' ? 'Answered.' : live.said, false)
        break
      }
      case 'stopped':
        under({ kind: 'note', id: `stopped:${String(now)}`, note: 'stopped', text: STOPPED }, false)
        live.state = 'idle'
        live.stands = 'Stopped'
        break
      case 'limit': {
        under(
          { kind: 'note', id: `limit:${String(now)}`, note: 'limit', text: limitText(signal.resetsAt, now, this.#for(live).planName || this.#for(live).name) },
          true,
        )
        live.state = 'limit'
        live.limitUntil = signal.resetsAt !== undefined && signal.resetsAt > now ? signal.resetsAt : undefined
        live.stands = limitStands(signal.resetsAt, now)
        this.#tell(live, 'Plan limit reached', limitText(signal.resetsAt, now, this.#for(live).planName || this.#for(live).name), false)
        if (signal.resetsAt !== undefined && signal.resetsAt > now) {
          // The note goes when the time passes. Nothing is sent on anybody's behalf.
          live.back = setTimeout(() => this.#back(live), Math.min(signal.resetsAt - now, 2 ** 31 - 1))
        }
        break
      }
      case 'blocked':
      case 'failed': {
        const blocked = signal.how === 'blocked'
        const failed = blocked ? HOOK_BLOCKED : providerOf(live.id) === 'claude' ? FAILED : `${this.#for(live).name} stopped before it finished.`
        const mine = live.last === undefined ? undefined : live.items.get(live.last)
        if (blocked && mine?.kind === 'mine') under({ ...mine, unsent: true }, true)
        under(
          {
            kind: 'note',
            id: `failed:${String(now)}`,
            note: 'failed',
            text: failed,
            ...(signal.text === undefined || signal.text.trim() === '' ? {} : { detail: signal.text.trim() }),
          },
          true,
        )
        live.state = 'failed'
        live.stands = blocked ? 'Blocked by hook' : 'Did not finish'
        if (blocked && mine?.kind === 'mine') {
          live.heldOperation = { kind: 'message', message: { session: live.id, root: live.root, mode: live.mode, text: mine.text, again: mine.id, ...(mine.images === undefined ? {} : { images: mine.images }), ...(live.chosen === undefined ? {} : { model: live.chosen }), ...(live.reasoning === undefined ? {} : { reasoning: live.reasoning }) }, go: true }
          live.guardError = HOOK_BLOCKED
          this.#note(live.id, { heldOperation: live.heldOperation, guardError: HOOK_BLOCKED, guardItems: items, here: true })
        }
        this.#tell(live, blocked ? 'Blocked by hook' : 'Stopped with an error', firstLine(signal.text ?? '') || failed, false)
        break
      }
      case 'signedOut':
      case 'offPlan': {
        const mine = live.last === undefined ? undefined : live.items.get(live.last)
        if (mine?.kind === 'mine') under({ ...mine, unsent: true }, true)
        live.state = 'idle'
        live.stands = 'Not sent'
        // Said with the answer that refused it: where only the tool's first
        // line knew about the key, asking `auth status` again would not. A
        // host's own claude is not this computer's account, so nothing here
        // is told to every window over it: the row above already says Not sent.
        if (!isRemote(live.root)) {
          void this.account(providerOf(live.id)).then((account) =>
            this.#deps.account(signal.how === 'offPlan' ? { ...account, key: true } : account),
          ).catch(() => undefined)
        }
        break
      }
    }

    if (live.goalStatus !== undefined && live.queued.length === 0) this.#goalEnded(live.id, live.goalStatus.ended, live.goalStatus.condition)
    live.goalStatus = undefined
    const stale = live.goal
    const person = this.#deps.notes.all()[live.id]?.checklist
    const waitingOn = person === undefined ? undefined : currentItem(person)
    if (stale !== undefined && isPersonGoal(stale.condition) && waitingOn?.check === 'person' && waitingOn.state === undefined) {
      live.clearing = true
      this.#note(live.id, { personItem: waitingOn.id })
      this.#personTurnEnded(live.id)
    } else if (signal.how === 'done' && live.queued.length === 0) this.#personTurnEnded(live.id)
    live.at = now
    if (items.length > 0 || gone.length > 0) {
      this.#tellItems({ id: live.id, items, ...(gone.length > 0 ? { gone } : {}) })
    }
    // Its own queued messages wait for the look at the queue like any other's, so a card higher up goes first; an ending nobody asked for leaves them for the window to put back in the field.
    // Before the rows go out, so they carry it.
    const cacheAt = this.#turnCacheAt(live) ?? now
    if (live.contextMeasuredAt !== undefined) {
      this.#note(live.id, { lastMessage: {
        at: cacheAt, root: live.root,
        ...(live.used === undefined ? {} : { used: live.used }),
        ...(live.driver?.compact === undefined ? {} : { compact: true }),
      } })
    } else if (completedTurn) {
      // Providers can finish a turn without reporting its context size.
      this.#note(live.id, { lastMessage: { at: cacheAt, root: live.root } })
    }
    live.parked = signal.how !== 'done' && signal.how !== 'stopped'
    this.#changed()
    this.#glance()
    void this.#goal(live).catch(() => undefined)
    if (live.clearing) {
      live.clearing = false
      void this.send({ session: live.id, root: live.root, mode: live.mode, text: '/goal clear', ...modelSelection(live.chosen, live.reasoning) }, true).catch(() => undefined)
    }

    if (signal.how === 'done' && !live.summarising && live.contextMeasuredAt !== undefined && this.#eligible(live)) {
      this.#scheduleCompact(live, cacheAt)
    }
    delete live.contextMeasuredAt
    delete live.summarising
    this.#rest(live)
    if (signal.how === 'done' && (live.checklistPending || handoffLost)) this.#advance(live.id)
  }

  /** Where the goal stands once a turn is over, which only the tool's file says, and a line where it ended by itself. */
  async #goal(live: Live): Promise<void> {
    const messages = live.messages
    const backend = this.#for(live)
    if (backend.nativeGoals) {
      const had = live.goal
      const goal = await backend.goal(live.root, live.id).catch(() => undefined)
      if (goal === undefined || this.#live.get(live.id) !== live || live.goal !== had || live.messages !== messages) return
      const shown = nativeSessionGoal(goal.goal, goal.status)
      const terminal = goal.status === 'complete' || stoppedCodexGoal(goal.status)
      if (terminal && (live.state === 'working' || live.state === 'asks' || live.queued.length > 0)) return
      if (had?.condition === shown?.condition && had?.state === shown?.state) return
      this.#signal(live, { kind: 'goal', goal: shown, ...(goal.status === undefined ? {} : { status: goal.status }) })
      return
    }
    // One set anywhere else counts, so the file is read whether or not this knew of a goal: from a terminal, from another window, or from the tool's own queue.
    const had = live.goal
    const read = await backend.goal(live.root, live.id).catch(() => undefined)
    // A goal sent while the file was being read is newer than anything it says.
    if (read === undefined || this.#live.get(live.id) !== live || live.goal !== had || live.messages !== messages) return
    live.goal = read.goal
    if (read.goal !== undefined) {
      const stale = read.checkedAt !== undefined && live.goalTurnStarted !== undefined && read.checkedAt < live.goalTurnStarted
      this.#observeGoal(live, read.goal, stale)
    }
    this.#note(live.id, { goal: read.goal, ...(read.goal !== undefined && read.goal.condition !== had?.condition ? { goalMet: undefined } : {}) })
    if (had !== undefined && read.goal === undefined && read.ended !== undefined) {
      const item: SessionItem = { ...read.ended, id: `goal:${String(this.#now())}` }
      live.items.set(item.id, item)
      this.#tellItems({ id: live.id, items: [item] })
      if (live.state !== 'working' && live.state !== 'asks' && live.queued.length === 0) this.#goalEnded(live.id, read.met === true ? 'met' : 'blocked', had.condition)
    }
    this.#changed()
  }

  #tracksGoal(live: Live): boolean {
    const note = this.#deps.notes.all()[live.id]
    return !live.question && !this.isManager(live.id) && !note?.hidden && !checklistStopped(note?.status)
      && Boolean(live.goal?.condition || note?.personItem)
  }

  #goalSafeguard(live: Live): GoalSafeguard {
    return this.#deps.notes.all()[live.id]?.goalSafeguard ?? { elapsed: 0 }
  }

  #observeGoal(live: Live, goal: SessionGoal, stale = false): void {
    const before = this.#goalSafeguard(live)
    if (before.pause !== undefined || goal.state !== undefined || !this.#tracksGoal(live)) return
    const checklist = this.#deps.notes.all()[live.id]?.checklist
    if (checklist !== undefined && nextCondition(checklist) !== goal.condition) return
    const item = JSON.stringify([checklist && currentItem(checklist)?.id, goal.condition])
    let next = observedGoalChecks(before, item, goal.checks)
    if (next === before) return
    const job = /\/actions\/runs\/\d+\/job\/\d+\b/.exec(goal.reason ?? '')?.[0]
    if (stale || waitingForCI(goal.reason ?? '', live.tasks, job !== undefined && job === before.staleJob)) {
      // Advance the replay cursor even for a wait, so the next check cannot count it again.
      const { warning: _warning, ...observed } = next
      this.#note(live.id, { goalSafeguard: { ...observed, failures: 0, ...(stale && job !== undefined ? { staleJob: job } : {}) } })
      delete live.checkedReply
      delete live.goalReply
      return
    }
    const reason = goal.reason ? ` ${firstLine(goal.reason, 240)}` : ''
    const repeated = before.item === item && Boolean(live.goalReply) && live.goalReply === live.checkedReply
    live.checkedReply = live.goalReply ?? ''
    delete live.goalReply
    if ((repeated || (next.failures ?? 0) >= 5) && live.asks.size === 0 && this.#asking(live.id) === undefined) {
      this.#note(live.id, { goalSafeguard: next })
      this.#holdGoal(live, repeated ? `The assistant repeated its answer after a failed check.${reason}` : `Five checks could not verify this result.${reason}`)
      return
    }
    if ((next.failures ?? 0) >= 3 && next.warning === undefined) {
      const warning = `Three checks could not verify this result.${reason}`
      next = { ...next, warning }
      this.#tell(live, 'Goal may be stuck', warning, true)
    }
    this.#note(live.id, { goalSafeguard: next })
  }

  #checkpointGoal(live: Live): void {
    const clock = live.goalClock
    if (clock === undefined) return
    const now = this.#now()
    // Cap scheduler gaps so suspension or a clock jump cannot charge idle hours.
    const spent = Math.max(0, Math.min(now - clock.at, 10_000))
    clock.at = now
    const current = this.#goalSafeguard(live)
    if (spent > 0) this.#note(live.id, { goalSafeguard: { ...current, elapsed: current.elapsed + spent } })
  }

  #syncGoalClock(live: Live): void {
    const active = !this.#disposed && this.#deps.goalWorkMinutes !== undefined && live.state === 'working'
      && live.driver !== undefined && !live.asks.size && !live.checkingIp && !live.vpnPaused
      && !live.stopping && this.#asking(live.id) === undefined && this.#tracksGoal(live) && live.goal?.state === undefined
      && this.#goalSafeguard(live).pause === undefined
    if (active && live.goalClock === undefined) {
      const timer = setInterval(() => {
        if (this.#live.get(live.id) !== live) {
          clearInterval(timer)
          return
        }
        this.#checkpointGoal(live)
        const minutes = this.#deps.goalWorkMinutes?.() ?? 0
        if (Number.isFinite(minutes) && minutes > 0 && this.#goalSafeguard(live).elapsed >= minutes * 60_000) {
          this.#holdGoal(live, `This task reached its ${String(minutes)}-minute active goal limit.`)
        }
      }, 5_000)
      timer.unref()
      live.goalClock = { at: this.#now(), timer }
    } else if (!active && live.goalClock !== undefined) {
      this.#checkpointGoal(live)
      clearInterval(live.goalClock.timer)
      delete live.goalClock
    }
  }

  #holdGoal(live: Live, pause: string, interrupt = true): void {
    if (this.#goalSafeguard(live).pause !== undefined) return
    this.#checkpointGoal(live)
    const { warning: _warning, ...safeguard } = this.#goalSafeguard(live)
    const provider = this.#for(live)
    const pauseNative = interrupt && live.goal !== undefined && provider.pauseGoal !== undefined
    this.#note(live.id, { goalSafeguard: {
      ...safeguard,
      pause,
      ...(pauseNative ? { resumeNative: true as const } : {}),
      ...(live.goalSignIn !== undefined ? { browserSignIn: true as const } : {}),
    } })
    live.parked = true
    if (pauseNative && provider.pauseGoal !== undefined) live.goalPauseRequest = provider.pauseGoal(live.id).catch(() => undefined)
    if (interrupt && live.state === 'working') {
      const driver = live.driver
      if (driver?.control !== undefined) {
        for (const task of live.tasks.filter(running)) {
          void driver.control({ subtype: 'stop_task', task_id: task.id }).catch(() => undefined)
        }
      }
      this.stop(live.id)
    }
    this.#tell(live, 'Goal paused', pause, true)
    this.#changed()
  }

  /** A validated browser handoff is a request to the person, even if the assistant keeps running. */
  goalBrowserSignIn(id: string, profile: string, tab: number, signIn: NonNullable<Live['goalSignIn']>): boolean {
    const live = this.#live.get(id)
    if (live === undefined || !this.#tracksGoal(live) || live.state !== 'working' || live.asks.size > 0 || this.#goalSafeguard(live).pause !== undefined) return false
    live.goalSignIn = signIn
    this.#holdGoal(live, `Sign in on browser tab ${String(tab)} in ${profile}. Press Done when finished.`)
    return true
  }

  goalSignInLink(id: string): string | undefined {
    const signIn = this.#live.get(id)?.goalSignIn
    if (signIn !== undefined && signIn.expires > this.#now()) return signIn.link
  }

  /** A message the person sends from the composer is a deliberate Resume and goes in place of "continue". */
  async resumeGoalSafeguard(id: string, said?: SessionMessage, manager?: { readonly operation: string; readonly authorized: () => boolean }): Promise<void> {
    const message = said === undefined ? undefined : { ...said, session: id }
    const note = this.#deps.notes.all()[id]
    const stopped = note?.goalSafeguard
    if (stopped?.pause === undefined || checklistStopped(note?.status) || note?.hidden || this.#closingSessions.has(id)) {
      if (manager !== undefined) throw new Error('This worker has no paused goal to resume.')
      if (message !== undefined) await this.send(message)
      return
    }
    if (manager !== undefined && stopped.browserSignIn) throw new Error('Browser sign-in requires the person in GeckIt.')
    if (!this.#live.has(id) && !this.#rows.has(id) && note?.cut !== undefined) await this.list([note.cut.root])
    const live = this.#live.get(id) ?? this.#adopt(id)
    if (message !== undefined && live?.stopping !== undefined && live.goalStopDone === undefined) {
      // Keep the reply out of the automatic queue until Stop or its watchdog ends this turn.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, STOP_HEARD)
        live.goalStopDone = () => { clearTimeout(timer); resolve() }
      })
      delete live.goalStopDone
    }
    if (live === undefined || live.state === 'working' || live.state === 'asks') {
      if (message !== undefined) throw new Error('The paused turn is still stopping. Nothing was sent. Try again in a moment.')
      return
    }
    await live.goalPauseRequest
    await live.closing
    if (this.#live.get(id) !== live || this.#goalSafeguard(live) !== stopped || this.#closingSessions.has(id)) {
      if (message !== undefined) throw new Error('The paused goal changed. Nothing was sent.')
      return
    }
    if (manager !== undefined && !manager.authorized()) throw new Error('Worker ownership or authorization changed. Nothing was sent.')
    const { pause: _pause, warning: _warning, browserSignIn: _signIn, ...previous } = stopped
    this.#note(id, { goalSafeguard: { ...previous, elapsed: 0, failures: 0 } })
    delete live.goalSignIn
    live.parked = false
    const returned = live.queued.find((entry) => entry.linkCompletion)
    const latest = this.#deps.notes.all()[id]
    const next = latest?.checklist === undefined ? undefined : nextCondition(latest.checklist)
    if (next !== undefined && next !== live.goal?.condition) {
      try {
        await this.#sendGoal(id, next)
        if (message !== undefined && manager !== undefined) {
          if (!manager.authorized()) throw new Error('Worker ownership or authorization changed.')
          await this.sendWithReceipt(message, manager.operation)
        } else if (message !== undefined) await this.send(message)
      } catch (error) {
        if (this.#goalSafeguard(live).pause === undefined) this.#note(id, { goalSafeguard: stopped })
        this.#changed()
        throw error
      }
    } else {
      const resumed = message === undefined ? returned : undefined
      const delivery = this.#beginDelivery(id, 'send', manager?.operation)
      try {
        await this.send(message ?? resumed?.message ?? {
          session: id, root: live.root, mode: live.mode, text: 'continue', ...(live.chosen === undefined ? {} : { model: live.chosen }), ...(live.reasoning === undefined ? {} : { reasoning: live.reasoning }),
        }, true, undefined, resumed?.id, undefined, undefined, delivery)
      } catch (error) {
        if (this.#goalSafeguard(live).pause === undefined) this.#note(id, { goalSafeguard: stopped })
        this.#finishDelivery(delivery, id, 'failed', { reason: error instanceof Error ? error.message : String(error) })
        throw error
      }
      if (resumed !== undefined && delivery.receipt.status === 'accepted') this.#queue(live, live.queued.filter((entry) => entry !== resumed))
    }
    this.#changed()
  }

  #eligible(live: Live): boolean {
    if (!this.#deps.autoCompactIdle?.() || this.#disposed || this.#live.get(live.id) !== live) return false
    const provider = providerOf(live.id)
    const note = this.#deps.notes.all()[live.id]
    // A conversation picked up after a restart has no process yet; it is started for the compaction.
    const backend = provider === 'claude' ? this.#providers.stream : provider === 'codex' ? this.#providers.codex : this.#providers.plugins.get(provider)
    const compacts = live.driver === undefined
      ? backend !== undefined && (backend.compactCommand === '/compact' || note?.lastMessage?.compact === true)
      : live.driver.compact !== undefined
    return compacts && (this.#deps.enabled?.().includes(provider) ?? true) && !this.isManager(live.id) && !live.question
      && !checklistStopped(note?.status) && !note?.hidden && !this.#closingSessions.has(live.id)
      && live.state === 'idle' && (live.used ?? 0) > 100_000
      && !live.checkingIp && !live.vpnPaused && !live.heldOperation && !live.asks.size && !live.queued.length
      && !live.tasks.some(running) && !live.commands.size && !live.goal && !live.stopping
  }

  /** A restart loses the timers, so conversations whose cache is still warm by their last message get theirs again. */
  restoreIdleCompact(): void {
    if (!this.#deps.autoCompactIdle?.()) return
    const now = this.#now()
    for (const [id, note] of Object.entries(this.#deps.notes.all())) {
      const last = note.lastMessage
      if (last === undefined || (last.used ?? 0) <= 100_000 || this.#live.has(id) || note.cut !== undefined || note.deleted === true || note.question === true) continue
      if (Math.max(now, last.at + IDLE_WARNING) + SKIP_WINDOW >= last.at + ESTIMATED_CACHE_MS) continue
      const live = this.#fresh(id, last.root, note.title ?? '', sessionMode(note.mode))
      live.begun = true
      live.chosen = note.model
      live.reasoning = note.reasoning
      live.transport = note.transport ?? 'stream'
      live.used = last.used
      live.queued = [...(note.queued ?? [])]
      if (this.#eligible(live)) this.#scheduleCompact(live, last.at, last.at)
      else this.#live.delete(id)
    }
    this.#changed()
  }

  #cancelCompact(live: Live): void {
    clearTimeout(live.idleCompact?.timer)
    delete live.idleCompact
  }

  skipCompact(id: string, deadline: number): void {
    const live = this.#live.get(id)
    if (!live || live.idleCompact?.deadline !== deadline || !Number.isFinite(deadline)) return
    this.#cancelCompact(live)
    this.#changed()
  }

  #scheduleCompact(live: Live, measuredAt: number, since = this.#now()): void {
    this.#cancelCompact(live)
    const expires = measuredAt + ESTIMATED_CACHE_MS
    const warning = Math.max(this.#now(), since + IDLE_WARNING)
    if (warning + SKIP_WINDOW >= expires) return
    const timer = setTimeout(() => {
      const pending = live.idleCompact
      if (pending?.timer !== timer) return
      const now = this.#now()
      // A sleeping computer must still give the person the full warning.
      if (!this.#eligible(live) || now < since + IDLE_WARNING || now + SKIP_WINDOW >= expires) {
        this.#cancelCompact(live)
        return
      }
      pending.deadline = now + SKIP_WINDOW
      pending.timer = setTimeout(() => void this.#compactIdle(live, pending), SKIP_WINDOW)
      this.#changed()
    }, warning - this.#now())
    live.idleCompact = { timer, expires }
  }

  async #compactIdle(live: Live, pending: NonNullable<Live['idleCompact']>): Promise<void> {
    const ready = (): boolean => live.idleCompact === pending && this.#eligible(live)
      && this.#now() >= (pending.deadline ?? Infinity) && this.#now() < pending.expires && this.#may()
    try {
      if (!ready()) return
      try {
        // Starting the process runs the same network check.
        if (live.driver === undefined) await this.#hold(live)
        else await this.#deps.beforeSend?.()
      } catch {
        // A refused network check or a failed start skips maintenance without scheduling a retry.
        return
      }
      const driver = live.driver
      if (!ready() || !driver?.compact) return
      // Maintenance must never enter the user queue, reopen a task or consume a draft.
      this.#cancelCompact(live)
      live.summarising = true
      this.#signal(live, { kind: 'begun' })
      try {
        const result = driver.compact()
        if (result === 'turn') return
        await result
        if (live.driver === driver && live.summarising) this.#ended(live, { kind: 'ended', how: 'done' })
      } catch (error) {
        if (live.driver !== driver || !live.summarising) return
        this.#ended(live, { kind: 'ended', how: 'failed', text: error instanceof Error ? error.message : String(error) })
      }
    } finally {
      if (live.idleCompact === pending) {
        this.#cancelCompact(live)
        this.#changed()
      }
    }
  }

  /** An idle process is let go of after a while, unless Remote Control or something in the background is keeping it. */
  #rest(live: Live): void {
    clearTimeout(live.quiet)
    if (live.question) {
      if (!live.stays) live.goes = this.#now() + QUESTION_KEPT
      this.#keepNote(live)
      this.#changed()
    }
    live.quiet = setTimeout(
      () => {
        if (live.state === 'working' || live.state === 'asks' || live.remote !== undefined || live.tasks.some(running)) return
        live.driver?.end()
        live.driver = undefined
        this.#changed()
        if (live.question && !live.stays) live.quiet = setTimeout(() => void this.remove([live.id]), QUESTION_KEPT - QUIET)
      },
      live.idleCompact ? Math.max(ESTIMATED_CACHE_MS, this.#for(live).idleMs) : this.#for(live).idleMs,
    )
  }

  #back(live: Live): void {
    if (live.state !== 'limit') return
    const gone = [...live.items.values()]
      .filter((item) => item.kind === 'note' && item.note === 'limit')
      .map((item) => item.id)
    for (const id of gone) live.items.delete(id)
    live.kept = live.kept.filter((kept) => !gone.includes(kept.item.id))
    live.state = 'idle'
    live.stands = live.said
    this.#tellItems({ id: live.id, items: [], gone })
    this.#changed()
  }
}
