import { randomBytes } from 'node:crypto'

import type { ClaudeAccount, SessionProvider, SignInView } from '../shared/api'
import type { ManagerView } from '../shared/manager'
import { watchSecretReady } from '../shared/remote/listen'
import { keyHashOf, receiver, type SealedValue } from '../shared/secret-seal'
import { VIEWER } from '../shared/share'
import type { LlmProvider } from '../main/sessions/provider'
import type { ProviderSignIn } from '../main/sessions/sign-in'

/** How long a sign-in waits for the person, and how long its page link works: the relay keeps a card 15 minutes. */
const WAIT = 15 * 60_000
const POLL = 60_000
/** A sign-in that ends within this is told about. */
export const WARN_BEFORE = 24 * 60 * 60_000
/** `claude auth status` reads a local file, so the end is looked at this often even with nobody using GeckIt. */
const LOOK_EVERY = 6 * 60 * 60_000
const SEAL_INFO = 'geckit-signin-v1'

export type SignInAssistant = Pick<LlmProvider, 'name' | 'loginCommand' | 'signIn'>

type Relay = (body: object) => Promise<{ status: number; json: Record<string, unknown> }>

export interface SignInsDeps {
  readonly assistant: (provider: SessionProvider) => SignInAssistant
  readonly computer: () => string
  readonly changed: (view: SignInView) => void
  /** Told when a sign-in finished, either way. */
  readonly ended: (provider: SessionProvider, failed?: string) => void
  readonly relay?: Relay
  readonly ready?: (owner: string, saved: () => void) => () => void
  readonly now?: () => number
}

interface Running {
  view: SignInView
  started: Promise<ProviderSignIn>
  signIn?: ProviderSignIn
  page?: { readonly link: string; readonly expiresAt: number; readonly stop: () => void }
  readonly timer: NodeJS.Timeout
}

