import { describe, expect, it, vi } from 'vitest'

import { SignInNotices, SignIns } from '../src/core/sign-in'
import type { SignInAssistant } from '../src/core/sign-in'
import { checkClaudeCode, plainOutput, readClaudeSignIn, readCodexSignIn, signInWith } from '../src/main/sessions/sign-in'
import type { ProviderSignIn } from '../src/main/sessions/sign-in'
import type { ClaudeAccount, SignInView } from '../src/shared/api'
import type { ManagerView } from '../src/shared/manager'
import { sealFor } from '../src/shared/secret-seal'

// What `claude auth login` 2.1.358 printed with no terminal, escapes and all.
const CLAUDE = 'Opening browser to sign in\u2026\nIf the browser didn\'t open, visit:\n\x1b]8;;https://claude.ai/oauth/authorize?z-abc\x07https://claude.ai/oauth/authorize?z-abc\x1b]8;;\x07\nPaste code here if prompted > '
// What `codex login --device-auth` 0.177.4 printed.
const CODEX = '\nWelcome to Codex [v\x1b[90m0.177.4\x1b[0m]\n\nFollow these steps to sign in with ChatGPT using device code authorization:\n\n1. Open this link in your browser and sign in to your account\n   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\n\n2. Enter this one-time code \x1b[90m(expires in 15 minutes)\x1b[0m\n   \x1b[94mV0YB-2TVLG\x1b[0m\n'

describe('reading what a sign-in command printed', () => {
  it('takes the link Claude Code prints for another browser, without its escapes', () => {
    expect(readClaudeSignIn(plainOutput(CLAUDE))).toEqual({ link: 'https://claude.ai/oauth/authorize?z-abc' })
  })

  it('waits until the link is there', () => {
    expect(readClaudeSignIn(plainOutput('Opening browser to sign in\u2026\n'))).toBeUndefined()
  })

  it('takes the device page and code Codex prints', () => {
    expect(readCodexSignIn(plainOutput(CODEX))).toEqual({ link: 'https://auth.openai.com/codex/device', show: 'V0YB-2TVLG' })
  })
})

// A stand-in for `claude auth login`: prints its link, then takes "good" as the code and refuses anything else.
const FAKE = `process.stdout.write("If the browser didn't open, visit:\\nhttps://example.test/sign\\nPaste code here if prompted > ");
process.stdin.once('data', (d) => { if (String(d).trim() === 'good') process.exit(0); process.stdout.write("Couldn't log in: That code wasn't accepted."); process.exit(1) })`
const fake = (): Promise<ProviderSignIn> => signInWith({ command: process.execPath, args: ['-e', FAKE], env: process.env, read: readClaudeSignIn, asksCode: true })

describe('signInWith', () => {
  it('hands back the link and signs in with the code', async () => {
    const signIn = await fake()
    expect(signIn).toMatchObject({ link: 'https://example.test/sign', asksCode: true })
    signIn.enter('good')
    await expect(signIn.done).resolves.toBeUndefined()
  })

  it('refuses a code the tool would only ask again for, and still takes the whole one', async () => {
    const signIn = await signInWith({ command: process.execPath, args: ['-e', FAKE], env: process.env, read: readClaudeSignIn, check: checkClaudeCode, asksCode: true })
    expect(() => signIn.enter('NgHqygZSxmhYayjE')).toThrow('including the # in the middle')
    signIn.cancel()
    await expect(signIn.done).rejects.toThrow()
    expect(checkClaudeCode('kdLxx#bFPs')).toBeUndefined()
  })

  it('fails with the tool\'s own words for a wrong code', async () => {
    const signIn = await fake()
    signIn.enter('bad')
    await expect(signIn.done).rejects.toThrow("Couldn't log in: That code wasn't accepted.")
  })
})

/** A sign-in the test finishes by hand. */
function manual(): { readonly signIn: ProviderSignIn; readonly entered: string[]; finish: (error?: Error) => void } {
  const entered: string[] = []
  let finish: (error?: Error) => void = () => undefined
  const done = new Promise<void>((ok, fail) => { finish = (error) => { if (error === undefined) ok(); else fail(error) } })
  return { signIn: { link: 'https://claude.ai/oauth/authorize?z-1', asksCode: true, enter: (code) => entered.push(code), done, cancel: () => finish(new Error('cancelled')) }, entered, finish: (error) => finish(error) }
}

