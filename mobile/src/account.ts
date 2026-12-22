import { App } from '@capacitor/app'
import { Capacitor, registerPlugin } from '@capacitor/core'

import { deviceAccount } from '../../client/src/shared/account'
import type { AccountView, KeptAccount } from '../../client/src/shared/account'
import type { OwnAccount } from '../../client/src/renderer/src/own-account'
import { keepSealed, readSealed } from '../../client/src/renderer/src/remote/storage'

const signIn = registerPlugin<{ open(options: { url: string }): Promise<{ url: string }> }>('SignIn')
const BACK = 'geckit://account'

interface Kept { readonly device: string; readonly account?: KeptAccount }

const read = async (): Promise<Kept> => {
  try {
    const text = await readSealed('account')
    if (text !== undefined) return JSON.parse(text) as Kept
  } catch (error) { console.warn(`The saved account could not be opened: ${String(error)}`) }
  return { device: crypto.randomUUID() }
}

const android = Capacitor.getPlatform() === 'android'
const said = new Set<(view: AccountView) => void>()

// The person on this phone, the same whichever computer it shows; a computer's workspace runs in a frame and reads it from here.
const opened = (async () => {
  const kept = await read()
  const version = (await App.getInfo().catch(() => undefined))?.version ?? 'web'
  const account = deviceAccount({
    kept: kept.account,
    keep: (one) => keepSealed('account', JSON.stringify({ device: kept.device, ...(one === undefined ? {} : { account: one }) } satisfies Kept)),
    changed: (view) => { for (const one of said) one(view) },
    device: () => ({ id: kept.device, name: android ? 'Android phone' : 'iPhone', kind: android ? 'android' : 'iphone', version }),
    pushToken: () => (window as { geckitPushToken?: string }).geckitPushToken?.toLowerCase(),
  })
  account.seen()
  return account
})()

const back = async (url: string): Promise<boolean> => {
  if (!url.startsWith(`${BACK}?`)) return false
  const signed = await (await opened).finish(new URL(url).searchParams.get('v') ?? '')
  if (signed) (await opened).seen()
  return true
}

// Android opens the page in the browser, which brings the app back with the link.
void App.addListener('appUrlOpen', ({ url }) => void back(url)).catch(() => undefined)

window.geckitAccount = {
  view: async () => (await opened).view(),
  onChange: (listener) => { said.add(listener); return () => { said.delete(listener) } },
  signIn: async () => {
    const account = await opened
    const url = await account.begin(BACK)
    if (Capacitor.getPlatform() !== 'ios') { window.open(url, '_blank', 'noopener'); return }
    try {
      const { url: answer } = await signIn.open({ url })
      if (!(await back(answer))) account.cancel()
    } catch (error) { account.cancel(); throw error }
  },
  cancel: async () => (await opened).cancel(),
  signOut: async () => (await opened).signOut(),
  remove: async () => (await opened).remove(),
} satisfies OwnAccount

/** This phone has a new address for pushes, which its account needs to hold them back. */
export const accountPushes = (): void => { void opened.then((account) => account.seen()) }
