import type { Answered, ChatFound, ClaudeAccount, ClaudeModel, CodexRateLimit, ReasoningEffort, SessionGoal, SessionItem, SessionMode } from '../../shared/api'
import { computersFolder } from '../../cli/computer'
import { elicitationAccessKey, elicitationAnswer, elicitationForm, elicitationUrl } from '../../shared/elicitation'
import type { Elicitation } from '../../shared/elicitation'
import { modelVersion } from '../../shared/providers'
import { readFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { setImmediate } from 'node:timers/promises'
import type { Held, ClaudeOptions } from './claude'
import type { Conversation, Found } from './disk'
import type { Driver, Heard, Signal } from './heard'
import { askId } from './heard'
import { codexSkills } from './skill-events'
import { codexHistory, codexItem } from './codex-read'
import { codexOptions, nativeSessionGoal } from './codex-protocol'
import { browserBridgeOn, browserFolder } from '../../cli/browser'
import type { ApprovalEvent, CodexEvent, CodexGoal, CodexInput, CodexItem, CodexTurn, RpcId, RpcParams, RpcResults } from './codex-protocol'
import { CodexRpc, CodexRpcError, launchCodex } from './codex-rpc'
import { firstLine } from './wording'
import { workItemsInText } from '../../shared/links'
import { visibleWork } from '../../shared/work-items'
import { collapse } from '../../shared/steps'
import { searchCodex } from './search'
import { PROMPTS } from '../../prompts/prompts'

const native = (id: string): string => id.slice('codex:'.length)
const shownGoal = (goal: CodexGoal | null): SessionGoal | undefined => goal === null ? undefined : nativeSessionGoal({ condition: goal.objective, checks: 0 }, goal.status)
const isDraining = (message?: string): boolean => message?.toLowerCase().includes('server is draining') ?? false
const hasOtherWriter = (message: string): boolean => message.endsWith('already has an active writer')
const REPAIR_LIST_INTERVAL = 5 * 60_000
type CodexListRow = Found & { root: string; created?: number; importedFrom?: string; actualReasoning?: ReasoningEffort }
const RECENT_TURN_LIMIT = 30
const HISTORY_TURN_LIMIT = 100

interface OpeningHistory {
  readonly recent: Promise<SessionItem[] | undefined>
  readonly turns: Promise<CodexTurn[] | undefined>
}

interface Listener {
  event: (event: CodexEvent) => void
  closed: (error: Error) => void
}

interface Asked {
  request: ApprovalEvent
  at: number
  answers: { [question: string]: { answers: string[] } }
  elicitation?: Elicitation
  rememberKey?: string
}

/** Whether Codex could not be started because its program is not on this computer. */
export const codexMissing = (error: unknown): boolean => error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT' && error.message.startsWith('spawn ')

/** When the ChatGPT plan's spent windows open again, in milliseconds: the latest of those used up, as Codex last said. */
export function codexLimitEnds(limits: readonly CodexRateLimit[] | undefined): number | undefined {
  const ends = (limits ?? []).flatMap((limit) => [limit.primary, limit.secondary]).flatMap((window) => window !== null && window.usedPercent >= 100 && window.resetsAt !== null ? [window.resetsAt * 1000] : [])
  return ends.length === 0 ? undefined : Math.max(...ends)
}

export class CodexSessions {
  readonly #launch: () => Held
  readonly #changed: ((account: ClaudeAccount) => void) | undefined
  #account: ClaudeAccount | undefined
  /** What Codex last said of the plan's windows, kept even before the account is read, so a limit can say when it ends. */
  #limits: readonly CodexRateLimit[] = []
  #models: readonly ClaudeModel[] = []
  #rpc: CodexRpc | undefined
  #legacyList: CodexRpc | undefined
  #repairingList = false
  readonly #listRepairAt = new Map<string, number>()
  readonly #listeners = new Map<string, Listener>()
  readonly #new = new Map<string, RpcResults['thread/start']>()
  readonly #files = new Map<string, { id: string; root: string; path: string }>()
  readonly #openingHistory = new Map<string, OpeningHistory>()
  #corrections: Promise<Answered | undefined> = Promise.resolve(undefined)

  constructor(launch: () => Held = launchCodex, changed?: (account: ClaudeAccount) => void) {
    this.#launch = launch
    this.#changed = changed
  }

  async #options(rpc: CodexRpc, root: string, mode: SessionMode, model?: string): Promise<ReturnType<typeof codexOptions>> {
    const options = codexOptions(root, mode, model)
    if (process.env['GECKIT_SOURCE_CODEX_GUIDE'] === undefined) return options
    const { config } = await rpc.request('config/read', { cwd: root, includeLayers: false })
    return { ...options, developerInstructions: [config.developer_instructions ?? '', options.developerInstructions ?? ''].filter((part) => part !== '').join('\n\n') }
  }

  async #connection(): Promise<CodexRpc> {
    if (this.#rpc === undefined) this.#rpc = this.#open(true)
    const rpc = this.#rpc
    try {
      await rpc.ready
      return rpc
    } catch (error) {
      rpc.dispose()
      if (!rpc.viaSocket) throw error
      if (this.#rpc === undefined || this.#rpc === rpc) this.#rpc = this.#open(false)
      return this.#connection()
    }
  }

  #open(socketAllowed: boolean): CodexRpc {
    return new CodexRpc(this.#launch, (event) => {
      if (event.method === 'account/rateLimits/updated') {
        const limit = event.params.rateLimits
        this.#limits = [...this.#limits.filter((one) => one.limitId !== limit.limitId), limit]
        if (this.#account !== undefined) {
          this.#account = { ...this.#account, limits: [...(this.#account.limits ?? []).filter((one) => one.limitId !== limit.limitId), limit] }
          this.#changed?.(this.#account)
        }
        return
      }
      const thread = event.params?.threadId
      const listener = thread === undefined ? undefined : this.#listeners.get(thread)
      if (listener !== undefined) listener.event(event)
      else if ('id' in event) this.#rpc?.refuse(event.id)
    }, (error) => {
      this.#rpc = undefined
      this.#new.clear()
      for (const listener of this.#listeners.values()) listener.closed(error)
      this.#listeners.clear()
    }, socketAllowed)
  }

  #discardConnection(rpc: CodexRpc | undefined): void {
    if (rpc === undefined || this.#rpc !== rpc) return
    this.#rpc = undefined
    rpc.dispose()
  }

  async account(): Promise<ClaudeAccount> {
    try {
      const rpc = await this.#connection()
      const { account } = await rpc.request('account/read', { refreshToken: false })
      const version = /^[^/]+\/(\S+)/.exec(rpc.userAgent)?.[1]
      const usage = account?.type === 'chatgpt' ? await rpc.request('account/rateLimits/read', {}).catch(() => undefined) : undefined
      this.#account = { provider: 'codex', here: true, signedIn: account !== null, ...(account?.type === 'chatgpt' ? { plan: account.planType } : account === null ? {} : { key: true }), ...(version === undefined ? {} : { program: { version } }), ...(usage === undefined ? {} : { limits: usage.rateLimitsByLimitId == null ? [usage.rateLimits] : Object.values(usage.rateLimitsByLimitId) }) }
      return this.#account
    } catch {
      return { provider: 'codex', here: false, signedIn: undefined }
    }
  }

  async models(): Promise<ClaudeModel[] | undefined> {
    try {
      const rpc = await this.#connection()
      const models: ClaudeModel[] = []
      let cursor: string | null = null
      do {
        const page: RpcResults['model/list'] = await rpc.request('model/list', { cursor })
        models.push(...page.data.filter((one) => !one.hidden).map((one) => {
          const version = modelVersion(one.model)
          return { value: one.model, id: one.model, name: one.displayName, says: one.description, ...(version === undefined ? {} : { version }), ...(one.supportedReasoningEfforts === undefined ? {} : { reasoning: one.supportedReasoningEfforts.map((effort) => ({ value: effort.reasoningEffort, says: effort.description })) }), ...(one.defaultReasoningEffort === undefined ? {} : { defaultReasoning: one.defaultReasoningEffort }), ...(one.isDefault === undefined ? {} : { isDefault: one.isDefault }) }
        }))
        cursor = page.nextCursor
      } while (cursor !== null)
      this.#models = models
      return models
    } catch {
      return undefined
    }
  }

  async create(root: string, mode: SessionMode, model?: string, fork?: { from: string; at?: string }): Promise<string> {
    const rpc = await this.#connection()
    const { account } = await rpc.request('account/read', { refreshToken: false })
    if (account?.type !== 'chatgpt') throw new Error('Sign in with your ChatGPT plan: run codex login in a terminal.')
    const options = await this.#options(rpc, root, mode, model)
    const started = fork === undefined
      ? await rpc.request('thread/start', options)
      : await rpc.request('thread/fork', { ...options, threadId: native(fork.from), ...(fork.at === undefined ? {} : { lastTurnId: fork.at }), excludeTurns: true })
    this.#new.set(started.thread.id, started)
    return `codex:${started.thread.id}`
  }

  correct(text: string, instruction: string, model: string, patience = 90_000): Promise<Answered> {
    const asked = this.#corrections.then(async (): Promise<Answered> => {
      let rpc: CodexRpc | undefined
      let threadId: string | undefined
      let turnId: string | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        rpc = await this.#connection()
        const { account } = await rpc.request('account/read', { refreshToken: false })
        if (account?.type !== 'chatgpt') return { ok: false, error: 'Sign in with your ChatGPT plan: run codex login in a terminal.' }
        const started = await rpc.request('thread/start', { ...codexOptions(tmpdir(), 'plan', model || undefined, false), ephemeral: true, baseInstructions: PROMPTS.correct.codex, config: { web_search: 'disabled', features: { shell_tool: false, unified_exec: false } } })
        threadId = started.thread.id
        if (this.#models.length === 0) await this.models()
        const supported = this.#models.find((one) => one.value === started.model)?.reasoning
        const levels: readonly ReasoningEffort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']
        const effort = levels.find((level) => supported?.some((one) => one.value === level)) ?? 'low'
        const thread = threadId
        const connection = rpc
        return await new Promise<Answered>((resolve) => {
          const messages = new Map<string, string>()
          let settled = false
          const finish = (answer: Answered): void => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolve(answer)
          }
          this.#listeners.set(thread, {
            closed: (error) => finish({ ok: false, error: error.message }),
            event: (event) => {
              if ('id' in event) { connection.refuse(event.id); return }
              if (event.method === 'item/agentMessage/delta') messages.set(event.params.itemId, `${messages.get(event.params.itemId) ?? ''}${event.params.delta}`)
              if (event.method === 'item/completed' && event.params.item.type === 'agentMessage') {
                if (event.params.item.phase === 'commentary') messages.delete(event.params.item.id)
                else messages.set(event.params.item.id, event.params.item.text)
              }
              if (event.method === 'turn/started') turnId = event.params.turn.id
              if (event.method === 'turn/completed') {
                const answer = [...messages.values()].join('\n\n').trim()
                finish(event.params.turn.status !== 'completed' ? { ok: false, error: event.params.turn.error?.message ?? 'Codex stopped before it answered' } : answer === '' ? { ok: false, error: 'It answered with nothing' } : { ok: true, text: answer })
              }
              if (event.method === 'error' && !event.params.willRetry) finish({ ok: false, error: event.params.error.message })
            },
          })
          timer = setTimeout(() => {
            finish({ ok: false, error: 'Codex did not answer in time' })
            if (turnId !== undefined) void connection.request('turn/interrupt', { threadId: thread, turnId }).catch(() => undefined)
          }, patience)
          void connection.request('turn/start', { threadId: thread, input: [{ type: 'text', text: `${instruction}\n\n${text}`, text_elements: [] }], cwd: tmpdir(), effort, approvalPolicy: 'on-request', approvalsReviewer: 'user', sandboxPolicy: { type: 'readOnly', networkAccess: false } }).then((response) => {
            turnId = response.turn.id
          }).catch((error: Error) => finish({ ok: false, error: error.message }))
        })
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      } finally {
        clearTimeout(timer)
        if (threadId !== undefined) {
          this.#listeners.delete(threadId)
          await rpc?.request('thread/unsubscribe', { threadId }).catch(() => undefined)
        }
      }
    })
    this.#corrections = asked
    return asked
  }

  async list(roots: readonly string[], indexed = false): Promise<CodexListRow[]> {
    if (roots.length === 0) return []
    let rpc: CodexRpc
    try {
      rpc = await this.#connection()
    } catch (error) {
      // Codex not installed on this computer has no conversations, not a failure.
      if (!indexed && codexMissing(error)) return []
      throw error
    }
    const rows: CodexListRow[] = []
    const imports = await readFile(join(process.env['CODEX_HOME'] ?? join(homedir(), '.codex'), 'external_agent_session_imports.json'), 'utf8').then((text) => JSON.parse(text) as { records: { source_path: string; imported_thread_id: string }[] }).catch(() => undefined)
    const imported = new Map((imports?.records ?? []).filter((one) => one.source_path.includes('/.claude/projects/')).map((one) => [one.imported_thread_id, basename(one.source_path, '.jsonl')]))
    let cursor: string | null = null
    do {
      const params: RpcParams['thread/list'] = { cwd: [...roots], cursor, limit: 100, sortKey: 'updated_at', sourceKinds: ['cli', 'vscode', 'exec', 'appServer', 'unknown'] }
      const page: RpcResults['thread/list'] = indexed && this.#legacyList !== rpc
        ? await rpc.request('thread/list', { ...params, useStateDbOnly: true }).catch((error: Error) => {
          if (!(error instanceof CodexRpcError) || error.code !== -32602 || cursor !== null) throw error
          this.#legacyList = rpc
          return rpc.request('thread/list', params)
        })
        : await rpc.request('thread/list', params)
      for (const thread of page.data) if (typeof thread.path === 'string') this.#files.set(thread.id, { id: `codex:${thread.id}`, root: thread.cwd, path: thread.path })
      rows.push(...page.data.map((thread) => {
        const importedFrom = imported.get(thread.id)
        const workItems = visibleWork(workItemsInText(thread.preview))
        const work = workItems[0]
        return { id: `codex:${thread.id}`, root: thread.cwd, title: thread.name || firstLine(thread.preview, 80), stands: firstLine(thread.preview, 160), at: thread.updatedAt * 1000, ...('createdAt' in thread && typeof thread.createdAt === 'number' ? { created: thread.createdAt * 1000 } : {}), driven: true, ...(work === undefined ? {} : { work, workItems }), ...(importedFrom === undefined ? {} : { importedFrom }), ...(thread.model === null ? {} : { model: thread.model }), ...(thread.reasoningEffort == null ? {} : { actualReasoning: thread.reasoningEffort }) }
      }))
      cursor = page.nextCursor
    } while (cursor !== null)
    return rows
  }

  async repairList(roots: readonly string[], indexed: readonly CodexListRow[]): Promise<boolean> {
    if (this.#rpc === undefined || this.#legacyList === this.#rpc || this.#repairingList) return false
    const now = Date.now()
    const due = roots.filter((root) => now - (this.#listRepairAt.get(root) ?? -Infinity) >= REPAIR_LIST_INTERVAL)
    if (due.length === 0) return false
    this.#repairingList = true
    for (const root of due) this.#listRepairAt.set(root, now)
    try {
      const repaired = await this.list(due)
      const before = new Map(indexed.map((row) => [row.id, row]))
      const after = new Set(repaired.map((row) => row.id))
      return repaired.some((row) => !isDeepStrictEqual(before.get(row.id), row))
        || indexed.some((row) => due.includes(row.root) && !after.has(row.id))
    } finally {
      this.#repairingList = false
    }
  }

  async turns(id: string): Promise<CodexTurn[]> {
    const rpc = await this.#connection()
    const turns: CodexTurn[] = []
    let cursor: string | null = null
    do {
      const page: RpcResults['thread/turns/list'] = await rpc.request('thread/turns/list', { threadId: native(id), cursor, limit: HISTORY_TURN_LIMIT, sortDirection: 'asc', itemsView: 'full' })
      turns.push(...page.data)
      cursor = page.nextCursor
    } while (cursor !== null)
    return turns
  }

  /** Read the end first. An ordinary read made while this is running shares the same pages. */
  recent(root: string, id: string, count: number): Promise<SessionItem[] | undefined> {
    const opening = this.#openingHistory.get(id)
    if (opening !== undefined) return opening.recent

    let showRecent: (items: SessionItem[] | undefined) => void = () => {}
    const recent = new Promise<SessionItem[] | undefined>((resolve) => { showRecent = resolve })
    const turns = this.#newestFirst(root, id, count, showRecent).catch(() => {
      showRecent(undefined)
      return this.turns(id).catch(() => undefined)
    }).finally(() => this.#openingHistory.delete(id))
    this.#openingHistory.set(id, { recent, turns })
    return recent
  }

  async #newestFirst(root: string, id: string, count: number, showRecent: (items: SessionItem[]) => void): Promise<CodexTurn[]> {
    const rpc = await this.#connection()
    const turns: CodexTurn[] = []
    let cursor: string | null = null
    let shown = false
    let rows = 0
    let oldest: SessionItem | undefined
    do {
      const page: RpcResults['thread/turns/list'] = await rpc.request('thread/turns/list', {
        threadId: native(id), cursor, limit: shown ? HISTORY_TURN_LIMIT : RECENT_TURN_LIMIT, sortDirection: 'desc', itemsView: 'full',
      })
      turns.push(...page.data)
      cursor = page.nextCursor
      if (shown) continue

      const folded = collapse(codexHistory([...page.data].reverse(), root))
      // A run of steps can extend across the boundary between pages.
      rows += folded.length - Number(oldest?.kind === 'steps' && folded.at(-1)?.kind === 'steps')
      oldest = folded[0] ?? oldest
      if (cursor !== null && (rows < count || (rows === count && oldest?.kind === 'steps'))) continue
      showRecent(codexHistory([...turns].reverse(), root))
      shown = true
      if (cursor !== null) await setImmediate()
    } while (cursor !== null)
    return turns.reverse()
  }

  async goal(id: string): Promise<CodexGoal | null> {
    const rpc = await this.#connection()
    return (await rpc.request('thread/goal/get', { threadId: native(id) })).goal ?? null
  }

  async setGoal(id: string, objective: string): Promise<CodexGoal> {
    const rpc = await this.#connection()
    return (await rpc.request('thread/goal/set', { threadId: native(id), objective, status: 'active' })).goal
  }

  async clearGoal(id: string): Promise<void> {
    const rpc = await this.#connection()
    await rpc.request('thread/goal/clear', { threadId: native(id) })
  }

  async pauseGoal(id: string): Promise<void> {
    const rpc = await this.#connection()
    await rpc.request('thread/goal/set', { threadId: native(id), status: 'paused' })
  }

  async resumeGoal(id: string): Promise<void> {
    const rpc = await this.#connection()
    await rpc.request('thread/goal/set', { threadId: native(id), status: 'active' })
  }

  async search(roots: readonly string[], asked: string): Promise<ChatFound[]> {
    await this.list(roots)
    return searchCodex([...this.#files.values()].filter((one) => roots.includes(one.root)), asked)
  }

  async read(root: string, id: string): Promise<Conversation | undefined> {
    try {
      const [turns, goal] = await Promise.all([this.#openingHistory.get(id)?.turns ?? this.turns(id), this.goal(id)])
      if (turns === undefined) return undefined
      const visible = shownGoal(goal)
      return { items: codexHistory(turns, root), tasks: [], ...(visible === undefined ? {} : { goal: visible }) }
    } catch {
      return undefined
    }
  }

  async delete(id: string): Promise<boolean> {
    const rpc = await this.#connection()
    const threadId = native(id)
    if (this.#new.has(threadId)) {
      await rpc.request('thread/unsubscribe', { threadId })
      this.#new.delete(threadId)
    } else await rpc.request('thread/delete', { threadId })
    this.#files.delete(threadId)
    return true
  }

  rename(id: string, name: string): void {
    void this.#connection().then((rpc) => rpc.request('thread/name/set', { threadId: native(id), name })).catch(() => undefined)
  }

  hold(options: ClaudeOptions, hear: (heard: Heard) => void, left: () => void): Driver {
    let threadId = native(options.id)
    const items = new Map<string, CodexItem>()
    const requests = new Map<string, Asked>()
    const remembered = new Set<string>()
    let turnId: string | undefined
    let over = false
    let stopped = false
    let active = false
    let rpc: CodexRpc | undefined
    let model = options.model
    let retrying = false
    const signals = (...signals: Signal[]): void => hear({ items: [], gone: [], signals })
    const clearRetry = (): void => {
      if (!retrying) return
      retrying = false
      signals({ kind: 'retry', text: undefined })
    }
    const resume = async (connection: CodexRpc): Promise<RpcResults['thread/resume']> => {
      const until = Date.now() + 90_000
      for (;;) {
        try {
          const resumed = await connection.request('thread/resume', { ...await this.#options(connection, options.root, options.mode, options.model), threadId, excludeTurns: true })
          clearRetry()
          return resumed
        } catch (error) {
          if (!(error instanceof Error) || !hasOtherWriter(error.message) || over || stopped || Date.now() > until) throw error
          retrying = true
          signals({ kind: 'retry', text: 'Another Codex still has this conversation open. Waiting for it to let go.' })
          await new Promise((done) => setTimeout(done, 2_000))
        }
      }
    }
    const ended = (how: 'done' | 'stopped' | 'failed' | 'limit', text?: string): void => {
      clearRetry()
      clearRequests()
      items.clear()
      if (how === 'stopped') remembered.clear()
      if (!active) return
      active = false
      turnId = undefined
      const resetsAt = how === 'limit' ? codexLimitEnds([...(this.#account?.limits ?? []).filter((one) => !this.#limits.some((own) => own.limitId === one.limitId)), ...this.#limits]) : undefined
      signals({ kind: 'ended', how, ...(text === undefined ? {} : { text }), ...(resetsAt === undefined ? {} : { resetsAt }) })
    }
    const clearRequests = (): void => {
      for (const asked of requests.values()) {
        if (asked.request.method !== 'mcpServer/elicitation/request') continue
        const id = String(asked.request.id)
        rpc?.reply(asked.request.id, { action: 'cancel', content: null, _meta: null })
        hear({ items: [], gone: [`card:${id}`], signals: [{ kind: 'resolved', ask: id }] })
      }
      requests.clear()
    }
    const ask = (asked: Asked): void => {
      const request = asked.request
      const id = String(request.id)
      switch (request.method) {
        case 'mcpServer/elicitation/request': {
          const params = request.params
          asked.elicitation = { serverName: params.serverName, message: params.message, ...(params.mode === 'url' ? { fields: [], url: params.url, ...(elicitationUrl(params.url) ? {} : { error: 'This form is not supported yet.' }) } : elicitationForm(params.requestedSchema)) }
          const key = params.mode === 'url' ? undefined : elicitationAccessKey(asked.elicitation, params.mode, params.requestedSchema, params._meta)
          if (key !== undefined) {
            asked.rememberKey = key
            asked.elicitation = { ...asked.elicitation, rememberAllowed: true }
            if (remembered.has(key)) {
              rpc?.reply(request.id, { action: 'accept', content: {}, _meta: null })
              requests.delete(id)
              return
            }
          }
          signals({ kind: 'asks', ask: id, wanted: { kind: 'elicitation', ...asked.elicitation } })
          return
        }
        case 'item/tool/requestUserInput': {
          const question = request.params.questions[asked.at]
          if (question === undefined) return
          signals({ kind: 'asks', ask: askId(id, asked.at), wanted: { kind: 'question', question: question.question, choices: question.options?.map((one) => one.label) ?? [] } })
          return
        }
        case 'item/commandExecution/requestApproval':
          signals({ kind: 'asks', ask: id, wanted: { kind: 'command', command: request.params.command ?? request.params.reason ?? 'Command execution' }, line: `codex:${request.params.itemId}` })
          return
        case 'item/fileChange/requestApproval': {
          const item = items.get(request.params.itemId)
          const paths = item?.type === 'fileChange' ? item.changes.map((one) => one.path) : [request.params.grantRoot ?? options.root]
          signals({ kind: 'asks', ask: id, wanted: { kind: 'write', paths }, line: `codex:${request.params.itemId}` })
          return
        }
        case 'item/permissions/requestApproval':
          signals({ kind: 'asks', ask: id, wanted: { kind: 'other', tool: 'additional permissions', detail: `${request.params.reason ?? ''}\n${JSON.stringify(request.params.permissions, null, 2)}` } })
      }
    }
    this.#listeners.set(threadId, {
      closed: (error) => { remembered.clear(); ended('failed', error.message); over = true; left() },
      event: (event) => {
        if (over) return
        switch (event.method) {
          case 'turn/started':
            clearRetry()
            turnId = event.params.turn.id
            if (!active) { active = true; signals({ kind: 'begun' }) }
            if (stopped) void rpc?.request('turn/interrupt', { threadId, turnId }).catch(() => undefined)
            return
          case 'thread/goal/updated':
            signals({ kind: 'goal', goal: shownGoal(event.params.goal), status: event.params.goal.status })
            return
          case 'thread/goal/cleared':
            signals({ kind: 'goal', goal: undefined })
            return
          case 'turn/completed':
            if (turnId !== undefined && event.params.turn.id !== turnId) return
            if (event.params.turn.status === 'failed' && isDraining(event.params.turn.error?.message)) this.#discardConnection(rpc)
            ended(event.params.turn.status === 'completed' ? 'done' : event.params.turn.status === 'interrupted' ? 'stopped' : event.params.turn.error?.codexErrorInfo === 'usageLimitExceeded' ? 'limit' : 'failed', event.params.turn.error?.message)
            return
          case 'item/started':
          case 'item/completed': {
            const item = event.params.item
            // A finished item takes no more deltas or approvals, and a held conversation lives for hours.
            if (event.method === 'item/completed') items.delete(item.id)
            else items.set(item.id, item)
            if (event.method === 'item/completed') {
              const uses = codexSkills(item)
              if (uses.length) signals(...uses)
            }
            if (item.type === 'userMessage') return
            clearRetry()
            const read = codexItem(item, options.root, event.method === 'item/started')
            hear({ items: read, gone: [], signals: item.type === 'agentMessage' ? [{ kind: 'said', text: item.text }] : read[0]?.kind === 'did' ? [{ kind: 'doing', what: read[0].what }] : [] })
            return
          }
          case 'item/agentMessage/delta': {
            clearRetry()
            const before = items.get(event.params.itemId)
            const item: CodexItem = { ...(before?.type === 'agentMessage' ? before : {}), type: 'agentMessage', id: event.params.itemId, text: `${before?.type === 'agentMessage' ? before.text : ''}${event.params.delta}` }
            items.set(item.id, item)
            hear({ items: codexItem(item, options.root), gone: [], signals: [] })
            return
          }
          case 'item/reasoning/summaryTextDelta': {
            clearRetry()
            const before = items.get(event.params.itemId)
            const summary = before?.type === 'reasoning' ? [...before.summary] : []
            const at = event.params.summaryIndex ?? 0
            summary[at] = `${summary[at] ?? ''}${event.params.delta}`
            const item: CodexItem = { type: 'reasoning', id: event.params.itemId, summary, content: [] }
            items.set(item.id, item)
            hear({ items: codexItem(item, options.root), gone: [], signals: [] })
            return
          }
          case 'item/commandExecution/outputDelta': {
            clearRetry()
            const before = items.get(event.params.itemId)
            if (before?.type !== 'commandExecution') return
            const item = { ...before, aggregatedOutput: `${before.aggregatedOutput ?? ''}${event.params.delta}` }
            items.set(item.id, item)
            hear({ items: codexItem(item, options.root, true), gone: [], signals: [] })
            return
          }
          case 'thread/tokenUsage/updated':
            signals({ kind: 'spend', used: event.params.tokenUsage.last.inputTokens + event.params.tokenUsage.last.outputTokens, ...(event.params.tokenUsage.modelContextWindow === null ? {} : { window: event.params.tokenUsage.modelContextWindow }) })
            return
          case 'item/commandExecution/requestApproval':
          case 'item/fileChange/requestApproval':
          case 'item/tool/requestUserInput':
          case 'item/permissions/requestApproval':
          case 'mcpServer/elicitation/request': {
            clearRetry()
            const asked: Asked = { request: event, at: 0, answers: {} }
            requests.set(String(event.id), asked)
            ask(asked)
            return
          }
          case 'serverRequest/resolved': {
            const id = String(event.params.requestId)
            const asked = requests.get(id)
            if (asked === undefined) return
            const card = asked.request.method === 'item/tool/requestUserInput' ? askId(id, asked.at) : id
            requests.delete(id)
            hear({ items: [], gone: [`card:${card}`], signals: [{ kind: 'resolved', ask: card }] })
            return
          }
          case 'error':
            if (event.params.turnId !== undefined && turnId !== undefined && event.params.turnId !== turnId) return
            if (event.params.willRetry && active && !stopped) {
              retrying = true
              signals({ kind: 'retry', text: ['Codex is retrying automatically.', event.params.error.message, event.params.error.additionalDetails].filter(Boolean).join('\n') })
              return
            }
            if (!event.params.willRetry) {
              if (isDraining(event.params.error.message)) this.#discardConnection(rpc)
              ended(event.params.error.codexErrorInfo === 'usageLimitExceeded' ? 'limit' : 'failed', event.params.error.message)
            }
            return
          default:
            if ('id' in event) rpc?.refuse((event as { id: RpcId }).id)
        }
      },
    })
    const ready = this.#connection().then(async (connection) => {
      rpc = connection
      if (over) return
      const { account } = await rpc.request('account/read', { refreshToken: false })
      if (account?.type !== 'chatgpt') throw new Error('Sign in with your ChatGPT plan: run codex login in a terminal.')
      const started = this.#new.get(threadId) ?? (options.resume
        ? await resume(rpc)
        : await rpc.request('thread/start', await this.#options(rpc, options.root, options.mode, options.model)))
      if (started.thread.id !== threadId) {
        const listener = this.#listeners.get(threadId)
        this.#listeners.delete(threadId)
        threadId = started.thread.id
        if (listener !== undefined) this.#listeners.set(threadId, listener)
      }
      if (!options.resume) this.#new.set(threadId, started)
      model = started.model
      const reasoning = started.reasoningEffort ?? started.thread.reasoningEffort
      if (!over) signals({ kind: 'started', session: `codex:${threadId}`, model: started.model, key: false, mode: options.mode, ...(reasoning == null ? {} : { reasoning }) })
    })
    void ready.catch(() => undefined)
    return {
      readyForGoal: async () => {
        await ready
        const connection = await this.#connection()
        if (connection !== rpc) {
          remembered.clear()
          rpc = connection
          await resume(connection)
        }
        stopped = false
      },
      inject: async (text, images = [], before = []) => {
        await ready
        if (over || stopped || !active || turnId === undefined || rpc === undefined || this.#rpc !== rpc) throw new Error('The assistant is no longer working. Your message is still queued.')
        if (requests.size > 0) throw new Error('Answer the assistant before sending this message.')
        const input: CodexInput[] = [
          { type: 'text', text: [...before, text].join('\n\n'), text_elements: [] },
          ...images.map((one): CodexInput => ({ type: 'image', url: `data:${one.media};base64,${one.data}` })),
        ]
        await rpc.request('turn/steer', { threadId, input, expectedTurnId: turnId })
      },
      send: (text, images = [], before = []) => {
        clearRetry()
        active = true
        stopped = false
        void ready.then(async () => {
          if (over || stopped) { ended('stopped'); return }
          const previous = rpc
          const connection = await this.#connection()
          if (connection !== previous) {
            remembered.clear()
            rpc = connection
            await resume(connection)
          }
          if (text.trim() === '/compact') {
            await rpc?.request('thread/compact/start', { threadId })
            return
          }
          const goal = /^\/goal(?:\s+([\s\S]+))?$/.exec(text.trim())?.[1]?.trim()
          if (text.trim() === '/goal' || goal !== undefined) {
            if (goal === undefined) {
              const current = await rpc?.request('thread/goal/get', { threadId })
              signals({ kind: 'goal', goal: shownGoal(current?.goal ?? null), ...(current?.goal == null ? {} : { status: current.goal.status }) })
            } else if (goal.toLowerCase() === 'clear') {
              await rpc?.request('thread/goal/clear', { threadId })
              signals({ kind: 'goal', goal: undefined })
            } else {
              const status = goal.toLowerCase() === 'pause' ? 'paused' : goal.toLowerCase() === 'resume' ? 'active' : undefined
              const current = await rpc?.request('thread/goal/set', { threadId, ...(status === undefined ? { objective: goal } : { status }) })
              if (current !== undefined) signals({ kind: 'goal', goal: shownGoal(current.goal), status: current.goal.status })
            }
            ended('done')
            return
          }
          const input: CodexInput[] = [
            { type: 'text', text: [...before, text].join('\n\n'), text_elements: [] },
            ...images.map((one): CodexInput => ({ type: 'image', url: `data:${one.media};base64,${one.data}` })),
          ]
          if (this.#models.length === 0) await this.models()
          const effort = options.reasoning === '' ? this.#models.find((one) => one.value === model)?.defaultReasoning ?? null : options.reasoning
          const params: RpcParams['turn/start'] = {
            threadId, input, cwd: options.root,
            ...(effort === undefined ? {} : { effort }),
            ...(options.model === undefined ? {} : { model: options.model }),
            approvalPolicy: options.mode === 'manual' ? 'untrusted' : 'on-request',
            approvalsReviewer: options.mode === 'auto' ? 'auto_review' : 'user',
            sandboxPolicy: options.mode === 'plan' ? { type: 'readOnly', networkAccess: false } : { type: 'workspaceWrite', writableRoots: browserBridgeOn() ? [options.root, browserFolder(), computersFolder()] : [options.root, computersFolder()], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
          }
          const response = await rpc?.request('turn/start', params).catch(async (error: Error) => {
            if (isDraining(error.message)) this.#discardConnection(rpc)
            if (error.message !== `thread not found: ${threadId}`) throw error
            if (over || stopped) { ended('stopped'); return }
            if (rpc !== undefined) await resume(rpc)
            if (over || stopped) { ended('stopped'); return }
            return rpc?.request('turn/start', params)
          })
          if (response === undefined) return
          this.#new.delete(threadId)
          if (active && response !== undefined) turnId = response.turn.id
          if (active && stopped && turnId !== undefined) await rpc?.request('turn/interrupt', { threadId, turnId })
          const configured = await rpc?.request('thread/read', { threadId, includeTurns: false }).catch(() => undefined)
          if (!over && configured?.thread.model != null) signals({ kind: 'model', model: configured.thread.model })
          if (!over && configured?.thread.reasoningEffort != null) signals({ kind: 'reasoning', effort: configured.thread.reasoningEffort })
        }).catch((error: Error) => {
          if (isDraining(error.message)) this.#discardConnection(rpc)
          ended('failed', error.message)
        })
      },
      answer: (id, answer) => {
        const key = requests.has(id) ? id : id.slice(0, id.lastIndexOf('#'))
        const asked = requests.get(key)
        if (asked === undefined || rpc === undefined) return
        const request = asked.request
        if (request.method === 'mcpServer/elicitation/request') {
          const response = asked.elicitation === undefined ? undefined : elicitationAnswer(answer, asked.elicitation)
          if (response === undefined) return
          if (response.remember === true && asked.rememberKey !== undefined) remembered.add(asked.rememberKey)
          rpc.reply(request.id, { action: response.action, content: response.content, _meta: response._meta })
        } else if (request.method === 'item/tool/requestUserInput') {
          const question = request.params.questions[asked.at]
          if (question === undefined) return
          asked.answers[question.id] = { answers: [answer] }
          asked.at += 1
          if (asked.at < request.params.questions.length) { ask(asked); return }
          rpc.reply(request.id, { answers: asked.answers })
        } else if (request.method === 'item/permissions/requestApproval') {
          const { network, fileSystem } = request.params.permissions
          rpc.reply(request.id, { permissions: answer === 'no' ? {} : { ...(network === null ? {} : { network }), ...(fileSystem === null ? {} : { fileSystem }) }, scope: answer === 'session' ? 'session' : 'turn' })
        } else {
          rpc.reply(request.id, { decision: answer === 'no' ? 'decline' : answer === 'session' ? 'acceptForSession' : 'accept' })
        }
        requests.delete(key)
      },
      stop: () => {
        clearRetry()
        stopped = true
        remembered.clear()
        clearRequests()
        if (turnId !== undefined) void rpc?.request('turn/interrupt', { threadId, turnId }).catch((error: Error) => ended('failed', error.message))
      },
      end: async () => {
        if (over) return
        clearRetry()
        over = true
        remembered.clear()
        clearRequests()
        this.#listeners.delete(threadId)
        if (active && turnId !== undefined) await rpc?.request('turn/interrupt', { threadId, turnId }).catch(() => undefined)
        await ready.catch(() => undefined)
        if (!this.#new.has(threadId)) await rpc?.request('thread/unsubscribe', { threadId }).catch(() => undefined)
        left()
      },
    }
  }

  dispose(): void {
    this.#rpc?.dispose()
  }
}
