import type { TimeMessageInput } from './time'
import type { Actor, Person } from './account'
import type { ShownRating } from './ratings'
import type { KnownPerson } from './people'
import type { ShortcutDestination } from './shortcut-destinations'
import { isRemote } from './hosts'
import type { Elicitation } from './elicitation'
import type { HostConfig } from './hosts'
import type { LlmProviderInfo } from './providers'
import { llmProviderInfo } from './providers'
import type { ProjectAssistant } from './manager'
import type { Employee } from './employees'
import type { ChannelSetting } from './channels'
import type { Checklist, TaskChecklist } from './checklists'
import type { SessionLink, StartLinkKind, TaskLink } from './task-links'

/**
 * The contract between the main process and the windows.
 *
 * Claude Code's own protocol is read into these shapes in the main process and
 * nothing of it crosses the bridge: a window knows about items, cards and
 * sessions, never about `stream-json`.
 */

/** A saved voice ID of '' selects the default. No saved key is ever returned. */
export interface CartesiaApi {
  readonly voice: () => Promise<string | null>
  readonly save: (key: string, voice: string) => Promise<void>
  readonly remove: () => Promise<void>
  readonly speak: (text: string) => Promise<ArrayBuffer>
  readonly stop: () => void
}

export type VoiceActivity = 'quiet' | 'speaking' | 'ended'

export interface VadApi {
  readonly install: () => Promise<SpeechModel>
  readonly onModel: (update: (model: SpeechModel) => void) => () => void
  readonly frame: (samples: Float32Array, first: boolean) => Promise<VoiceActivity>
  readonly end: () => void
}

export interface ConfigurationApi {
  readonly reveal: () => Promise<void>
  readonly export: () => Promise<boolean>
  readonly import: () => Promise<boolean>
}

/** What a session may do without asking: Claude Code's own permission modes, in its own words. */
export type SessionMode = 'manual' | 'auto' | 'plan'

export type SessionProvider = 'claude' | 'codex' | `plugin:${string}`
export type ClaudeTransport = 'stream' | 'tmux'

export const providerOf = (id: string): SessionProvider => {
  if (id.startsWith('codex:')) return 'codex'
  if (id.startsWith('plugin:')) {
    const end = id.indexOf(':', 'plugin:'.length)
    if (end > 'plugin:'.length) return id.slice(0, end) as SessionProvider
  }
  return 'claude'
}

export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra'

export const assistantsIn = (settings: Pick<Settings, 'chatProviders'>): readonly SessionProvider[] => settings.chatProviders.length === 0 ? ['claude'] : settings.chatProviders

export function assistantFor(settings: Pick<Settings, 'chatProviders' | 'chatProvider'> & Partial<Pick<Settings, 'providerPlugins'>>, root = ''): SessionProvider {
  const enabled = assistantsIn(settings)
  const available = (provider: SessionProvider): boolean => !isRemote(root) || llmProviderInfo(provider, 'stream', settings.providerPlugins).localOnly !== true
  if (enabled.includes(settings.chatProvider) && available(settings.chatProvider)) return settings.chatProvider
  return enabled.find(available) ?? enabled[0] ?? 'claude'
}

export interface CodexLimitWindow {
  readonly usedPercent: number
  readonly windowDurationMins: number | null
  readonly resetsAt: number | null
}

export interface CodexRateLimit {
  readonly limitId: string | null
  readonly limitName: string | null
  readonly normalModelSlug?: string | null
  readonly primary: CodexLimitWindow | null
  readonly secondary: CodexLimitWindow | null
}

/** GeckIt's own words for each mode; a provider says what each means for it in `LlmProviderInfo.modes`. */
export const SESSION_MODES: readonly { mode: SessionMode; label: string; why: string }[] = [
  { mode: 'manual', label: 'Manual', why: 'Asks before it runs or changes anything.' },
  { mode: 'auto', label: 'Auto', why: 'Works on its own; asks only about what looks risky.' },
  { mode: 'plan', label: 'Plan', why: 'Reads and proposes. Changes nothing.' },
]

/**
 * A mode as it was kept, from before manual was called by the tool's name for it.
 * One that has none, as a conversation started in a terminal, is in Auto.
 */
export const sessionMode = (kept: unknown): SessionMode =>
  kept === 'manual' || kept === 'ask' ? 'manual' : kept === 'plan' ? 'plan' : 'auto'

/** What a card is asking, which decides the buttons under it. */
export type CardKind = 'permission' | 'question' | 'start' | 'elicitation'

/** One thing the assistant may not do unasked, or one thing it asked. */
export interface SessionCard {
  readonly kind: CardKind
  /** "Wants to run a command", or the question as it was asked. */
  readonly title: string
  /** The command, the address or the plan, whole. Set in the code face. */
  readonly detail?: string
  /** "in geckit", or "Outside this folder". */
  readonly where?: string
  readonly choices?: readonly string[]
  readonly elicitation?: Elicitation
  /** What was answered, once it was: "Allowed: npm test". */
  readonly answered?: string
}

/** The three answers to a permission card. Anything else is a choice's own words. */
export type CardAnswer = 'once' | 'session' | 'no'

/**
 * One thing in a transcript.
 *
 * Upserted by `id`: a line that was live is sent again as done, a card is sent
 * again as answered, and what the assistant is saying is sent again as it
 * grows. The window never patches an item, it replaces it.
 */
/** The SKILL.md behind a skill named in an answer's footer, on the computer or host the conversation runs on. */
export interface SkillFile { readonly name: string; readonly file: string }

export type SessionItem =
  | {
      readonly kind: 'mine'
      readonly id: string
      readonly text: string
      readonly images?: readonly SessionImage[]
      /** It never reached the assistant, and Send again is offered. */
      readonly unsent?: boolean
      /** When it was said, in ms, where known. */
      readonly at?: number
      /** Who sent it, where they were signed in. */
      readonly by?: Person
    }
  | { readonly kind: 'theirs'; readonly id: string; readonly text: string; readonly at?: number; readonly phase?: 'commentary' | 'final_answer'; readonly skills?: readonly SkillFile[]; readonly ratings?: readonly ShownRating[] }
  | {
      readonly kind: 'did'
      readonly id: string
      /** "Read src/main/index.ts" */
      readonly what: string
      /** The whole of it, one press away. */
      readonly detail?: string
      /** A file this was about, as the project names it. */
      readonly path?: string
      readonly live?: boolean
      /** A command that has run long enough to be sent on in the background, as Ctrl+B does in a terminal. */
      readonly lasting?: boolean
      /** Pictures it handed back: a screenshot it took, an image it read. */
      readonly images?: readonly SessionImage[]
    }
  | { readonly kind: 'thought'; readonly id: string; readonly text: string }
  | {
      /** A command typed after `!`, run in the project folder and handed to Claude with the next message. */
      readonly kind: 'shell'
      readonly id: string
      readonly command: string
      /** What it printed, both streams in the order they came. */
      readonly output: string
      readonly running?: boolean
      /** How it exited, where that was not 0. */
      readonly code?: number
      readonly stopped?: boolean
      /** It wants a keyboard, so it was opened in a terminal instead of run here, and what it printed stayed there. */
      readonly terminal?: boolean
      readonly at?: number
    }
  | { readonly kind: 'card'; readonly id: string; readonly card: SessionCard }
  | { readonly kind: 'wrote'; readonly id: string; readonly paths: readonly string[] }
  | {
      readonly kind: 'note'
      readonly id: string
      readonly note: 'stopped' | 'limit' | 'failed' | 'summarised' | 'mode' | 'task' | 'goal'
      readonly text: string
      /** The tool's own last words, under "What it said". */
      readonly detail?: string
    }
  /** Conversations Claude asked GeckIt to start with `geckit start`, answered here as one. */
  | {
      readonly kind: 'request'
      readonly id: string
      /** The program that asked, for a request made outside any conversation; Claude or Codex otherwise. */
      readonly app?: string
      readonly tasks: readonly RequestTask[]
      readonly answer?: RequestAnswer
    }
  /** Changes to the team asked for with `geckit employees`, applied only once the person allows them. */
  | {
      readonly kind: 'team-request'
      readonly id: string
      /** Each change in plain words: "Add shortcut \"Check lots\" to Realtor". */
      readonly lines: readonly string[]
      readonly answer?: TeamAnswer
    }
  /** A run of steps as one line, sent to the phone in place of the steps, which it asks for when the line is opened. */
  | {
      readonly kind: 'steps'
      /** `steps:` and the first step's id, which is also what the steps drawn open are known by. */
      readonly id: string
      readonly ids: readonly string[]
      /** What the last of them did: "Ran npm test". */
      readonly latest?: string
      /** The pictures its steps handed back, shown under the line while it is shut. */
      readonly images?: readonly SessionImage[]
    }

