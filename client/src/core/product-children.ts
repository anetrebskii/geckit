import type { CoreRuntime } from './runtime'
import { dispatchProduct } from './product-cli'
import { noteLinks } from '../shared/task-links'
import { CHILD_COMMANDS } from '../shared/children'
import type { ChildrenCliAsked } from '../shared/children'

/** `geckit children <command> --id <task>`: the sessions command, run only on a task started from the asking conversation. */
export async function childrenCommand(runtime: CoreRuntime, ask: ChildrenCliAsked): Promise<string> {
  const [command, ...rest] = Array.isArray(ask.args) && ask.args.every((one) => typeof one === 'string') ? ask.args : []
  if (command === undefined || !(CHILD_COMMANDS as readonly string[]).includes(command)) throw new Error(`Use geckit children ${CHILD_COMMANDS.join('|')} --id <task> ...`)
  if (typeof ask.session !== 'string' || ask.session === '') throw new Error('Run this from the Claude Code or Codex conversation that started the task.')
  // Flags come in pairs, as flagsFrom reads them, so a value spelled --id is never taken for the task.
  const at = rest.findIndex((one, index) => index % 2 === 0 && one === '--id')
  const asked = at < 0 ? undefined : rest[at + 1]
  if (asked === undefined) throw new Error('Name the task with --id <id or T-number>.')
  const id = runtime.sessions.taskId(asked)
  const parent = noteLinks(runtime.notes.all()[id]).find((one) => one.kind === 'from')?.to
  if (parent !== ask.session) throw new Error(`${asked} was not started from this conversation. Only tasks it started can be managed here; see geckit linked.`)
  if (command === 'follow' || command === 'unfollow') {
    if (rest.length !== 2) throw new Error(`Use geckit children ${command} --id <task>.`)
    runtime.sessions.followParent(id, command === 'follow')
    return JSON.stringify({ id, reports: command === 'follow' })
  }
  return dispatchProduct(runtime, ['sessions', command, ...rest], 'operator')
}
