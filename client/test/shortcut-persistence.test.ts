import { readPreferences, shortcutVersions } from '../src/core/configuration'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it, vi } from 'vitest'

import { DEFAULT_SETTINGS } from '../src/shared/api'
import type { CalendarRecurrence, Settings, ShortcutDraft } from '../src/shared/api'
import { sameRecurrence } from '../src/shared/recurrence'
import { saveShortcut as checkedSave } from '../src/shared/shortcut-save'
import { isDue, nextTimed } from '../src/shared/schedule'

const state = vi.hoisted(() => ({ folder: '' }))
vi.mock('../src/core/platform', () => ({ dataDirectory: () => state.folder }))
vi.mock('electron', () => ({ app: { getPath: () => state.folder }, powerMonitor: { on: vi.fn() } }))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn() } }))

const { saveShortcut } = await import('../src/main/shortcuts')

it('acknowledges and persists custom recurrence through the actual main save and settings store', async () => {
  state.folder = mkdtempSync(join(tmpdir(), 'geckit-shortcut-save-'))
  const path = join(state.folder, 'settings.json')
  writeFileSync(path, JSON.stringify({ ...DEFAULT_SETTINGS, phoneKey: 'fixture' }))
  const recurrence: CalendarRecurrence = { start: '2026-10-13', time: '09:00', interval: 2, unit: 'week', weekdays: [2, 4], monthly: 'day', end: { kind: 'after', count: 13 } }
  const draft: ShortcutDraft = { name: 'Review', root: '/fixture', prompt: 'Review pull requests', mode: 'auto', on: true, recurrence }
  try {
    const { getSettings, setSettings } = await import('../src/main/store')
    const saved = await checkedSave({ save: async (next) => saveShortcut(next) }, getSettings(), draft)
    const created = readPreferences(state.folder, false) as Settings
    expect(sameRecurrence(recurrence, saved.recurrence)).toBe(true)
    expect(created.shortcuts).toEqual([saved])
    expect(created.calendarRecurrenceVersion).toBeUndefined()
    expect(created.calendarTimeZone).toBeUndefined()

    expect(getSettings().calendarRecurrenceVersion).toBe(1)
    const advertised: Partial<Settings> = { calendarRecurrenceVersion: 1 }
    Object.defineProperty(advertised, 'calendarRecurrenceVersion', { value: 0, enumerable: true })
    expect(setSettings(advertised).calendarRecurrenceVersion).toBe(1)

    const editedRule: CalendarRecurrence = { ...recurrence, time: '18:15', end: { kind: 'on', date: '2027-01-05' } }
    const edited = await checkedSave({ save: async (next) => saveShortcut(next) }, getSettings(), { ...saved, recurrence: editedRule })
    const editedDisk = readPreferences(state.folder, false) as Settings
    expect(sameRecurrence(editedRule, edited.recurrence)).toBe(true)
    expect(shortcutVersions(state.folder, saved.id).map((entry) => entry.shortcut.recurrence)).toEqual([recurrence, editedRule])
    expect(editedDisk.shortcuts).toEqual([edited])

    vi.resetModules()
    const reloaded = await import('../src/main/store')
    expect(reloaded.getSettings().shortcuts).toEqual([edited])
    expect(reloaded.getSettings().calendarRecurrenceVersion).toBe(1)
  } finally { rmSync(state.folder, { recursive: true, force: true }) }
})