export interface RequestTask {
  readonly provider?: SessionProvider
  /** The model the task starts on, as `providers models` names it; absent is the assistant's own default. */
  readonly model?: string
  readonly reasoning?: ReasoningEffort
  /** The project as `geckit sessions` names it. */
  readonly project: string
  readonly title: string
  readonly text: string
  readonly goal?: string
  /** Its checklist: each item becomes the goal in turn once it starts. */
  readonly checklist?: TaskChecklist
  /** The conversation it was started as, once it was. */
  readonly started?: string
  readonly note?: string
  /** Its links: to tasks on the board, and to earlier tasks of the same request. */
  readonly linked?: readonly RequestLink[]
}

/** A requested task's link: to a task on the board by its id, or to an earlier task of the same request, counted from 1. */
export type RequestLink = { readonly kind: StartLinkKind } & ({ readonly id: ChatSession['id'] } | { readonly task: number })

export interface RequestAnswer {
  readonly how: 'answered' | 'withdrawn'
  /** Where it was answered, for the other device to say. */
  readonly where?: 'mac' | 'phone'
  readonly reply?: string
}

/** What the person decided about a request, task by task in the order asked. */
export interface RequestChoice {
  readonly start: readonly boolean[]
  readonly notes: readonly string[]
  readonly reply?: string
  readonly where: 'mac' | 'phone'
}

export interface TeamAnswer {
  readonly how: 'allowed' | 'declined' | 'withdrawn'
  readonly where?: 'mac' | 'phone'
  readonly note?: string
}

/** What the person decided about a change to the team. */
export interface TeamChoice {
  readonly allow: boolean
  readonly note?: string
  readonly where: 'mac' | 'phone'
}

/** How full the conversations working are. */
export interface Lineup {
  /** Working, and those just given a slot. */
  readonly working: number
  /** Nought is no limit. */
  readonly limit: number
}

export const ESTIMATED_CACHE_MS = 60 * 60_000
export const GRACE = 10_000

/** GeckIt Browser in the Chrome Web Store. */
export const BROWSER_STORE_URL = 'https://chromewebstore.google.com/detail/geckit-browser/mjllmbfhnbeihgghghnbbkfcpahljnkp'

/** Where a session stands, which is also which group its row is under. */
export type SessionState = 'working' | 'asks' | 'unread' | 'idle' | 'limit' | 'failed'

/**
 * How full a conversation's context is, in tokens, out of how much it may hold
 * before Claude Code summarises it; and what it has cost at API prices, as
 * Claude Code counts it, which the plan covers.
 */
export interface SessionSpend {
  readonly used?: number
  readonly window?: number
  readonly cost?: number
  readonly currency?: string
  readonly costKind?: 'api-equivalent' | 'billed'
}

export interface ProviderQuota extends Partial<PlanWindow> {
  readonly id: string
  readonly name: string
  readonly used?: number
  /** Available balance, independently of how much has been consumed. */
  readonly remaining?: number
  readonly limit?: number
  readonly unit?: string
}

export interface ProviderUsage {
  readonly quotas?: readonly ProviderQuota[]
  readonly measuredAt?: number
  /** Provider-reported explanation when quota figures are unavailable. */
  readonly unavailableReason?: string
}

/** Prices in the named currency per million tokens. Omitted rates are unknown. */
export interface ModelPricing {
  readonly currency: string
  readonly input?: number
  readonly output?: number
  readonly cacheRead?: number
  readonly cacheWrite?: number
  readonly source?: string
  readonly asOf?: string
}

/** Where a project's git checkout stands. */
export interface GitState {
  /** The branch, or the commit where none is checked out. */
  readonly branch: string
  /** Files changed and not committed, new ones included. */
  readonly changed: number
  /** The branch it pushes to and pulls from, as `origin/main`. Nothing where it has none yet. */
  readonly upstream?: string
  /** Commits not pushed there, and commits there not pulled, as far as the last fetch knows. */
  readonly ahead: number
  readonly behind: number
  /** The first line of each of those commits, newest first, the first few only. */
  readonly outgoing: readonly string[]
  readonly incoming: readonly string[]
  /** When the remote was last asked for new commits, in milliseconds. */
  readonly fetched?: number
}

/** One of the plan's usage windows: how much of it is spent, 0 to 1, and when it starts again, in milliseconds. */
export interface PlanWindow {
  readonly part: number
  readonly resetsAt: number
}

/** The plan's windows, as the tool last reported them. */
export interface PlanUsage {
  readonly fiveHour?: PlanWindow
  readonly sevenDay?: PlanWindow
}

/**
 * One account's plan as a place that runs on it measured it: this computer, or
 * a host. A plan is an account's, not a computer's, so two places signed in to
 * the same account say the same `account`, and are one line wherever plans are
 * shown; a host on another account is a line of its own.
 */
export interface PlaceUsage {
  /** '' for this computer, a host's id otherwise. */
  readonly place: string
  /** Who is signed in there, as an opaque key the same for the same account anywhere; absent where it could not be read. */
  readonly account?: string
  /** "Team", "Max": the tool's own word for the plan. */
  readonly plan?: string
  readonly usage?: PlanUsage
}

/** The shortcuts that work in any application, as Electron registers them. */
export const ANYWHERE = {
  correct: 'CommandOrControl+C+D',
  dictate: 'CommandOrControl+Alt+V',
  search: 'CommandOrControl+Alt+P',
  orders: 'CommandOrControl+Alt+G',
  record: 'CommandOrControl+Alt+R',
  screenshot: 'CommandOrControl+Alt+S',
} as const

export type Anywhere = keyof typeof ANYWHERE

export type SessionDeliveryReceipt = Pick<ChatSession, 'id'> & {
  readonly attempt: string
  readonly action: 'send' | 'retry' | 'steer'
  readonly status: 'pending' | 'accepted' | 'queued' | 'steered' | 'blocked' | 'unsupported' | 'failed' | 'uncertain'
  readonly at: number
  readonly acceptance?: 'host' | 'runtime'
  readonly queued?: QueuedMessage['id']
  readonly reason?: string
}

/** Something a conversation wants the person to know, and where the window is not showing it. */
export interface SessionNotice {
  readonly delivery?: SessionDeliveryReceipt
  /** Empty for a global notice, which stays visible until dismissed or cleared. */
  readonly session: string
  /** What happened, and in which project; empty clears the notice for this session. */
  readonly title: string
  /** The conversation. */
  readonly subtitle: string
  readonly body: string
  /** It cannot go on until it is answered. */
  readonly asks: boolean
  /** A request to start conversations, which the notice can answer with Start all. */
  readonly request?: string
}

/** One row in the sidebar. */
export type ManagerLabels = { readonly [key: string]: string }

export interface ManagerThreadName {
  readonly id: string
  /** "GeckIt", or the place and who wrote: "Slack · Maria Ivanova". */
  readonly said: string
}

export interface StatusAttribution {
  readonly executor: 'user' | 'manager' | 'system'
  readonly origin: 'geckit' | 'desktop' | 'telegram' | 'channel' | 'phone' | 'unknown'
  readonly session?: ChatSession['id'] | undefined
  readonly thread?: string
  readonly operation?: string
  readonly message?: string
  readonly channel?: string
  /** Who did it, as it is kept. */
  readonly by?: Actor
  /** Who did it, as it is told: a device nobody is signed in on by its name, and nobody for the computer itself. */
  readonly person?: Person
}

export interface StatusMove {
  readonly status: SessionStatus | 'progress' | 'review'
  readonly at: number
  readonly before?: StatusMove['status']
  readonly attribution?: StatusAttribution
}

