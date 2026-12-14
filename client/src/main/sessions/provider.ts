import { randomUUID } from 'node:crypto'

import type { Answered, Browser, ChatFound, ChatSession, ClaudeAccount, ClaudeModel, ClaudeProgram, McpServer, ProviderUsage, ReasoningEffort, SessionItem, SessionMode } from '../../shared/api'
import { hostOf, isRemote, remoteRoot } from '../../shared/hosts'
import type { Link } from '../../shared/links'
import { linksIn } from '../../shared/links'
import { keepCodexGuide, keepGuide } from '../guide'
import { llmProviderInfo } from '../../shared/providers'
import type { LlmProviderInfo } from '../../shared/providers'
import { claudeAccount, claudeProgram } from './account'
import { holdClaude } from './claude'
import type { ClaudeOptions } from './claude'
import { browsersOf, readBrowsers } from './chrome'
import type { CodexGoal } from './codex-protocol'
import { claudeFile, deleteClaude, everyClaude, forkPoint, listClaude, readClaudeSession, readGoal, readLinks, readRecentClaudeSession } from './disk'
import type { Conversation, Found } from './disk'
import type { GoalRead } from './claude-read'
import type { Driver, Heard } from './heard'
import { readMcp, serversOf } from './mcp'
import type { McpChange } from './mcp'
import { claudeModels } from './models'
import { searchClaude } from './search'
import { readUsage } from './usage'
import type { Usage } from './usage'
import { claudeTaskUsage } from './claude-task-usage'
import { codexTaskUsage } from './codex-task-usage'
import type { TaskUsageReader } from './task-usage'
import type { SessionsDeps } from './index'

type ProviderDeps = Pick<SessionsDeps, 'codex' | 'disk' | 'claude' | 'claudeAccount' | 'claudeModels' | 'claudeProgram' | 'usage' | 'mcp' | 'browsers' | 'search'> & {
  readonly correct?: (text: string, instruction: string, model: string) => Promise<Answered>
  readonly stopCorrect?: () => void
}

export type ProviderRow = Found & Pick<ChatSession, 'tasks'> & { readonly root: string; readonly project?: string; readonly created?: number; readonly importedFrom?: string; readonly actualReasoning?: ReasoningEffort }
export type ProviderTaskRow = Pick<ProviderRow, 'id'> & Required<Pick<ProviderRow, 'tasks'>>
export type ProviderGoal = GoalRead & { readonly status?: CodexGoal['status'] }
export type ProviderFork = Pick<ClaudeOptions, 'id' | 'fork'> & { readonly begun: boolean; readonly items: readonly SessionItem[] }
export type ProviderLimits = Usage & Pick<ClaudeAccount, 'limits'> & Pick<ProviderUsage, 'quotas' | 'unavailableReason'>
export type ProviderBrowser = Pick<Browser, 'id' | 'name'> & Partial<Pick<Browser, 'current'>>

// Only adapters declaring a native command participate. Never infer support from the provider ID.
export function heldDriver(provider: LlmProvider, driver: Driver): Driver {
  const command = provider.compactCommand
  if (command === '/compact' && !driver.compact) {
    driver.compact = () => {
      driver.send(command)
      return 'turn'
    }
  }
  return driver
}

export interface LlmProvider extends LlmProviderInfo {
  readonly available: boolean
  readonly localOnly: boolean
  readonly subscriptionOnly: boolean
  readonly images: boolean
  readonly remoteControl: boolean
  readonly nativeGoals: boolean
  readonly idleMs: number
  readonly waitForExit: boolean
  /** It can compact a held conversation when GeckIt asks: the driver's `compact`, or for the built-in assistants a `/compact` turn. Absent is no. */
  readonly compacts?: boolean
  /** Manager's instructions are given to it when it starts, outside the conversation, so messages need not carry them. Absent is no. */
  readonly systemPrompt?: boolean
  account(): Promise<ClaudeAccount>
  program(): Promise<ClaudeProgram | undefined>
  models(root?: string): Promise<ClaudeModel[] | undefined>
  limits(models: readonly string[]): Promise<ProviderLimits>
  taskUsage?: TaskUsageReader
  list(roots: readonly string[], include?: (id: string) => boolean): Promise<ProviderRow[]>
  listBackgroundTasks?(rows: readonly ProviderRow[]): Promise<readonly ProviderTaskRow[]>
  search(roots: readonly string[], asked: string): Promise<ChatFound[]>
  hidden(from: number, to: number, include: (id: string) => boolean): Promise<Found[]>
  create(options: Pick<ClaudeOptions, 'root' | 'mode' | 'model'>): Promise<string>
  fork(root: string, id: string, at: number, mode: SessionMode, model?: string): Promise<ProviderFork>
  has(root: string, id: string): Promise<boolean>
  read(root: string, id: string): Promise<Conversation | undefined>
  /** Recent history in display order while the full read is pending. */
  recent?(root: string, id: string, count: number): Promise<SessionItem[] | undefined>
  links(root: string, id: string): Promise<Link[]>
  goal(root: string, id: string): Promise<ProviderGoal | undefined>
  setGoal(id: string, objective: string): Promise<ProviderGoal | undefined>
  clearGoal(id: string): Promise<void>
  pauseGoal?(id: string): Promise<void>
  resumeGoal?(id: string): Promise<void>
  hold(options: ClaudeOptions, hear: (heard: Heard) => void, left: () => void): Driver
  rename(id: string, name: string, driver?: Driver): Promise<void>
  remote(driver: Driver, enabled: boolean, name?: string): Promise<string | undefined>
  mcp(root: string, change?: McpChange, driver?: Driver): Promise<McpServer[] | undefined>
  browsers(root?: string, pick?: string, driver?: Driver): Promise<ProviderBrowser[] | undefined>
  correct(text: string, instruction: string, model: string): Promise<Answered>
  setInstructions(enabled: boolean, browserNames: Readonly<Record<string, string>>, browser?: BrowserBridge): Promise<void>
  delete(root: string, id: string): Promise<boolean>
  dispose(): void
}

