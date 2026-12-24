import { SIGNAL } from './pairing'
import { receiver } from './secret-seal'
import type { SealedValue } from './secret-seal'

/** Who someone is to the people they work with, as they are signed in on their own device; with no email, the device itself (`guestOf`). */
export interface Person { readonly name: string; readonly email: string; /** Their account's ID, where it is known. */ readonly id?: string }

/** Who did something, as a record keeps it: the device it came from, and the account signed in on it. Names are looked up when it is shown (`core/identities.ts`). */
export interface Actor { readonly client?: string; readonly user?: string }

/** An account's ID said by another device, or undefined for anything else. */
export const userIdOf = (said: unknown): string | undefined => (typeof said === 'string' && /^[A-Za-z0-9][\w-]{0,127}$/.test(said) && !(said in {}) ? said : undefined)

/** The short ID a paired device goes by. It is the device's and not its address's, since a phone changes networks and an office shares one address. */
export const deviceCode = (id: string): string => id.slice(0, 6).toUpperCase()
/** Who acts from a device nobody is signed in on: "iPhone 3F2A9C". */
export const guestOf = ({ id, name }: { readonly id: string; readonly name: string }): Person => ({ name: `${name} ${deviceCode(id)}`, email: '' })
export const samePerson = (one: Person, other: Person | undefined): boolean => (one.id !== undefined && one.id === other?.id) || one.email === other?.email && (one.email !== '' || one.name === other.name)

export interface AccountView {
  readonly state: 'out' | 'waiting' | 'signed' | 'late' | 'expired'
  readonly person?: Person
  /** Their picture as a data URL, told only to the computers this device connects to. */
  readonly photo?: string
}

export interface KeptAccount { readonly person: Person; readonly refresh: string; readonly photo?: string }

export interface AccountDevice { readonly id: string; readonly name: string; readonly kind: 'mac' | 'windows' | 'linux' | 'iphone' | 'android'; readonly version: string }

/** Where sign-in happens and is checked. The page is on firebaseapp.com because Google sends people back only to that address. */
export interface AccountPlaces { readonly page: string; readonly api: string; readonly tokens: string }
const LIVE: AccountPlaces = {
  page: 'https://geckit-signal.firebaseapp.com/signin',
  api: `${SIGNAL}/account`,
  tokens: 'https://securetoken.googleapis.com/v1/token',
}
/** Firebase's emulators on this computer, for trying it without the live project. */
export const accountPlaces = (emulator: string | undefined): AccountPlaces | undefined => (emulator === undefined ? undefined : { page: `http://localhost:5002/signin`, api: `http://127.0.0.1:5001/${emulator}/europe-west1/account`, tokens: 'http://127.0.0.1:9199/securetoken.googleapis.com/v1/token' })
export const FIREBASE_KEY = 'AIzaSyC4h8OpyHUFHpQuQvn8vYdRiPXg-lh2mXc'
export const SIGN_IN_SEAL = 'geckit-sign-in-v1'
/** A sign-in not finished by then is given up. */
export const SIGN_IN_FOR = 15 * 60_000
const HERE_EVERY = 4 * 60_000
const UNREACHED = 'GeckIt could not reach the sign-in service. Check the connection and try again.'

/** The page hands the picture over in an address, so it is small: 96 px, and left out when it is still longer than this. */
export const PHOTO_MOST = 9_000
/** A small picture said by a page or another device, or undefined for anything else. */
export const photoOf = (said: unknown): string | undefined => (typeof said === 'string' && said.length <= PHOTO_MOST && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(said) ? said : undefined)

/** A name and email said by another device, with the account's ID where it knows it, or undefined for anything else. */
export function personOf(said: unknown): Person | undefined {
  const { name, email, id: given } = (said ?? {}) as { name?: unknown; email?: unknown; id?: unknown }
  const id = userIdOf(given)
  return typeof name === 'string' && typeof email === 'string' && email !== '' && name.length <= 200 && email.length <= 320 ? { name: name.trim() || email, email, ...(id === undefined ? {} : { id }) } : undefined
}

interface AccountDeps {
  readonly kept: KeptAccount | undefined
  readonly keep: (account: KeptAccount | undefined) => void | Promise<void>
  readonly changed: (view: AccountView) => void
  readonly device: () => AccountDevice
  /** Where Apple reaches this phone, so its pushes wait while its person is at a computer. */
  readonly pushToken?: () => string | undefined
  readonly places?: AccountPlaces
}