it('persists the chosen CRON window and progress through settings reloads and protects support metadata', async () => {
  state.folder = mkdtempSync(join(tmpdir(), 'geckit-window-save-'))
  const path = join(state.folder, 'settings.json')
  writeFileSync(path, JSON.stringify({ ...DEFAULT_SETTINGS, phoneKey: 'fixture' }))
  vi.resetModules()
  try {
    const store = await import('../src/main/store')
    const main = await import('../src/main/shortcuts')
    const draft: ShortcutDraft = { name: 'Window review', root: '/fixture', prompt: 'Review pull requests', mode: 'auto', on: true, cron: '0 9 * * *', vary: true }
    const saved = await checkedSave({ save: async (next) => main.saveShortcut(next) }, store.getSettings(), draft)
    const chosen = nextTimed(saved, saved.since)
    const disk = readPreferences(state.folder, false) as Settings
    expect(disk.shortcuts).toEqual([saved])
    expect(disk.cronStartWindowVersion).toBeUndefined()
    expect(store.getSettings().cronStartWindowVersion).toBe(1)
    const falseSupport: Partial<Settings> = {}
    Object.defineProperty(falseSupport, 'cronStartWindowVersion', { value: 0, enumerable: true })
    expect(store.setSettings(falseSupport).cronStartWindowVersion).toBe(1)
    expect(store.getSettings().promptKindsVersion).toBe(1)
    expect(() => store.setSettings({ shortcuts: [{ ...saved, at: Date.now() + 3_600_000 }] })).toThrow('Choose one timetable.')
    expect(store.getSettings().shortcuts).toEqual([saved])

    vi.resetModules()
    const reloaded = await import('../src/main/store')
    const restored = reloaded.getSettings().shortcuts[0]
    expect(restored).toEqual(saved)
    expect(reloaded.getSettings().cronStartWindowVersion).toBe(1)
    expect(restored === undefined ? undefined : nextTimed(restored, restored.since)).toBe(chosen)

    const { vary: _vary, ...exact } = saved
    writeFileSync(path, JSON.stringify({ ...disk, shortcuts: [{ ...exact, id: 'window', startWindowMinutes: 45 }, { ...exact, id: 'none', startWindowMinutes: null }] }))
    vi.resetModules()
    const migrated = await import('../src/main/store')
    expect(migrated.getSettings().shortcuts).toEqual([{ ...exact, id: 'window', vary: true }, { ...exact, id: 'none' }])
    expect((readPreferences(state.folder, false) as Settings).shortcuts.some((one) => Object.hasOwn(one, 'startWindowMinutes'))).toBe(false)
    expect(isDue(migrated.getSettings().shortcuts[1] ?? saved, (chosen ?? 0) + 86_400_000)).toBe(true)
  } finally { rmSync(state.folder, { recursive: true, force: true }) }
})


it('preserves a Manager target and explicit paused timetable through disk reload without adding one to manual shortcuts', async () => {
  state.folder = mkdtempSync(join(tmpdir(), 'geckit-manager-shortcut-save-'))
  const path = join(state.folder, 'settings.json')
  writeFileSync(path, JSON.stringify({ ...DEFAULT_SETTINGS, phoneKey: 'fixture' }))
  vi.resetModules()
  try {
    const store = await import('../src/main/store')
    const main = await import('../src/main/shortcuts')
    const manual = await checkedSave({ save: async (draft) => main.saveShortcut(draft) }, store.getSettings(), { name: 'Recordings', root: '/fixture', prompt: 'Check recordings and create tasks', mode: 'auto', on: true, target: 'manager' })
    expect(manual.cron).toBeUndefined()
    expect(manual.recurrence).toBeUndefined()
    const { id: _id, since: _since, ...fresh } = manual
    const paused = await checkedSave({ save: async (draft) => main.saveShortcut(draft) }, store.getSettings(), { ...fresh, cron: '0 10 * * *', on: false })
    expect(paused).toMatchObject({ target: 'manager', cron: '0 10 * * *', on: false })
    const disk = readPreferences(state.folder, false) as Settings
    expect(disk.shortcuts).toEqual([manual, paused])
    expect(disk.managerShortcutsVersion).toBeUndefined()
    vi.resetModules()
    const restored = await import('../src/main/store')
    expect(restored.getSettings().shortcuts).toEqual([manual, paused])
    expect(restored.getSettings().managerShortcutsVersion).toBe(1)
  } finally { rmSync(state.folder, { recursive: true, force: true }) }
})

it('persists stable destinations without retiming an existing random start window and preserves legacy omission', async () => {
  state.folder = mkdtempSync(join(tmpdir(), 'geckit-destination-save-'))
  writeFileSync(join(state.folder, 'settings.json'), JSON.stringify({ ...DEFAULT_SETTINGS, phoneKey: 'fixture' }))
  vi.resetModules()
  try {
    const store = await import('../src/main/store')
    const main = await import('../src/main/shortcuts')
    const legacy = main.saveShortcut({ name: 'Result', root: '/fixture', prompt: 'Inspect', mode: 'auto', on: true, cron: '0 9 * * *', vary: true })
    const destination: NonNullable<ShortcutDraft['destination']> = { channel: 'channel:discord', destination: '123', label: '#general' }
    const saved = main.saveShortcut({ ...legacy, destination })
    expect(saved.since).toBe(legacy.since)
    expect(nextTimed(saved, saved.since)).toBe(nextTimed(legacy, legacy.since))
    expect(saved.destination).toEqual(destination)
    expect(store.getSettings().shortcutDestinationsVersion).toBe(1)
    const disk = readPreferences(state.folder, false) as Settings
    expect(disk.shortcutDestinationsVersion).toBeUndefined()
    expect(disk.shortcuts[0]?.destination).toEqual(destination)
    vi.resetModules()
    const reloaded = await import('../src/main/store')
    expect(reloaded.getSettings().shortcuts[0]?.destination).toEqual(destination)
    const { destination: _destination, ...without } = saved
    const nextMain = await import('../src/main/shortcuts')
    expect(nextMain.saveShortcut(without).destination).toBeUndefined()
    expect(() => nextMain.saveShortcut({ ...saved, destination: { channel: 'channel:discord', destination: '' } })).toThrow('valid result channel')
  } finally { rmSync(state.folder, { recursive: true, force: true }) }
})

