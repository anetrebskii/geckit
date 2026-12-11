import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'

import type { CardAnswer, SessionMessage, SessionMode } from '../../shared/api'
import { pathOf } from '../../shared/hosts'
import { isClaudeEffort } from '../../shared/providers'
import { claudeCommand, planOnly } from './account'
import { AGAIN, claudeState, readClaude, REFUSED } from './claude-read'
import type { ClaudeRequest } from './claude-read'
import { askId } from './heard'
import type { Driver, Heard, Signal } from './heard'
import { questionsFromClaude } from './wording'
import { browserBridgeOn } from '../../cli/browser'
import { browserPluginFolder } from '../guide'
import { fill, PROMPTS } from '../../prompts/prompts'
import { brokerFolder } from '../../core/broker'

/**
 * One conversation with Claude Code, held by one process.
 *
 * The command is the person's own `claude`, found on their PATH and run as
 * they installed it, signed in however they signed it in. Nothing here looks
 * at how: no key is passed, no credential is read, and `--bare` - which would
 * turn the plan off and ask for a key - is never given. A key that is lying in
 * the environment is left out of it, because a session runs on the plan or not
 * at all (`planOnly` in `account.ts`). What is given is what the tool
 * documents for being driven by another program: print mode, lines of JSON in
 * both directions, and permission requests sent here to be answered.
 *
 * Checked against 2.1.278.
 */

export interface ClaudeOptions {
  readonly managerPrompt?: string | undefined
  readonly reasoning?: SessionMessage['reasoning']
  readonly root: string
  /** The conversation's id: ours to choose for a new one, the tool's own for one picked up again. */
  readonly id: string
  readonly resume: boolean
  /** Claude Code's own permission mode, which it applies itself before anything is asked here. */
  readonly mode: SessionMode
  /** The model chosen under the field, in the tool's own word for it. Without one the tool runs as it is set up. */
  readonly model?: string
  /** A new conversation that starts as a copy of another, up to the message `at` where one is given. */
  readonly fork?: { readonly from: string; readonly at?: string }
  /** Starts it somewhere other than this computer, with the arguments it would be started with here. */
  readonly launch?: (args: readonly string[]) => Held
}

/**
 * The process a conversation is held by: a child of this one, or a run on a
 * host that looks like one. `leave` lets go of it without stopping it.
 */
export interface Held {
  readonly stdin: Writable
  readonly stdout: Readable
  readonly stderr: Readable
  on(event: 'close', listener: () => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  once(event: 'close' | 'error', listener: () => void): unknown
  kill(): boolean
  leave?(): void
}

/** GECKIT.md is the installed GeckIt's and names its command, so a conversation in a copy run from the source is told which command reaches that copy. */
function sourcePrompt(): string | undefined {
  const command = process.env['GECKIT_SOURCE_CLI']
  if (command === undefined) return undefined
  const guide = process.env['GECKIT_SOURCE_GUIDE']
  return `${fill(PROMPTS.source.claude, { installed: command.replace(/-local$/, ''), command })}${guide === undefined ? '' : ` ${fill(PROMPTS.source.guide, { guide })}`}`
}

export function sourceArgs(): string[] {
  const prompt = sourcePrompt()
  return prompt === undefined ? [] : ['--append-system-prompt', prompt]
}

/** Manager's instructions go into the system prompt, kept in a file so a long one never meets a command line's limit, and are never repeated in the conversation. */
export function managerPromptArgs(prompt: string, file?: string): string[] {
  const text = [sourcePrompt(), prompt].filter((part) => part !== undefined).join('\n\n')
  if (file === undefined) return ['--append-system-prompt', text]
  writeFileSync(file, text, { mode: 0o600 })
  return ['--append-system-prompt-file', file]
}

export function managerPromptFile(prompt: string): string {
  const folder = join(tmpdir(), 'geckit-manager')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  return join(folder, `${createHash('sha256').update(prompt).digest('hex').slice(0, 16)}.md`)
}

const userContent = (text: string, images: NonNullable<SessionMessage['images']> = [], before: readonly string[] = []) =>
  images.length === 0 && before.length === 0
    ? text
    : [
        ...[...before, ...(text.trim() === '' ? [] : [text])].map((one) => ({ type: 'text' as const, text: one })),
        ...images.map((one) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: one.media, data: one.data } })),
      ]

