import type { Settings, Shortcut } from './api'
import type { Employee } from './employees'
import type { ManagerConfig } from './manager'

export const PREFERENCE_SECTIONS = {
  general: ['theme', 'nativeLanguage', 'secondLanguage', 'analytics', 'analyticsAsked', 'sendErrors', 'showGecko', 'autoUpdate', 'updateChannel', 'anywhereOff', 'flashFor', 'soundFor', 'autoCompactIdle', 'goalWorkMinutes', 'workingAtOnce', 'welcomed', 'managerAvatar'],
  assistants: ['correctPlanModel', 'correctProvider', 'correctCodexModel', 'chatModel', 'providerModels', 'chatTransport', 'chatProvider', 'chatProviders', 'providerPlugins', 'providerAutoUpdate', 'codexModel', 'codexReasoning', 'providerReasoning', 'chatMode'],
  projects: ['projects', 'projectAssistants', 'newTaskRoot', 'profiles', 'profile', 'projectColors', 'chatAll', 'chatProjects', 'employeeFilter'],
  conversation: ['chatGrouping', 'chatView', 'scheduledView', 'chatPlace', 'navNames', 'conversationPlace', 'boardHeight', 'boardColumns', 'boardChildren', 'openWith', 'chatBounds', 'panelBounds', 'geckoBounds', 'sidebarWidth'],
  speech: ['microphoneDeviceId'],
  integrations: ['browserNames', 'guideClaude', 'guideCodex', 'guidePlugins', 'chromeBridge', 'chromeBridgeDefault', 'phone', 'vpnIpCheck', 'vpnAllowedIps', 'channels', 'channelAutoUpdate'],
} as const satisfies { readonly [section: string]: readonly (keyof Settings)[] }

export const LOCAL_SETTINGS = ['audioDevices', 'client', 'transcriptions', 'favorites', 'phoneKey', 'progressOrder', 'columnOrders', 'providerUpdatesReady', 'providerRemovalPending', 'conversationWindows', 'taskTags', 'tagFilter'] as const satisfies readonly (keyof Settings)[]

type ShortcutHistory = Pick<Shortcut, 'id' | 'since' | 'lastRun' | 'lastSession' | 'runSessions'>
export type ConfiguredShortcut = Omit<Shortcut, Exclude<keyof ShortcutHistory, 'id'>>
export interface ShortcutVersion {
  readonly version: number
  readonly recordedAt: number
  readonly shortcut: ConfiguredShortcut
}
export type LocalSettings = Partial<Pick<Settings, typeof LOCAL_SETTINGS[number]>> & { readonly shortcutHistory?: readonly ShortcutHistory[] }
type PreferenceSections = { readonly [Section in keyof typeof PREFERENCE_SECTIONS]?: Partial<Pick<Settings, typeof PREFERENCE_SECTIONS[Section][number]>> }

export type Configuration = PreferenceSections & Partial<Pick<Settings, 'hosts' | 'phrases' | 'checklists'>> & {
  readonly version: 1
  readonly shortcuts?: readonly ConfiguredShortcut[]
  readonly employees?: readonly Employee[]
  readonly manager?: Partial<ManagerConfig>
}

// The people are kept apart, in `core/identities.ts`.
type CoveredSettings = 'people' | typeof PREFERENCE_SECTIONS[keyof typeof PREFERENCE_SECTIONS][number] | typeof LOCAL_SETTINGS[number] | 'shortcuts' | 'hosts' | 'phrases' | 'checklists' | 'calendarTimeZone' | 'calendarRecurrenceVersion' | 'cronStartWindowVersion' | 'promptKindsVersion' | 'managerShortcutsVersion' | 'shortcutDestinationsVersion' | 'shortcutVersions'
export type UnsectionedSettings = Exclude<keyof Settings, CoveredSettings>
