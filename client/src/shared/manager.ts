import type { ManagerIntakeConfig, ManagerIntakeView, VoiceMemosConnection } from './manager-intake'
import type { ChatSession, ManagerLabels, SessionItem, SessionItems, SessionMessage, SessionProvider, Settings } from './api'

export const MANAGER_CHAT_GUIDANCE = 'Open Manager chat to send a request.'
export const MANAGER_CHAT_UPDATE = 'Manager chat needs a service update. Finish active work, then restart GeckIt.'

export const MANAGER_FILE_COUNT = 8
// Base64, text and the RPC envelope must fit the remote channel's 8M character limit.
export const MANAGER_REMOTE_BYTES = 5 * 1024 * 1024
export type ManagerFile = { readonly name: string; readonly media: string; readonly data: string }

export type ManagerSendRequest = Pick<Extract<SessionItem, { kind: 'mine' }>, 'id' | 'text'> & Pick<SessionMessage, 'session'> & {
  readonly files?: ManagerFile[]
  /** Starts a new conversation with this message, on the model chosen for it or the one Manager settings name. */
  readonly create?: Partial<Pick<ManagerThread, 'model'>>
}
export type ManagerRequestReceipt = Pick<ManagerSendRequest, 'id'> & Required<Pick<SessionMessage, 'session'>> & {
  readonly state: 'queued' | 'sending' | 'sent'
  /** The thread created by this first message, so an unsent draft can follow it. */
  readonly thread?: string
}
export type ManagerQueuedRequest = ManagerRequestReceipt & Pick<Extract<SessionItem, { kind: 'mine' }>, 'text' | 'at'> & {
  readonly source: 'desktop' | 'phone' | 'channel' | 'operator'
}
export type ManagerAnswerRequest = Pick<ManagerRequestReceipt, 'session' | 'id'> & { readonly choice: string }
export type ManagerAnswerResult = ManagerView & { readonly answer: ManagerDecisionOutcome }

export type ManagerConfig = Required<Pick<SessionMessage, 'provider'>> & Pick<Settings, 'chatModel'> & {
  readonly enabled: boolean
  readonly instructions: string
  readonly delegation: 'automatic' | 'approve'
  readonly intake?: ManagerIntakeConfig
  /** Context size in tokens at which GeckIt compacts a Manager conversation; 0 is off. Absent is the default. */
  readonly compactAt?: number
}

export type ManagerInstructionsResult = Pick<ManagerConfig, 'instructions'> & { readonly guideError?: string }

export type ManagerActivity = Pick<SessionItem, 'id'> & {
  readonly at: number
  readonly command: readonly string[]
  readonly state: 'running' | 'done' | 'failed' | 'uncertain'
  readonly result?: string
}

export interface ManagerProvider {
  readonly provider: SessionProvider
  readonly available: boolean
  readonly reason?: string
  /** GeckIt can compact a Manager conversation on this assistant. */
  readonly compacts?: boolean
}

/** The language Manager answers a person in, from what they last wrote: docs/ux/manager-voice.md. */
export type ManagerSpeech = 'en' | 'ru'

export const MANAGER_MAIN_THREAD = 'main'
export const MANAGER_LABELS = 8
export const MANAGER_LABEL_KEY = 40
export const MANAGER_LABEL_VALUE = 300

/** One of Manager's conversations with the outside world: GeckIt itself, a Telegram chat, a Slack thread. */
export interface ManagerThread {
  readonly historyPending?: ManagerHistoryRequest
  readonly hold?: ManagerHold
  readonly historyRevision?: string | undefined
  readonly id: string
  /** The channel's name, such as "Telegram" or "Slack"; none for GeckIt. */
  readonly place?: string
  readonly title: string
  /** The title is the person's own name for it, not the one it came with. */
  readonly named?: true
  /** The assistant and model this conversation was given when it was made. An empty model is the assistant's default. */
  readonly provider: SessionProvider
  readonly model: string
  readonly labels: ManagerLabels
  /** Who wrote last, as the channel names them. */
  readonly from?: string
  readonly link?: string
  readonly session?: ChatSession['id']
  readonly conversation?: ChatSession
  readonly state: 'idle' | 'working' | 'asks' | 'failed'
  /** What Manager itself does in this thread: the host has a message the model has not started on, or the model (or the host carrying out its commands) is at work. */
  readonly manager?: 'received' | 'working'
  /** When Manager began on what it is working on, in ms. */
  readonly since?: number
  /** The sentence Manager last wrote in a status block about what it is checking or doing next, while it works. */
  readonly note?: string
  /** Display labels only. Skill files and provider paths stay on the host. */
  readonly skills?: readonly string[]
  /** The language of the last message a person wrote in this thread. */
  readonly language?: ManagerSpeech
  readonly error?: string
  /** The thread's channel is off or may no longer talk to Manager. */
  readonly closed?: string
  readonly at: number
  readonly owns: readonly ChatSession['id'][]
}

