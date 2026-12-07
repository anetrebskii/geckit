import { connect } from 'node:net'
import { askedEndpoint } from './endpoint'
import { requestingSession } from './start'
import type { ChildrenCliAsked } from '../shared/children'

/** `geckit children <command> --id <task>`: manage a task this conversation started, as Manager manages its workers. */
export function children(args: readonly string[], directory: string): Promise<{ readonly said: string; readonly ok: boolean }> {
  const session = requestingSession()
  if (session === undefined) return Promise.resolve({ ok: false, said: 'Run this from the Claude Code or Codex conversation that started the task.' })
  const asked: ChildrenCliAsked = { action: 'children', args, session }
  return new Promise((resolve) => {
    const socket = connect(askedEndpoint(directory))
    let received = ''
    let dispatched = false
    socket.setEncoding('utf8')
    socket.setTimeout(55_000, () => socket.destroy(new Error('GeckIt did not answer. Delivery may be uncertain; check the task before retrying.')))
    socket.on('connect', () => { dispatched = true; socket.write(`${JSON.stringify(asked)}\n`) })
    socket.on('data', (part: string) => { received += part })
    socket.on('error', (error: Error) => resolve({ ok: false, said: dispatched ? `Delivery is uncertain: ${error.message}` : 'GeckIt is not running.' }))
    socket.on('end', () => {
      try {
        const answer = JSON.parse(received) as { readonly ok: true; readonly result: string } | { readonly ok: false; readonly error: string }
        resolve(answer.ok ? { ok: true, said: answer.result } : { ok: false, said: answer.error.replace(/^Error: /, '') })
      } catch { resolve({ ok: false, said: 'GeckIt closed before answering. Check the task before retrying.' }) }
    })
  })
}
