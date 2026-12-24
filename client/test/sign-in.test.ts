import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { serviceAccount } from '../src/service/account'
import { serviceSecurity } from '../src/service/application'
import { PHOTO_MOST, SIGN_IN_FOR, SIGN_IN_SEAL } from '../src/shared/account'
import type { AccountView } from '../src/shared/account'
import { namedItems, withSaid } from '../src/shared/said-by'
import { sealFor } from '../src/shared/secret-seal'

const dana = { name: 'Dana Example', email: 'dana@example.com' }
const places = { page: 'https://page.test/signin', api: 'https://api.test/account', tokens: 'https://tokens.test/token' }
const real = globalThis.fetch
let directory: string
let told: { action: string; here: boolean }[]
let refused: string | undefined
let down: boolean
let uid: string | undefined
const made: ReturnType<typeof serviceAccount>[] = []

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'geckit-account-'))
  told = []
  refused = undefined
  down = false
  uid = undefined
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.startsWith('http://127.0.0.1')) return real(url, init)
    if (down) throw new Error('offline')
    if (url.startsWith(places.tokens)) return refused === undefined ? Response.json({ id_token: 'id', expires_in: '3600', user_id: uid }) : Response.json({ error: { message: refused } }, { status: 400 })
    const { action, here } = JSON.parse(String(init?.body)) as { action: string; here: boolean }
    told.push({ action, here })
    return Response.json({ done: true })
  })
})
afterEach(() => {
  for (const one of made.splice(0)) one.dispose()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  rmSync(directory, { recursive: true, force: true })
})

function fixture() {
  const views: AccountView[] = []
  const security = serviceSecurity(directory, { key: Buffer.alloc(32, 5).toString('base64') })
  const account = serviceAccount(directory, security, '1.0.0', (view) => views.push(view), places)
  made.push(account)
  return { account, views }
}
/** What the page does once Google accepts. */
async function answer(link: string, said: object = { refresh: 'refresh-token', ...dana }): Promise<Response> {
  const params = new URLSearchParams(new URL(link).hash.slice(1))
  const sealed = JSON.stringify(await sealFor(params.get('key') ?? '', JSON.stringify(said), SIGN_IN_SEAL))
  return real(`${params.get('to') ?? ''}?v=${encodeURIComponent(sealed)}`, { redirect: 'manual' })
}

it('signs in through the page, keeps the account sealed, and opens on it again', async () => {
  const { account, views } = fixture()
  expect(account.view()).toEqual({ state: 'out' })
  const link = await account.signIn()
  expect(await account.signIn()).toBe(link)
  expect(account.view()).toEqual({ state: 'waiting' })
  const back = await answer(link)
  expect(back.headers.get('location')).toBe('https://page.test/signin#done')
  expect(account.person()).toEqual(dana)
  expect(views.at(-1)).toEqual({ state: 'signed', person: dana })
  expect(readFileSync(join(directory, 'account.sealed')).toString('utf8')).not.toContain('refresh-token')
  expect(fixture().account.person()).toEqual(dana)
  await expect(answer(link)).rejects.toThrow()
})

it('takes nothing that was not sealed for this sign-in, nor anything after Cancel', async () => {
  const { account } = fixture()
  const link = await account.signIn()
  const to = new URLSearchParams(new URL(link).hash.slice(1)).get('to') ?? ''
  expect((await real(`${to}?v=${encodeURIComponent('{"epk":"a","iv":"b","data":"c"}')}`, { redirect: 'manual' })).headers.get('location')).toBe('https://page.test/signin#failed')
  expect((await real(`${new URL(to).origin}/else`)).status).toBe(404)
  expect((await answer(link, { refresh: 'x', name: 'No email' })).headers.get('location')).toBe('https://page.test/signin#failed')
  expect(account.view().state).toBe('waiting')
  account.cancel()
  expect(account.view()).toEqual({ state: 'out' })
  await expect(answer(link)).rejects.toThrow()
})

