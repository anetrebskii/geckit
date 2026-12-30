import type { ChatSession, ClaudeAccount, SignInView, GitState, Lineup, PlaceUsage, PlanUsage, SessionItems, SessionNotice, SpeechModel, Settings } from '../shared/api'
import type { Employees } from '../main/employees'
import type { HostCheck, HostPrompt, HostView } from '../shared/hosts'
import type { ManagerView } from '../shared/manager'
import type { ChannelId, ChannelJson } from '../shared/channels'
import type { ChannelsView } from '../shared/channels'
import type { Shares } from '../main/shares'
import type { ShortcutRun } from '../shared/shortcut-runs'
import type { RpcEvent } from './rpc'
import type { SessionListStatus } from '../shared/session-list'
import type { Here } from '../shared/here'

export interface CoreEvents {
  'time:changed': () => void
  'shortcuts:runChanged': (run: ShortcutRun) => void
  'chat:sessions': (sessions: readonly ChatSession[]) => void
  'chat:listStatus': (status: readonly SessionListStatus[]) => void
  'chat:items': (items: SessionItems) => void
  'chat:accountChanged': (account: ClaudeAccount) => void
  'chat:show': (id: string, previous?: string) => void
  'chat:plan': (plan: PlanUsage) => void
  'chat:git': (git: Pick<ChatSession, 'root'> & { readonly state: GitState | undefined }) => void
  'chat:plans': (plans: readonly PlaceUsage[]) => void
  'chat:notice': (notice: SessionNotice) => void
  /** Where an assistant's sign-in stands, for the sign-in sheet. */
  'chat:signIn': (view: SignInView) => void
  'lineup:changed': (lineup: Lineup) => void
  /** Who has this computer's GeckIt open, and where they are. */
  'here:changed': (here: readonly Here[]) => void
  'employees:changed': (view: ReturnType<Employees['list']>) => void
  'settings:changed': (settings: Settings) => void
  'hosts:changed': (hosts: readonly HostView[]) => void
  'hosts:prompt': (prompt: HostPrompt) => void
  'hosts:answered': (id: string) => void
  'hosts:checks': (checks: readonly HostCheck[]) => void
  'manager:view': (view: ManagerView) => void
  'manager:items': (items: SessionItems) => void
  /** What a channel shows on its own Settings screen. */
  'channels:shown': (view: { readonly id: ChannelId; readonly value: ChannelJson; readonly phone?: ChannelJson }) => void
  'channels:changed': (view: ChannelsView) => void
  'peer:shares': (shares: ReturnType<Shares['rooms']>) => void
  'speech:model': (model: SpeechModel) => void
  /** Silero, which voice mode hears pauses with, and how far its download has come. */
  'vad:model': (model: SpeechModel) => void
  'core:terminal': (root: string, command: string, status?: string) => void
}

export type CoreEvent = RpcEvent<CoreEvents>

export function coreEvents() {
  const listeners = new Set<(event: CoreEvent) => void>()
  return {
    subscribe(listener: (event: CoreEvent) => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    emit<K extends keyof CoreEvents>(name: K, ...args: Parameters<CoreEvents[K]>): void {
      const event = { name, args } as CoreEvent
      for (const listener of listeners) listener(event)
    },
  }
}