/** The optional account on one device, the same on a computer and a phone: signing in through Google's page, and telling the account where its person is. */
export function deviceAccount(deps: AccountDeps) {
  const places = deps.places ?? LIVE
  let kept = deps.kept
  let state: AccountView['state'] = kept === undefined ? 'out' : 'signed'
  let asked: { readonly link: string; readonly open: Awaited<ReturnType<typeof receiver>>['open']; readonly timer: ReturnType<typeof setTimeout> } | undefined
  let token: { readonly id: string; readonly until: number } | undefined
  let saidHere = 0

  const view = (): AccountView => ({ state, ...(kept === undefined ? {} : { person: kept.person, ...(kept.photo === undefined ? {} : { photo: kept.photo }) }) })
  const become = (next: AccountView['state']): void => { state = next; deps.changed(view()) }
  const closed = (): void => { clearTimeout(asked?.timer); asked = undefined }
  // Only a sign-in that ran out leaves an account behind to sign in to again.
  const unsigned = (): AccountView['state'] => (kept === undefined ? 'out' : 'expired')

  const idToken = async (): Promise<string> => {
    if (kept === undefined) throw new Error('Not signed in.')
    if (token !== undefined && token.until > Date.now()) return token.id
    const used = kept.refresh
    const answer = await fetch(`${places.tokens}?key=${FIREBASE_KEY}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: used }), signal: AbortSignal.timeout(15_000) })
    const said = await answer.json().catch(() => ({})) as { id_token?: string; user_id?: string; expires_in?: string; error?: { message?: string } }
    if (kept?.refresh !== used) throw new Error('The account changed.')
    if (answer.ok && said.id_token !== undefined) {
      token = { id: said.id_token, until: Date.now() + (Number(said.expires_in ?? 3600) - 120) * 1000 }
      // The page does not say the account's ID, so it is learned here, by those who signed in before it was kept too.
      const id = userIdOf(said.user_id)
      if (id !== undefined && kept.person.id !== id) {
        kept = { ...kept, person: { ...kept.person, id } }
        await deps.keep(kept)
        deps.changed(view())
      }
      return said.id_token
    }
    if (/TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND|INVALID_REFRESH_TOKEN/.test(said.error?.message ?? '')) become('expired')
    throw new Error(UNREACHED)
  }
  const tell = async (action: 'seen' | 'leave' | 'delete', here = false): Promise<void> => {
    const push = deps.pushToken?.()
    const { id, ...device } = deps.device()
    const answer = await fetch(places.api, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, idToken: await idToken(), device: id, ...device, here, ...(push === undefined ? {} : { token: push }) }), signal: AbortSignal.timeout(15_000) })
    if (!answer.ok) { token = undefined; throw new Error(UNREACHED) }
  }
  const drop = async (): Promise<void> => {
    kept = undefined
    token = undefined
    saidHere = 0
    await deps.keep(undefined)
    become('out')
  }

  return {
    view,
    person: (): Person | undefined => (state === 'signed' ? kept?.person : undefined),
    /** The page to open; pressed again while it is open, the same one. `to` is where the page hands its answer. */
    begin: async (to: string): Promise<string> => {
      if (asked !== undefined) return asked.link
      const key = await receiver()
      const link = `${places.page}#${new URLSearchParams({ key: key.publicKey, to }).toString()}`
      asked = { link, open: key.open, timer: setTimeout(() => { asked = undefined; become(kept === undefined ? 'late' : 'expired') }, SIGN_IN_FOR) }
      become('waiting')
      return link
    },
    /** What the page handed back, sealed to the key in its link; anything else changes nothing. */
    finish: async (sealed: string): Promise<boolean> => {
      if (asked === undefined) return false
      let said: { refresh?: unknown; photo?: unknown }
      try { said = JSON.parse(await asked.open(JSON.parse(sealed) as SealedValue, SIGN_IN_SEAL)) as { refresh?: unknown; photo?: unknown } } catch { return false }
      const person = personOf(said)
      if (person === undefined || typeof said.refresh !== 'string' || said.refresh === '') return false
      const photo = photoOf(said.photo)
      kept = { person, refresh: said.refresh, ...(photo === undefined ? {} : { photo }) }
      token = undefined
      saidHere = 0
      closed()
      await deps.keep(kept)
      become('signed')
      return true
    },
    cancel: (): void => { if (state !== 'waiting' && state !== 'late') return; closed(); become(unsigned()) },
    /** Whether its person is using this device now: said at most every four minutes while they are, and at once when they leave. */
    here: (using: boolean): void => {
      const now = Date.now()
      if (state !== 'signed' || (using ? now - saidHere < HERE_EVERY : saidHere === 0)) return
      saidHere = using ? now : 0
      void tell('seen', using).catch((error: unknown) => console.warn(`The account was not told: ${String(error)}`))
    },
    /** This device is in use, though not a computer that holds pushes back. */
    seen: (): void => { if (state === 'signed') void tell('seen').catch((error: unknown) => console.warn(`The account was not told: ${String(error)}`)) },
    /** Signed out here even with no network; the account then forgets this device only when it can be told. */
    signOut: async (): Promise<void> => {
      if (state === 'signed') await tell('leave').catch((error: unknown) => console.warn(`The account was not told: ${String(error)}`))
      await drop()
    },
    /** Deletes the account everywhere, and signs out only once that is done. */
    remove: async (): Promise<void> => { await tell('delete'); await drop() },
  }
}
export type DeviceAccount = ReturnType<typeof deviceAccount>