export interface ManagerThreadOpen {
  readonly channel: string
  readonly place: string
  readonly key: string
  readonly title?: string
  readonly labels?: ManagerLabels
  readonly from?: string
  readonly link?: string
  /** Many people write here: answers are kept and delivered once, and the queue is limited. */
  readonly shared?: boolean
}

export function managerLabels(labels: unknown): { readonly labels: ManagerLabels; readonly cut: boolean } {
  if (labels === null || typeof labels !== 'object' || Array.isArray(labels)) return { labels: {}, cut: labels !== undefined }
  const entries = Object.entries(labels as { readonly [key: string]: unknown }).flatMap(([key, value]): [string, string][] => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? [[key.trim().slice(0, MANAGER_LABEL_KEY), String(value).trim().slice(0, MANAGER_LABEL_VALUE)]] : []).filter(([key, value]) => key !== '' && value !== '')
  const kept = entries.slice(0, MANAGER_LABELS)
  const cut = kept.length !== Object.keys(labels).length || Object.entries(labels as { readonly [key: string]: unknown }).some(([key, value]) => key.trim().length > MANAGER_LABEL_KEY || typeof value === 'string' && value.trim().length > MANAGER_LABEL_VALUE)
  return { labels: Object.fromEntries(kept), cut }
}

export function managerThreadSaid(thread: Pick<ManagerThread, 'place' | 'from' | 'title'>): string {
  if (thread.place === undefined) return 'GeckIt'
  // A scheduled run's thread has its shortcut's name as both.
  return [...new Set([thread.place, thread.from ?? thread.title])].join(' · ')
}

export interface ManagerView extends Pick<ManagerThread, 'historyPending' | 'historyRevision'> {
  readonly appChat?: boolean
  readonly appFiles?: boolean
  readonly intake?: ManagerIntakeView
  readonly config: ManagerConfig
  readonly state: 'off' | 'idle' | 'working' | 'paused' | 'blocked'
  readonly session?: ChatSession
  readonly workers: readonly ChatSession[]
  readonly activity: readonly ManagerActivity[]
  readonly providers: readonly ManagerProvider[]
  readonly decisions: readonly ManagerDecision[]
  readonly queued: number
  readonly requests?: readonly ManagerQueuedRequest[]
  readonly threads?: readonly ManagerThread[]
  readonly error?: string
  /** Why GeckIt's own thread is holding its queue: compacting its conversation, or waiting for a message after a usage limit reset. */
  readonly hold?: ManagerHold
}

export type ManagerHold = 'compacting' | 'limit-reset'

export type ManagerHistoryRequest = Pick<ManagerThread, 'id' | 'session' | 'historyRevision'> & { readonly action: 'clear' | 'delete' }
export type ManagerHistoryBoundary = Pick<ManagerThread, 'id' | 'at'> & Pick<ManagerHistoryRequest, 'action'> & { readonly revision: string }
export type ManagerHistoryChange = ManagerHistoryRequest & ManagerHistoryBoundary & { readonly sessions: readonly ChatSession['id'][] }

export interface ManagerPiece extends SessionItems { readonly left: number }