describe('SignIns', () => {
  it('runs one sign-in at a time and takes the code back', async () => {
    const one = manual()
    const signIn = vi.fn(() => Promise.resolve(one.signIn))
    const views: SignInView[] = []
    const ended = vi.fn()
    const signIns = new SignIns({ assistant: () => ({ name: 'Claude Code', loginCommand: 'claude auth login', signIn }), computer: () => 'mac', changed: (view) => views.push(view), ended })
    const [first, second] = await Promise.all([signIns.start('claude'), signIns.start('claude')])
    expect(signIn).toHaveBeenCalledTimes(1)
    expect(first).toMatchObject({ state: 'waiting', link: 'https://claude.ai/oauth/authorize?z-1', asksCode: true })
    expect(second.state).toBe('waiting')
    signIns.enter('claude', ' code#state ')
    expect(one.entered).toEqual([' code#state '])
    expect(views.at(-1)?.state).toBe('checking')
    one.finish()
    await vi.waitFor(() => expect(ended).toHaveBeenCalledWith('claude'))
    expect(views.at(-1)?.state).toBe('signedIn')
    signIns.dispose()
  })

  it('says an assistant without sign-in must be signed in from a terminal', async () => {
    const signIns = new SignIns({ assistant: () => ({ name: 'Kimi', loginCommand: 'kimi login' }), computer: () => 'mac', changed: () => undefined, ended: () => undefined })
    await expect(signIns.start('plugin:kimi')).rejects.toThrow('Run kimi login in a terminal on mac.')
  })

  it('makes a sealed page and signs in with the code sent from it', async () => {
    const one = manual()
    const cards: Record<string, unknown>[] = []
    let brokerKey = ''
    let saved: (() => void) | undefined
    const held: { sealed?: unknown } = {}
    const relay = vi.fn((asked: object): Promise<{ status: number; json: Record<string, unknown> }> => {
      const body = asked as Record<string, unknown>
      if (body['action'] === 'open') { cards.push(body['card'] as Record<string, unknown>); brokerKey = String((body['card'] as Record<string, unknown>)['brokerKey']); return Promise.resolve({ status: 200, json: { expiresAt: Date.now() + 60_000 } }) }
      return Promise.resolve({ status: 200, json: held.sealed === undefined ? { state: 'sent' } : { state: 'saved', ciphertext: held.sealed } })
    })
    const signIns = new SignIns({ assistant: () => ({ name: 'Claude Code', loginCommand: 'claude auth login', signIn: () => Promise.resolve(one.signIn) }), computer: () => 'bot', changed: () => undefined, ended: () => undefined, relay, ready: (_owner, heard) => { saved = heard; return () => undefined } })
    const page = await signIns.page('claude')
    expect(page.link).toMatch(/\/s\/#[\w-]{22}\.[\w-]{22}\.[\w-]+$/)
    expect(cards[0]).toMatchObject({ kind: 'signin', assistant: 'Claude Code', link: 'https://claude.ai/oauth/authorize?z-1', computer: 'bot' })
    expect(await signIns.page('claude')).toBe(page)
    held.sealed = await sealFor(brokerKey, 'the-code', 'geckit-signin-v1')
    saved?.()
    await vi.waitFor(() => expect(one.entered).toEqual(['the-code']))
    signIns.dispose()
  })

  it('ends the sign-in when the code sent from the page is refused, since the page is used up', async () => {
    const one = manual()
    const refusing: ProviderSignIn = { ...one.signIn, enter: () => { throw new Error("That doesn't look like the full code.") } }
    let brokerKey = ''
    let saved: (() => void) | undefined
    const held: { sealed?: unknown } = {}
    const relay = (asked: object): Promise<{ status: number; json: Record<string, unknown> }> => {
      const body = asked as Record<string, unknown>
      if (body['action'] === 'open') { brokerKey = String((body['card'] as Record<string, unknown>)['brokerKey']); return Promise.resolve({ status: 200, json: { expiresAt: Date.now() + 60_000 } }) }
      return Promise.resolve({ status: 200, json: held.sealed === undefined ? { state: 'sent' } : { state: 'saved', ciphertext: held.sealed } })
    }
    const views: SignInView[] = []
    const ended = vi.fn()
    const signIns = new SignIns({ assistant: () => ({ name: 'Claude Code', loginCommand: 'claude auth login', signIn: () => Promise.resolve(refusing) }), computer: () => 'bot', changed: (view) => views.push(view), ended, relay, ready: (_owner, heard) => { saved = heard; return () => undefined } })
    await signIns.page('claude')
    held.sealed = await sealFor(brokerKey, 'NgHqygZSxmhYayjE', 'geckit-signin-v1')
    saved?.()
    await vi.waitFor(() => expect(ended).toHaveBeenCalledWith('claude', "That doesn't look like the full code."))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(ended).toHaveBeenCalledTimes(1)
    expect(views.at(-1)).toMatchObject({ state: 'failed', reason: "That doesn't look like the full code." })
    signIns.dispose()
  })
})

describe('SignInNotices', () => {
  const view = (state: 'idle' | 'failed'): ManagerView => ({ threads: [{ id: 'slack:1', place: 'Slack', title: 't', provider: 'claude', model: '', labels: {}, state }] }) as unknown as ManagerView
  const make = (overrides: Partial<ConstructorParameters<typeof SignInNotices>[0]> = {}) => {
    const said: [string, string][] = []
    const notices: string[] = []
    const retry = vi.fn(() => Promise.resolve())
    const assistant: SignInAssistant = { name: 'Claude Code', loginCommand: 'claude auth login', signIn: () => Promise.reject(new Error('unused')) }
    const signIns = { page: vi.fn(() => Promise.resolve({ link: 'https://geckit-signal.web.app/s/#x', expiresAt: 0 })) } as unknown as SignIns
    let manager = view('idle')
    const notices$ = new SignInNotices({
      signIns, assistant: () => assistant, providers: () => ['claude'], account: () => Promise.resolve({ here: true, signedIn: true }), computer: () => 'bot',
      managerView: () => manager, say: (thread, text) => said.push([thread, text]), warnThreads: () => ['tg:owner'], retry, notice: (title) => notices.push(title), accountChanged: () => undefined, now: () => 1_000_000, ...overrides,
    })
    return { said, notices, retry, notices$, setManager: (next: ManagerView) => { manager = next } }
  }

  it('gives the thread whose message failed while signed out a sign-in link, once', async () => {
    const { said, notices$, setManager } = make()
    notices$.account({ provider: 'claude', here: true, signedIn: false })
    expect(said).toEqual([])
    setManager(view('failed'))
    notices$.managerChanged(view('failed'))
    notices$.managerChanged(view('failed'))
    await vi.waitFor(() => expect(said).toHaveLength(1))
    expect(said[0]?.[0]).toBe('slack:1')
    expect(said[0]?.[1]).toContain('Claude Code is signed out on bot, so this was not answered.')
    expect(said[0]?.[1]).toContain('https://geckit-signal.web.app/s/#x')
    notices$.dispose()
  })

  it('answers the waiting thread after sign-in', async () => {
    const { said, notices, retry, notices$ } = make()
    notices$.account({ provider: 'claude', here: true, signedIn: false })
    notices$.managerChanged(view('failed'))
    await vi.waitFor(() => expect(said).toHaveLength(1))
    notices$.ended('claude')
    expect(said.at(-1)).toEqual(['slack:1', 'Signed in to Claude Code on bot. Answering the waiting messages now.'])
    expect(retry).toHaveBeenCalledWith('slack:1')
    expect(notices).toContain('Signed in to Claude Code')
    notices$.dispose()
  })

  it('warns once a day before the sign-in ends', () => {
    const { said, notices, notices$ } = make()
    const ending: ClaudeAccount = { provider: 'claude', here: true, signedIn: true, expiresAt: 1_000_000 + 5 * 60 * 60_000 }
    notices$.account(ending)
    notices$.account(ending)
    expect(notices).toEqual(['Claude Code sign-in ends soon'])
    expect(said).toHaveLength(1)
    expect(said[0]?.[0]).toBe('tg:owner')
    expect(said[0]?.[1]).toContain("Claude Code's sign-in on bot ends")
    notices$.account({ ...ending, expiresAt: 1_000_000 + 3 * 24 * 60 * 60_000 })
    expect(notices).toHaveLength(1)
    notices$.dispose()
  })
})