/** What `claude` is started with for a conversation, the same wherever it runs. */
export function claudeArgs(options: Pick<ClaudeOptions, 'id' | 'resume' | 'mode' | 'model' | 'reasoning' | 'fork' | 'managerPrompt'>, promptFile?: string): string[] {
  const effort = options.reasoning
  return [
    '-p',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--permission-mode',
    options.mode,
    '--permission-prompt-tool',
    'stdio',
    // Print mode leaves the browser out unless it is asked for, so a session
    // here would have none of the tools a terminal one has. Without the
    // extension the server simply does not connect.
    '--chrome',
    '--settings',
    JSON.stringify({ permissions: { deny: [true, false].map((source) => `Read(/${brokerFolder(source).replaceAll('\\', '/')}/**)`) } }),
    ...(options.managerPrompt === undefined ? sourceArgs() : managerPromptArgs(options.managerPrompt, promptFile)),
    ...(options.model === undefined ? [] : ['--model', options.model]),
    ...(isClaudeEffort(effort) ? ['--effort', effort] : []),
    ...(options.resume ? ['--resume', options.id] : ['--session-id', options.id]),
    ...(options.resume || options.fork === undefined
      ? []
      : ['--fork-session', '--resume', options.fork.from, ...(options.fork.at === undefined ? [] : ['--resume-session-at', options.fork.at])]),
  ]
}

/** Several questions asked at once, being answered one card at a time. */
type Json = Readonly<Record<string, unknown>>

interface Asked {
  readonly request: ClaudeRequest
  readonly answers: Record<string, string>
  readonly questions: readonly string[]
}