export interface ManagerApi {
  history(request: ManagerHistoryRequest): Promise<ManagerView>
  voiceMemos(action?: 'privacy'): Promise<VoiceMemosConnection>
  view(): Promise<ManagerView>
  inspect(id: ChatSession['id']): Promise<SessionItems>
  /** The end of the Manager session and how much is before it; absent where only the whole of it can be read. */
  turns?(id: ChatSession['id']): Promise<ManagerPiece>
  before?(id: ChatSession['id'], before: SessionItem['id']): Promise<ManagerPiece>
  send(request: ManagerSendRequest): Promise<ManagerRequestReceipt>
  receipt(id: ManagerSendRequest['id']): Promise<ManagerRequestReceipt | undefined>
  answer(request: ManagerAnswerRequest): Promise<ManagerAnswerResult>
  answerCard(session: ChatSession['id'], card: SessionItem['id'], answer: string): Promise<boolean>
  unfollow(thread: ManagerThread['id'], worker: ChatSession['id']): Promise<ManagerView>
  onItems(said: (items: SessionItems) => void): () => void
  configure(change: Partial<ManagerConfig>): Promise<ManagerView>
  pause(): Promise<ManagerView>
  stop(session: ChatSession['id']): Promise<ManagerView>
  setModel(thread: ManagerThread['id'], model: ManagerThread['model']): Promise<ManagerView>
  /** Names a thread; an empty name gives it back the one it came with. */
  rename(thread: ManagerThread['id'], name: string): Promise<ManagerView>
  resume(): Promise<ManagerView>
  retry(): Promise<ManagerView>
  restart(): Promise<ManagerView>
  compact(thread: ManagerThread['id']): Promise<ManagerView>
  on(said: (view: ManagerView) => void): () => void
}

export const DEFAULT_COMPACT_AT = 240_000
export const COMPACT_AT_MIN = 50_000
export const COMPACT_AT_MAX = 2_000_000
export const COMPACT_AT_INVALID = 'Choose 0 (off) or a number from 50,000 to 2,000,000.'
export function validCompactAt(value: unknown): value is number {
  return value === 0 || typeof value === 'number' && Number.isInteger(value) && value >= COMPACT_AT_MIN && value <= COMPACT_AT_MAX
}
export const DEFAULT_MANAGER_CONFIG: ManagerConfig = { enabled: false, provider: 'claude', chatModel: '', instructions: '', delegation: 'automatic', compactAt: DEFAULT_COMPACT_AT }

export interface ManagerDecision {
  readonly session?: ChatSession['id']
  /** The thread it was raised in; GeckIt's own when absent. */
  readonly thread?: ManagerThread['id']
  readonly card?: SessionItem['id']
  readonly kind?: 'native' | 'intake'
  readonly id: string
  readonly title: string
  readonly choices: readonly { readonly label: string; readonly value: string }[]
}

export type ManagerDecisionOutcome = 'This recording could not be checked. Nothing was accepted. Check the source in Settings, then try again.' | 'Task confirmation saved. Manager handoff is pending; it will not create duplicate work.' | 'Task accepted by Manager.' | 'Note saved.' | 'Recording skipped.' | 'Answer sent.' | 'This request is no longer pending. Use /status to see current requests.' | 'Review recorded. Delivery remains uncertain; nothing was resent. Other work can continue.'

export interface ManagerCliAsked {
  readonly action: 'manage'
  readonly args: readonly string[]
  readonly session: string
  readonly token: string
  readonly operation: string
}

export type ManagerCliAnswered = { readonly ok: true; readonly result: string } | { readonly ok: false; readonly error: string }

export interface ProjectAssistant {
  readonly root: ChatSession['root']
  readonly provider: SessionProvider
}

export const managerProjects = (settings: Pick<Settings, 'projects' | 'profiles'>): readonly string[] => [...new Set([...settings.projects, ...settings.profiles.flatMap((profile) => profile.projects)])]

export interface ManagerRequestSource {
  readonly id: string
  readonly bot: number
  readonly chatId: number
  readonly topicId: number
  readonly generation: string
  readonly actor: number
  readonly messageId: number
}

export type ManagerReplyOrigin = {
  readonly delivery?: string
  readonly request?: ManagerRequestSource
  readonly thread?: ManagerThread['id']
  readonly session: ChatSession['id']
  readonly workers: readonly ChatSession['id'][]
}

/** An answer a person replied to, as the channel gives it back: where it came from and the words quoted. */
export type ManagerQuotedReply = ManagerReplyOrigin & {
  readonly text: Extract<SessionItem, { kind: 'theirs' }>['text']
  /** The channel's own id for the message replied to, for Manager to name it. */
  readonly message?: string
}