it('keeps repeating job and manual shortcut revisions local across edits, runtime updates and restart', async () => {
  state.folder = mkdtempSync(join(tmpdir(), 'geckit-versions-'))
  const original = { id: 'job', name: 'Review', root: '/fixture', prompt: 'First', mode: 'auto', on: true, since: 1, cron: '0 9 * * *' } as const
  writeFileSync(join(state.folder, 'settings.json'), JSON.stringify({ ...DEFAULT_SETTINGS, shortcuts: [original] }))
  vi.resetModules()
  try {
    const { getSettings, setSettings } = await import('../src/main/store')
    const { saveShortcut: save, removeShortcut, postponeShortcut, runShortcut } = await import('../src/main/shortcuts')
    const { productShortcuts } = await import('../src/core/product-shortcuts')
    const history = (id: string) => productShortcuts({
      'shortcuts:save': save, 'shortcuts:remove': removeShortcut, 'shortcuts:postpone': postponeShortcut,
      'shortcuts:run': (key) => runShortcut(key, 'hand'), 'shortcuts:destinations': async () => [], 'shortcuts:runs': () => [],
    }, ['history', '--id', id])
    expect(getSettings().shortcuts).toEqual([original])
    expect(getSettings().shortcutVersions).toEqual({ job: 1 })
    save(original)
    expect(setSettings({ shortcutVersions: { job: 42 } }).shortcutVersions).toEqual({ job: 1 })
    const blocked = join(state.folder, 'shortcut-versions.json.new')
    mkdirSync(blocked)
    expect(() => save({ ...original, prompt: 'Rejected' })).toThrow()
    expect(readPreferences(state.folder, false)?.shortcuts?.[0]?.prompt).toBe('First')
    rmSync(blocked, { recursive: true })
    const edited = save({ ...original, prompt: 'Second' })
    save(edited)
    setSettings({ shortcuts: [{ ...edited, since: 5, lastRun: 5, lastSession: 'session', runSessions: [{ session: 'session', at: 5 }] }] })
    expect(() => save({ ...edited, at: Date.now() })).toThrow('Choose one timetable.')
    save({ ...edited, on: false })
    const manual = save({ name: 'Manual', root: '/fixture', prompt: 'Manual', mode: 'auto', on: false })
    const updated = save({ ...manual, prompt: 'Updated' })
    save(updated)
    const once = save({ name: 'Once', root: '/fixture', prompt: 'Later', mode: 'auto', on: true, at: Date.now() + 600_000 })
    expect(await history(once.id)).toBe('[]')
    const manualHistory = await history(manual.id)
    expect(JSON.parse(manualHistory)).toMatchObject([
      { version: 1, shortcut: { prompt: 'Manual' } },
      { version: 2, shortcut: { prompt: 'Updated' } },
    ])
    expect(getSettings().shortcutVersions).toEqual({ job: 3, [manual.id]: 2 })
    const result = await history(original.id)
    expect(JSON.parse(result)).toMatchObject([
      { version: 1, recordedAt: expect.any(Number), shortcut: { prompt: 'First', on: true } },
      { version: 2, shortcut: { prompt: 'Second', on: true } },
      { version: 3, shortcut: { prompt: 'Second', on: false } },
    ])
    expect(result).not.toMatch(/lastRun|runSessions|lastSession|since/)
    vi.resetModules()
    const reloaded = await import('../src/main/store')
    expect(reloaded.getSettings().shortcutVersions).toEqual({ job: 3, [manual.id]: 2 })
    expect(await history(manual.id)).toBe(manualHistory)
    expect(JSON.stringify(reloaded.getSettings())).not.toContain('First')
    expect(await history(original.id)).toBe(result)
    removeShortcut(original.id)
    expect(getSettings().shortcutVersions).toEqual({ [manual.id]: 2 })
    removeShortcut(manual.id)
    expect(shortcutVersions(state.folder, manual.id)).toEqual([])
    expect(getSettings().shortcutVersions).toEqual({})
    expect(shortcutVersions(state.folder, original.id)).toEqual([])
    await expect(history(original.id)).rejects.toThrow('Unknown shortcut ID.')
  } finally { rmSync(state.folder, { recursive: true, force: true }) }
})
