import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Link } from '../src/renderer/src/link'
import type { Installed } from '../src/renderer/src/phone'
import type { LinkMessage, Piece } from '../src/shared/pairing'
import { DEFAULT_SETTINGS } from '../src/shared/api'
import type { ChatSession, SessionItem, SessionItems, Settings } from '../src/shared/api'
import type { Employee, EmployeesView } from '../src/shared/employees'
import { DEFAULT_MANAGER_CONFIG } from '../src/shared/manager'
import type { ManagerView } from '../src/shared/manager'
import { collapse, isPending, pendingLast } from '../src/shared/steps'

const cache = vi.hoisted(() => new Map<string, string>())
vi.mock('../src/renderer/src/kept', () => ({
  readKept: async <T>(key: string): Promise<T | undefined> => {
    const value = cache.get(key)
    return value === undefined ? undefined : JSON.parse(value) as T
  },
  keep: async (key: string, value: Piece | Settings | readonly string[] | undefined): Promise<void> => {
    if (value === undefined) cache.delete(key)
    else cache.set(key, JSON.stringify(value))
  },
}))

const theirs = (id: string): SessionItem => ({ kind: 'theirs', id, text: id })

/** A Mac holding one conversation, answering over a link as the peer window does. */
function macWith(
  all: SessionItem[],
  old = false,
  team?: { readonly employees?: EmployeesView; readonly rows: readonly ChatSession[] },
  manager?: ManagerView,
): { readonly link: Link; readonly asked: string[]; readonly calls: Extract<LinkMessage, { t: 'call' }>[]; readonly tell: (value: SessionItems) => void } {
  const hearers: ((message: LinkMessage) => void)[] = []
  const asked: string[] = []
  const calls: Extract<LinkMessage, { t: 'call' }>[] = []
  let mac: Settings = { ...DEFAULT_SETTINGS, theme: 'light', profiles: [{ id: 'f', name: 'Formula', projects: ['/f'] }] }
  const answer = (id: number, value: unknown, error?: string): void =>
    void Promise.resolve().then(() => hearers.forEach((hear) => hear({ t: 'reply', id, ...(error === undefined ? { value } : { error }) })))
  const link: Link = {
    send: (message) => {
      if (message.t !== 'call') return
      asked.push(message.name)
      calls.push(message)
      const [, second, third] = message.args as [string, unknown, unknown]
      if (old && (message.name === 'chat.turns' || message.name === 'chat.turnsBefore' || message.name === 'chat.steps')) return answer(message.id, undefined, `No such call: ${message.name}`)
      if (message.name === 'settings.get') return answer(message.id, mac)
      if (message.name === 'shortcuts.history') return answer(message.id, [])
      if (message.name === 'manager.view') return manager === undefined ? answer(message.id, undefined, 'No such call: manager.view') : answer(message.id, manager)
      if (team !== undefined && message.name === 'chat.list') return answer(message.id, team.rows)
      if (team !== undefined && message.name === 'employees.list') return team.employees === undefined ? answer(message.id, undefined, 'No such call: employees.list') : answer(message.id, team.employees)
      if (message.name === 'settings.set') {
        mac = { ...mac, ...(second === undefined ? (message.args[0] as Partial<Settings>) : {}) }
        return answer(message.id, mac)
      }
      if (message.name === 'chat.items') return answer(message.id, all)
      if (message.name === 'chat.exportConversation') return answer(message.id, { path: '/host/export.md', at: 1_000, count: all.length })
      if (message.name === 'chat.continueConversation') return answer(message.id, 'codex:continued')
      if (message.name === 'chat.copyConversation') return answer(message.id, 'codex:copy-test')
      if (message.name === 'chat.preparedDraft') return answer(message.id, 'Prepared overview')
      if (message.name === 'chat.savePreparedDraft') return answer(message.id, undefined)
      if (message.name === 'chat.steps') return answer(message.id, all.filter((one) => (second as string[]).includes(one.id)))
      if (message.name === 'chat.turns') {
        const folded = pendingLast(collapse(all))
        const count = Math.max(second as number, folded.filter(isPending).length)
        return answer(message.id, { items: folded.slice(-count), left: Math.max(0, folded.length - count) })
      }
      if (message.name === 'chat.turnsBefore') {
        const folded = pendingLast(collapse(all))
        const at = folded.findIndex((one) => one.id === second)
        const start = Math.max(0, at - (third as number))
        return answer(message.id, { items: folded.slice(start, at), left: start })
      }
      answer(message.id, null)
    },
    onMessage: (heard) => hearers.push(heard),
    onClose: () => undefined,
    close: () => undefined,
    screen: () => undefined,
    share: () => Promise.resolve(),
    compress: () => undefined,
  }
  const tell = (value: SessionItems): void => hearers.forEach((hear) => hear({ t: 'tell', channel: 'chat:items', value }))
  return { link, asked, calls, tell }
}

