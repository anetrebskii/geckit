import { SESSION_MODES } from './api'
import type { ClaudeTransport, ReasoningEffort, SessionMessage, SessionMode, SessionProvider, Settings } from './api'

export type LlmProviderId = 'codex' | 'claude-stream' | 'claude-tmux' | `plugin:${string}`

export interface LlmProviderInfo {
  readonly id: LlmProviderId
  readonly family: SessionProvider
  readonly transport?: ClaudeTransport | undefined
  readonly name: string
  readonly shortName: string
  readonly icon: string
  readonly iconPath?: string
  readonly browser: 'codex' | 'claude' | 'none'
  readonly loginCommand: string
  readonly planName: string
  /** Explicit opt-in only for drivers that interpret this as a native command. */
  readonly compactCommand?: '/compact'
  readonly resumeCommand?: string
  readonly source?: string
  readonly localOnly?: boolean
  readonly replaces?: 'codex'
  readonly runtime?: 'codex'
  readonly instructions?: 'claude' | 'codex' | 'own'
  /** The modes it offers, in order, each with what it means there; absent offers all three in GeckIt's words. */
  readonly modes?: readonly ProviderMode[]
}

export interface ProviderMode {
  readonly mode: SessionMode
  readonly says: string
}

export interface PluginUpdateResult {
  readonly ready: readonly string[]
  readonly failed: readonly string[]
}

export type ProviderPluginFailure = Partial<Pick<LlmProviderInfo, 'id' | 'source'>> & Pick<LlmProviderInfo, 'name' | 'icon'> & {
  readonly error: string
}

const CLAUDE_STREAM: LlmProviderInfo = {
  id: 'claude-stream', family: 'claude', transport: 'stream', name: 'Claude Code', shortName: 'Claude', icon: 'claude', browser: 'claude', loginCommand: 'claude auth login', planName: 'Claude',
  modes: [
    { mode: 'manual', says: 'Asks before it runs or changes anything.' },
    { mode: 'auto', says: "Claude Code's auto mode: its safety check lets routine work through and stops what looks risky." },
    { mode: 'plan', says: 'Reads and proposes. Changes nothing.' },
  ],
}
const CODEX_MODES: readonly ProviderMode[] = [
  { mode: 'manual', says: 'Asks before running untrusted commands. Uses a sandbox.' },
  { mode: 'auto', says: 'Works in a sandbox. Codex reviews requests for more access.' },
  { mode: 'plan', says: 'Reads and proposes. Changes nothing.' },
]
const CODEX: LlmProviderInfo = { id: 'codex', family: 'codex', transport: undefined, name: 'Codex', shortName: 'Codex', icon: 'codex', browser: 'codex', loginCommand: 'codex login', planName: 'ChatGPT', localOnly: true, runtime: 'codex', modes: CODEX_MODES }

export const LLM_PROVIDERS: readonly LlmProviderInfo[] = [CLAUDE_STREAM, CODEX]

export const instructionsFor = (provider: LlmProviderInfo): 'claude' | 'codex' | 'own' =>
  provider.instructions ?? (provider.family === 'claude' ? 'claude' : provider.runtime === 'codex' ? 'codex' : 'own')

export const independentProviderInfo = (provider: LlmProviderInfo): LlmProviderInfo => {
  if (provider.id === 'plugin:minimax-tmux' && provider.icon === 'terminal' && provider.iconPath === undefined) {
    return { ...provider, icon: 'minimax' }
  }
  if (provider.id === 'plugin:opencode-llama' && provider.icon === 'opencode-llama') {
    const { iconPath: _iconPath, ...info } = provider
    return { ...info, icon: 'ollama' }
  }
  if (provider.family !== 'claude' && provider.family !== 'codex') return provider
  const { replaces: _replaces, transport: _transport, ...info } = provider
  const id = provider.id === 'claude-tmux' ? 'plugin:claude-tmux' : provider.id
  if (id === 'codex' || id === 'claude-stream') throw new Error('Library providers need an independent ID.')
  return { ...info, id, family: id, instructions: provider.instructions ?? provider.family, ...(provider.family === 'codex' ? { runtime: 'codex' } : { shortName: 'Claude tmux', icon: 'tmux', resumeCommand: 'claude --resume {id}' }) }
}