export function holdClaude(
  options: ClaudeOptions,
  hear: (heard: Heard) => void,
  /** The process is gone, by itself or because it was let go. */
  left: () => void,
): Driver {
  // The tool names paths on its own computer, so a card or a written-file line about a host is read against that, not the `ssh://` root that names it here.
  const state = claudeState(pathOf(options.root))
  const requests = new Map<string, ClaudeRequest>()
  const asked = new Map<string, Asked>()
  // Requests of ours on the control channel, waiting for the tool to answer them.
  const waiting = new Map<string, { readonly done: (answer: Json) => void; readonly refused: (why: Error) => void }>()
  let sent = 0
  let turn = false
  let stopping = false
  let turns = 0
  let over = false
  let last = ''

  const plugin = options.launch === undefined && existsSync(browserPluginFolder())
  const promptFile = options.managerPrompt === undefined || options.launch !== undefined ? undefined : managerPromptFile(options.managerPrompt)
  const args = plugin ? [...claudeArgs(options, promptFile).filter((one) => !browserBridgeOn() || one !== '--chrome'), '--plugin-dir', browserPluginFolder()] : claudeArgs(options, promptFile)
  const child: Held =
    options.launch?.(args) ?? spawn(claudeCommand(), args, { cwd: options.root, stdio: ['pipe', 'pipe', 'pipe'], env: planOnly(), windowsHide: true })
  const closed = new Promise<void>((resolve) => {
    child.once('close', () => resolve())
    child.once('error', () => resolve())
  })

  const write = (message: unknown): void => {
    if (over || !child.stdin.writable) return
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  const signals = (...heard: Signal[]): void => hear({ items: [], gone: [], signals: heard })

  /** The turn is over without the tool having said so, which only a process ending does. */
  const gaveOut = (said: string): void => {
    if (!turn) return
    turn = false
    signals({ kind: 'ended', how: 'failed', text: said })
  }

  const allow = (request: ClaudeRequest, input: Readonly<Record<string, unknown>>): void =>
    write({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: request.request,
        response: { behavior: 'allow', updatedInput: input },
      },
    })

  const deny = (request: ClaudeRequest, message: string): void =>
    write({
      type: 'control_response',
      response: { subtype: 'success', request_id: request.request, response: { behavior: 'deny', message } },
    })

  createInterface({ input: child.stdout }).on('line', (line) => {
    let message: Readonly<Record<string, unknown>>
    try {
      message = JSON.parse(line) as Readonly<Record<string, unknown>>
    } catch {
      return
    }
    if (message['type'] === 'control_response') {
      const response = (message['response'] ?? {}) as Json
      const id = typeof response['request_id'] === 'string' ? response['request_id'] : ''
      const one = waiting.get(id)
      if (one === undefined) return
      waiting.delete(id)
      if (response['subtype'] === 'success') one.done((response['response'] ?? {}) as Json)
      else one.refused(new Error(typeof response['error'] === 'string' ? response['error'] : 'Claude Code refused it.'))
      return
    }
    const read = readClaude(state, message)
    const out: Signal[] = []
    for (const signal of read.signals) {
      if (signal.kind === 'ended' && signal.how === 'blocked' && message['type'] !== 'result') continue
      if (signal.kind === 'ended') {
        turn = false
        turns += 1
      }
      // The tool starts a turn of its own when something in the background ends. It
      // is not taken for one before the first turn is over, when there is nothing in the background yet.
      if (signal.kind === 'started' && !turn && turns > 0) {
        turn = true
        out.push({ kind: 'begun' })
      }
      if (signal.kind !== 'asks') {
        out.push(signal)
        continue
      }
      const request = signal.request
      const questions = request.tool === 'AskUserQuestion' ? questionsFromClaude(request.input) : []
      if (questions.length > 1) {
        asked.set(request.toolUse, {
          request,
          answers: {},
          questions: questions.map((wanted) => (wanted.kind === 'question' ? wanted.question : '')),
        })
      }
      requests.set(request.toolUse, request)
      out.push({ kind: 'asks', ask: request.toolUse, wanted: request.wanted, line: request.toolUse })
    }
    hear({ items: read.items, gone: read.gone, signals: out })
  })

  // Kept for the one case it is wanted: a process that ends with nothing said
  // on the channel it was meant to speak on.
  child.stderr.on('data', (chunk: Buffer) => {
    last = `${last}${chunk.toString('utf8')}`.slice(-2_000)
  })

  const unanswered = (): void => {
    for (const one of waiting.values()) one.refused(new Error('Claude Code has stopped.'))
    waiting.clear()
  }
  child.on('error', (error) => {
    over = true
    unanswered()
    gaveOut(error.message)
    left()
  })
  child.on('close', () => {
    unanswered()
    if (over) return
    over = true
    gaveOut(last.trim())
    left()
  })
  // A pipe that closes under a write is the process having gone, which `close` says.
  child.stdin.on('error', () => undefined)

  return {
    send(text, images = [], before = []) {
      turn = true
      stopping = false
      // A message with pictures or commands ahead of it is sent as blocks,
      // which is the only shape that can carry them; plain text stays plain text.
      const content = userContent(text, images, before)
      write({ type: 'user', message: { role: 'user', content } })
    },

    inject(text, images = [], before = []) {
      if (over || stopping || !turn || !child.stdin.writable || child.stdin.destroyed) return Promise.reject(new Error('The assistant is no longer working. Your message is still queued.'))
      if (requests.size > 0) return Promise.reject(new Error('Answer the assistant before sending this message.'))
      return new Promise<void>((resolve, reject) => {
        const message = { type: 'user', priority: 'next', message: { role: 'user', content: userContent(text, images, before) } }
        child.stdin.write(`${JSON.stringify(message)}\n`, (error) => {
          if (error != null) reject(error)
          else resolve()
        })
      })
    },

    answer(ask, answer: CardAnswer | string) {
      const [use = ask, at = '0'] = ask.split('#')
      const request = requests.get(use)
      if (request === undefined) return

      const several = asked.get(use)
      if (several !== undefined) {
        const index = Number(at)
        several.answers[several.questions[index] ?? ''] = answer
        const next = index + 1
        const wanted = questionsFromClaude(request.input)[next]
        if (wanted !== undefined) {
          signals({ kind: 'asks', ask: askId(use, next), wanted })
          return
        }
        asked.delete(use)
        requests.delete(use)
        allow(request, { ...request.input, answers: several.answers })
        return
      }

      requests.delete(use)
      if (request.wanted.kind === 'question') {
        allow(request, { ...request.input, answers: { [request.wanted.question]: answer } })
      } else if (answer === 'no') {
        deny(request, REFUSED)
      } else {
        allow(request, request.input)
      }
    },

    permit(mode, again) {
      write({ type: 'control_request', request_id: `mode-${String(Date.now())}`, request: { subtype: 'set_permission_mode', mode } })
      for (const ask of again) {
        const request = requests.get(ask)
        if (request === undefined) continue
        requests.delete(ask)
        deny(request, AGAIN)
      }
    },

    control(request) {
      if (over) return Promise.reject(new Error('Claude Code has stopped.'))
      const id = `ask-${String(++sent)}`
      return new Promise((done, refused) => {
        waiting.set(id, { done, refused })
        write({ type: 'control_request', request_id: id, request })
      })
    },

    stop() {
      stopping = true
      requests.clear()
      asked.clear()
      write({
        type: 'control_request',
        request_id: `stop-${String(Date.now())}`,
        request: { subtype: 'interrupt' },
      })
    },

    end() {
      if (over) return closed
      over = true
      child.stdin.end()
      child.kill()
      left()
      return closed
    },

    leave() {
      if (over) return
      if (child.leave === undefined) {
        void this.end()
        return
      }
      over = true
      child.leave()
    },
  }
}
