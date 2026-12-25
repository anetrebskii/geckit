import type { CodexRateLimit, ReasoningEffort, SessionGoal, SessionItem, SessionMode } from '../../shared/api'

export type RpcId = string | number
export type { Json } from '../../shared/elicitation'
import type { Elicitation, Json } from '../../shared/elicitation'
import { fill, PROMPTS } from '../../prompts/prompts'

export type CodexElicitationParams = Pick<RpcParams['turn/interrupt'], 'threadId'> & Pick<Elicitation, 'serverName' | 'message'> & { turnId: string | null; _meta: Json | null } & (
  | { mode: 'form' | 'openai/form' | 'openaiForm'; requestedSchema: Json }
  | { mode: 'url'; url: string; elicitationId: string }
)

export interface CodexThread {
  id: string
  cwd: string
  preview: string
  name: string | null
  model: string | null
  reasoningEffort?: ReasoningEffort | null
  path: string | null
  updatedAt: number
  turns: CodexTurn[]
}

export interface CodexTurn {
  id: string
  status: 'inProgress' | 'completed' | 'interrupted' | 'failed'
  error: { message: string; codexErrorInfo?: unknown } | null
  startedAt: number | null
  items: CodexItem[]
}

export type CodexInput = { type: 'skill'; name: string; path: string } | { type: 'text'; text: string; text_elements: [] } | { type: 'image'; url: string }

export interface CodexGoal {
  threadId: string
  objective: string
  status: 'active' | 'paused' | 'blocked' | 'usageLimited' | 'budgetLimited' | 'complete'
  tokenBudget: number | null
  tokensUsed: number
  timeUsedSeconds: number
  createdAt: number
  updatedAt: number
}

export function stoppedCodexGoal(status: CodexGoal['status'] | undefined): boolean {
  return status === 'blocked' || status === 'budgetLimited' || status === 'usageLimited'
}

export function nativeSessionGoal(goal: SessionGoal | undefined, status: CodexGoal['status'] | undefined): SessionGoal | undefined {
  if (status === 'complete' || goal === undefined) return undefined
  if (status === undefined) return goal
  const state = status === 'paused' ? 'paused' : stoppedCodexGoal(status) ? 'stopped' : undefined
  if (goal.state === state) return goal
  const { state: _state, ...rest } = goal
  return state === undefined ? rest : { ...rest, state }
}

export type CodexItem =
  | { type: 'userMessage'; id: string; content: CodexInput[] }
  | { type: 'agentMessage'; id: string; text: string; phase?: Extract<SessionItem, { kind: 'theirs' }>['phase'] | null }
  | { type: 'plan'; id: string; text: string }
  | { type: 'reasoning'; id: string; summary: string[]; content: string[] }
  | { type: 'commandExecution'; id: string; command: string; cwd: string; commandActions?: readonly { type: string; path?: string }[]; aggregatedOutput: string | null; status: string; exitCode: number | null }
  | { type: 'fileChange'; id: string; changes: { path: string; diff: string }[]; status: string }
  | { type: 'mcpToolCall'; id: string; server: string; tool: string; arguments: Json; result: Json; error: { message: string } | null; status: string }
  | { type: 'webSearch'; id: string; query: string }
  | { type: 'contextCompaction'; id: string }

export interface ThreadOptions {
  cwd: string
  model?: string
  developerInstructions?: string
  modelProvider: 'openai'
  approvalPolicy: 'untrusted' | 'on-request'
  approvalsReviewer: 'user' | 'auto_review'
  sandbox: 'read-only' | 'workspace-write'
}

export function codexOptions(root: string, mode: SessionMode, model?: string, sourceInstructions = true): ThreadOptions {
  const guide = sourceInstructions ? process.env['GECKIT_SOURCE_CODEX_GUIDE'] : undefined
  return {
    cwd: root,
    ...(guide === undefined ? {} : { developerInstructions: guide === '' ? '' : fill(PROMPTS.source.guide, { guide: JSON.stringify(guide) }) }),
    ...(model === undefined ? {} : { model }),
    modelProvider: 'openai',
    approvalPolicy: mode === 'manual' ? 'untrusted' : 'on-request',
    approvalsReviewer: mode === 'auto' ? 'auto_review' : 'user',
    sandbox: mode === 'plan' ? 'read-only' : 'workspace-write',
  }
}