describe('the phone over the link', () => {
  let install: (first: Link | undefined) => Installed

  beforeEach(async () => {
    cache.clear()
    vi.resetModules()
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    vi.stubGlobal('document', { querySelector: () => null })
    const { installGeckit } = await import('../src/renderer/src/phone')
    install = (first) => installGeckit(first, { home: '/Users/a', platform: 'darwin' }, 'mac')
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps its own look and projects, and hands the rest to the Mac', async () => {
    const kept = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) })
    const { link, asked } = macWith([])
    install(link)
    const heard: Settings[] = []
    window.geckit.settings.on((said) => heard.push(said))
    expect((await window.geckit.settings.get()).theme).toBe('system')
    const mine = await window.geckit.settings.set({ theme: 'dark', profile: 'f' })
    expect(mine).toMatchObject({ theme: 'dark', profile: 'f' })
    expect(asked.filter((one) => one === 'settings.set')).toEqual([])
    expect(heard.at(-1)).toMatchObject({ theme: 'dark', profile: 'f' })
    const both = await window.geckit.settings.set({ chatMode: 'plan', theme: 'system', workingAtOnce: 2 })
    expect(both).toMatchObject({ chatMode: 'plan', theme: 'system', profile: 'f' })
    expect(asked.filter((one) => one === 'settings.set')).toEqual(['settings.set'])
  })

  it('requests only the selected shortcut history on demand', async () => {
    const mac = macWith([])
    install(mac.link)
    expect(mac.asked).not.toContain('shortcuts.history')
    expect(await window.geckit.shortcuts.history('job')).toEqual([])
    expect(mac.calls.at(-1)).toMatchObject({ name: 'shortcuts.history', args: ['job'] })
  })

  it('exports full host history and relays continuation choices independently of the phone transcript', async () => {
    const mac = macWith(Array.from({ length: 300 }, (_, index) => theirs(String(index))))
    install(mac.link)
    mac.calls.length = 0
    expect(await window.geckit.chat.exportConversation('source')).toEqual({ path: '/host/export.md', at: 1_000, count: 300 })
    const request = { source: 'source', provider: 'codex', model: 'gpt-target', text: 'Continue' } as const
    expect(await window.geckit.chat.continueConversation(request)).toBe('codex:continued')
    expect(await window.geckit.chat.copyConversation(request)).toBe('codex:copy-test')
    expect(await window.geckit.chat.preparedDraft('codex:copy-test')).toBe('Prepared overview')
    await window.geckit.chat.savePreparedDraft('codex:copy-test', { text: '', model: 'edited' })
    expect(mac.calls.map(({ name, args }) => ({ name, args }))).toEqual([
      { name: 'chat.exportConversation', args: ['source'] },
      { name: 'chat.continueConversation', args: [request] },
      { name: 'chat.copyConversation', args: [request] },
      { name: 'chat.preparedDraft', args: ['codex:copy-test'] },
      { name: 'chat.savePreparedDraft', args: ['codex:copy-test', { text: '', model: 'edited' }] },
    ])
  })

  it('carries Codex account, model, reasoning and resumed conversation requests to the host', async () => {
    const mac = macWith([])
    install(mac.link)
    mac.calls.length = 0
    await window.geckit.chat.account('codex')
    await window.geckit.chat.models('/f', 'codex')
    const message = { provider: 'codex', root: '/f', mode: 'auto', model: 'gpt-5.4', reasoning: 'high', text: 'Fix it' } as const
    await window.geckit.chat.send(message)
    await window.geckit.chat.send({ ...message, session: 'codex:s1', reasoning: 'xhigh', text: 'Continue' })
    window.geckit.chat.stop('codex:s1')
    window.geckit.chat.answer('codex:s1', 'approval', 'once')
    await window.geckit.chat.bring('codex:s1')
    await window.geckit.settings.set({ chatProviders: ['codex'], chatProvider: 'codex', codexModel: 'gpt-5.4', codexReasoning: 'high' })
    expect(mac.calls.map(({ name, args }) => ({ name, args }))).toEqual([
      { name: 'chat.account', args: ['codex'] },
      { name: 'chat.models', args: ['/f', 'codex'] },
      { name: 'chat.send', args: [message] },
      { name: 'chat.send', args: [{ ...message, session: 'codex:s1', reasoning: 'xhigh', text: 'Continue' }] },
      { name: 'chat.stop', args: ['codex:s1'] },
      { name: 'chat.answer', args: ['codex:s1', 'approval', 'once'] },
      { name: 'chat.bring', args: ['codex:s1'] },
      { name: 'settings.set', args: [{ chatProviders: ['codex'] }] },
    ])
  })

  it('moves existing phone preferences to the paired Mac and keeps reads on the phone', async () => {
    const kept = new Map([['own', JSON.stringify({ profile: 'f', theme: 'dark' })]])
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key),
    })
    const mac = macWith([])
    install(mac.link)
    expect(await window.geckit.settings.get()).toMatchObject({ profile: 'f', theme: 'dark' })
    expect(kept.has('own')).toBe(false)
    expect(kept.has('phone:mac:own')).toBe(true)
    window.geckit.chat.watching('task')
    window.geckit.chat.read('task')
    window.geckit.chat.watching(undefined)
    expect(mac.asked).not.toContain('chat.read')
    expect(mac.asked).not.toContain('chat.watching')
  })

  it('goes back to All projects when the Mac deletes the profile it shows', async () => {
    const kept = new Map<string, string>([['phone:mac:own', JSON.stringify({ profile: 'gone', chatProjects: ['/x'] })]])
    vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) })
    install(macWith([]).link)
    expect(await window.geckit.settings.get()).toMatchObject({ profile: '', chatProjects: [], chatAll: true })
  })

  it('opens a conversation on its end, and says how much is before it', async () => {
    const all = Array.from({ length: 100 }, (_one, at) => theirs(`m${String(at)}`))
    const { link } = macWith(all)
    install(link)
    const earlier: unknown[] = []
    window.geckit.chat.onEarlier((said) => earlier.push(said))
    const items = await window.geckit.chat.items('s1')
    expect(items).toEqual(all.slice(40))
    await new Promise((done) => setTimeout(done, 5))
    expect(earlier).toEqual([{ id: 's1', left: 40 }])
    const piece = await window.geckit.chat.before('s1', 'm40')
    expect(piece).toEqual({ items: all.slice(0, 40), left: 0 })
  })

  it('asks a Mac from before the pieces for all of it and cuts it here', async () => {
    const all = Array.from({ length: 70 }, (_one, at) => theirs(`m${String(at)}`))
    const { link, asked } = macWith(all, true)
    install(link)
    expect(await window.geckit.chat.items('s1')).toEqual(all.slice(10))
    expect(await window.geckit.chat.before('s1', 'm10')).toEqual({ items: all.slice(0, 10), left: 0 })
    expect(asked).toContain('chat.items')
  })

  for (const old of [false, true]) {
    it(`retains old questions and contiguous earlier pages (${old ? 'fallback host' : 'current host'})`, async () => {
      const question: SessionItem = { kind: 'card', id: 'question', card: { kind: 'question', title: 'Choose measurements' } }
      const history = Array.from({ length: 140 }, (_value, index) => theirs(`history-${String(index)}`))
      install(macWith([question, ...history], old).link)
      expect(await window.geckit.chat.items('s1')).toEqual([...history.slice(81), question])
      expect(await window.geckit.chat.before('s1', 'history-81')).toEqual({ items: history.slice(0, 81), left: 0 })
    })
  }

  it('keeps pending forms in the offline tail cache and removes resolved forms on reconnect', async () => {
    vi.useFakeTimers()
    Object.assign(window, { setTimeout, clearTimeout })
    const question: Extract<SessionItem, { kind: 'card' }> = { kind: 'card', id: 'question', card: { kind: 'question', title: 'Choose measurements' } }
    const history = Array.from({ length: 140 }, (_value, index) => theirs(`history-${String(index)}`))
    const mac = macWith([question, ...history])
    install(mac.link)
    await window.geckit.chat.items('s1')
    const added = Array.from({ length: 90 }, (_value, index) => theirs(`new-${String(index)}`))
    mac.tell({ id: 's1', items: added })
    await vi.advanceTimersByTimeAsync(1000)
    const stored = JSON.parse(cache.get('mac:items2:s1') ?? 'null') as Piece
    expect(stored.items).toEqual([...added.slice(31), question])
    expect(stored.left).toBe(171)

    vi.stubGlobal('window', { setTimeout, clearTimeout })
    const { swap } = install(undefined)
    const offline = await window.geckit.chat.items('s1')
    expect(offline).toEqual(stored.items)
    const page = new Map(offline.map((item) => [item.id, item]))
    window.geckit.chat.onItems((said) => {
      for (const id of said.gone ?? []) page.delete(id)
      for (const item of said.items) page.set(item.id, item)
    })
    swap(macWith([{ ...question, card: { ...question.card, answered: 'Browser' } }, ...history, ...added]).link)
    await vi.advanceTimersByTimeAsync(0)
    expect([...page.values()].some((item) => item.kind === 'card' && item.id === 'question')).toBe(false)
    expect([...page.values()]).toEqual(added.slice(30))
  })

  it('removes a resolved pinned card from the preserved reconnect prefix after later live updates', async () => {
    const question: Extract<SessionItem, { kind: 'card' }> = { kind: 'card', id: 'question', card: { kind: 'question', title: 'Choose measurements' } }
    const history = Array.from({ length: 140 }, (_value, index) => theirs(`history-${String(index)}`))
    const first = macWith([question, ...history])
    const { swap } = install(first.link)
    const page = new Map((await window.geckit.chat.items('s1')).map((item) => [item.id, item]))
    window.geckit.chat.onItems((said) => {
      for (const id of said.gone ?? []) page.delete(id)
      for (const item of said.items) page.set(item.id, item)
    })
    const added = Array.from({ length: 90 }, (_value, index) => theirs(`new-${String(index)}`))
    first.tell({ id: 's1', items: added })
    await new Promise((done) => setTimeout(done, 5))
    swap(macWith([{ ...question, card: { ...question.card, answered: 'Browser' } }, ...history, ...added]).link)
    await new Promise((done) => setTimeout(done, 5))
    expect(page.has('question')).toBe(false)
    expect([...page.values()]).toEqual([...history.slice(81), ...added])
  })

  it('keeps a run of steps open as it grows, asking only for the steps it has not got', async () => {
    const all: SessionItem[] = [{ kind: 'mine', id: 'm1', text: 'Fix it' }, { kind: 'did', id: 'd1', what: 'Read a.ts' }]
    const mac = macWith(all)
    install(mac.link)
    const told: SessionItems[] = []
    window.geckit.chat.onItems((said) => told.push(said))
    const items = await window.geckit.chat.items('s1')
    const run = items[1]
    expect(run?.kind).toBe('steps')
    if (run?.kind !== 'steps') return
    expect(await window.geckit.chat.steps('s1', run.ids)).toEqual([all[1]])
    all.push({ kind: 'did', id: 'd2', what: 'Ran npm test' })
    mac.tell({ id: 's1', items: [{ kind: 'steps', id: 'steps:d1', ids: ['d1', 'd2'], latest: 'Ran npm test' }] })
    await new Promise((done) => setTimeout(done, 5))
    expect(told.at(-1)).toEqual({ id: 's1', items: [all[1], all[2]] })
    expect(mac.asked.filter((name) => name === 'chat.steps')).toHaveLength(2)
  })

  it('brings the open conversation up to date after a new link, keeping what was before its end in order', async () => {
    const all = Array.from({ length: 100 }, (_one, at) => theirs(`m${String(at)}`))
    const first = macWith(all)
    const { swap } = install(first.link)
    await window.geckit.chat.items('s1')
    await window.geckit.chat.before('s1', 'm40')
    // The page holds all 100; while the link was down the conversation went on.
    const page = new Map(all.map((one) => [one.id, one]))
    const later = [...all, theirs('m100'), theirs('m101')]
    const told: SessionItems[] = []
    window.geckit.chat.onItems((said) => told.push(said))
    swap(macWith(later).link)
    await new Promise((done) => setTimeout(done, 5))
    const [said] = told
    expect(said).toBeDefined()
    for (const id of said?.gone ?? []) page.delete(id)
    for (const item of said?.items ?? []) page.set(item.id, item)
    expect([...page.keys()]).toEqual(later.map((one) => one.id))
  })

  it('puts what it had out of order back where the Mac has it after a new link', async () => {
    const all: SessionItem[] = [{ kind: 'mine', id: 'm1', text: 'Fix it' }, theirs('t1')]
    const first = macWith([theirs('t1'), { kind: 'mine', id: 'm1', text: 'Fix it' }])
    const { swap } = install(first.link)
    const page = new Map((await window.geckit.chat.items('s1')).map((one) => [one.id, one]))
    window.geckit.chat.onItems((said) => {
      for (const id of said.gone ?? []) page.delete(id)
      for (const item of said.items) page.set(item.id, item)
    })
    swap(macWith(all).link)
    await new Promise((done) => setTimeout(done, 5))
    expect([...page.keys()]).toEqual(['m1', 't1'])
  })

  it('refreshes Manager on a new link after an initial failure and after its lifecycle changes offline', async () => {
    const { swap } = install(macWith([]).link)
    await expect(window.geckit.manager.view()).rejects.toThrow('manager.view')
    const views: ManagerView[] = []
    window.geckit.manager.on((view) => views.push(view))
    const paused: ManagerView = { config: { ...DEFAULT_MANAGER_CONFIG, enabled: true }, state: 'paused', workers: [], activity: [], providers: [], decisions: [], queued: 0 }
    const first = macWith([], false, undefined, paused)
    swap(first.link)
    await vi.waitFor(() => expect(views.at(-1)).toEqual(paused))
    expect(first.asked).toContain('manager.view')
    const disabled: ManagerView = { ...paused, config: DEFAULT_MANAGER_CONFIG, state: 'off' }
    swap(macWith([], false, undefined, disabled).link)
    await vi.waitFor(() => expect(views.at(-1)).toEqual(disabled))
  })

  it('reads the employees again on a new link, so an assignment made while they failed to load is shown', async () => {
    const denys: Employee = { id: 'fa39e13d', name: 'Denys', role: 'Realtor', description: '', avatar: 'employee-02', archived: false, revision: 2 }
    const kate: Employee = { ...denys, id: 'db395d88', name: 'Kate', role: 'SMM', avatar: 'employee-11', revision: 3 }
    const row = (employeeId?: ChatSession['employeeId']): ChatSession => ({ id: 'plugin:claude-tmux:3bf458e7', root: '/f', title: 'Bank', at: 1, state: 'idle', stands: '', here: true, mode: 'auto', ...(employeeId === undefined ? {} : { employeeId }) })
    const { swap } = install(macWith([], false, { rows: [row('fa39e13d')] }).link)
    await expect(window.geckit.employees.list()).rejects.toThrow('employees.list')
    const employees: EmployeesView[] = []
    const rows: (readonly ChatSession[])[] = []
    window.geckit.employees.on((view) => employees.push(view))
    window.geckit.chat.onSessions((all) => rows.push(all))

    swap(macWith([], false, { employees: { employees: [denys, kate] }, rows: [row('fa39e13d')] }).link)
    await new Promise((done) => setTimeout(done, 5))
    expect(employees.at(-1)?.employees.map((one) => one.name)).toEqual(['Denys', 'Kate'])
    expect(rows.at(-1)?.[0]?.employeeId).toBe('fa39e13d')

    swap(macWith([], false, { employees: { employees: [denys, kate] }, rows: [row('db395d88')] }).link)
    await new Promise((done) => setTimeout(done, 5))
    expect(rows.at(-1)?.[0]?.employeeId).toBe('db395d88')

    swap(macWith([], false, { employees: { employees: [denys, kate] }, rows: [row()] }).link)
    await new Promise((done) => setTimeout(done, 5))
    expect(rows.at(-1)?.[0]?.employeeId).toBeUndefined()
  })
})
