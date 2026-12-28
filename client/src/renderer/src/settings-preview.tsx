import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { DEFAULT_SETTINGS } from '../../shared/api'
import type { BrowserProxy, BrowserProxySettings, ClaudeAccount, SessionProvider, Settings } from '../../shared/api'
import type { LlmProviderInfo, ProviderPluginFailure } from '../../shared/providers'
import type { ChannelChange, ChannelSetting, ChannelsView } from '../../shared/channels'
import { registerProviderInfo } from '../../shared/providers'
import { DEFAULT_MANAGER_CONFIG } from '../../shared/manager'
import type { TelegramAction, TelegramView } from '../../shared/telegram'
import type { DiscordPerson, DiscordSetupView } from '../../shared/discord'
import { telegramSettings } from '../../main/channels/telegram-settings'
import { discordSettings } from '../../main/channels/discord-settings'
import type { ChannelScreenRequest } from '../../shared/channel-ui'
import type { Json } from '../../main/channels/channel-api'
import type { SecretEntry, SecretMetadata } from '../../shared/secrets'
import type { SealedValue } from '../../shared/secret-seal'
import './styles.css'
import './chat/phone-home.css'

Object.assign(window, { geckit: { platform: 'darwin', home: '/Users/alex' } })
const query = new URLSearchParams(location.search)
const theme = query.get('theme') === 'light' ? 'light' : 'dark'
if (query.has('phone')) document.documentElement.classList.add('phone')
const claudeTmux: LlmProviderInfo = { id: 'plugin:claude-tmux', family: 'plugin:claude-tmux', name: 'Claude Code (tmux)', shortName: 'Claude tmux', icon: 'tmux', browser: 'claude', loginCommand: 'claude auth login', planName: 'Claude', localOnly: true, instructions: 'claude', source: 'https://github.com/example/geckit-claude-tmux' }
const sourceLibraries: readonly LlmProviderInfo[] = query.has('libraries') ? [
  { id: 'plugin:codex-mirror', family: 'plugin:codex-mirror', name: 'Codex Mirror', shortName: 'Mirror', icon: 'codex-mirror', iconPath: 'M8 1.8 14.2 8 8 14.2 1.8 8Z M8 4.6 11.4 8 8 11.4 4.6 8Z', browser: 'codex', loginCommand: 'codex login', planName: 'ChatGPT', runtime: 'codex', source: 'https://github.com/anetrebskii/geckit-codex-mirror' },
  { id: 'plugin:kimi', family: 'plugin:kimi', name: 'Kimi Code', shortName: 'Kimi', icon: 'terminal', browser: 'none', loginCommand: 'kimi login', planName: 'Kimi', source: 'https://github.com/example/geckit-kimi' },
  query.has('legacy') ? { ...claudeTmux, id: 'claude-tmux', family: 'claude', transport: 'tmux' } : claudeTmux,
 ] : []
const libraries = sourceLibraries.filter((one) => !(query.has('failed') && one.id === 'plugin:claude-tmux'))
const failedLibraries: readonly ProviderPluginFailure[] = query.has('failed') ? [{ id: 'plugin:claude-tmux', name: 'Claude Code (tmux)', icon: 'tmux', source: 'https://github.com/anetrebskii/geckit-claude-tmux', error: 'Plugin does not implement LlmProvider.' }] : []
registerProviderInfo(libraries)
document.documentElement.dataset.theme = theme
Object.assign(window.geckit, { chat: { openLink: () => undefined, getProviderPluginFailures: async (): Promise<readonly ProviderPluginFailure[]> => failedLibraries, account: async (provider: SessionProvider): Promise<ClaudeAccount> => ({ provider, here: true, signedIn: true, plan: provider === 'codex' ? 'Plus' : 'Max', program: { version: 'preview' }, usage: { quotas: [{ id: 'five-hour', name: '5h', part: 0.24 }, { id: 'week', name: 'Week', part: 0.63 }], measuredAt: Date.now() } }), onAccount: () => () => undefined } })