it('keeps a small picture on this device, never as part of the person, and nothing else in its place', async () => {
  const { account } = fixture()
  const photo = `data:image/jpeg;base64,${'A'.repeat(PHOTO_MOST - 30)}`
  expect((await answer(await account.signIn(), { refresh: 'r', ...dana, photo })).headers.get('location')).toBe('https://page.test/signin#done')
  expect(account.view()).toEqual({ state: 'signed', person: dana, photo })
  expect(account.person()).toEqual(dana)
  expect(fixture().account.view().photo).toBe(photo)
  for (const wrong of ['https://tracker.test/me.jpg', 'data:image/svg+xml;base64,AAAA', `${photo}${'A'.repeat(60)}`]) {
    await answer(await account.signIn(), { refresh: 'r', ...dana, photo: wrong })
    expect(account.view()).toEqual({ state: 'signed', person: dana })
  }
})

it('gives up a sign-in left open, and tries again with a new link', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const { account } = fixture()
  const link = await account.signIn()
  vi.advanceTimersByTime(SIGN_IN_FOR)
  expect(account.view()).toEqual({ state: 'late' })
  expect(await account.signIn()).not.toBe(link)
})

it('says someone is here once in four minutes, and at once when they leave', async () => {
  const { account } = fixture()
  account.here(true)
  await answer(await account.signIn())
  for (let time = 0; time < 5; time++) account.here(true)
  await vi.waitFor(() => expect(told).toEqual([{ action: 'seen', here: true }]))
  account.here(false)
  account.here(false)
  await vi.waitFor(() => expect(told).toEqual([{ action: 'seen', here: true }, { action: 'seen', here: false }]))
})

it('asks to sign in again when the account ended elsewhere, and names nobody until then', async () => {
  const { account } = fixture()
  await answer(await account.signIn())
  refused = 'USER_NOT_FOUND'
  account.here(true)
  await vi.waitFor(() => expect(account.view()).toEqual({ state: 'expired', person: dana }))
  expect(account.person()).toBeUndefined()
  await account.signIn()
  account.cancel()
  expect(account.view().state).toBe('expired')
})

it('signs out with no network, but deletes only what the server confirmed', async () => {
  const { account } = fixture()
  await answer(await account.signIn())
  down = true
  await expect(account.remove()).rejects.toThrow()
  expect(account.person()).toEqual(dana)
  await account.signOut()
  expect(account.view()).toEqual({ state: 'out' })
  down = false
  await answer(await account.signIn())
  await account.remove()
  expect(told.at(-1)?.action).toBe('delete')
  expect(account.view()).toEqual({ state: 'out' })
})

it('learns the ID of the account with its first token, also for someone signed in before it was kept', async () => {
  const { account, views } = fixture()
  await answer(await account.signIn())
  uid = 'hasOwnProperty'
  account.here(true)
  await vi.waitFor(() => expect(told).toHaveLength(1))
  expect(account.person()).toEqual(dana)
  uid = 'tRcfmLH7o2XrNELi'
  const again = fixture()
  again.account.here(true)
  await vi.waitFor(() => expect(again.account.person()).toEqual({ ...dana, id: uid }))
  expect(again.views.at(-1)?.person?.id).toBe(uid)
  expect(views.at(-1)?.person).toEqual(dana)
  expect(fixture().account.person()?.id).toBe(uid)
})

it('names a message read back under a new id, and not the same words sent by someone else later', () => {
  const said = withSaid(undefined, ' yes ', { user: 'dana' }, 1_000)
  const [mine, later, other] = namedItems([{ kind: 'mine', id: 'new', text: 'yes', at: 2_000 }, { kind: 'mine', id: 'late', text: 'yes', at: 3_600_000 }, { kind: 'mine', id: 'no', text: 'no', at: 1_000 }], said, (by) => (by.user === 'dana' ? dana : undefined))
  expect(mine).toMatchObject({ by: dana })
  expect(later).not.toHaveProperty('by')
  expect(other).not.toHaveProperty('by')
})
