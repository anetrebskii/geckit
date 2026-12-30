export type { LlmProvider, ProviderFork, ProviderGoal, ProviderLimits, ProviderRow, ProviderTaskRow } from './provider'
export type { SkillReport } from './skill-events'
export type { ProviderSignIn } from './sign-in'
export type { Driver, Heard, Signal } from './heard'
export type { TaskUsageReader } from './task-usage'
export type { TaskUsageItem, TaskUsagePage, TaskUsageQuery, TaskUsageTokens } from '../../shared/task-usage'
export type { ClaudeOptions as ProviderSessionOptions } from './claude'
export type { Conversation as ProviderConversation } from './disk'
export type { ClaudeModel as ProviderModel, ClaudeAccount as ProviderAccount, ClaudeProgram as ProviderProgram, ModelPricing, ProviderQuota, ProviderUsage, SessionSpend } from '../../shared/api'
export type { LlmProviderInfo, LlmProviderId } from '../../shared/providers'

export type PluginLogLevel = 'debug' | 'info' | 'warn' | 'error'
export type PluginLogValue = string | number | boolean | null
export interface PluginLogFields {
  readonly [key: string]: PluginLogValue
}
export interface PluginLogger {
  readonly path: string
  write(level: PluginLogLevel, event: string, fields?: PluginLogFields): void
}
export interface PluginContext {
  readonly log: PluginLogger
}