const token = (): string => randomBytes(16).toString('base64url')
const relayUrl = (): string => `${process.env['GECKIT_SIGNAL_URL'] ?? VIEWER}/api/secret`
const postRelay: Relay = async (body) => {
  const answer = await fetch(relayUrl(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: answer.status, json: await answer.json().catch(() => ({})) as Record<string, unknown> }
}
const said = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const live = (view: SignInView): boolean => view.state === 'starting' || view.state === 'waiting' || view.state === 'checking'

/** One sign-in at a time per assistant on this computer, finished in the app's sheet or on a sealed page. */
export class SignIns {
  readonly #running = new Map<SessionProvider, Running>()
  constructor(private readonly deps: SignInsDeps) {}

  #now(): number { return this.deps.now?.() ?? Date.now() }

  #set(provider: SessionProvider, view: SignInView): void {
    const running = this.#running.get(provider)
    if (running !== undefined) running.view = view
    this.deps.changed(view)
  }

  view(provider: SessionProvider): SignInView | undefined { return this.#running.get(provider)?.view }

  /** Starts the assistant's sign-in, or answers the one already waiting. */
  async start(provider: SessionProvider): Promise<SignInView> {
    const current = this.#running.get(provider)
    if (current !== undefined && live(current.view)) { await current.started.catch(() => undefined); return current.view }
    const assistant = this.deps.assistant(provider)
    if (assistant.signIn === undefined) throw new Error(`${assistant.name} cannot be signed in from GeckIt. Run ${assistant.loginCommand} in a terminal on ${this.deps.computer()}.`)
    const started = assistant.signIn()
    const running: Running = { view: { provider, state: 'starting', asksCode: false }, started, timer: setTimeout(() => { this.cancel(provider) }, WAIT) }
    running.timer.unref?.()
    this.#running.set(provider, running)
    this.#set(provider, running.view)
    let signIn: ProviderSignIn
    try { signIn = await started } catch (error) {
      clearTimeout(running.timer)
      this.#set(provider, { provider, state: 'failed', asksCode: false, reason: said(error) })
      this.deps.ended(provider, said(error))
      return running.view
    }
    running.signIn = signIn
    this.#set(provider, { provider, state: 'waiting', link: signIn.link, asksCode: signIn.asksCode, ...(signIn.show === undefined ? {} : { show: signIn.show }) })
    signIn.done.then(() => {
      this.#finish(provider, running, { provider, state: 'signedIn', asksCode: signIn.asksCode })
      this.deps.ended(provider)
    }, (error: unknown) => {
      if (!live(running.view)) return
      const cancelled = running.view.state === 'cancelled'
      this.#finish(provider, running, cancelled ? running.view : { provider, state: 'failed', asksCode: signIn.asksCode, reason: said(error) })
      if (!cancelled) this.deps.ended(provider, said(error))
    })
    return running.view
  }

  #finish(provider: SessionProvider, running: Running, view: SignInView): void {
    clearTimeout(running.timer)
    running.page?.stop()
    this.#set(provider, view)
  }

  /** The code the page gave, pasted in the app or sent from the sealed page. */
  enter(provider: SessionProvider, code: string): void {
    const running = this.#running.get(provider)
    if (running?.signIn === undefined || running.view.state !== 'waiting' || !running.signIn.asksCode) throw new Error('No sign-in is waiting for a code. Start it again.')
    if (code.trim() === '') throw new Error('Paste the code the sign-in page shows.')
    running.signIn.enter(code)
    this.#set(provider, { ...running.view, state: 'checking' })
  }

  cancel(provider: SessionProvider): void {
    const running = this.#running.get(provider)
    if (running === undefined || !live(running.view)) return
    this.#set(provider, { provider, state: 'cancelled', asksCode: running.view.asksCode })
    clearTimeout(running.timer)
    running.page?.stop()
    running.signIn?.cancel()
    void running.started.then((one) => { one.cancel() }, () => undefined)
  }

  /** A sealed page that carries the sign-in to someone who is not at this computer; the same one while it works. */
  async page(provider: SessionProvider): Promise<{ readonly link: string; readonly expiresAt: number }> {
    const kept = this.#running.get(provider)
    if (kept?.page !== undefined && live(kept.view) && kept.page.expiresAt > this.#now()) return kept.page
    const view = await this.start(provider)
    const running = this.#running.get(provider)
    if (running === undefined || view.state !== 'waiting' || view.link === undefined) throw new Error(view.reason ?? 'The sign-in did not start.')
    if (running.page !== undefined && running.page.expiresAt > this.#now()) return running.page
    const assistant = this.deps.assistant(provider)
    const key = await receiver()
    const id = token()
    const linkKey = token()
    const owner = token()
    const computer = this.deps.computer()
    const relay = this.deps.relay ?? postRelay
    const card = { kind: 'signin', name: 'sign-in', assistant: assistant.name, link: view.link, show: view.show ?? '', computer, brokerKey: key.publicKey, places: [], note: '', user: '', field: '', task: '' }
    const opened = await relay({ action: 'open', id, linkKey, owner, card })
    if (opened.status !== 200) throw new Error(`The sign-in link could not be made (${String(opened.json['error'] ?? opened.status)}).`)
    const expiresAt = Math.min(Number(opened.json['expiresAt'] ?? this.#now() + WAIT), this.#now() + WAIT)
    let busy = false
    const collect = async (): Promise<void> => {
      if (busy) return
      busy = true
      try {
        const answer = await relay({ action: 'collect', id, owner }).catch(() => ({ status: 0, json: {} as Record<string, unknown> }))
        if (answer.json['state'] !== 'saved') return
        stop()
        const code = await key.open(answer.json['ciphertext'] as SealedValue, SEAL_INFO)
        this.enter(provider, code)
      } catch (error) {
        const current = this.#running.get(provider)
        if (current?.signIn === undefined || !live(current.view)) { console.warn(`Sign-in code from the page was not used: ${said(error)}`); return }
        // The page is used up, so a refused code ends this sign-in and whoever waits is given a new link.
        this.#finish(provider, current, { provider, state: 'failed', asksCode: current.view.asksCode, reason: said(error) })
        current.signIn.cancel()
        this.deps.ended(provider, said(error))
      } finally { busy = false }
    }
    const listen = this.deps.ready ?? (this.deps.relay === undefined ? (who: string, saved: () => void) => watchSecretReady(who, saved, (error) => { console.warn(`Sign-in listener unavailable: ${error.message}`) }) : undefined)
    const unlisten = listen?.(owner, () => { void collect() })
    const poll = setInterval(() => { void collect() }, POLL)
    poll.unref?.()
    const stop = (): void => { clearInterval(poll); unlisten?.() }
    running.page = { link: `${process.env['GECKIT_SIGNAL_URL'] ?? VIEWER}/s/#${id}.${linkKey}.${await keyHashOf(key.publicKey)}`, expiresAt, stop }
    return running.page
  }

  dispose(): void { for (const provider of this.#running.keys()) this.cancel(provider) }
}

export interface SignInNoticesDeps {
  readonly signIns: SignIns
  readonly assistant: (provider: SessionProvider) => SignInAssistant
  /** The assistants that are turned on, to look at their sign-in's end. */
  readonly providers: () => readonly SessionProvider[]
  readonly account: (provider: SessionProvider) => Promise<ClaudeAccount>
  readonly computer: () => string
  readonly managerView: () => ManagerView
  /** Posts GeckIt's own words in a channel thread. */
  readonly say: (thread: string, text: string) => void
  /** Where a channel is told something nobody asked about: its owner chat, or the thread a person last wrote in. */
  readonly warnThreads: () => readonly string[]
  readonly retry: (thread: string) => Promise<unknown>
  readonly notice: (title: string, body: string) => void
  readonly accountChanged: (account: ClaudeAccount) => void
  readonly now?: () => number
}

const when = (at: number): string => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC', timeZoneName: 'short' })

/** Tells the app and the channels when a sign-in is about to end or has ended, and answers what waited once it is back. */
export class SignInNotices {
  readonly #signedOut = new Set<SessionProvider>()
  /** Threads told their message waits for a sign-in, by the assistant it waits for. */
  readonly #told = new Map<string, SessionProvider>()
  readonly #warned = new Set<string>()
  readonly #timer: NodeJS.Timeout
  constructor(private readonly deps: SignInNoticesDeps) {
    this.#timer = setInterval(() => { this.look() }, LOOK_EVERY)
    this.#timer.unref?.()
  }

  #now(): number { return this.deps.now?.() ?? Date.now() }

  /** Reads each assistant's sign-in again. */
  look(): void {
    for (const provider of this.deps.providers()) {
      if (this.deps.assistant(provider).signIn === undefined) continue
      void this.deps.account(provider).then((account) => { this.account({ ...account, provider }) }, () => undefined)
    }
  }

  /** What an account read says, from wherever it was read. */
  account(account: ClaudeAccount): void {
    const provider = account.provider ?? 'claude'
    if (account.signedIn === false) {
      this.#signedOut.add(provider)
      this.managerChanged(this.deps.managerView())
      return
    }
    if (account.signedIn !== true) return
    this.#signedOut.delete(provider)
    const end = account.expiresAt
    if (end === undefined || end - this.#now() > WARN_BEFORE || end <= this.#now()) return
    const key = `${provider}:${String(end)}`
    if (this.#warned.has(key)) return
    this.#warned.add(key)
    const { name } = this.deps.assistant(provider)
    const computer = this.deps.computer()
    this.deps.notice(`${name} sign-in ends soon`, `On ${computer}, ${when(end)}. Sign in again in GeckIt to keep answering.`)
    for (const thread of this.deps.warnThreads()) this.deps.say(thread, `${name}'s sign-in on ${computer} ends ${when(end)}. Sign in again in GeckIt before then. After it ends, the next message here gets a sign-in link.`)
  }

  /** A channel thread whose message failed while its assistant is signed out gets a way to sign in. */
  managerChanged(view: ManagerView): void {
    for (const thread of view.threads ?? []) {
      if (thread.place === undefined || thread.state !== 'failed' || !this.#signedOut.has(thread.provider) || this.#told.has(thread.id)) continue
      this.#told.set(thread.id, thread.provider)
      void this.#offer(thread.id, thread.provider, `${this.deps.assistant(thread.provider).name} is signed out on ${this.deps.computer()}, so this was not answered.`)
    }
  }

  async #offer(thread: string, provider: SessionProvider, first: string): Promise<void> {
    const assistant = this.deps.assistant(provider)
    if (assistant.signIn === undefined) { this.deps.say(thread, `${first} Run ${assistant.loginCommand} in a terminal on ${this.deps.computer()}, then write here again.`); return }
    try {
      const { link } = await this.deps.signIns.page(provider)
      this.deps.say(thread, `${first} Sign in here, the link works for 15 minutes:\n${link}\nThe waiting messages are answered after sign-in.`)
    } catch (error) {
      this.deps.say(thread, `${first} A sign-in link could not be made: ${said(error)} Run ${assistant.loginCommand} in a terminal on ${this.deps.computer()}.`)
    }
  }

  /** A sign-in finished: the waiting threads are told, and answered when it worked. */
  ended(provider: SessionProvider, failed?: string): void {
    const { name } = this.deps.assistant(provider)
    const computer = this.deps.computer()
    const threads = [...this.#told].filter(([, one]) => one === provider).map(([thread]) => thread)
    if (failed !== undefined) {
      for (const thread of threads) void this.#offer(thread, provider, `Sign-in to ${name} failed: ${failed}`)
      return
    }
    this.#signedOut.delete(provider)
    this.deps.notice(`Signed in to ${name}`, `On ${computer}.`)
    for (const thread of threads) {
      this.#told.delete(thread)
      this.deps.say(thread, `Signed in to ${name} on ${computer}. Answering the waiting messages now.`)
      void this.deps.retry(thread).catch((error: unknown) => { console.warn(`Could not retry ${thread} after sign-in: ${said(error)}`) })
    }
    void this.deps.account(provider).then((account) => { this.deps.accountChanged({ ...account, provider }) }, () => undefined)
  }

  dispose(): void { clearInterval(this.#timer) }
}