export interface ChatSession {
  /** Who started it, where they were signed in. */
  /** Whom it is for. */
  readonly assignee?: Person
  readonly by?: Person
  readonly moves?: readonly StatusMove[]
  readonly employeeId?: Employee['id']
  readonly prepared?: true
  readonly retryNotice?: string
  readonly delivery?: SessionDeliveryReceipt
  readonly manager?: true
  readonly managerManaged?: true
  /** It reports to the conversation that started it; off unless turned on. */
  readonly parentFollowed?: true
  /** The Manager thread its updates go to, and the threads that follow it, as they read. */
  readonly managerThread?: ManagerThreadName
  /** What the channel that started it says about it. */
  readonly labels?: ManagerLabels
  /** The person's own tags on it, in the order added. */
  readonly tags?: readonly TaskTag['id'][]
  /** Its number on this service's board, said as `T-<n>`. */
  readonly number?: number
  /** Its links to other conversations, both ways: who started it and whom it started, what it waits for and what waits for it. */
  readonly linked?: readonly SessionLink[]
  /** It has a message of its own held until the tasks it starts after are Done. */
  readonly waitsForTask?: true
  readonly provider?: SessionProvider
  readonly transport?: ClaudeTransport
  readonly reasoning?: ReasoningEffort | ''
  readonly actualReasoning?: ReasoningEffort
  /** Claude Code's own id for it, which is what `claude --resume` takes. */
  readonly id: string
  /** The folder it runs in: the project's own, or one below it. */
  readonly root: string
  /** The project it is listed under, where it was started in a folder below that project's. */
  readonly project?: string
  readonly title: string
  /** The second line: where it stands, or the first line of the last thing said. */
  readonly stands: string
  readonly state: SessionState
  /** When anything last happened in it, in milliseconds. */
  readonly at: number
  /** Started in this application rather than in a terminal. */
  readonly here: boolean
  readonly mode: SessionMode
  /** The id of what answers last: `claude-opus-5`. */
  readonly model?: string
  /** The model chosen for it here, as the tool is handed it: `sonnet`. Nothing is Default. */
  readonly chosen?: string
  readonly goalWarning?: string
  readonly goalPause?: string
  readonly goalSignInUntil?: number
  readonly idleCompactAt?: number
  /** When the assistant was last asked anything in it, which its provider's cache is counted from. */
  readonly lastMessageAt?: number
  readonly idleCompactUnavailable?: true
  readonly spend?: SessionSpend
  /** When it was last in front in this window, in milliseconds. */
  readonly seen?: number
  /** The latest finished answer, independent of which client has read it. */
  readonly answeredAt?: number
  /** The latest finished answer each signed-in person has read, by email, on whichever of their devices. */
  readonly readBy?: Readonly<Record<string, number>>
  /** Remote Control is on, and this is where the conversation is on claude.ai. */
  readonly remote?: string
  /** What Claude Code has running in the background for it. */
  readonly tasks?: readonly BackgroundTask[]
  /** While a turn works, the skills it has used so far, as lines of the Skills used footer. */
  readonly skills?: readonly string[]
  readonly goal?: SessionGoal
  /** The goal that held; the card stays where it is and says so. */
  readonly goalMet?: string
  /** The task's own checklist, each item set as the goal in turn. */
  readonly checklist?: TaskChecklist
  /** The person's item the assistant is working on, which is its goal though no goal is set. */
  readonly personItem?: string
  /** When it was last moved into the column it stands in, which is the day Done shows it under. */
  readonly since?: number
  /** A command typed after ! that is still running in it, the first where there are more. */
  readonly runs?: string
  /** That command has stopped on a question and waits for something typed. */
  readonly typing?: true
  /** The original linked subject, retained for clients that display one badge. */
  readonly work?: WorkItem
  /** Original subject and latest related tracker link, at most two. */
  readonly workItems?: readonly WorkItem[]
  /** Where it stands, as the person marked it; saying anything more in it clears it. */
  readonly status?: SessionStatus
  /** Messages sent while it worked, oldest first, each going once the turn before it is answered. */
  readonly queued?: readonly QueuedMessage[]
  readonly checkingIp?: true
  readonly heldSend?: true
  /** Paused by the VPN IP check, so the VPN notice's Start all puts it back in line. */
  readonly vpnHeld?: true
  readonly canInject?: true
  readonly canStopTasks?: true
  readonly injecting?: QueuedMessage['id']
  /** Its queued messages wait for a slot, as many working as the limit. */
  readonly waits?: true
  /** A process holds it, with the conversation in memory. Let go, it is taken up again from the tool's own file by the next message. */
  readonly held?: true
  /** A general question: shown while it is open, and never as a card or a row. */
  readonly question?: boolean
  /** When a general question that has gone quiet is deleted. */
  readonly goes?: number
  /** A general question kept for good. */
  readonly stays?: boolean
  /** Who started it, the `from` link; still sent for clients older than `linked`. Read it with `parentOf`. */
  readonly parent?: string
  /** When GeckIt first wrote anything about it, which orders what one conversation started. */
  readonly created?: number
}

export interface QueuedMessage {
  readonly again?: SessionMessage['again']
  readonly id: string
  readonly text: string
  readonly command?: true
  /** How many pictures go with it; the pictures themselves come back only when it is taken out. */
  readonly images: number
}

/** A linked task, issue, pull request or merge request. */
export interface WorkItem {
  /** `#3914`, `FOR-1067` */
  readonly label: string
  readonly url: string
  /** "twins-ai/Twins-AI pull request 3908" */
  readonly says: string
}

/** Whether the process holding a conversation can be let go: one holds it, and no turn is running in it. */
export function letsGo(session: Pick<ChatSession, 'held' | 'state' | 'remote' | 'tasks'>): boolean {
  return session.held === true && session.state !== 'working' && session.state !== 'asks' && session.remote === undefined && !session.tasks?.some((task) => task.status === 'running')
}

export type SessionStatus = 'todo' | 'blocked' | 'done' | 'archived'

export const SESSION_STATUSES: readonly { readonly status: SessionStatus; readonly label: string; readonly why: string }[] = [
  { status: 'todo', label: 'To do', why: 'Planned and not started; a message to it moves it to In progress' },
  { status: 'blocked', label: 'Blocked', why: 'Waiting on something outside it' },
  { status: 'done', label: 'Done', why: 'Moved out of the list into Done at the bottom' },
  { status: 'archived', label: 'Archived', why: 'Not going on with it; kept rather than deleted' },
]

/** Whether the card says its goal was reached: the goal that held is the one it has, or it has none since. */
export function goalMet(session: Pick<ChatSession, 'goal' | 'goalMet'>): boolean {
  return session.goalMet !== undefined && (session.goal === undefined || session.goal.condition === session.goalMet)
}

export const GOAL_WORK_MINUTES = [0, 15, 30, 60, 120] as const

/** A goal set with `/goal` or attached to a new task. */
export interface SessionGoal {
  readonly condition: string
  readonly state?: 'paused' | 'stopped'
  /** How many checks have found it does not hold yet. */
  readonly checks: number
  /** What the last of them said. */
  readonly reason?: string
}

/** One thing Claude Code has in the background: a command, a watch or a helper. */
export interface BackgroundTask {
  readonly id: string
  /** The tool's word for what it is: `local_bash`, `local_agent`, `remote_agent`, `local_workflow`; and `monitor` for a watch, which the tool counts as a command. */
  readonly kind: string
  readonly what: string
  /** What a command or a watch runs. */
  readonly command?: string
  /** The tool use that started it, which is also the id of its line in the conversation. */
  readonly use?: string
  readonly status: 'running' | 'asks' | 'unknown' | 'completed' | 'failed' | 'stopped'
  readonly observedAt?: number
  readonly activity?: 'browser' | 'computer' | 'tool'
  readonly activityTool?: string
  /** When it was started and when it ended, in milliseconds. */
  readonly started: number
  readonly ended?: number
  /** How a command exited, where the tool said. */
  readonly exit?: number
  /** Where the tool writes what it prints, where it said. A helper's is its conversation. */
  readonly output?: string
  /** What a helper is doing now, and how much it has done. */
  readonly progress?: { readonly doing: string; readonly tools: number; readonly tokens: number }
}

/** What a task in the background has to show: the end of what it printed, or a helper's conversation so far. */
export type TaskOutput =
  | { readonly kind: 'printed'; readonly text: string }
  | { readonly kind: 'helper'; readonly lines: readonly { readonly id: string; readonly who: 'asked' | 'said' | 'did'; readonly text: string }[] }

/** A picture sent with a message: what it is, and the picture itself as base64. */
export interface SessionImage {
  readonly media: string
  /** Empty on the phone until the picture is looked at, and then asked for by `ref` at the size it is drawn. */
  readonly data: string
  readonly ref?: string
}

