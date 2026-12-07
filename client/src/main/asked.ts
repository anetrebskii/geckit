import type { SettingsCliAsked, SettingsCliAnswered } from '../shared/agent-settings'
import type { EmployeesCliAnswered, EmployeesCliAsked } from '../shared/employees'
import { rmSync } from 'node:fs'
import { createServer } from 'node:net'
import type { Server } from 'node:net'

import { dataDirectory } from '../core/platform'
import log from 'electron-log'

import type { RequestAnswered } from './sessions'
import { askedEndpoint, endpointOnDisk } from '../cli/endpoint'
import type { Task } from '../cli/start'
import type { MigrationAnswered, MigrationAsked } from './session-migration'
import type { ManagerCliAsked, ManagerCliAnswered } from '../shared/manager'
import type { ChildrenCliAsked } from '../shared/children'

/**
 * Where `geckit start` reaches the running application: a socket file, or a
 * named pipe on Windows (`cli/endpoint.ts`). One line of JSON in, one line out
 * once the person has answered, so the command waits for them and nothing
 * starts without them. The command ending first withdraws what it asked for.
 */

export interface StartAsked {
  /** The requesting conversation's provider-qualified ID. */
  readonly from?: string
  /** The program asking, outside any conversation, as it names itself (`geckit start --app`). */
  readonly app?: string
  readonly tasks: readonly Task[]
}

export type StartAnswered = { readonly ok: false; readonly error: string } | ({ readonly ok: true } & RequestAnswered)

export type CliAsked = StartAsked | MigrationAsked | ManagerCliAsked | EmployeesCliAsked | SettingsCliAsked | ChildrenCliAsked
export type CliAnswered = StartAnswered | MigrationAnswered | ManagerCliAnswered | EmployeesCliAnswered | SettingsCliAnswered

export const askedPath = (): string => askedEndpoint(dataDirectory())

/** A socket file left by a run that ended badly would keep the next one from listening; a pipe leaves nothing. */
const forget = (path: string): void => {
  if (endpointOnDisk()) rmSync(path, { force: true })
}

export function listenAsked(answer: (asked: CliAsked, gone: AbortSignal) => Promise<CliAnswered>): Server {
  const path = askedPath()
  const server = createServer((socket) => {
    const gone = new AbortController()
    socket.on('close', () => gone.abort())
    let rest = ''
    socket.setEncoding('utf8')
    socket.on('data', (part: string) => {
      rest += part
      const end = rest.indexOf('\n')
      if (end < 0) return
      const line = rest.slice(0, end)
      rest = ''
      let asked: CliAsked
      try {
        asked = JSON.parse(line) as CliAsked
      } catch {
        socket.end(`${JSON.stringify({ ok: false, error: 'That was not a request GeckIt reads.' })}\n`)
        return
      }
      void answer(asked, gone.signal)
        .catch((error: unknown): CliAnswered => ({ ok: false, error: String(error) }))
        .then((said) => socket.end(`${JSON.stringify(said)}\n`))
    })
    socket.on('error', () => undefined)
  })
  server.on('error', (error) => log.warn(`geckit start cannot be listened for: ${String(error)}`))
  server.listen(path)
  return server
}

export function closeAsked(server: Server | undefined): void {
  server?.close()
  forget(askedPath())
}