/** Chrome through GeckIt while it is on: the Claude plugin folder holding the browser skill, and the rule to put into the conversation. */
export interface BrowserBridge {
  readonly pluginDir: string
  readonly rule: string
}

const shownGoal = (goal: CodexGoal | null): ProviderGoal => ({
  ...(goal === null || goal.status === 'complete' ? {} : { goal: { condition: goal.objective, checks: 0 } }),
  ...(goal === null ? {} : { status: goal.status }),
})

export function llmProvider(deps: ProviderDeps, family: 'claude' | 'codex'): LlmProvider {
  const info = llmProviderInfo(family)
  if (family === 'codex') return {
    ...info,
    available: deps.codex !== undefined,
    localOnly: true,
    subscriptionOnly: true,
    images: true,
    remoteControl: false,
    nativeGoals: true,
    idleMs: 10 * 60_000,
    waitForExit: true,
    compacts: true,
    compactCommand: '/compact',
    account: () => deps.codex?.account() ?? Promise.resolve({ provider: 'codex', here: false, signedIn: undefined }),
    program: async () => (await deps.codex?.account())?.program,
    models: (root) => root !== undefined && isRemote(root) ? Promise.resolve(undefined) : deps.codex?.models() ?? Promise.resolve(undefined),
    limits: async () => {
      const limits = (await deps.codex?.account())?.limits
      return { windows: new Map<string, number | undefined>(), ...(limits === undefined ? {} : { limits }) }
    },
    taskUsage: codexTaskUsage(),
    list: (roots) => deps.codex?.list(roots.filter((root) => !isRemote(root)), true) ?? Promise.resolve([]),
    search: (roots, asked) => deps.codex?.search(roots.filter((root) => !isRemote(root)), asked) ?? Promise.resolve([]),
    hidden: async () => [],
    create: ({ root, mode, model }) => {
      if (deps.codex === undefined) throw new Error('Codex is not available. Install Codex and run codex login in a terminal.')
      return deps.codex.create(root, mode, model)
    },
    fork: async (root, id, at, mode, model) => {
      if (deps.codex === undefined) throw new Error('Codex is not available.')
      const turns = await deps.codex.turns(id)
      const point = turns.findLast((turn) => turn.status !== 'inProgress' && turn.startedAt !== null && turn.startedAt * 1000 <= at)?.id
      return { id: await deps.codex.create(root, mode, model, { from: id, ...(point === undefined ? {} : { at: point }) }), begun: true, items: [] }
    },
    has: async () => false,
    read: (root, id) => deps.codex?.read(root, id) ?? Promise.resolve(undefined),
    recent: (root, id, count) => deps.codex?.recent?.(root, id, count) ?? Promise.resolve(undefined),
    links: async (root, id) => linksIn((await deps.codex?.read(root, id))?.items ?? []),
    goal: async (_root, id) => deps.codex === undefined ? undefined : shownGoal(await deps.codex.goal(id)),
    setGoal: async (id, objective) => deps.codex === undefined ? undefined : shownGoal(await deps.codex.setGoal(id, objective)),
    clearGoal: (id) => deps.codex?.clearGoal(id) ?? Promise.resolve(),
    pauseGoal: (id) => deps.codex?.pauseGoal?.(id) ?? Promise.resolve(),
    resumeGoal: (id) => deps.codex?.resumeGoal?.(id) ?? Promise.resolve(),
    hold: (options, hear, left) => {
      if (deps.codex === undefined) throw new Error('Codex is not available. Install Codex and run codex login in a terminal.')
      return deps.codex.hold(options, hear, left)
    },
    rename: async (id, name) => { deps.codex?.rename(id, name) },
    remote: async () => { throw new Error('Remote Control is available only for Claude Code in Stream mode.') },
    mcp: async () => undefined,
    browsers: async () => undefined,
    correct: (text, instruction, model) => deps.codex?.correct(text, instruction, model) ?? Promise.resolve({ ok: false, error: 'Codex is not available.' }),
    setInstructions: (enabled) => keepCodexGuide(enabled),
    delete: (_root, id) => deps.codex?.delete(id) ?? Promise.resolve(false),
    dispose: () => deps.codex?.dispose(),
  }

  return {
    ...info,
    available: true,
    localOnly: false,
    subscriptionOnly: true,
    images: true,
    remoteControl: true,
    nativeGoals: false,
    idleMs: 10 * 60_000,
    waitForExit: false,
    compacts: true,
    compactCommand: '/compact',
    systemPrompt: true,
    account: () => (deps.claudeAccount ?? claudeAccount)(),
    program: () => (deps.claudeProgram ?? claudeProgram)(),
    models: (root) => (deps.claudeModels ?? claudeModels)(root),
    limits: (models) => (deps.usage ?? readUsage)(models),
    taskUsage: claudeTaskUsage(),
    list: async (roots) => {
      const rows: ProviderRow[] = []
      for (const root of roots) {
        const found = await (deps.disk?.list ?? listClaude)(root).catch(() => [])
        for (const { below, ...row } of found) {
          const host = hostOf(root)
          rows.push(below === undefined ? { ...row, root } : { ...row, root: host === undefined || isRemote(below) ? below : remoteRoot(host, below), project: root })
        }
      }
      return rows
    },
    search: (roots, asked) => (deps.search ?? searchClaude)(roots, asked),
    hidden: (from, to, include) => (deps.disk?.every ?? everyClaude)(from, to, include),
    create: async () => randomUUID(),
    fork: async (root, id, at) => {
      const point = await (deps.disk?.forkPoint ?? forkPoint)(root, id, at).catch(() => undefined)
      const read = await (deps.disk?.read ?? readClaudeSession)(root, id).catch(() => undefined)
      const items = read?.items ?? []
      const upTo = items.findLastIndex((item) => 'at' in item && item.at !== undefined && item.at <= at)
      return { id: randomUUID(), fork: { from: id, ...(point === undefined ? {} : { at: point }) }, begun: false, items: items.slice(0, upTo + 1) }
    },
    has: (root, id) => deps.disk?.has(root, id) ?? claudeFile(root, id).then((path) => path !== undefined),
    read: (root, id) => (deps.disk?.read ?? readClaudeSession)(root, id),
    recent: (root, id, count) => deps.disk === undefined
      ? readRecentClaudeSession(root, id, count)
      : deps.disk.recent?.(root, id, count) ?? Promise.resolve(undefined),
    links: (root, id) => (deps.disk?.links ?? readLinks)(root, id),
    goal: (root, id) => (deps.disk?.goal ?? readGoal)(root, id),
    setGoal: async () => undefined,
    clearGoal: async () => undefined,
    hold: deps.claude ?? holdClaude,
    rename: async (id, name, driver) => { await driver?.control?.({ subtype: 'rename_session', title: name, source: 'host', session_id: id }) },
    remote: async (driver, enabled, name) => {
      if (driver.control === undefined) throw new Error('Remote Control is available in Stream mode.')
      const answer = await driver.control({ subtype: 'remote_control', enabled, ...(name === undefined ? {} : { name }) })
      return typeof answer['session_url'] === 'string' ? answer['session_url'] : undefined
    },
    mcp: async (root, change, driver) => {
      if (driver?.control !== undefined) {
        try {
          if (change !== undefined) await driver.control({ subtype: 'mcp_toggle', serverName: change.name, enabled: change.enabled })
          return serversOf(await driver.control({ subtype: 'mcp_status' }))
        } catch { /* Fall back to project settings. */ }
      }
      return (deps.mcp ?? readMcp)(root, change)
    },
    browsers: async (root, pick, driver) => {
      if (root === undefined) return undefined
      if (driver?.control !== undefined) {
        try {
          if (pick !== undefined) await driver.control({ subtype: 'select_chrome_browser', device_id: pick })
          return browsersOf(await driver.control({ subtype: 'get_chrome_browsers' }))
        } catch { /* Fall back to the local browser list. */ }
      }
      return (deps.browsers ?? readBrowsers)(root, pick)
    },
    correct: (text, instruction, model) => deps.correct?.(text, instruction, model) ?? Promise.resolve({ ok: false, error: 'Claude Code correction is not available.' }),
    setInstructions: (enabled, browserNames) => keepGuide(enabled, browserNames),
    delete: (root, id) => (deps.disk?.delete ?? deleteClaude)(root, id),
    dispose: () => deps.stopCorrect?.(),
  }
}