/** A file said in a conversation, read on the Mac for the phone to show: a picture, a page with what it links to put inside it, or text. */
export type FileShown =
  | { readonly kind: 'picture'; readonly image: SessionImage }
  | { readonly kind: 'page'; readonly html: string }
  | { readonly kind: 'markdown' | 'text'; readonly text: string }
  | { readonly kind: 'folder'; readonly inside: readonly { readonly name: string; readonly folder: boolean }[] }
  | { readonly kind: 'none'; readonly why: string }

/** What the tool said it has, or that it is being asked, or that it did not say. */
/** A file handed to a conversation on a host: where it landed there, or why it did not. */
export type Uploaded = { readonly path: string } | { readonly problem: string }

export type ModelsSaid = 'unasked' | 'asking' | 'unsaid' | readonly ClaudeModel[]

/** A conversation whose turn was running when GeckIt last closed, offered on the next start to be continued. */
export interface CutOff {
  readonly id: string
  readonly root: string
  readonly title: string
  /** When the turn began, in milliseconds. */
  readonly at: number
}

/** A conversation in which a message says every word searched for. */
export interface ChatFound {
  readonly id: string
  readonly root: string
  /** The last message that does, cut down to the words around them. */
  readonly said: string
  /** How many messages do. */
  readonly count: number
}

/** What is sent when Send is pressed. */
export interface SessionMessage {
  /** Who sends it, set by the computer that takes it and never by the sender. */
  readonly by?: Actor
  readonly timeSource?: TimeMessageInput
  readonly employeeId?: Employee['id']
  /** A new task's tags. */
  readonly tags?: readonly TaskTag['id'][]
  /** A new task's links, as `{ kind: 'after', to }`: one that waits is kept with its message held until the others are Done. */
  readonly linked?: readonly TaskLink[]
  readonly submission?: string
  readonly provider?: SessionProvider
  readonly reasoning?: ReasoningEffort | ''
  /** Absent for the first message of a new session. */
  readonly session?: string
  readonly root: string
  readonly mode: SessionMode
  readonly text: string
  /** A new Codex task's finish condition, attached before its first turn. */
  readonly goal?: string
  /** A new task's checklist: GeckIt sets each item as the goal in turn. */
  readonly checklist?: TaskChecklist
  readonly images?: readonly SessionImage[]
  /** The model the tool is handed. Nothing is Default: the tool is handed nothing. */
  readonly model?: string
  /** The item this is a second try of, so the transcript keeps one message and not two. */
  readonly again?: string
  /** A general question, in no project: kept off the board and the list, and deleted a day after its last answer. */
  readonly question?: boolean
  /** A new task's source chat: a link to it goes under the prompt, and the task is shown as started from it. */
  readonly follows?: ChatSession['id']
}

export interface ConversationSnapshot extends Pick<ChatSession, 'at'> {
  readonly session: ChatSession
  readonly items: readonly SessionItem[]
}

export type ConversationExport = Extract<Uploaded, { readonly path: string }> & Pick<ConversationSnapshot, 'at'> & {
  readonly count: number
}

export type ConversationContinuation = Required<Pick<SessionMessage, 'provider'>> & Pick<SessionMessage, 'model' | 'reasoning' | 'text'> & {
  readonly source: ChatSession['id']
}

export type PreparedConversationDraft = Partial<Pick<SessionMessage, 'text' | 'model' | 'reasoning'>>

/** A command typed after `!` in the composer. */
export interface ShellCommand {
  readonly provider?: SessionProvider
  /** Absent in a new conversation, which it starts. */
  readonly session?: string
  readonly root: string
  readonly command: string
}

/** Items that arrived for one session. */
export interface SessionItems {
  readonly id: string
  readonly items: readonly SessionItem[]
  /**
   * Items that are no longer there. What the assistant is saying grows under a
   * provisional id until the tool names the finished message, and then the
   * provisional one goes.
   */
  readonly gone?: readonly string[]
}

/**
 * Whether somebody is signed in, as `claude auth status` says.
 *
 * Asked of the tool and never worked out: the answer carries who and on what
 * plan and never the secret, which is the one thing GeckIt must not hold.
 */
export interface ClaudeAccount {
  readonly usage?: ProviderUsage
  readonly provider?: SessionProvider
  readonly limits?: readonly CodexRateLimit[]
  /** The command answered on this machine. */
  readonly here: boolean
  /** Undefined where the tool could not be asked. */
  readonly signedIn: boolean | undefined
  /** "Max", "Pro" - the tool's own word, capitalised. */
  readonly plan?: string
  /** Signed in, and not with a plan: a key, a token, a Console account, a cloud provider. */
  readonly key?: boolean
  /** Who is signed in, as an opaque key: the same account on another computer says the same. */
  readonly who?: string
  /** When the sign-in itself ends unless the person signs in again, Unix ms; absent where the tool does not say. */
  readonly expiresAt?: number
  /** The Claude Code that answers, which is also what the models and their windows were asked of. */
  readonly program?: ClaudeProgram
}

/** Where an assistant's sign-in on this computer stands, as the sign-in sheet draws it. */
export interface SignInView {
  readonly provider: SessionProvider
  readonly state: 'starting' | 'waiting' | 'checking' | 'signedIn' | 'failed' | 'cancelled'
  /** The page that signs the person in. */
  readonly link?: string
  /** A code to type on that page; nothing comes back. */
  readonly show?: string
  /** The page gives a code to paste back. */
  readonly asksCode: boolean
  /** The tool's own words when it failed. */
  readonly reason?: string
}

/**
 * Which Claude Code GeckIt starts, as it says for itself.
 *
 * Another version has other models: one older than a model the plan has names
 * that model and cannot run it.
 */
export interface ClaudeProgram {
  /** `2.1.283`, from `claude --version`. */
  readonly version: string
  /** How it was put on this machine, read from where it is: "Homebrew", "npm", "the native installer". */
  readonly from?: string
  /** Where the program is, with its links followed. */
  readonly path?: string
}

/** One model the tool says it has, in the tool's own words. */
export interface ClaudeModel {
  readonly pricing?: ModelPricing
  readonly reasoning?: readonly { readonly value: ReasoningEffort; readonly says: string }[]
  readonly defaultReasoning?: ReasoningEffort
  readonly isDefault?: boolean
  /** What the tool is handed to choose it: `sonnet`. */
  readonly value: string
  /** "Sonnet" */
  readonly name: string
  /** The tool's own sentence about it, where it has one. */
  readonly says?: string
  /** The id it stands for, where the tool says: `claude-sonnet-5`. */
  readonly id?: string
  /** Numeric release from the model's reported ID, where identifiable: `4.5`. */
  readonly version?: string
  readonly contextWindow?: number
  readonly maxOutputTokens?: number
  readonly supportsAdaptiveThinking?: boolean
  readonly supportsFastMode?: boolean
  readonly supportsAutoMode?: boolean
  /** Named by the tool and not runnable by it. What it says is its reason: `Update to 2.1.280+ to use Opus 5.5`. */
  readonly disabled?: true
}

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1)

/**
 * A model the way a person says it: "Opus 5" for `claude-opus-5`, "Haiku 4.5"
 * for `claude-haiku-4-5-20251001`.
 *
 * Worked out from the id rather than looked up, because a table of models is
 * out of date the week a vendor ships one. An id this cannot read is shown as
 * it is, which is still the truth.
 */
export function modelName(id: string): string {
  const bare = id
    .trim()
    .replace(/\[[^\]]*\]$/, '')
    .replace(/-\d{8}$/, '')
  if (bare.startsWith('claude-')) {
    const parts = bare.slice('claude-'.length).split('-')
    const words = parts.filter((part) => !/^\d+$/.test(part)).map(capital)
    const version = parts.filter((part) => /^\d+$/.test(part)).join('.')
    return [...words, version].filter((part) => part !== '').join(' ')
  }
  if (/^gpt-/i.test(bare)) {
    const [, version = '', ...rest] = bare.split('-')
    return [`GPT-${version}`, ...rest.map(capital)].join(' ')
  }
  return bare
}

