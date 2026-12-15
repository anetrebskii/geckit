import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { clientOwn } from '../src/shared/client-own'
import { DEFAULT_SETTINGS } from '../src/shared/api'
import type { Settings } from '../src/shared/api'

describe('what a client keeps for itself', () => {
  beforeEach(() => {
    const held = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => { held.set(key, value) } })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  const server: Settings = { ...DEFAULT_SETTINGS, theme: 'dark', analytics: true, analyticsAsked: true, sendErrors: true, profiles: [{ id: 'f', name: 'Formula', projects: ['/f'] }] }

  it('keeps its own look and consent per server and sends the rest on', () => {
    const one = clientOwn('server:a:own')
    const { here, there } = one.take({ theme: 'light', profile: 'f', projects: ['/p'] })
    expect(here).toEqual({ theme: 'light', profile: 'f' })
    expect(there).toEqual({ projects: ['/p'] })
    const shown = one.own(server)
    expect(shown.theme).toBe('light')
    expect(shown.profile).toBe('f')
    expect([shown.analytics, shown.analyticsAsked, shown.sendErrors]).toEqual([false, false, false])
    expect(clientOwn('server:a:own').own(server).theme).toBe('light')
    expect(clientOwn('server:b:own').own(server).theme).toBe('system')
  })

  it('isolates filters and layout across clients, reconnects and different computers', () => {
    const view = {
      chatView: 'list', chatGrouping: 'project', employeeFilter: 'alex', tagFilter: ['tag'],
      boardColumns: ['progress'], boardChildren: false, boardHeight: 320, conversationPlace: 'below',
      navNames: false, sidebarWidth: 300, scheduledView: 'month', favorites: ['task'],
      profile: 'f', chatProjects: ['/f'], newTaskRoot: '/f',
    } as const
    const one = clientOwn('one:a')
    expect(one.take({ ...view, projects: ['/f'] })).toEqual({ here: view, there: { projects: ['/f'] } })
    const snapshot = { ...server, ...view, projects: ['/f'] }
    for (const key of ['two:a', 'one:b']) {
      const other = clientOwn(key).own(snapshot)
      for (const name of Object.keys(view) as (keyof typeof view)[]) expect(other[name]).toEqual(DEFAULT_SETTINGS[name])
      expect(other.projects).toEqual(['/f'])
    }
    expect(clientOwn('one:a').own(server)).toMatchObject(view)
  })

  it('keeps local assistant defaults and card order without changing the shared queue or provider list', () => {
    const one = clientOwn('one')
    const other = clientOwn('two')
    expect(one.own({ ...server, chatMode: 'manual' }).chatMode).toBe('manual')
    expect(one.own(server).chatMode).toBe('manual')
    const preferences = {
      progressOrder: ['b', 'a'], columnOrders: { review: ['d', 'c'] }, nativeLanguage: 'German',
      secondLanguage: 'French', chatMode: 'plan', chatProvider: 'codex', codexModel: 'model',
      codexReasoning: 'high', chatModel: 'sonnet', providerModels: [], providerReasoning: [],
    } as const
    const shared = { workingAtOnce: 2, chatProviders: ['codex'] } as const
    expect(one.take({ ...preferences, ...shared })).toEqual({ here: preferences, there: shared })
    expect(clientOwn('one').own(server)).toMatchObject(preferences)
    expect(other.own({ ...server, ...shared, ...preferences })).toMatchObject({
      ...shared, progressOrder: [], columnOrders: {}, nativeLanguage: 'English', codexModel: '', codexReasoning: '',
    })
  })

  it('shows All projects when the server no longer has the profile', () => {
    const one = clientOwn('server:a:own')
    one.take({ profile: 'gone' })
    expect(one.own(server)).toMatchObject({ profile: '', chatProjects: [], chatAll: true })
  })

  it('keeps page selections independent for clients of the same server', () => {
    const one = clientOwn('desktop:one:server:a:own')
    const other = clientOwn('desktop:two:server:a:own')
    const shared = { ...server, chatPlace: 'settings' }
    expect(one.own(shared).chatPlace).toBe('tasks')
    expect(one.take({ chatPlace: 'manager' })).toEqual({ here: { chatPlace: 'manager' }, there: {} })
    expect(other.own(shared).chatPlace).toBe('tasks')
    other.take({ chatPlace: 'team' })
    expect(other.own(shared).chatPlace).toBe('team')
    expect(one.own({ ...shared, chatPlace: 'browsers' }).chatPlace).toBe('manager')
    expect(clientOwn('desktop:one:server:a:own').own(shared).chatPlace).toBe('manager')
    expect(clientOwn('desktop:one:server:b:own').own(shared).chatPlace).toBe('tasks')
  })

  it('is counted under an id of its own, made the first time and forgotten when counting is turned off', () => {
    const one = clientOwn('server:a:own')
    const first = one.client()
    expect(first).not.toBe('')
    expect(one.client()).toBe(first)
    one.take({ analytics: false })
    expect(one.client()).not.toBe(first)
  })

  it('asks about counting and errors once per device, whichever server it opens', () => {
    clientOwn('server:a:own').take({ analytics: false, analyticsAsked: true, sendErrors: true, theme: 'light' })
    const other = clientOwn('server:b:own').own(server)
    expect([other.analytics, other.analyticsAsked, other.sendErrors, other.theme]).toEqual([false, true, true, 'system'])
  })

  it('moves an answer kept for one server to the device', () => {
    localStorage.setItem('server:a:own', JSON.stringify({ analytics: true, analyticsAsked: true, theme: 'light' }))
    clientOwn('server:a:own')
    expect(clientOwn('server:b:own').own(server)).toMatchObject({ analytics: true, analyticsAsked: true, theme: 'system' })
  })
})
