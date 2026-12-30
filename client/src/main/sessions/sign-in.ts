import { spawn } from 'node:child_process'
import { homedir } from 'node:os'

/**
 * A sign-in an assistant started and waits to finish: the page to open, and
 * either a code the person brings back (`asksCode`) or one they type on that
 * page (`show`).
 */
export interface ProviderSignIn {
  /** The page that signs the person in, opened in any browser. */
  readonly link: string
  /** A code to type on that page, for a device sign-in; nothing comes back. */
  readonly show?: string
  /** The page gives a code that has to be entered here with `enter`. */
  readonly asksCode: boolean
  /** Hands the code to the tool; throws the tool's own words when the code cannot be one it gave. */
  enter(code: string): void
  /** Settles when the tool is done: resolved when signed in, rejected with its own reason. */
  readonly done: Promise<void>
  cancel(): void
}

const WAIT_LINK = 30_000

/** Escapes, colours and OSC 8 hyperlinks taken out, so a link reads as itself. */
export const plainOutput = (text: string): string =>
  // eslint-disable-next-line no-control-regex
  text.replace(/\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')

export interface CliSignIn {
  readonly command: string
  readonly args: readonly string[]
  readonly env: NodeJS.ProcessEnv
  /** Reads what the tool printed so far into its link and code; undefined until the link is there. */
  readonly read: (printed: string) => Pick<ProviderSignIn, 'link' | 'show'> | undefined
  readonly asksCode: boolean
  /** Why a code cannot be the one the page gave, said as the tool says it, so it is refused here and not left waiting there. */
  readonly check?: (code: string) => string | undefined
}

/** The last line the tool said that is not a prompt, as its reason for failing. */
const reasonOf = (printed: string): string =>
  plainOutput(printed).split(/\r?\n/).map((line) => line.replace(/^.*?>\s*/, '').trim()).filter((line) => line !== '').at(-1) ?? 'The sign-in ended without signing in.'

/** Starts a tool's own sign-in command and hands back its link once printed. */
export function signInWith(cli: CliSignIn): Promise<ProviderSignIn> {
  return new Promise((ready, refuse) => {
    const child = spawn(cli.command, [...cli.args], { cwd: homedir(), env: cli.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let printed = ''
    let shown: Pick<ProviderSignIn, 'link' | 'show'> | undefined
    let settle: { ok: () => void; fail: (error: Error) => void } | undefined
    const done = new Promise<void>((ok, fail) => { settle = { ok, fail } })
    done.catch(() => undefined)
    const waiting = setTimeout(() => { if (shown === undefined) { child.kill(); refuse(new Error('The sign-in page did not come.')) } }, WAIT_LINK)
    const heard = (chunk: Buffer): void => {
      printed += chunk.toString('utf8')
      if (shown !== undefined) return
      shown = cli.read(plainOutput(printed))
      if (shown === undefined) return
      clearTimeout(waiting)
      ready({
        ...shown,
        asksCode: cli.asksCode,
        enter: (code) => {
          const refused = cli.check?.(code.trim())
          if (refused !== undefined) throw new Error(refused)
          child.stdin.write(`${code.trim()}\n`)
        },
        done,
        cancel: () => { child.kill() },
      })
    }
    child.stdout.on('data', heard)
    child.stderr.on('data', heard)
    child.on('error', (error) => { clearTimeout(waiting); refuse(error); settle?.fail(error) })
    child.on('close', (code) => {
      clearTimeout(waiting)
      if (shown === undefined) refuse(new Error(reasonOf(printed)))
      if (code === 0) settle?.ok()
      else settle?.fail(new Error(code === null ? 'The sign-in was cancelled.' : reasonOf(printed)))
    })
  })
}

/** `claude auth login`: the link after "visit:", and the code the page shows pasted back. */
export const readClaudeSignIn = (printed: string): Pick<ProviderSignIn, 'link'> | undefined => {
  const link = /visit:\s*(https:\/\/\S+)/.exec(printed)?.[1]
  return link === undefined ? undefined : { link }
}

/** Claude Code answers a code without its `#state` half only by asking again, so it is refused before it is sent. */
export const checkClaudeCode = (code: string): string | undefined =>
  /^[^#\s]+#[^#\s]+$/.test(code) ? undefined : "That doesn't look like the full code. Copy all of it, including the # in the middle."

/** `codex login --device-auth`: the link and the one-time code to type there. */
export const readCodexSignIn = (printed: string): Pick<ProviderSignIn, 'link' | 'show'> | undefined => {
  const link = /(https:\/\/\S+)/.exec(printed)?.[1]
  const show = /\b([A-Z0-9]{4}-[A-Z0-9]{4,6})\b/.exec(printed)?.[1]
  return link === undefined || show === undefined ? undefined : { link, show }
}
