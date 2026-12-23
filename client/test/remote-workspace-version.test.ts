import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CoreMethods } from '../src/core/application'
import type { WorkspaceConnection, WorkspaceMount } from '../src/renderer/src/remote/Workspace'
import type { PhoneCalls } from '../src/renderer/src/phone-calls'
import { workspaceApi } from '../src/renderer/src/remote/workspace-api'
import type { RemoteServer } from '../src/shared/remote/protocol'
import type { SessionItem, SessionItems } from '../src/shared/api'

const server: RemoteServer = { id: 'remote-version', name: 'Remote server', publicKey: 'key' }
const metadata: Awaited<ReturnType<CoreMethods['service:about']>> = { platform: 'linux', home: '/home/remote', name: 'Remote server', speech: { state: 'absent', received: 0, total: 1 }, version: '1.258.0' }

function connection() {
  const call = vi.fn<(method: keyof CoreMethods) => Promise<Partial<typeof metadata>>>()
  const on = vi.fn<WorkspaceConnection['on']>(() => () => undefined)
  call.mockResolvedValue(metadata)
  const link: WorkspaceConnection = {
    call: async <K extends keyof CoreMethods>(method: K, ..._args: Parameters<CoreMethods[K]>): Promise<Awaited<ReturnType<CoreMethods[K]>>> => await call(method) as Awaited<ReturnType<CoreMethods[K]>>,
    on,
  }
  return { call, link, on }
}

afterEach(() => { vi.unstubAllGlobals() })

it("lists the computer's devices without offering to remove them, and an older computer's as unknown", async () => {
  const remote = connection()
  vi.stubGlobal('window', Object.assign(new EventTarget(), { parent: {} }))
  const api = await workspaceApi(remote.link, server, false)
  const devices = [{ id: 'a', name: 'Mac', created: 1, live: true }]
  remote.call.mockImplementation(async (method) => ((method as string) === 'remote:devices' ? devices : metadata) as never)
  expect(await api.phone.state()).toEqual({ count: 0, listOnly: true, devices })
  remote.call.mockRejectedValue(new Error('Unknown GeckIt method.'))
  expect(await api.phone.state()).toEqual({ count: 0, listOnly: true })
})

it('only follows a replacement of the task open here and still opens local notifications', async () => {
  const remote = connection()
  const frame = Object.assign(new EventTarget(), { parent: {}, geckitPhone: undefined as PhoneCalls | undefined })
  vi.stubGlobal('window', frame)
  const api = await workspaceApi(remote.link, server, true)
  const show = vi.fn()
  const off = api.chat.onShow(show)
  const tell = (...args: [string, string?]): void => {
    for (const [hear] of remote.on.mock.calls) hear({ name: 'chat:show', args })
  }
  tell('someone-else')
  api.chat.watching('mine')
  tell('unscoped')
  tell('other-new', 'other')
  tell('mine-new', 'mine')
  api.chat.watching(undefined)
  tell('closed', 'mine')
  frame.geckitPhone?.show?.('notification')
  expect(show.mock.calls).toEqual([['mine-new'], ['notification']])
  off()
})

it('silences notices only on the client watching the conversation', async () => {
  const remote = connection()
  vi.stubGlobal('window', new EventTarget())
  const api = await workspaceApi(remote.link, server, false)
  const heard = vi.fn()
  const off = api.chat.onNotice(heard)
  api.chat.watching('mine')
  api.chat.read('another')
  const notify = (session: string): void => {
    for (const [hear] of remote.on.mock.calls) hear({ name: 'chat:notice', args: [{ session, title: 'Done', subtitle: '', body: '', asks: false }] })
  }
  notify('mine')
  notify('another')
  api.chat.watching(undefined)
  notify('mine')
  expect(heard.mock.calls.map(([notice]) => notice.session)).toEqual(['another', 'mine'])
  expect(remote.call).not.toHaveBeenCalledWith('chat:watching')
  expect(remote.call).not.toHaveBeenCalledWith('chat:read')
  off()
})