export interface RpcParams {
  initialize: { clientInfo: { name: string; title: string; version: string }; capabilities: { experimentalApi: boolean } }
  'account/read': { refreshToken: boolean }
  'config/read': Pick<ThreadOptions, 'cwd'> & { includeLayers: boolean }
  'account/rateLimits/read': Record<string, never>
  'model/list': { cursor?: string | null }
  'thread/start': ThreadOptions & { ephemeral?: boolean; baseInstructions?: string; config?: { web_search: 'disabled'; features: { shell_tool: false; unified_exec: false } } }
  'thread/resume': ThreadOptions & { threadId: string; excludeTurns: boolean }
  'thread/fork': ThreadOptions & { threadId: string; lastTurnId?: string; excludeTurns: boolean }
  'thread/list': { cwd: string[]; cursor?: string | null; limit: number; sortKey: 'updated_at'; sourceKinds: string[]; useStateDbOnly?: boolean }
  'thread/read': { threadId: string; includeTurns: boolean }
  'thread/turns/list': { threadId: string; cursor?: string | null; limit: number; sortDirection: 'asc' | 'desc'; itemsView: 'full' }
  'thread/name/set': { threadId: string; name: string }
  'thread/goal/set': { threadId: string; objective?: string; status?: CodexGoal['status'] }
  'thread/goal/get': { threadId: string }
  'thread/goal/clear': { threadId: string }
  'thread/delete': { threadId: string }
  'thread/unsubscribe': { threadId: string }
  'thread/compact/start': { threadId: string }
  'turn/start': { threadId: string; input: CodexInput[]; cwd: string; model?: string; effort?: ReasoningEffort | null; approvalPolicy: ThreadOptions['approvalPolicy']; approvalsReviewer: ThreadOptions['approvalsReviewer']; sandboxPolicy: { type: 'readOnly'; networkAccess: boolean } | { type: 'workspaceWrite'; writableRoots: string[]; networkAccess: boolean; excludeTmpdirEnvVar: boolean; excludeSlashTmp: boolean } }
  'turn/interrupt': { threadId: string; turnId: string }
  'turn/steer': Pick<RpcParams['turn/start'], 'threadId' | 'input'> & { expectedTurnId: CodexTurn['id'] }
}

export interface RpcResults {
  initialize: { userAgent: string }
  'config/read': { config: { developer_instructions?: string | null } }
  'account/read': { account: { type: 'chatgpt'; email: string | null; planType: string } | { type: 'apiKey' | 'amazonBedrock' } | null }
  'account/rateLimits/read': { rateLimits: CodexRateLimit; rateLimitsByLimitId?: Record<string, CodexRateLimit> | null }
  'model/list': { data: { model: string; displayName: string; description: string; hidden: boolean; supportedReasoningEfforts?: { reasoningEffort: ReasoningEffort; description: string }[]; defaultReasoningEffort?: ReasoningEffort; isDefault?: boolean }[]; nextCursor: string | null }
  'thread/start': { thread: CodexThread; model: string; reasoningEffort?: ReasoningEffort | null }
  'thread/resume': RpcResults['thread/start']
  'thread/fork': RpcResults['thread/start']
  'thread/list': { data: CodexThread[]; nextCursor: string | null }
  'thread/read': { thread: CodexThread }
  'thread/turns/list': { data: CodexTurn[]; nextCursor: string | null }
  'thread/name/set': object
  'thread/goal/set': { goal: CodexGoal }
  'thread/goal/get': { goal: CodexGoal | null }
  'thread/goal/clear': { cleared: boolean }
  'thread/delete': object
  'thread/unsubscribe': object
  'thread/compact/start': object
  'turn/start': { turn: CodexTurn }
  'turn/interrupt': object
  'turn/steer': Pick<RpcParams['turn/interrupt'], 'turnId'>
}

export interface CodexQuestion {
  id: string
  question: string
  options: { label: string; description: string }[] | null
}

export type CodexEvent =
  | { method: 'account/rateLimits/updated'; params: { rateLimits: CodexRateLimit; threadId?: never } }
  | { method: 'thread/goal/updated'; params: { threadId: string; turnId: string | null; goal: CodexGoal } }
  | { method: 'thread/goal/cleared'; params: { threadId: string } }
  | { method: 'item/started' | 'item/completed'; params: { threadId: string; item: CodexItem } }
  | { method: 'item/agentMessage/delta' | 'item/reasoning/summaryTextDelta' | 'item/commandExecution/outputDelta'; params: { threadId: string; itemId: string; delta: string; summaryIndex?: number } }
  | { method: 'turn/started' | 'turn/completed'; params: { threadId: string; turn: CodexTurn } }
  | { method: 'thread/tokenUsage/updated'; params: { threadId: string; tokenUsage: { last: { inputTokens: number; outputTokens: number }; modelContextWindow: number | null } } }
  | { method: 'item/commandExecution/requestApproval'; id: RpcId; params: { threadId: string; itemId: string; command?: string; reason?: string } }
  | { method: 'item/fileChange/requestApproval'; id: RpcId; params: { threadId: string; itemId: string; reason?: string; grantRoot?: string } }
  | { method: 'item/tool/requestUserInput'; id: RpcId; params: { threadId: string; itemId: string; questions: CodexQuestion[] } }
  | { method: 'item/permissions/requestApproval'; id: RpcId; params: { threadId: string; itemId: string; reason: string | null; permissions: { network: { enabled: boolean | null } | null; fileSystem: { read: string[] | null; write: string[] | null; entries?: Json[] } | null } } }
  | { method: 'mcpServer/elicitation/request'; id: RpcId; params: CodexElicitationParams }
  | { method: 'serverRequest/resolved'; params: { threadId: string; requestId: RpcId } }
  | { method: 'error'; params: { threadId: string; turnId?: string; error: { message: string; additionalDetails?: string | null; codexErrorInfo?: unknown }; willRetry: boolean } }

export type ApprovalEvent = Extract<CodexEvent, { id: RpcId }>