export const selectableProviders = (settings: Pick<Settings, 'chatProviders' | 'providerPlugins'>): readonly LlmProviderInfo[] =>
  [...LLM_PROVIDERS, ...settings.providerPlugins.map(independentProviderInfo)].filter((one) => settings.chatProviders.includes(one.family))

let installed: readonly LlmProviderInfo[] = []
let iconPaths = new Map<string, string>()

export const registerProviderInfo = (providers: readonly LlmProviderInfo[]): void => {
  if (installed === providers) return
  installed = providers
  iconPaths = new Map(providers.flatMap((one) => one.iconPath === undefined ? [] : [[one.icon, one.iconPath] as const]))
}

export const providerIconPath = (name: string): string | undefined => iconPaths.get(name)

export const modelVersion = (id: string): string | undefined => {
  const match = /^(?:claude-[a-z]+-|gpt-)(\d+)(?:[-.](\d+))?(?:-|\[|$)/.exec(id)
  return match === null ? undefined : [match[1], match[2]].filter((part) => part !== undefined).join('.')
}

export const llmProviderId = (family: SessionProvider, _transport: ClaudeTransport = 'stream'): LlmProviderId =>
  family === 'codex' ? 'codex' : family === 'claude' ? 'claude-stream' : family

export const llmProviderInfo = (family: SessionProvider, _transport: ClaudeTransport = 'stream', plugins: readonly LlmProviderInfo[] = installed): LlmProviderInfo =>
  family === 'codex' ? CODEX : family === 'claude' ? CLAUDE_STREAM : plugins.map(independentProviderInfo).find((one) => one.family === family) ?? {
    id: family, family, transport: undefined, name: family.slice('plugin:'.length), shortName: family.slice('plugin:'.length), icon: 'terminal', browser: 'none', loginCommand: '', planName: '',
  }

/** The mode choices a provider offers, labelled by GeckIt and explained by the provider. */
export const providerModes = (info: LlmProviderInfo): readonly { mode: SessionMode; label: string; why: string }[] => {
  const own = info.modes ?? (info.runtime === 'codex' ? CODEX_MODES : undefined)
  if (own === undefined || own.length === 0) return SESSION_MODES
  return own.flatMap((one) => SESSION_MODES.filter((mode) => mode.mode === one.mode).map((mode) => ({ ...mode, why: one.says })))
}

export const isCodexProvider = (family: SessionProvider): boolean => family === 'codex' || llmProviderInfo(family).runtime === 'codex'

export function modelSelection(model: SessionMessage['model'], reasoning: SessionMessage['reasoning']): Pick<SessionMessage, 'model' | 'reasoning'> {
  return {
    ...(model === undefined ? {} : { model }),
    ...(reasoning === undefined ? {} : { reasoning }),
  }
}

type ModelSettings = Pick<Settings, 'chatModel' | 'codexModel' | 'providerModels'>

export const providerModel = (settings: ModelSettings, provider: SessionProvider): string =>
  provider === 'claude' ? settings.chatModel : provider === 'codex' ? settings.codexModel : settings.providerModels.find((one) => one.provider === provider)?.model ?? ''

export const modelPreference = (settings: ModelSettings, provider: SessionProvider, model: string): Partial<ModelSettings> =>
  provider === 'claude' ? { chatModel: model } : provider === 'codex' ? { codexModel: model } : {
    providerModels: [...settings.providerModels.filter((one) => one.provider !== provider), { provider, model }],
  }

type ReasoningSettings = Pick<Settings, 'codexReasoning' | 'providerReasoning'>

export const providerReasoning = (settings: ReasoningSettings, provider: SessionProvider): SessionMessage['reasoning'] =>
  isCodexProvider(provider) ? settings.codexReasoning : settings.providerReasoning?.find((one) => one.provider === provider)?.reasoning

export const reasoningPreference = (settings: ReasoningSettings, provider: SessionProvider, reasoning: NonNullable<SessionMessage['reasoning']>): Partial<ReasoningSettings> =>
  isCodexProvider(provider) ? { codexReasoning: reasoning } : {
    providerReasoning: [...(settings.providerReasoning ?? []).filter((one) => one.provider !== provider), { provider, reasoning }],
  }

export const isClaudeEffort = (value: string | undefined): value is ReasoningEffort =>
  value === 'low' || value === 'medium' || value === 'high' || value === 'xhigh' || value === 'max'