// Settings, Voice mode: ?cartesia=saved for a stored key, ?vad=downloading|failed.
let cartesiaVoice: string | null = query.get('cartesia') === 'saved' ? '' : null
const vadState = query.get('vad') ?? 'ready'
Object.assign(window.geckit, {
  vad: { install: async () => ({ state: vadState, received: 1_100_000, total: 2_300_000 }), onModel: () => () => undefined },
  cartesia: { voice: async () => cartesiaVoice, save: async (_key: string, voice: string) => { cartesiaVoice = voice }, remove: async () => { cartesiaVoice = null }, speak: async () => { throw new Error('Preview has no audio.') }, stop: () => undefined },
})

const PREVIEW_CHECKLISTS: Settings['checklists'] = [
  { id: 'c1', name: 'Feature flow', root: '/Users/alex/Projects/app', isDefault: true, items: [
    { id: 'i1', title: 'UX doc approved', description: 'docs/ux has the change and Alex said yes', check: 'person' },
    { id: 'i2', title: 'Tests pass', check: 'command', command: 'npm test' },
    { id: 'i3', title: 'Lint clean', check: 'command', command: 'npm run lint', final: true },
    { id: 'i4', title: 'UI checked in light and dark', check: 'review' },
    { id: 'i5', title: 'Pushed to main', check: 'none' },
  ] },
  { id: 'c2', name: 'Bug fix', items: [
    { id: 'j1', title: 'Cause found and reproduced', check: 'review' },
    { id: 'j2', title: 'Regression test fails before the fix and passes after', check: 'command', command: 'npm test' },
  ] },
  { id: 'c3', name: 'Release notes', items: [{ id: 'k1', title: 'Changelog has every merged PR since the last tag', check: 'none' }] },
]
const chrome = query.get('chrome') ?? 'waiting'
let chromeConnected = chrome === 'connected'
let chromeReceived = ['ready', 'kept', 'connected'].includes(chrome) ? 2_497_281_120 : 1_210_000_000
let chromeModel = chrome === 'absent' ? false : true
const previewLocation = { defaults: { timezone: 'America/New_York' }, overrides: {} }
let previewProxyDefault: BrowserProxy | undefined = query.has('proxy') ? { server: 'http://gate.example-proxy.com:7000', secret: 'proxy-defaults' } : undefined
let testProfiles: { name: string; open: boolean; locationSettings?: typeof previewLocation; proxySettings?: BrowserProxySettings }[] = [{ name: 'store', open: true }, { name: 'staging', open: false }]
const withProxy = (): typeof testProfiles => testProfiles.map((one) => ({ ...one, locationSettings: previewLocation, proxySettings: { ...(one.proxySettings?.own === undefined ? {} : { own: one.proxySettings.own }), ...(previewProxyDefault === undefined ? {} : { inherited: previewProxyDefault }) } }))
// Settings, Phone: a fixed code and a drawn stand-in for its QR.
const qrCells = Array.from({ length: 21 * 21 }, (_one, index) => ((index * 7919) % 13) < 6 ? `<rect x="${String(index % 21)}" y="${String(Math.floor(index / 21))}" width="1" height="1"/>` : '').join('')
Object.assign(window.geckit, { phone: { state: async () => ({ count: 0, devices: query.has('empty') ? [] : [{ id: '3f2a9c11-a', name: 'iPhone', created: Date.now() - 20 * 86_400_000, seen: Date.now() - 60_000, live: true, address: '203.0.113.7' }, { id: '77b0de11-b', name: 'Mac', address: '2001:db8:85a3:8d3:1319:8a2e:370:7348', created: Date.now() - 3 * 86_400_000, seen: Date.now() - 3 * 3_600_000, live: false }, { id: 'c41d0811-c', name: 'GeckIt client', created: Date.now() - 16 * 86_400_000, live: false }], code: '9cXYKItqnkWMRyQ-Xb8NOUoktqzNY65vMWSvA8QIDtc', qr: `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21" shape-rendering="crispEdges">${qrCells}</svg>`)}` }), onState: () => () => undefined, newCode: () => undefined, hideCode: () => undefined, remove: () => undefined } })
Object.assign(window.geckit, { browser: {
  state: async () => {
    if (chrome === 'downloading' || chrome === 'waiting') chromeReceived = Math.min(2_497_281_120, chromeReceived + 90_000_000)
    const done = chromeReceived >= 2_497_281_120
    return { supported: !['windows', 'windows-on'].includes(chrome), connected: chromeConnected, folder: '/Users/alex/.geckit/chrome-extension', modelServer: chrome !== 'noserver', model: !chromeModel ? { state: 'absent', received: 0, total: 2_497_281_120 } : chrome === 'failed' ? { state: 'failed', received: 640_000_000, total: 2_497_281_120, error: 'Model download answered 503' } : { state: done ? 'ready' : 'downloading', received: chromeReceived, total: 2_497_281_120 }, testing: { supported: true, version: '142.0.7444.175', locationDefaults: previewLocation, proxyDefaults: previewProxyDefault === undefined ? {} : { own: previewProxyDefault }, profiles: withProxy() } }
  },
  fetchModel: async () => undefined,
  deleteModel: async () => { chromeModel = false },
  openTest: async (name: string) => { testProfiles = testProfiles.map((one) => one.name === name ? { ...one, open: true } : one) },
  deleteTest: async (name: string) => { testProfiles = testProfiles.filter((one) => one.name !== name) },
  openFolder: async () => { setTimeout(() => { chromeConnected = true }, 3000) },
  locationSettings: async () => undefined,
  proxySettings: async (name: string | null, proxy: BrowserProxy | null) => {
    if (name === null) previewProxyDefault = proxy ?? undefined
    else testProfiles = testProfiles.map((one) => one.name === name ? { ...one, proxySettings: proxy === null ? {} : { own: proxy } } : one)
  },
} })

const slackInfo: ChannelSetting['info'] = { id: 'channel:slack', name: 'Slack', icon: 'slack', source: 'https://github.com/example/geckit-slack', fields: [{ key: 'botToken', label: 'Bot token', type: 'secret', required: true, help: 'xoxb-, from OAuth and Permissions. Scopes: app_mentions:read, chat:write, im:history, mpim:history, channels:history, groups:history, users:read, files:read, files:write.' }, { key: 'appToken', label: 'App token', type: 'secret', required: true, help: 'xapp-, with connections:write.' }] }
let channelSettings: readonly ChannelSetting[] = query.has('channels') ? [{ info: slackInfo, enabled: query.get('channels') !== 'off', projects: ['/Users/alex/Projects/app'], manager: false, config: { allow: ['U012ABC'] } }] : []
let channelView: ChannelsView = { channels: channelSettings.map((one): ChannelsView['channels'][number] => ({ id: one.info.id, name: one.info.name, icon: one.info.icon, source: one.info.source ?? '', state: query.get('channels') === 'off' ? 'off' : query.get('channels') === 'failed' ? 'failed' : 'connected', ...(query.get('channels') === 'failed' ? { says: 'Slack refused the app token: invalid_auth' } : { says: 'Listening in 3 channels' }), secrets: query.get('channels') === 'off' ? [] : ['botToken', 'appToken'], conversations: 4, threads: 3, builtIn: true, asks: query.has('abilities') ? ['control', 'files', 'shares'] : ['files'], grants: query.has('abilities') ? ['files'] : ['files'] })), failures: query.has('channelFailed') ? [{ id: 'channel:jira', name: 'Jira', source: 'https://github.com/example/geckit-jira', error: 'Channel library must export create().' }] : [] }
const discord = query.get('discord')
const discordInfo: ChannelSetting['info'] = { id: 'channel:discord', name: 'Discord', icon: 'discord', fields: [{ key: 'botToken', label: 'Bot token', type: 'secret', required: true }, { key: 'allow', label: 'People who may write', type: 'list', required: true }] }
let discordToken = discord !== null && discord !== 'new'
const discordSetup = discord === 'connected' || discord === 'failed' || discord === 'reconnecting'
if (discord !== null) {
  channelSettings = [...channelSettings, { info: discordInfo, enabled: discordSetup, projects: ['/Users/alex/Projects/app'], manager: discordSetup, config: discordSetup ? { allow: ['301234567890123456', '309999999999999999'], places: discord === 'connected' ? ['412000000000000001'] : [] } : {} }]
  channelView = { ...channelView, channels: [...channelView.channels, { id: 'channel:discord', name: 'Discord', icon: 'discord', state: discord === 'connected' ? 'connected' : discord === 'failed' ? 'failed' : discord === 'reconnecting' ? 'starting' : 'off', ...(discord === 'connected' ? { says: 'As GeckIt Bot' } : discord === 'failed' ? { says: 'Message Content Intent is off for this bot. Turn it on in the Discord Developer Portal, Bot, then turn Discord on again.' } : discord === 'reconnecting' ? { says: 'Reconnecting to Discord' } : {}), secrets: discordToken ? ['botToken'] : [], conversations: 0, threads: discord === 'connected' ? 2 : 0, builtIn: true }] }
}
const discordPeople = (ids: readonly string[]): readonly DiscordPerson[] => ids.map((id) => id === '301234567890123456' ? { id, found: true as const, name: 'Alex Netrebskii', handle: 'anetrebskii' } : id === '302222222222222222' ? { id, found: true as const, name: 'Maria Ivanova', handle: 'maria.dev' } : { id, found: false as const })
const discordInspect = async (request: { readonly people?: readonly string[]; readonly token?: string }): Promise<DiscordSetupView> => {
  await new Promise<void>((resolve) => setTimeout(resolve, query.has('slow') ? 1500 : 450))
  if (discord === 'offline') throw new Error('Could not reach Discord: fetch failed')
  if (request.token !== undefined && request.token.startsWith('bad')) return { token: 'refused' }
  if (request.token === undefined && !discordToken) return { token: 'missing' }
  if (request.token === undefined && discord === 'refused') return { token: 'refused' }
  const servers = discord === 'empty' ? [] : [
    { id: '411', name: 'TwinsAI Engineering', channels: [{ id: '412000000000000001', name: 'geckit', kind: 'text' as const }, { id: '412000000000000002', name: 'deploys', kind: 'text' as const }, { id: '412000000000000003', name: 'announcements', kind: 'announcement' as const }, { id: '412000000000000004', name: 'help-desk', kind: 'forum' as const }, { id: '412000000000000005', name: 'random-chatter-with-a-very-long-channel-name', kind: 'text' as const }] },
    { id: '421', name: 'Side projects', channels: [{ id: '422000000000000001', name: 'general', kind: 'text' as const }] },
    ...(query.has('many') ? Array.from({ length: 9 }, (_one, index) => ({ id: `43${String(index)}`, name: `Community ${String(index + 1)}`, channels: [{ id: `43${String(index)}1`, name: 'general', kind: 'text' as const }] })) : []),
  ]
  return { token: 'ok', bot: { id: '111', name: 'GeckIt Bot' }, application: '111', invite: 'https://discord.com/oauth2/authorize?client_id=111&scope=bot&permissions=309237713920', messageContent: discord !== 'nointent', servers, people: discordPeople(request.people ?? []) }
}
const channelListeners = new Set<(view: ChannelsView) => void>()
const telegramConnected = query.get('telegram') === 'connected'
let telegramView: TelegramView = { state: telegramConnected ? 'connected' : 'disconnected', pendingLate: 0, ...(telegramConnected ? { bot: { id: 1, username: 'alex_geckit_bot' }, account: { id: 4242, name: 'Alex Netrebskii', username: 'anetrebskii' } } : {}) } as TelegramView
Object.assign(window.geckit, {
  manager: { view: async () => ({ queued: 0, config: { ...DEFAULT_MANAGER_CONFIG, enabled: !query.has('managerOff') }, state: 'idle', workers: [], activity: [], providers: [], decisions: [] }), on: () => () => undefined },
})
if (query.get('state') === 'confirming') telegramView = { state: 'confirming', pendingLate: 0, bot: { id: 1, username: 'example_bot' }, pairing: { url: 'https://t.me/example_bot', command: '/geckit_connect@example_bot example-code', expiresAt: Date.now() + 600000 }, candidate: { id: 81, chatId: -10081, name: 'Example owner', team: { topicId: 42, title: 'Example team with a long name for a narrow window', generation: 'example', approvers: [81], allMembers: false } } }
const telegramInfo: ChannelSetting['info'] = { id: 'channel:telegram', name: 'Telegram', icon: 'telegram', fields: [] }
channelSettings = [...channelSettings, { info: telegramInfo, enabled: telegramConnected || query.get('state') === 'confirming', projects: [], manager: true, config: {} }]
channelView = { ...channelView, channels: [...channelView.channels.map((one) => ({ ...one, settings: one.id === 'channel:discord' })), { id: 'channel:telegram', name: 'Telegram', icon: 'telegram', state: telegramConnected ? 'connected' : 'off', settings: true, builtIn: true, secrets: [], conversations: 0 }] }
if (query.has('external')) {
  const info: ChannelSetting['info'] = { id: 'channel:example-library', name: 'Example library', icon: 'chat', fields: [] }
  channelSettings = [...channelSettings, { info, enabled: false, projects: [], manager: false, config: {} }]
  channelView = { ...channelView, channels: [...channelView.channels, { id: info.id, name: info.name, icon: info.icon, state: 'off', settings: true, secrets: [], conversations: 0 }] }
}
const shownListeners = new Set<(value: { readonly id: string; readonly value: Json }) => void>()
const channelRequest = async (id: string, request: Json): Promise<Json> => {
  if (id !== 'channel:telegram') throw new Error('No running channel.')
  const action = (request as { readonly action: TelegramAction }).action
  if (action.kind === 'connect') {
    if (action.token === 'invalid') throw new Error('That token was not accepted.')
    telegramView = { state: 'pairing', bot: { id: 1, username: 'example_bot' }, pairing: { url: 'https://t.me/example_bot', expiresAt: Date.now() + 600000, ...(action.mode === 'team' ? { command: '/geckit_connect@example_bot example-code' } : {}) }, pendingLate: 0 }
  } else if (action.kind === 'disconnect' || action.kind === 'cancel-pairing') telegramView = { state: 'disconnected', pendingLate: 0 }
  else if (action.kind === 'confirm' && telegramView.candidate !== undefined) telegramView = { state: 'connected', bot: telegramView.bot!, account: telegramView.candidate, pendingLate: 0 }
  for (const listener of shownListeners) listener({ id, value: JSON.parse(JSON.stringify(telegramView)) as Json })
  return JSON.parse(JSON.stringify(telegramView)) as Json
}
let channelSettingsChanged: (channels: readonly ChannelSetting[]) => void = () => undefined
const tellChannels = (): ChannelsView => { channelSettingsChanged(channelSettings); for (const listener of channelListeners) listener(channelView); return channelView }
Object.assign(window.geckit, { channels: {
  view: async () => { if (query.get('slowLoad') !== null && query.get('slowLoad') !== 'screen') await new Promise<void>((resolve) => setTimeout(resolve, query.get('slowLoad') === 'stuck' ? 600_000 : 1500)); return channelView },
  request: channelRequest,
  onShown: (listener: (value: { readonly id: string; readonly value: Json }) => void) => { shownListeners.add(listener); return () => shownListeners.delete(listener) },
  screen: async (id: string, request: ChannelScreenRequest) => {
    const setting = channelSettings.find((one) => one.info.id === id)
    if (setting === undefined) throw new Error('Channel not installed.')
    if (query.has('slowLoad') && request.action === undefined) await new Promise<void>((resolve) => setTimeout(resolve, ['stuck', 'screen'].includes(query.get('slowLoad') ?? '') ? 600_000 : 1200))
    if (id === 'channel:example-library') return { title: request.action === 'confirm' ? 'Library action received' : 'Library-owned setup', text: ['This ID has no special renderer.'], fields: [{ key: 'label', label: 'Connection label', type: 'text' }], actions: [{ label: 'Run library action', action: 'confirm', confirm: 'Run this library action?', primary: true }] }
    const hook = id === 'channel:telegram' ? telegramSettings : discordSettings
    return hook({ id: setting.info.id, log: { path: '', write: () => undefined }, setting: () => channelSettings.find((one) => one.info.id === id) ?? setting, viewed: () => JSON.parse(JSON.stringify(telegramView)) as Json, config: () => channelSettings.find((one) => one.info.id === id)?.config ?? {}, secret: () => discordToken ? 'saved' : undefined, request: (value) => channelRequest(id, value), inspect: async (value) => JSON.parse(JSON.stringify(await discordInspect(value as { readonly people?: readonly string[]; readonly token?: string }))) as Json, configure: (change) => window.geckit.channels.configure(setting.info.id, change) }, request)
  },
  install: async () => { await new Promise<void>((resolve) => setTimeout(resolve, 800)); throw new Error('This repository is not a GeckIt channel library.') },
  inspect: async (id: string, request: { readonly people?: readonly string[]; readonly token?: string }) => { if (id !== 'channel:discord') throw new Error('Nothing to check.'); return discordInspect(request) },
  configure: async (id: string, change: ChannelChange) => {
    await new Promise<void>((resolve) => setTimeout(resolve, 300))
    if (id === 'channel:telegram') {
      channelSettings = channelSettings.map((one) => one.info.id === id ? { ...one, ...change, config: change.config ?? one.config } : one)
      channelView = { ...channelView, channels: channelView.channels.map((one) => one.id === id ? { ...one, state: change.enabled === false ? 'off' : telegramView.state === 'connected' ? 'connected' : 'starting' } : one) }
      return tellChannels()
    }
    if (id === 'channel:discord') {
      if (change.secrets?.['botToken'] !== undefined) discordToken = change.secrets['botToken'] !== null
      channelSettings = channelSettings.map((one) => one.info.id === id ? { ...one, ...(change.enabled === undefined ? {} : { enabled: change.enabled }), ...(change.projects === undefined ? {} : { projects: change.projects }), ...(change.manager === undefined ? {} : { manager: change.manager }), ...(change.config === undefined ? {} : { config: change.config }) } : one)
      const enabled = channelSettings.find((one) => one.info.id === id)?.enabled === true
      channelView = { ...channelView, channels: channelView.channels.map((one) => one.id === id ? { ...one, secrets: discordToken ? ['botToken'] : [], state: enabled ? 'connected' : 'off', ...(enabled ? { says: 'As GeckIt Bot' } : {}) } as ChannelsView['channels'][number] : one) }
      return tellChannels()
    }
    channelSettings = channelSettings.map((one) => one.info.id === id ? { ...one, ...(change.enabled === undefined ? {} : { enabled: change.enabled }), ...(change.projects === undefined ? {} : { projects: change.projects }), ...(change.manager === undefined ? {} : { manager: change.manager }), ...(change.config === undefined ? {} : { config: change.config }) } : one)
    const secrets = new Set(channelView.channels.find((one) => one.id === id)?.secrets ?? [])
    for (const [key, value] of Object.entries(change.secrets ?? {})) { if (value === null || value === '') { if (value === null) secrets.delete(key) } else secrets.add(key) }
    const enabled = channelSettings.find((one) => one.info.id === id)?.enabled === true
    const missing = ['botToken', 'appToken'].filter((key) => !secrets.has(key))
    channelView = { ...channelView, channels: channelView.channels.map((one) => one.id === id ? { ...one, secrets: [...secrets], state: !enabled ? 'off' : missing.length > 0 ? 'setup' : 'connected', says: !enabled ? undefined : missing.length > 0 ? `Fill in ${missing.map((key) => key === 'botToken' ? 'Bot token' : 'App token').join(', ')}.` : 'Listening in 3 channels' } as ChannelsView['channels'][number] : one) }
    return tellChannels()
  },
  remove: async (id: string) => { channelSettings = channelSettings.filter((one) => one.info.id !== id); channelView = { channels: channelView.channels.filter((one) => one.id !== id), failures: channelView.failures.filter((one) => one.id !== id) }; return tellChannels() },
  checkUpdates: async () => { await new Promise<void>((resolve) => setTimeout(resolve, 600)); return { updated: [], failed: [] } },
  on: (said: (view: ChannelsView) => void) => { channelListeners.add(said); return () => channelListeners.delete(said) },
} })

const { receiver } = await import('../../shared/secret-seal')
let previewSecrets: SecretMetadata[] = query.has('noSecrets') ? [] : [
  { name: 'proxy-defaults', kind: 'website', places: ['http://gate.example-proxy.com:7000'], user: 'user-alex-session-42', lifetime: 'keep', cleaned: true, createdAt: Date.now() - 86_400_000 },
  { name: 'timeweb-cloud-key', kind: 'http', places: ['timeweb.cloud', '*.timeweb.cloud'], lifetime: 'keep', cleaned: true, createdAt: Date.now() - 86_400_000 },
  { name: 'github-password', kind: 'website', places: ['https://github.com'], user: 'alex@example.com', lifetime: '1d', expiresAt: Date.now() + 5 * 3_600_000, cleaned: true, createdAt: Date.now() - 3_600_000, lastUsedAt: Date.now() - 120_000 },
]
const previewPending = new Map<string, { entry: SecretEntry; open: Awaited<ReturnType<typeof receiver>>['open'] }>()
const previewWait = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, query.has('secretSlow') ? 1500 : 300))
const previewKeep = (entry: SecretEntry, at = Date.now()): void => {
  const was = previewSecrets.find((one) => one.name === entry.name)
  const hours: Record<string, number> = { '15m': 0.25, '1h': 1, '1d': 24 }
  const next: SecretMetadata = { ...(was ?? { cleaned: true, createdAt: at }), name: entry.name, kind: entry.kind, places: [...entry.places], ...(entry.note === '' ? {} : { note: entry.note }), ...(entry.user === '' ? {} : { user: entry.user }), lifetime: entry.lifetime, ...(hours[entry.lifetime] === undefined ? {} : { expiresAt: at + (hours[entry.lifetime] ?? 0) * 3_600_000 }) }
  if (entry.note === '') delete (next as { note?: string }).note
  if (entry.user === '') delete (next as { user?: string }).user
  if (hours[entry.lifetime] === undefined) delete (next as { expiresAt?: number }).expiresAt
  previewSecrets = [...previewSecrets.filter((one) => one.name !== entry.name), next].sort((a, b) => a.name.localeCompare(b.name))
}
Object.assign(window.geckit, { secrets: {
  status: async () => query.has('secretsDown') ? { problem: 'The secrets broker is not reachable: connect ENOENT' } : { store: 'keychain', locked: false },
  list: async () => previewSecrets,
  history: async () => [],
  revoke: async (name: string) => { previewSecrets = previewSecrets.filter((one) => one.name !== name); return 1 },
  prepare: async (entry: SecretEntry) => {
    await previewWait()
    if (query.has('secretLocked')) throw new Error('The credential store is locked; unlock it and try again.')
    const keys = await receiver()
    const requestId = crypto.randomUUID()
    previewPending.set(requestId, { entry, open: keys.open })
    return { requestId, brokerKey: keys.publicKey }
  },
  save: async (requestId: string, sealed: SealedValue) => {
    const pending = previewPending.get(requestId)
    if (pending === undefined) throw new Error('The request is unknown, expired or the value could not be opened.')
    const value = await pending.open(sealed, 'geckit-secret-v1')
    console.info(`preview broker opened ${String(value.length)} characters for ${pending.entry.name}`)
    previewKeep(pending.entry)
    return pending.entry.name
  },
  update: async (entry: SecretEntry) => { await previewWait(); if (query.has('secretLocked')) throw new Error('The credential store is locked; unlock it and try again.'); previewKeep(entry); return entry.name },
} })
const { SettingsDialog } = await import('./ui/SettingsDialog')
const { PhoneVpnSettings } = await import('./ui/VpnIpSettings')
const { Cell, Page } = await import('./chat/PhoneKit')

function Preview(): React.JSX.Element {
  const [open, setOpen] = useState(true)
  const trigger = useRef<HTMLButtonElement>(null)
  const [settings, setSettings] = useState<Settings>({ ...DEFAULT_SETTINGS, theme, chromeBridge: !['off', 'kept', 'windows'].includes(chrome), vpnIpCheck: query.has('vpnEnabled'), vpnAllowedIps: query.has('vpnLong') ? Array.from({ length: 64 }, (_one, index) => `8.8.4.${String(index + 1)}`) : query.has('vpnSaved') ? ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'] : DEFAULT_SETTINGS.vpnAllowedIps, providerPlugins: libraries, chatProviders: query.has('libraries') ? ['claude', 'codex', 'plugin:codex-mirror', 'plugin:kimi', 'plugin:claude-tmux'] : DEFAULT_SETTINGS.chatProviders, providerUpdatesReady: query.has('libraries') ? ['plugin:kimi'] : [], channels: channelSettings, projects: ['/Users/alex/Projects/app', '/Users/alex/Projects/notula', '/Users/alex/Projects/private'], checklists: query.has('noChecklists') ? [] : PREVIEW_CHECKLISTS })
  useEffect(() => { channelSettingsChanged = (channels) => setSettings((current) => ({ ...current, channels })) }, [])
  const [failed, setFailed] = useState(failedLibraries)
  useEffect(() => {
    if (!open) trigger.current?.focus()
  }, [open])
  useEffect(() => {
    if (settings.theme === 'system') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = settings.theme
  }, [settings.theme])
  useEffect(() => {
    Object.assign(window.geckit.chat, { openLink: () => undefined,
      getProviderPluginFailures: async (): Promise<readonly ProviderPluginFailure[]> => failed,
      reinstallProvider: async (id: string): Promise<LlmProviderInfo> => {
        if (query.has('reinstallDelay')) await new Promise<void>((resolve) => setTimeout(resolve, 1500))
        if (query.has('reinstallFail')) throw new Error('Preview reinstall failed')
        const provider = failedLibraries.find((one) => one.id === id)
        if (provider === undefined) throw new Error('Library is not installed.')
        setFailed((current) => current.filter((one) => one.id !== id))
        setSettings((current) => ({ ...current, providerPlugins: [...current.providerPlugins.filter((one) => one.id !== id), claudeTmux] }))
        return claudeTmux
      },
      uninstallProvider: async (id: string): Promise<void> => {
        if (query.has('removeDelay')) await new Promise<void>((resolve) => setTimeout(resolve, 4000))
        if (query.has('removeMissingHandler')) throw new Error("Error invoking remote method 'chat:uninstallProvider': Error: No handler registered for 'chat:uninstallProvider'")
        if (query.has('removeFailLong')) throw new Error("Error invoking remote method 'chat:uninstallProvider': Error: Failed to move /Users/alex/Library/Application Support/geckit-local/provider-plugins/plugin-codex-mirror to Trash: permission denied. Check access to the provider-plugins folder and try again.")
        if (query.has('removeFail')) throw new Error('Preview remove failed')
        setSettings((current) => ({ ...current, providerPlugins: current.providerPlugins.filter((one) => one.id !== id), providerRemovalPending: true }))
        setFailed((current) => current.filter((one) => one.id !== id))
      },
      applyProviderUpdate: async (id: string): Promise<LlmProviderInfo> => {
        if (query.has('applyDelay')) await new Promise<void>((resolve) => setTimeout(resolve, 1500))
        if (query.has('applyFail')) throw new Error('Preview update failed')
        const provider = libraries.find((one) => one.id === id)
        if (provider === undefined) throw new Error('Library is not installed.')
        setSettings((current) => ({ ...current, providerUpdatesReady: current.providerUpdatesReady.filter((one) => one !== id) }))
        return provider
      },
    })
  }, [failed])
  const change = (next: Partial<Settings>): void => setSettings((current) => ({ ...current, ...next }))
  const save = async (next: Partial<Settings>): Promise<Settings> => {
    if (query.has('vpnSaveDelay')) await new Promise<void>((resolve) => setTimeout(resolve, 1500))
    if (query.has('vpnSaveFail')) throw new Error('Could not save VPN IP check. Try again.')
    const updated = { ...settings, ...next }
    setSettings(updated)
    return updated
  }
  Object.assign(window.geckit, { settings: { set: save, pickApp: (): Promise<string | undefined> => Promise.resolve(undefined) } })
  if (query.has('phone')) return open ? <PhoneVpnSettings settings={settings} save={save} back="Settings" onBack={() => setOpen(false)} /> : <Page title="Settings"><div className="phone-group"><Cell label="VPN IP check" value={settings.vpnIpCheck ? 'On' : 'Off'} onPress={() => setOpen(true)} /></div></Page>
  return <>
    <header className="board-head"><h1>GeckIt</h1><button ref={trigger} type="button" className="quiet" onClick={() => setOpen(true)}>Settings</button></header>
    {open ? <SettingsDialog first={query.get('section') === 'vpn' ? 'vpn' : query.get('section') === 'general' ? 'general' : query.get('section') === 'assistants' ? 'assistants' : query.get('section') === 'integrations' ? 'integrations' : query.get('section') === 'channels' ? 'channels' : query.get('section') === 'secrets' ? 'secrets' : query.get('section') === 'checklists' ? 'checklists' : query.get('section') === 'phone' ? 'phone' : query.get('section') === 'voice' ? 'voice' : 'assistants'} settings={settings} change={change} onClose={() => setOpen(false)} onShortcuts={() => undefined} /> : null}
  </>
}

createRoot(document.getElementById('root')!).render(<Preview />)