it('refreshes the open phone chat on resume without a reconnect event', async () => {
  const initial: SessionItem = { kind: 'theirs', id: 'first', text: 'Last reply before pause' }
  const fresh: SessionItem = { kind: 'theirs', id: 'next', text: 'New reply while away' }
  let items = [initial]
  const link: WorkspaceConnection = {
    call: async <K extends keyof CoreMethods>(method: K, ..._args: Parameters<CoreMethods[K]>): Promise<Awaited<ReturnType<CoreMethods[K]>>> => {
      const value = (method as string) === 'chat:turns' ? { items, left: 0 } : method === 'service:about' ? metadata : undefined
      return value as Awaited<ReturnType<CoreMethods[K]>>
    },
    on: () => () => undefined,
  }
  const phoneWindow: { readonly parent: object; geckitPhone?: PhoneCalls } = { parent: {} }
  vi.stubGlobal('window', phoneWindow)
  const api = await workspaceApi(link, server, true)
  const updates: SessionItems[] = []
  api.chat.onItems((update) => updates.push(update))
  expect(await api.chat.items('opened')).toEqual([initial])
  phoneWindow.geckitPhone?.away(true)
  items = [initial, fresh]
  phoneWindow.geckitPhone?.away(false)
  await vi.waitFor(() => expect(updates.at(-1)?.items).toEqual([initial, fresh]), { timeout: 200 })
})

describe('links in the phone workspace', () => {
  it('opens sign-in in GeckIt and keeps ordinary web links in the browser', async () => {
    const open = vi.fn<Window['open']>()
    const onSignIn = vi.fn<WorkspaceMount['onSignIn']>().mockResolvedValue(undefined)
    vi.stubGlobal('window', { parent: {}, open })
    const api = await workspaceApi(connection().link, server, true, onSignIn)
    api.chat.openLink('geckit://signin?computer=remote-version&name=Remote%20server&profile=cws-publisher&t=fixture_token_123456')
    api.chat.openLink('geckit://signin?computer=remote-version&profile=cws-publisher')
    expect(onSignIn).toHaveBeenCalledExactlyOnceWith({
      computer: 'remote-version', name: 'Remote server', profile: 'cws-publisher', token: 'fixture_token_123456',
    })
    expect(open).not.toHaveBeenCalled()
    api.chat.openLink('https://example.com/')
    expect(open).toHaveBeenCalledExactlyOnceWith('https://example.com/', '_blank', 'noopener,noreferrer')
  })
})

describe('the connected computer version', () => {
  it('reads the remote version when Settings opens and reads it again after a server update', async () => {
    const remote = connection()
    const api = await workspaceApi(remote.link, server, false)
    await expect(api.update.view()).resolves.toMatchObject({ state: 'off', version: '1.258.0', message: 'Update the GeckIt service on the server.' })
    remote.call.mockResolvedValue({ ...metadata, version: '1.261.0' })
    await expect(api.update.view()).resolves.toMatchObject({ state: 'off', version: '1.261.0' })
    expect(remote.call.mock.calls.every(([method]) => method === 'service:about')).toBe(true)
  })

  it('shows the same server version through the phone About boundary', async () => {
    const phoneWindow: { readonly parent: object; geckitPhone?: PhoneCalls } = { parent: {} }
    vi.stubGlobal('window', phoneWindow)
    await workspaceApi(connection().link, server, true)
    await expect(phoneWindow.geckitPhone?.version()).resolves.toBe('1.258.0')
  })

  it('falls back to bootstrap metadata for a server without service:about', async () => {
    const remote = connection()
    remote.call.mockRejectedValueOnce(new Error('Unknown GeckIt method.'))
    await workspaceApi(remote.link, server, false)
    expect(remote.call.mock.calls.map(([method]) => method)).toEqual(['service:about', 'service:bootstrap'])
  })

  it('keeps an unavailable version readable when a connected computer loses its link', async () => {
    const remote = connection()
    const api = await workspaceApi(remote.link, server, false)
    remote.call.mockRejectedValue(new Error('The link to the computer is down. Try again when it is back.'))
    await expect(api.update.view()).resolves.toMatchObject({ state: 'off', version: '' })
  })

  it('keeps missing metadata explicit without substituting the client version', async () => {
    const remote = connection()
    const older: Partial<typeof metadata> = { ...metadata }
    delete older.version
    remote.call.mockResolvedValue(older)
    const phoneWindow: { readonly parent: object; geckitPhone?: PhoneCalls } = { parent: {} }
    vi.stubGlobal('window', phoneWindow)
    const api = await workspaceApi(remote.link, server, true)
    await expect(api.update.view()).resolves.toMatchObject({ state: 'off', version: '' })
    await expect(phoneWindow.geckitPhone?.version()).resolves.toBe('Version unavailable')
  })
})
