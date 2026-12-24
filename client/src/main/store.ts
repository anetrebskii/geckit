import { withNoteLinks } from '../shared/task-links'
import { shortcutDestinationError } from '../shared/shortcut-destination-validation'
import { assertProviderSettingsWritable } from './provider-changes'
import { existsSync, mkdirSync, readFileSync, renameSync, watch, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { dataDirectory } from '../core/platform'
import { readPreferences, syncShortcutVersions, writePreferences } from '../core/configuration'
import { normalTags } from '../core/tags'
import { backUpPeople, convertedNote, identities } from '../core/identities'

import { DEFAULT_SETTINGS, sessionMode } from '../shared/api'
import { newKey } from '../shared/pairing'
import type { Settings, Shortcut } from '../shared/api'
import { NO_CRASHES } from '../shared/reporting'
import type { CrashRecord } from '../shared/reporting'
import { withColors } from '../shared/project-color'
import { validateVpnIps, VPN_IP_CONFIGURATION_ERROR } from '../shared/vpn-ip'
import { localCalendarZone, recurrenceError } from '../shared/recurrence'
import { carriedOver } from './carry-over'
import { withMoves } from './sessions'
import { setBrowserConversationDone } from '../cli/browser-lifecycle'

const doneListeners = new Set<(id: string) => void>()
/** Called when a conversation's card moves to Done, for what ends with its task. */
export function onConversationDone(listener: (id: string) => void): () => void { doneListeners.add(listener); return () => { doneListeners.delete(listener) } }
const conversationMoved = (id: string, done: boolean): void => {
  setBrowserConversationDone(id, done)
  if (done) for (const listener of doneListeners) { try { listener(id) } catch { /* a listener's failure does not stop the move */ } }
}
import type { NotesStore, SessionNote } from './sessions'

const folder = (): string => {
  const path = dataDirectory()
  mkdirSync(path, { recursive: true })
  return path
}

function read<T>(name: string, fallback: T): T | undefined {
  try {
    return { ...fallback, ...(JSON.parse(readFileSync(join(folder(), name), 'utf8')) as T) }
  } catch {
    return undefined
  }
}

/** Written beside itself and moved into place, so a crash mid-write leaves the old one. */
function write(name: string, value: unknown): void {
  const path = join(folder(), name)
  try {
    writeFileSync(`${path}.new`, JSON.stringify(value, undefined, 2))
    renameSync(`${path}.new`, path)
  } catch {
    // A settings file that cannot be written is not worth taking the window down for.
  }
}

const SETTINGS = 'settings.json'
const NOTES = 'sessions.json'
const ERRORS = 'errors.json'

const readSettings = (): Settings => ({ ...DEFAULT_SETTINGS, ...readPreferences(folder()), people: identities().known() })

let settings: Settings | undefined
interface SettingsClient {
  get(): Settings
  set(change: Partial<Settings>): Settings
  on(watcher: (settings: Settings) => void): () => void
}
let client: SettingsClient | undefined
export function configureSettingsClient(next: SettingsClient): void { client = next }
let settingsWatcher: ReturnType<typeof watch> | undefined
const watchers = new Set<(settings: Settings) => void>()

export function getSettings(): Settings {
  if (client !== undefined) return client.get()
  const loaded = settings === undefined
  // No file yet means a first run, and the old build's keys are worth keeping.
  if (settings === undefined) {
    // Read before the settings are, whose older form held them.
    const people = identities()
    const firstRun = !existsSync(join(folder(), SETTINGS))
    const persisted = readPreferences(folder())
    // Correct and dictation no longer run on a key: the keys and the choices that went with them are dropped.
    const {
      openRouterKey: _openRouter,
      openAiKey: _openAi,
      anthropicKey: _anthropic,
      provider: _provider,
      correctEngine: _engine,
      correctKeyModel: _keyModel,
      dictation: _dictation,
      whisperModel: _whisper,
      vpnStopOnFailure: _legacyVpnStop,
      calendarTimeZone: _storedZone,
      calendarRecurrenceVersion: _storedRecurrenceVersion,
      cronStartWindowVersion: _storedWindowVersion,
      promptKindsVersion: _storedKindsVersion,
      managerShortcutsVersion: _storedManagerVersion,
      shortcutDestinationsVersion: _storedDestinationVersion,
      boardColumn: _boardColumn,
      ...found
    } = { ...DEFAULT_SETTINGS, ...(firstRun ? carriedOver() : {}), ...persisted } as Settings & Readonly<Record<string, unknown>>
    // A build from before the welcome kept no answer, and anyone with a project has already set up.
    const welcomed = persisted?.welcomed
    const chromeChosen = persisted?.chromeBridgeDefault === 1
    // A start window of any minutes is Vary start time on, 30 minutes either side.
    const shortcuts = found.shortcuts.map(variedStart)
    settings = {
      ...found,
      chromeBridge: chromeChosen ? found.chromeBridge : true,
      chromeBridgeDefault: 1,
      vpnIpCheck: found.vpnIpCheck !== false,
      vpnAllowedIps: validateVpnIps(found.vpnAllowedIps).ips,
      chatTransport: found.chatTransport === 'tmux' ? 'tmux' : 'stream',
      providerPlugins: found.providerPlugins ?? [],
      channels: found.channels ?? [],
      projectAssistants: found.projectAssistants ?? [],
      employeeFilter: typeof found.employeeFilter === 'string' ? found.employeeFilter : '',
      people: people.known(),
      ...normalTags(found.taskTags, found.tagFilter),
      providerAutoUpdate: found.providerAutoUpdate ?? true,
      providerUpdatesReady: found.providerUpdatesReady ?? [],
      providerRemovalPending: found.providerRemovalPending ?? false,
      welcomed: welcomed ?? found.projects.length > 0,
      chatMode: sessionMode(found.chatMode),
      projectColors: withColors(found),
      phoneKey: found.phoneKey === '' ? newKey() : found.phoneKey,
      // One column chosen on its own by an earlier build is that column ticked; In review, gone now, is every column.
      boardColumns: found.boardColumns.length === 0 && (_boardColumn === 'progress' || _boardColumn === 'done') ? [_boardColumn] : found.boardColumns,
      scheduledView: found.scheduledView === 'month' || found.scheduledView === 'list' ? found.scheduledView : 'week',
      shortcuts,
      shortcutVersions: syncShortcutVersions(folder(), shortcuts),
    }
    // Projects listed before colours were, and the phone's key, given once and for all.
    if (
      _legacyVpnStop !== undefined ||
      _boardColumn !== undefined ||
      found.shortcuts.some((one) => Object.hasOwn(one, 'startWindowMinutes')) ||
      Object.keys(settings.projectColors).length !== Object.keys(found.projectColors).length ||
      settings.phoneKey !== found.phoneKey ||
      settings.welcomed !== welcomed
    ) {
      writePreferences(folder(), settings)
    }
  }
  const calendarTimeZone = localCalendarZone()
  if (settings.calendarTimeZone !== calendarTimeZone || settings.calendarRecurrenceVersion !== 1 || settings.cronStartWindowVersion !== 1 || settings.promptKindsVersion !== 1 || settings.managerShortcutsVersion !== 1 || settings.shortcutDestinationsVersion !== 1) {
    settings = { ...settings, calendarTimeZone, calendarRecurrenceVersion: 1, cronStartWindowVersion: 1, promptKindsVersion: 1, managerShortcutsVersion: 1, shortcutDestinationsVersion: 1 }
    if (!loaded) for (const watcher of watchers) watcher(settings)
  }
  return settings
}

function variedStart(shortcut: Shortcut): Shortcut {
  if (!Object.hasOwn(shortcut, 'startWindowMinutes')) return shortcut
  const { startWindowMinutes: minutes, ...rest } = shortcut as Shortcut & { readonly startWindowMinutes?: unknown }
  return typeof minutes === 'number' && minutes > 0 ? { ...rest, vary: true } : rest
}

export function setSettings(change: Partial<Settings>): Settings {
  assertProviderSettingsWritable(change)
  if (client !== undefined) return client.set(change)
  const current = getSettings()
  let validated = { ...change }
  Reflect.deleteProperty(validated, 'vpnStopOnFailure')
  Reflect.deleteProperty(validated, 'calendarTimeZone')
  Reflect.deleteProperty(validated, 'calendarRecurrenceVersion')
  Reflect.deleteProperty(validated, 'cronStartWindowVersion')
  Reflect.deleteProperty(validated, 'promptKindsVersion')
  Reflect.deleteProperty(validated, 'managerShortcutsVersion')
  Reflect.deleteProperty(validated, 'shortcutDestinationsVersion')
  Reflect.deleteProperty(validated, 'shortcutVersions')
  if (change.shortcuts !== undefined) {
    for (const shortcut of change.shortcuts) {
      const destinationError = shortcutDestinationError(shortcut.destination)
      if (destinationError !== undefined) throw new Error(destinationError)
      const before = current.shortcuts.find((one) => one.id === shortcut.id)
      if (shortcut.at !== undefined && (shortcut.cron !== undefined || shortcut.recurrence !== undefined)) throw new Error('Choose one timetable.')
      if (shortcut.recurrence === undefined) continue
      if (before !== undefined && before.cron === shortcut.cron && isDeepStrictEqual(before.recurrence, shortcut.recurrence)) continue
      if (shortcut.cron !== undefined) throw new Error('Choose one timetable.')
      const error = recurrenceError(shortcut.recurrence, current.calendarTimeZone)
      if (error !== undefined) throw new Error(error)
    }
  }
  const vpnChange = Object.hasOwn(change, 'vpnIpCheck') || Object.hasOwn(change, 'vpnAllowedIps')
  if (vpnChange) {
    if (Object.hasOwn(change, 'vpnIpCheck') && typeof change.vpnIpCheck !== 'boolean') throw new Error(VPN_IP_CONFIGURATION_ERROR)
    if (Object.hasOwn(change, 'vpnAllowedIps') && !Array.isArray(change.vpnAllowedIps)) throw new Error(VPN_IP_CONFIGURATION_ERROR)
    const allowed = validateVpnIps(Object.hasOwn(change, 'vpnAllowedIps') ? change.vpnAllowedIps ?? [] : current.vpnAllowedIps)
    if (allowed.error !== undefined) throw new Error(allowed.error)
    if ((change.vpnIpCheck ?? current.vpnIpCheck) && allowed.ips.length === 0) throw new Error(VPN_IP_CONFIGURATION_ERROR)
    validated = { ...validated, vpnAllowedIps: allowed.ips }
  }
  const next = { ...current, ...validated }
  const { calendarTimeZone: _zone, calendarRecurrenceVersion: _recurrenceVersion, cronStartWindowVersion: _windowVersion, promptKindsVersion: _kindsVersion, managerShortcutsVersion: _managerVersion, shortcutDestinationsVersion: _destinationVersion, ...persisted } = next
  const shortcutVersions = writePreferences(folder(), persisted)
  settings = shortcutVersions === undefined ? next : { ...next, shortcutVersions }
  for (const watcher of watchers) watcher(settings)
  return settings
}

const reloadSettings = (): void => {
  let found: Settings
  try { found = readSettings() } catch { return }
  const { calendarTimeZone: _foundZone, calendarRecurrenceVersion: _foundRecurrenceVersion, cronStartWindowVersion: _foundWindowVersion, promptKindsVersion: _foundKindsVersion, managerShortcutsVersion: _foundManagerVersion, shortcutDestinationsVersion: _foundDestinationVersion, ...disk } = found
  const { calendarTimeZone: _currentZone, calendarRecurrenceVersion: _currentRecurrenceVersion, cronStartWindowVersion: _currentWindowVersion, promptKindsVersion: _currentKindsVersion, managerShortcutsVersion: _currentManagerVersion, shortcutDestinationsVersion: _currentDestinationVersion, shortcutVersions: _versions, ...current } = getSettings()
  if (isDeepStrictEqual(disk, current)) return
  const previous = settings
  settings = undefined
  let changed: Settings
  try { changed = getSettings() } catch { settings = previous; return }
  for (const watcher of watchers) watcher(changed)
}

/** Told whenever anything changes, so a second window is never out of date. */
export function onSettings(watcher: (settings: Settings) => void): () => void {
  if (client !== undefined) return client.on(watcher)
  getSettings()
  watchers.add(watcher)
  if (watchers.size === 1) {
    settingsWatcher = watch(folder(), { encoding: 'utf8', persistent: false }, (_event, name) => {
      if (name === SETTINGS || name === 'local-state.json') reloadSettings()
    })
    reloadSettings()
  }
  return () => {
    watchers.delete(watcher)
    if (watchers.size === 0) {
      settingsWatcher?.close()
      settingsWatcher = undefined
    }
  }
}

/** The project folders the chat window offers, this one first. One added while a profile is in use joins that profile too. */
export function rememberProject(root: string): Settings {
  const now = getSettings()
  const projects = [root, ...now.projects.filter((one) => one !== root)]
  return setSettings({
    projects,
    profiles: now.profiles.map((one) =>
      one.id !== now.profile || one.projects.includes(root) ? one : { ...one, projects: [...one.projects, root] },
    ),
    projectColors: withColors({ projects, projectColors: now.projectColors }),
  })
}

export function forgetProject(root: string): Settings {
  const now = getSettings()
  return setSettings({
    projects: now.projects.filter((one) => one !== root),
    profiles: now.profiles.map((one) => ({ ...one, projects: one.projects.filter((kept) => kept !== root) })),
  })
}

/**
 * Every trace of every root a test says yes to - a whole host going, say,
 * rather than one project by hand - taken off the list, its place in a
 * profile, its colour, and Chat's own filter: `forgetProject` alone left
 * those last two standing after their root was already gone.
 */
export function forgetRoots(matches: (root: string) => boolean): Settings {
  const now = getSettings()
  return setSettings({
    projects: now.projects.filter((one) => !matches(one)),
    profiles: now.profiles.map((one) => ({ ...one, projects: one.projects.filter((kept) => !matches(kept)) })),
    projectColors: Object.fromEntries(Object.entries(now.projectColors).filter(([root]) => !matches(root))),
    chatProjects: now.chatProjects.filter((one) => !matches(one)),
  })
}

/** What the tool's own session file will not say back, kept beside it. */
export function notesStore(): NotesStore {
  const people = identities()
  let converted = false
  // In review is gone: a card an earlier build put there stands in In progress.
  let notes: ReturnType<NotesStore['all']> = Object.fromEntries(Object.entries(read<Record<string, SessionNote>>(NOTES, {}) ?? {}).map(([id, note]) => {
    // Links kept by earlier builds as `parent` and `after` are moved into the one list.
    const old = withNoteLinks(note)
    const linked = convertedNote(old, people)
    if (linked !== old) converted = true
    if ((linked.status as string | undefined) !== 'review') return [id, linked]
    const { status: _review, ...rest } = linked
    return [id, rest]
  }))
  // Written at once, with the copy beside it, so the names are in one place from the first start on.
  if (converted) { backUpPeople(folder()); people.save(); write(NOTES, notes) }
  let soon: NodeJS.Timeout | undefined
  return {
    all: () => notes,
    set: (id, note, attribution) => {
      const next = { ...notes, [id]: withMoves(notes[id], note, Date.now(), attribution) }
      if (note.status !== notes[id]?.status) conversationMoved(id, note.status === 'done')
      clearTimeout(soon)
      if (note.goalSafeguard?.pause !== notes[id]?.goalSafeguard?.pause || note.status !== notes[id]?.status || note.employeeId !== notes[id]?.employeeId || note.employeeRoot !== notes[id]?.employeeRoot || note.hidden !== notes[id]?.hidden || note.managerPrompt !== undefined || note.managerPrompt !== notes[id]?.managerPrompt || note.managerOwner !== undefined || note.managerOwner !== notes[id]?.managerOwner || (note.prepared !== undefined && notes[id] === undefined)) {
        const path = join(folder(), NOTES)
        writeFileSync(`${path}.new`, JSON.stringify(next, undefined, 2))
        renameSync(`${path}.new`, path)
        notes = next
        return
      }
      notes = next
      soon = setTimeout(() => write(NOTES, notes), 250)
    },
    replace: (next) => {
      clearTimeout(soon)
      for (const [id, note] of Object.entries(next)) if (note.status !== notes[id]?.status) conversationMoved(id, note.status === 'done')
      notes = { ...next }
      write(NOTES, notes)
    },
  }
}

/** The errors held until somebody says they may be sent, redacted already. */
export const readErrors = (): CrashRecord => read(ERRORS, NO_CRASHES) ?? NO_CRASHES
export const writeErrors = (record: CrashRecord): void => write(ERRORS, record)