/** Whose plan a question is about to be spent from, for the line over the composer. */
export function planLine(account: ClaudeAccount | undefined, provider: SessionProvider = account?.provider ?? 'claude'): string {
  if (provider !== 'claude' && provider !== 'codex') {
    const info = llmProviderInfo(provider)
    if (account === undefined || !account.here) return `${info.name} is not on this computer`
    if (account.signedIn === false) return info.loginCommand === '' ? 'Nobody is signed in' : `Nobody is signed in. Run ${info.loginCommand} in a terminal.`
    if (account.key === true && info.planName !== '') return 'Signed in with an API key, not a plan'
    return info.planName === '' ? 'On this computer' : account.plan === undefined ? `Your ${info.planName} plan` : `Your ${info.planName} ${account.plan} plan`
  }
  if (provider === 'codex') {
    if (account === undefined || !account.here) return 'codex is not on this computer'
    if (account.signedIn === false) return 'Nobody is signed in. Run codex login in a terminal.'
    if (account.key === true) return 'Signed in with an API key, not a plan'
    return account.plan === undefined ? 'Your ChatGPT plan' : `Your ChatGPT ${account.plan} plan`
  }
  if (account === undefined || !account.here) return 'claude is not on this computer'
  if (account.signedIn === undefined) return 'On this computer'
  if (!account.signedIn) return 'Nobody is signed in. Run claude auth login in a terminal.'
  if (account.key === true) return 'Signed in with an API key, not a plan'
  return account.plan === undefined ? 'Your Claude plan' : `Your Claude ${account.plan} plan`
}

/** Which Claude Code answers, for the foot of the model menu and the line along the bottom: "Claude Code 2.1.283 from Homebrew". */
export function programLine(account: ClaudeAccount | undefined, provider: SessionProvider = account?.provider ?? 'claude'): string | undefined {
  const program = account?.program
  if (program === undefined) return undefined
  return `${llmProviderInfo(provider).name} ${program.version}${program.from === undefined ? '' : ` from ${program.from}`}`
}

/** What continues a session in a terminal opened in its folder. */
export const resumeCommand = (id: string): string | undefined => {
  const provider = providerOf(id)
  if (provider === 'codex') return `codex resume ${id.slice(6)}`
  if (provider === 'claude') return `claude --resume ${id}`
  const template = llmProviderInfo(provider).resumeCommand
  if (template === undefined) return undefined
  const session = id.slice(provider.length + 1).replaceAll("'", "'\\''")
  return template.replaceAll('{id}', `'${session}'`)
}

/* ------------------------------------------------------------------ */
/* Correct                                                             */
/* ------------------------------------------------------------------ */

export type CorrectAction = 'grammar' | 'improve' | 'translate' | 'explain' | 'custom'

export interface CorrectRequest {
  readonly provider?: SessionProvider
  readonly action: CorrectAction
  readonly text: string
  readonly custom?: string
  /** A Claude alias or id; empty is Default, which is Haiku. */
  readonly model: string
}

export interface Answered {
  readonly ok: boolean
  /** Silero found no speech in this clip, so Whisper did not run. */
  readonly noSpeech?: boolean
  readonly text?: string
  readonly error?: string
  /** What was said out loud, read as orders and waiting for a yes. */
  readonly plan?: readonly Planned[]
  /** The words themselves, so a mishearing is caught before anything is done. */
  readonly heard?: string
}

/** One thing that will be done, as the capsule shows it before it is agreed to. */
export interface Planned {
  readonly icon: string
  /** "Start in formula-business", "Mark Test workflows as review" */
  readonly head: string
  /** The words that will be sent, whole. */
  readonly text?: string
  /** What says it is finished: "a step runs on the VM". */
  readonly goal?: string
}

/* ------------------------------------------------------------------ */
/* Transcription                                                       */
/* ------------------------------------------------------------------ */

export interface Transcription {
  readonly id: string
  readonly text: string
  /** "Mic recording", or the name of the file that was dropped. */
  readonly source: string
  readonly at: number
  readonly seconds?: number
}

/** A microphone, as the window that could see one named it. */
export interface AudioDevice {
  readonly deviceId: string
  readonly label: string
}

export interface TranscribeRequest {
  /** base64 of a WAV at 16 kHz mono, which the window decoded the recording into */
  readonly audio: string
  /** whisper's two-letter code of the language spoken; found by listening when absent */
  readonly language?: string
}

/** The small model behind `geckit browser find`, and how far its download has come. */
export interface FindModelState {
  readonly state: 'absent' | 'downloading' | 'ready' | 'failed'
  /** bytes */
  readonly received: number
  readonly total: number
  readonly error?: string
}

/** Chrome through GeckIt as Settings shows it: whether the extension answers, and the find model. */
export interface BrowserBridgeState {
  readonly supported: boolean
  readonly connected: boolean
  /** Where the person loads the extension from. */
  readonly folder: string
  /** Whether this GeckIt carries llama-server, without which find matches words. */
  readonly modelServer: boolean
  readonly model: FindModelState
  readonly testing: TestBrowsersState
}

/** What the person does in the live view of a test browser, in page pixels of its sign-in tab. */
export type ViewInput =
  | { readonly type: 'click' | 'move'; readonly x: number; readonly y: number }
  | { readonly type: 'wheel'; readonly x: number; readonly y: number; readonly dy: number }
  | { readonly type: 'key'; readonly key: string }
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'go'; readonly url: string }
  | { readonly type: 'back' }

/** One picture of the sign-in tab, a JPEG in base64, with the page it shows. */
export interface ViewFrame { readonly jpeg: string; readonly width: number; readonly height: number; readonly url: string; readonly title: string; readonly caret?: { readonly x: number; readonly y: number; readonly height: number; readonly color?: string }; readonly pointer?: { readonly x: number; readonly y: number }; readonly fields?: readonly { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[]; readonly focusedField?: NonNullable<ViewFrame['fields']>[number] }

export interface BrowserCoordinates { readonly latitude: number; readonly longitude: number }
export interface BrowserLocationOverrides {
  readonly geolocation?: BrowserCoordinates
  readonly language?: string
  readonly region?: string
  readonly timezone?: string
}
/** A Camoufox profile's way out: a proxy's address with the Website secret that signs in to it, or `direct` to turn a default proxy off. */
export interface BrowserProxy { readonly server: string; readonly secret?: string }
/** own: what the profile or the defaults set; inherited: what a profile gets without its own. */
export interface BrowserProxySettings { readonly own?: BrowserProxy; readonly inherited?: BrowserProxy }
export interface BrowserLocationSettings {
  readonly overrides: BrowserLocationOverrides
  readonly defaults: BrowserLocationOverrides
}

/** Test browsers: Camoufox driven by GeckIt, each profile kept by name. */
export interface TestBrowsersState {
  readonly supported: boolean
  /** The Camoufox version a test browser starts, when there is one. */
  readonly version?: string
  readonly migrated?: boolean
  readonly locationDefaults?: BrowserLocationSettings
  readonly proxyDefaults?: BrowserProxySettings
  readonly download?: { readonly received: number; readonly total: number; readonly phase?: 'downloading' | 'installing'; readonly error?: string }
  /** note: which account a profile made for one account is signed in to; sites: the sites it holds a sign-in cookie for. */
  readonly profiles: readonly { readonly name: string; readonly open: boolean; readonly note?: string; readonly sites?: readonly string[]; readonly locationSettings?: BrowserLocationSettings; readonly proxySettings?: BrowserProxySettings }[]
}

/** The model dictation hears with on this computer, and how far its one download has come. */
export interface SpeechModel {
  readonly state: 'absent' | 'downloading' | 'ready' | 'failed'
  /** bytes */
  readonly received: number
  readonly total: number
  readonly error?: string
}

/** What the capsule was opened for: typing with the words, telling the application what to do, a new task from the gecko, showing the screen, or showing it for the New task form that is open. */
export type VoiceMode = 'paste' | 'orders' | 'task' | 'record' | 'fill'

/** The screen the capsule records, or why it cannot. */
export type ScreenSource = { readonly id: string } | { readonly denied: true } | { readonly error: string }

/** A key held with another, as the phone's key row holds them. */
export type ScreenModifier = 'command' | 'option' | 'control' | 'shift'

/**
 * What the phone does to the Mac it is shown, as a trackpad would: everything
 * happens where the Mac's pointer is. Distances are fractions of the shown
 * screen's width and height; `count` is which click of a double click this is,
 * as the Mac counts them; `key` is a name such as `return` or `left`, or one
 * character.
 */
export type ScreenControl =
  | { readonly kind: 'where' }
  | { readonly kind: 'move'; readonly dx: number; readonly dy: number }
  | { readonly kind: 'press'; readonly down: boolean }
  | { readonly kind: 'click'; readonly button: 'left' | 'right'; readonly count: number }
  | { readonly kind: 'scroll'; readonly dx: number; readonly dy: number }
  | { readonly kind: 'type'; readonly text: string }
  | { readonly kind: 'key'; readonly key: string; readonly modifiers: readonly ScreenModifier[] }

/** Where the pointer is on the shown screen afterwards, as fractions of it, or why the Mac would not do it. */
export type ScreenControlled = { readonly x: number; readonly y: number } | { readonly error: string }

/** A still from a screen recording, taken so many seconds in. */
export interface RecordedFrame {
  readonly at: number
  readonly image: SessionImage
}

/** A screen recording once it is stopped: the words, the frames that go with them, and where the video was kept. */
export interface Recording {
  readonly text: string
  readonly frames: readonly RecordedFrame[]
  readonly seconds: number
  readonly video?: string
}

/** One level of the Mac's folders, as the phone browses them for a project. */
export interface Folders {
  readonly path: string
  readonly up?: string
  readonly git: boolean
  readonly folders: readonly { readonly name: string; readonly path: string; readonly git: boolean }[]
  /** On a host, what `uname -s` says: `Darwin`, `Linux`. */
  readonly system?: string
  /** On a host, its home folder. */
  readonly home?: string
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export interface Bounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface ConversationWindow {
  readonly id: string
  readonly bounds?: Bounds
}

/** Which application opens a kind of file pressed in a conversation. */
export interface OpenRule {
  /** Extensions, as `ts tsx` or `.md, .txt`. `*` is anything no other rule names. */
  readonly kinds: string
  /** The application, as its path: `/Applications/Visual Studio Code.app`. */
  readonly app: string
}

/** A file's extension, lower case and without the dot. Nothing for `Makefile` or `.gitignore`. */
export function kindOf(file: string): string {
  const name = file.slice(file.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase()
}

/** The extensions a rule names, however they were written. */
const kindsOf = (rule: OpenRule): string[] =>
  rule.kinds
    .toLowerCase()
    .split(/[\s,]+/)
    .map((one) => one.replace(/^\*?\./, ''))
    .filter((one) => one !== '')

/** The rule a file is opened by: the first that names its extension, else one that says `*`. */
export function ruleFor(rules: readonly OpenRule[], file: string): OpenRule | undefined {
  const kind = kindOf(file)
  const usable = rules.filter((rule) => rule.app !== '')
  return (
    (kind === '' ? undefined : usable.find((rule) => kindsOf(rule).includes(kind))) ??
    usable.find((rule) => kindsOf(rule).includes('*'))
  )
}

/** The rules with one extension given to one application, and taken out of whichever rule had it before. */
export function withRule(rules: readonly OpenRule[], kind: string, app: string): OpenRule[] {
  const kept = rules.flatMap((rule) => {
    const named = kindsOf(rule)
    if (!named.includes(kind)) return [rule]
    const rest = named.filter((one) => one !== kind)
    return rest.length === 0 ? [] : [{ ...rule, kinds: rest.join(' ') }]
  })
  return [...kept, { kinds: kind, app }]
}

/** An application by the name it shows in the Dock. */
export const appName = (app: string): string => app.slice(app.lastIndexOf('/') + 1).replace(/\.app$/, '')

/** Light, dark, or whatever the machine is set to. */
export type Theme = 'system' | 'light' | 'dark'

/** How the conversations in the sidebar are gathered: by when, or by which project. */
export type ChatGrouping = 'time' | 'project'

/** How the conversations are shown: the list, or a board of cards in columns by how each stands. */
export type ChatView = 'list' | 'board'
export type ScheduledView = 'week' | 'month' | 'list'

/** When a notice about a conversation does something more than show: never, for a question or a request alone, or for every one. */
export type NoticeWhen = 'never' | 'asks' | 'all'

/** Whether a notice, asking or not, is one this choice wants. */
export function noticeWanted(when: NoticeWhen, asks: boolean): boolean {
  return when === 'all' || (when === 'asks' && asks)
}

/** Where a conversation opened from the board stands: over it as a popup, or below it, with the board kept as a strip across the top. */
export type ConversationPlace = 'over' | 'below'

/**
 * One of the board's columns: the status its cards carry, and how they are ordered. Kept as data so the
 * columns can one day be the person's own. `lineup` is the column whose order decides who takes a free slot,
 * drawn with what needs the person on top; `manual` keeps only the order the cards were dragged into.
 */
export interface BoardColumn {
  readonly id: string
  readonly title: string
  readonly status: SessionStatus | undefined
  readonly order: 'lineup' | 'manual'
  /** Its cards stand under the day each came into it, the newest day first, in the order by hand within a day. */
  readonly byDay?: true
  /** What the phone says when the column is empty. */
  readonly empty: string
}

/** In progress holds what carries no status, blocked included. */
const PROGRESS: BoardColumn = { id: 'progress', title: 'In progress', status: undefined, order: 'lineup', empty: 'Nothing in progress.' }

/** The board's columns in their order. */
export const BOARD_COLUMNS: readonly BoardColumn[] = [
  { id: 'todo', title: 'To do', status: 'todo', order: 'manual', empty: 'Nothing planned.' },
  PROGRESS,
  { id: 'done', title: 'Done', status: 'done', order: 'manual', byDay: true, empty: 'Nothing done yet.' },
  { id: 'archived', title: 'Archived', status: 'archived', order: 'manual', byDay: true, empty: 'Nothing archived.' },
]

/** The column a card stands in. A status no column carries, blocked or one an earlier build kept, is In progress. */
export function columnOf(status: SessionStatus | undefined): BoardColumn {
  return BOARD_COLUMNS.find((one) => one.status !== undefined && one.status === status) ?? PROGRESS
}

/** Whether a conversation stands in the column whose order decides who takes a free slot. */
export function inProgress(status: SessionStatus | undefined): boolean {
  return columnOf(status).order === 'lineup'
}

/** Whether a column stands on the board under this choice. Nothing chosen, or only ids no column answers to, shows every column rather than none. */
export function columnShown(choice: readonly string[], column: string): boolean {
  return choice.includes(column) || !BOARD_COLUMNS.some((one) => choice.includes(one.id))
}

/** The columns ticked after one more choice: All columns is every one, and a column is ticked on or off. None ticked, or every one, is every column. */
export function toggledColumns(shown: readonly string[], value: string): readonly string[] {
  if (value === 'all') return []
  const ticked = BOARD_COLUMNS.filter((one) => columnShown(shown, one.id)).map((one) => one.id)
  const next = ticked.includes(value) ? ticked.filter((id) => id !== value) : BOARD_COLUMNS.map((one) => one.id).filter((id) => id === value || ticked.includes(id))
  return next.length === BOARD_COLUMNS.length ? [] : next
}

/** Which builds this copy is offered: every build lands on Development first, and the ones promoted reach Stable. */
export type UpdateChannel = 'stable' | 'dev'

export const UPDATE_CHANNELS: readonly { readonly value: UpdateChannel; readonly label: string; readonly says: string }[] = [
  { value: 'stable', label: 'Stable', says: 'the builds that were promoted' },
  { value: 'dev', label: 'Development', says: 'every build, as soon as it is made' },
]

export const channelLabel = (channel: UpdateChannel): string =>
  UPDATE_CHANNELS.find((one) => one.value === channel)?.label ?? 'Stable'

/** Where an update stands, as Settings and the corner card say it. */
export interface UpdateView {
  readonly state: 'off' | 'fresh' | 'checking' | 'current' | 'behind' | 'empty' | 'downloading' | 'ready' | 'waiting' | 'failed'
  /** This build's own number. */
  readonly version: string
  /** The one the release offers. */
  readonly offered: string
  readonly channel: UpdateChannel
  readonly percent: number
  readonly message: string
  /** The conversations a restart is waiting for, by name. */
  readonly waitingFor: readonly string[]
}

/** The line Settings shows under the version, for each state. */
/** The error card's three answers; closing it is Later, never Send. */
export type ErrorAnswer = 'send' | 'later' | 'never'

export function updateText(update: UpdateView): string {
  switch (update.state) {
    case 'off':
    case 'failed':
      return update.message
    case 'fresh':
      return ''
    case 'checking':
      return 'Checking for updates...'
    case 'current':
      return 'This is the newest version.'
    case 'downloading':
      return `Downloading GeckIt ${update.offered}, ${String(update.percent)}%`
    case 'ready':
      return `GeckIt ${update.offered} is ready. Restart to install.`
    case 'waiting':
      return update.waitingFor.length === 1
        ? `Restarts when ${update.waitingFor[0] ?? ''} finishes.`
        : `Restarts when ${String(update.waitingFor.length)} conversations finish.`
    case 'behind':
      return `${channelLabel(update.channel)} is on ${update.offered}, older than this version.`
    case 'empty':
      return `There is no ${channelLabel(update.channel).toLowerCase()} build yet.`
  }
}

/** Devices as Settings shows them: those connected, the connection code while one is being added, as text and as a QR code, and how many phones are joined over the old link. */
export interface PhoneView {
  readonly qr?: string
  readonly code?: string
  readonly count: number
  /** Absent where they cannot be listed, as in a workspace on an older server. */
  readonly devices?: readonly { readonly id: string; readonly name: string; readonly created: number; readonly seen?: number; readonly live: boolean; readonly person?: Person; readonly address?: string }[]
  /** Set in a workspace on another computer, which lists that computer's devices and may not remove them. */
  readonly listOnly?: true
  /** Why phones cannot find this Mac, when they cannot. */
  readonly trouble?: string
}

/** Another task named on a card: by its number and title, or deleted while this one waited for it. */
export interface TaskRef {
  readonly id: ChatSession['id']
  readonly number?: number
  readonly title: string
  readonly deleted?: true
}

/** How a task's number is said. */
export const taskNumber = (number: number): string => `T-${String(number)}`

/** The number a person typed: `T-142`, `t142` or `142`. */
export function numberAsked(text: string): number | undefined {
  const found = /^\s*(?:t-?)?(\d+)\s*$/i.exec(text)
  return found === null ? undefined : Number(found[1])
}

/** A tag the person marks tasks with: shared by every folder on this computer; the colour is a place in the project palette. */
export interface TaskTag {
  readonly id: string
  readonly name: string
  readonly color: number
  /** When it was last put on a task, which orders the picker. */
  readonly used: number
}

/** What `chat:tag` does to some tasks: tags put on, tags taken off, and names to put on, made first where they do not exist. */
export interface TagChange {
  readonly add?: readonly TaskTag['id'][]
  readonly remove?: readonly TaskTag['id'][]
  readonly create?: readonly string[]
}

export interface Settings {
  readonly employeeFilter: string
  /** Who a task can be assigned to, the latest to connect first; written by the service alone. */
  readonly people: readonly KnownPerson[]
  readonly taskTags: readonly TaskTag[]
  /** Empty is every task, ['none'] the untagged ones, otherwise tasks with any of these tags. */
  readonly tagFilter: readonly string[]
  readonly theme: Theme
  readonly vpnIpCheck: boolean
  readonly vpnAllowedIps: readonly string[]
  readonly nativeLanguage: string
  readonly secondLanguage: string
  readonly microphoneDeviceId: string
  /** Kept so the dictation popup can name the microphones before it opens one. */
  readonly audioDevices: readonly AudioDevice[]
  /** A Claude alias. Empty is Default. */
  readonly correctPlanModel: string
  readonly correctProvider: SessionProvider
  readonly correctCodexModel: string
  /** Project folders the chat window offers, newest first. */
  readonly projects: readonly string[]
  readonly projectAssistants: readonly ProjectAssistant[]
  readonly newTaskRoot: string
  /** Named sets of projects, TwinsAI or Formula, each one what the whole application shows while it is in use. */
  readonly profiles: readonly ProjectProfile[]
  /** The profile in use, by id. Empty is All projects. */
  readonly profile: string
  /** Each project folder's colour, as its place in the palette: given when it joins the list, changed only by hand. */
  readonly projectColors: Readonly<Record<string, number>>
  /** GeckIt's own names for the Chromes Claude in Chrome calls Browser 1, Browser 2, by device id. */
  readonly browserNames: Readonly<Record<string, string>>
  /** The model the next new builtin Claude session is handed. Empty is Default. */
  readonly chatModel: string
  readonly providerModels: readonly Required<Pick<SessionMessage, 'provider' | 'model'>>[]
  readonly chatTransport: ClaudeTransport
  readonly chatProvider: SessionProvider
  readonly chatProviders: readonly SessionProvider[]
  readonly providerPlugins: readonly LlmProviderInfo[]
  readonly providerAutoUpdate: boolean
  readonly providerUpdatesReady: readonly string[]
  readonly providerRemovalPending: boolean
  readonly channels: readonly ChannelSetting[]
  readonly channelAutoUpdate: boolean
  readonly codexModel: string
  readonly codexReasoning: ReasoningEffort | ''
  readonly providerReasoning: readonly (Required<Pick<SessionMessage, 'provider' | 'reasoning'>>)[]
  readonly chatMode: SessionMode
  readonly chatGrouping: ChatGrouping
  /** The conversations as a list, or as a board of cards by what stands where. */
  readonly chatView: ChatView
  /** Scheduled shows its runs by week, by month or as a list. */
  readonly scheduledView: ScheduledView
  /** The place the Chat window shows: tasks, manager, questions, a Workspace place, settings, or `host:<id>`. */
  readonly chatPlace: string
  /** The Chat window's sidebar shows its names, or only its icons by the person's choice. */
  readonly navNames: boolean
  /** A conversation opened from the board comes up over it, or below it with the board shrunk to a strip above. */
  readonly conversationPlace: ConversationPlace
  /** How tall the strip of board above a conversation was dragged, in pixels. */
  readonly boardHeight: number
  /** The board's columns shown, by id. Empty is every one. */
  readonly boardColumns: readonly string[]
  /** The board shows tasks started by another conversation; false shows only top-level ones. */
  readonly boardChildren: boolean
  /** The chat window lists every project's conversations, and opens that way again. False is the newest project's. */
  readonly chatAll: boolean
  /** The projects whose conversations are listed. Empty is every one of them. */
  readonly chatProjects: readonly string[]
  /** Conversations kept at the top of the list, in the order they were put in; Cmd+1 opens the first. */
  readonly favorites: readonly string[]
  readonly openWith: readonly OpenRule[]
  readonly transcriptions: readonly Transcription[]
  readonly chatBounds?: Bounds
  /** Conversations open in windows of their own on this computer, and where each was left; kept while Chat shows another computer and across restarts. */
  readonly conversationWindows?: readonly ConversationWindow[]
  readonly panelBounds?: Bounds
  /** Where the floating gecko was dragged to. */
  readonly geckoBounds?: Bounds
  /** How wide the Chat window's sidebar was dragged, in pixels. */
  readonly sidebarWidth: number
  /** This installation, for counting how often each thing is used. Nothing else is sent. */
  readonly client: string
  /** False sends nothing to Google Analytics. Off until the question on start is answered. */
  readonly analytics: boolean
  /** The question about counting was answered, either way. */
  readonly analyticsAsked: boolean
  /** The portrait Manager wears in Team; empty shows its initial. */
  readonly managerAvatar: string
  /** Errors go to Sentry, redacted. Off until the error card is answered Send, or it is turned on in Settings. */
  readonly sendErrors: boolean
  /** The gecko floating on the desktop and in the tray, showing what the conversations are doing. Off, the tray has its plain icon. */
  readonly showGecko: boolean
  /** False stops the checks on launch and every hour; Check for Updates in Settings still works. */
  readonly autoUpdate: boolean
  readonly updateChannel: UpdateChannel
  /** False takes GECKIT.md and the line that reads it out of the tool's own folder again. */
  readonly guideClaude: boolean
  /** False takes Codex's GECKIT.md and its instruction from the global AGENTS.md away. */
  readonly guideCodex: boolean
  readonly guidePlugins: Readonly<Record<string, boolean>>
  /** Chrome through GeckIt: the extension's native host, the find model and the Chrome part of the guides. */
  readonly chromeBridge: boolean
  /** Set once Chrome through GeckIt became on by default, so settings saved before then are turned on once and kept as chosen after. */
  readonly chromeBridgeDefault?: 1
  /** Shortcuts in any application turned off here, as a copy run beside another GeckIt wants. */
  readonly anywhereOff: readonly Anywhere[]
  /** When the Chat window flashes in the taskbar for a notice, on Windows; the Mac bounces the Dock itself. */
  readonly flashFor: NoticeWhen
  /** When a notice sounds the system's alert, wherever the window is. */
  readonly soundFor: NoticeWhen
  /** How many conversations may work at once before a new one waits in the queue. Nought is no limit. */
  readonly workingAtOnce: number
  readonly goalWorkMinutes: number
  readonly autoCompactIdle: boolean
  /** The conversations in In progress, top first. One coming into the column is put on top, and after that only dragging or Move to top and Move to bottom move it. */
  readonly progressOrder: readonly string[]
  /** The order cards were dragged into in each column ordered by hand, by column id, top first. One not in it stands on top, newest first. */
  readonly columnOrders: Readonly<Record<string, readonly string[]>>
  /** The first-start sheet was finished or skipped. False shows it again. */
  readonly welcomed: boolean
  /** No longer read: devices connect whenever one is paired. Kept so older settings files and exports still parse. */
  readonly phone: boolean
  /** What the QR code carries; made on the first start, and again by New code. */
  readonly phoneKey: string
  /** Written by the main process only, over `shortcuts:*`, so a window's older copy never undoes a run. */
  readonly shortcuts: readonly Shortcut[]
  /** Saved checklists a new task can start from, shared or tied to a folder. */
  readonly checklists: readonly Checklist[]
  readonly calendarTimeZone?: string
  readonly calendarRecurrenceVersion?: 1
  readonly cronStartWindowVersion?: 1
  /** The service keeps Scheduled prompts, Postpone and Vary start time. */
  readonly promptKindsVersion?: 1
  readonly managerShortcutsVersion?: 1
  readonly shortcutDestinationsVersion?: 1
  /** Current manual shortcut and repeating job versions from this host. Older definitions stay on the host. */
  readonly shortcutVersions?: { readonly [id: string]: number }
  /** What is written often, offered after ; in the message field. */
  readonly phrases: readonly string[]
  /** Other computers conversations run on, reached over SSH. Never a password: those are in the system's credential store. */
  readonly hosts: readonly HostConfig[]
}

/** A saved prompt sent to Manager or started as a new conversation, by hand or on a timetable. */
export interface Shortcut extends Pick<SessionMessage, 'provider' | 'reasoning'> {
  readonly destination?: ShortcutDestination
  readonly target?: 'manager'
  readonly id: string
  readonly name: string
  readonly root: string
  readonly prompt: string
  /** What being finished means, from before shortcuts kept a checklist; read as a one-item checklist and replaced by one when saved. */
  readonly goal?: string
  /** The results each run works through one goal at a time, a copy kept with the shortcut. Nothing is no goal. */
  readonly checklist?: TaskChecklist
  readonly mode: SessionMode
  /** The model the conversation is handed. Nothing is Default. */
  readonly model?: string
  /** The employee who owns it: each run starts a conversation assigned to them, and their archive pauses the timetable. */
  readonly employeeId?: Employee['id']
  /** When it also runs by itself, as cron writes it: minute, hour, day of the month, month, day of the week. Nothing is by hand only. */
  readonly cron?: string
  readonly recurrence?: CalendarRecurrence
  /** The one moment a Scheduled prompt runs at; a prompt with it has no timetable. */
  readonly at?: number
  /** The set time before the first postpone, shown as "Postponed from". */
  readonly postponedFrom?: number
  /** A timed run starts at a moment drawn around its set time, never shown. */
  readonly vary?: boolean
  /** What became of a Scheduled prompt's one run; written by the service only. */
  readonly outcome?: ShortcutOutcome
  /** False pauses the timetable and keeps it. */
  readonly on: boolean
  /** The next timed run is the first time the timetable names after this: when it was made, last ran on time, or had its time changed. */
  readonly since: number
  readonly lastRun?: number
  /** The conversation the last run started. */
  readonly lastSession?: string
  /** The conversations its runs started, newest first, at most 50: what Runs lists. */
  readonly runSessions?: readonly { readonly session: string; readonly at: number }[]
}

export type ShortcutOutcome =
  | { readonly state: 'ran'; readonly started: number; readonly session?: string; readonly lateMinutes?: number }
  | { readonly state: 'didnt-start'; readonly reason: string }
  | { readonly state: 'missed' }

/** What a window sends to make or change a shortcut; the main process keeps when it ran. `startWindowMinutes` is what an older client sends for a varied start. */
export type ShortcutDraft = Omit<Shortcut, 'id' | 'since' | 'lastRun' | 'lastSession' | 'outcome' | 'postponedFrom'> & { readonly id?: string; readonly startWindowMinutes?: number }

export interface CalendarRecurrence {
  readonly start: string
  readonly time: string
  readonly interval: number
  readonly unit: 'day' | 'week' | 'month' | 'year'
  readonly weekdays: readonly number[]
  readonly monthly: 'day' | 'ordinal' | 'last'
  readonly end: { readonly kind: 'never' } | { readonly kind: 'on'; readonly date: string } | { readonly kind: 'after'; readonly count: number }
}

/** The project a conversation is listed under. */
export const homeOf = (session: Pick<ChatSession, 'root' | 'project'>): string => session.project ?? session.root

/** Why a conversation the tool kept is not on the board. */
export type HiddenReason = 'hidden' | 'driven' | 'terminal'

/** A conversation the tool kept that the board does not list. */
export interface HiddenChat {
  readonly id: string
  readonly title: string
  readonly stands: string
  readonly at: number
  readonly reason: HiddenReason
}

/** The hidden conversations of one folder, and the project it is in, if any. */
export interface HiddenFolder {
  readonly path: string
  readonly project?: string
  readonly chats: readonly HiddenChat[]
}

/** A name for some of the projects, chosen in Settings so that nothing else is listed anywhere while it is in use. */
export interface ProjectProfile {
  readonly id: string
  readonly name: string
  readonly projects: readonly string[]
}

/** The profile in use, and nothing for All projects. */
export const profileOf = ({ profiles, profile }: Pick<Settings, 'profiles' | 'profile'>): ProjectProfile | undefined =>
  profile === '' ? undefined : profiles.find((one) => one.id === profile)

/** The projects anything offers or lists: every one, or the profile's in use. */
export function shownProjects(settings: Pick<Settings, 'projects' | 'profiles' | 'profile'>): readonly string[] {
  const profile = profileOf(settings)
  return profile === undefined ? settings.projects : settings.projects.filter((one) => profile.projects.includes(one))
}

export const DEFAULT_SETTINGS: Settings = {
  employeeFilter: '',
  people: [],
  taskTags: [],
  tagFilter: [],
  theme: 'system',
  vpnIpCheck: false,
  vpnAllowedIps: [],
  nativeLanguage: 'English',
  secondLanguage: 'Russian',
  microphoneDeviceId: '',
  audioDevices: [],
  correctPlanModel: '',
  correctProvider: 'claude',
  correctCodexModel: '',
  projects: [],
  projectAssistants: [],
  newTaskRoot: '',
  profiles: [],
  profile: '',
  projectColors: {},
  browserNames: {},
  chatModel: '',
  providerModels: [],
  chatTransport: 'stream',
  chatProvider: 'claude',
  chatProviders: ['claude', 'codex'],
  providerPlugins: [],
  providerAutoUpdate: true,
  providerUpdatesReady: [],
  providerRemovalPending: false,
  channels: [],
  channelAutoUpdate: true,
  codexModel: '',
  codexReasoning: '',
  providerReasoning: [],
  chatMode: 'auto',
  chatGrouping: 'time',
  chatView: 'board',
  scheduledView: 'week',
  chatPlace: 'tasks',
  navNames: true,
  conversationPlace: 'over',
  boardHeight: 240,
  boardColumns: [],
  boardChildren: true,
  chatAll: false,
  chatProjects: [],
  favorites: [],
  openWith: [],
  transcriptions: [],
  client: '',
  analytics: false,
  analyticsAsked: false,
  managerAvatar: '',
  sendErrors: false,
  showGecko: true,
  autoUpdate: true,
  updateChannel: 'stable',
  guideClaude: true,
  guideCodex: true,
  guidePlugins: {},
  chromeBridge: true,
  chromeBridgeDefault: 1,
  anywhereOff: [],
  flashFor: 'asks',
  soundFor: 'never',
  goalWorkMinutes: 30,
  autoCompactIdle: false,
  workingAtOnce: 6,
  progressOrder: [],
  columnOrders: {},
  // True until the main process says otherwise, so a window never flashes the sheet before its settings arrive.
  welcomed: true,
  phone: false,
  phoneKey: '',
  sidebarWidth: 264,
  shortcuts: [],
  checklists: [],
  phrases: [],
  hosts: [],
}
