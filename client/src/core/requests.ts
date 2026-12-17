import { assistantsIn, providerOf } from '../shared/api'
import type { ChatSession, RequestLink } from '../shared/api'
import { LINK_KINDS, START_LINK_KINDS } from '../shared/task-links'
import type { StartLinkKind } from '../shared/task-links'
import type { Sessions, Asking } from '../main/sessions'
import type { StartAsked, StartAnswered } from '../main/asked'
import { firstLine } from '../main/sessions/wording'
import { projectSaid } from '../main/orders'
import { getSettings } from '../main/store'
import type { TaskChecklist } from '../shared/checklists'
import { taskPlan } from '../shared/checklists'
import { isClaudeEffort } from '../shared/providers'

/** From this many tasks in one request, a conversation's request waits for the person; fewer start at once. */
const ASK_FROM = 5

export async function requestTasks(held: Sessions, ask: StartAsked, gone: AbortSignal, hostNamed: (id: string) => string | undefined): Promise<StartAnswered> {
  // A program names itself; the name is only shown, since nothing starts before the person says so.
  const app = typeof ask.app === 'string' ? firstLine(ask.app.trim(), 40) : ''
  if (app === '' && (typeof ask.from !== 'string' || ask.from === '')) return { ok: false, error: 'Run this from a Claude Code or Codex session, or name the program with --app.' }
  const tasks = Array.isArray(ask.tasks) ? ask.tasks : []
  if (tasks.length === 0) return { ok: false, error: 'Task 1 has no text.' }
  if (tasks.length > 20) return { ok: false, error: 'At most 20 tasks at once.' }
  const projects = getSettings().projects
  const from = app === '' ? held.requestOrigin(ask.from ?? '') : undefined
  // The list as held answers at once; it is read again from disk, which takes up to a minute, only where it lacks the asking conversation or a linked task.
  const unseen = (list: readonly ChatSession[]): boolean => (from !== undefined && !list.some((one) => one.id === from)) || tasks.some((task, index) => typeof requestLinks(held, list, task, index) === 'string')
  let listed = await held.kept(projects)
  if (unseen(listed)) listed = await held.list(projects)
  if (from !== undefined && !listed.some((one) => one.id === from)) {
    return { ok: false, error: "This conversation's folder is not one of your folders in GeckIt." }
  }
  const asking: Asking[] = []
  for (const [index, task] of tasks.entries()) {
    const root = projects.find((one) => projectSaid(one, hostNamed) === task.project)
    if (root === undefined) {
      const names = projects.map((one) => projectSaid(one, hostNamed)).join(', ')
      return { ok: false, error: `Task ${String(index + 1)}: no folder called ${String(task.project)}. There are: ${names}` }
    }
    const text = typeof task.text === 'string' ? task.text.trim() : ''
    if (text === '') return { ok: false, error: `Task ${String(index + 1)} has no text.` }
    const title = typeof task.title === 'string' && task.title.trim() !== '' ? task.title.trim() : text.split(/(?<=[.!?])\s/)[0] ?? text
    let checklist: TaskChecklist | undefined
    try {
      ({ checklist } = taskPlan(getSettings().checklists ?? [], root, { goal: typeof task.goal === 'string' ? task.goal : undefined, checklist: typeof task.checklist === 'string' ? task.checklist : undefined, items: task.items }))
    } catch (error) {
      return { ok: false, error: `Task ${String(index + 1)}: ${error instanceof Error ? error.message : String(error)}` }
    }
    const enabled = assistantsIn(getSettings())
    const provider = task.provider ?? (from === undefined ? enabled[0] ?? 'claude' : providerOf(from))
    if (!enabled.includes(provider)) return { ok: false, error: `Task ${String(index + 1)}: provider ${provider} is not enabled.` }
    if (task.reasoning !== undefined && (provider === 'claude' || provider === 'plugin:claude-tmux') && !isClaudeEffort(task.reasoning)) return { ok: false, error: `Task ${String(index + 1)}: Claude Code takes reasoning low, medium, high, xhigh or max.` }
    const linked = requestLinks(held, listed, task, index)
    if (typeof linked === 'string') return { ok: false, error: `Task ${String(index + 1)}: ${linked}` }
    asking.push({ provider, ...(task.model === undefined ? {} : { model: task.model }), ...(task.reasoning === undefined ? {} : { reasoning: task.reasoning }), project: task.project, root, title: firstLine(title, 100), text, ...(checklist === undefined ? {} : { checklist }), ...(linked.length === 0 ? {} : { linked }) })
  }
  const mode = getSettings().chatMode
  const answered = from === undefined ? await held.requestFromApp(app, asking, mode, gone) : await held.request(from, asking, mode, gone, asking.length < ASK_FROM)
  return answered === undefined ? { ok: false, error: 'The requesting conversation stopped waiting.' } : { ok: true, ...answered }
}

/** A requested task's links of every kind `geckit start` takes, each read from the field of its name. */
export function requestLinks(held: Pick<Sessions, 'taskId'>, listed: readonly Pick<ChatSession, 'id' | 'status'>[], task: { readonly [Kind in StartLinkKind]?: unknown }, index: number): readonly RequestLink[] | string {
  const linked: RequestLink[] = []
  for (const kind of START_LINK_KINDS) {
    const one = linksSaid(held, listed, kind, task[kind], index)
    if (typeof one === 'string') return one
    linked.push(...one)
  }
  return linked
}

/**
 * One kind of a requested task's links, read from what the command sent: `T-140` (or an id) for a task on the board,
 * a number for an earlier task of the same request. An earlier one only, so a request cannot link itself in a loop.
 */
export function linksSaid(held: Pick<Sessions, 'taskId'>, listed: readonly Pick<ChatSession, 'id' | 'status'>[], kind: StartLinkKind, said: unknown, index: number): readonly RequestLink[] | string {
  const rule = LINK_KINDS[kind]
  const shape = `${kind} is a list of tasks: T-140, or the number of an earlier task in this request.`
  if (said === undefined) return []
  if (!Array.isArray(said)) return shape
  const linked: RequestLink[] = []
  for (const one of said as readonly unknown[]) {
    if (typeof one === 'number') {
      if (!Number.isInteger(one) || one < 1 || one > index) return `${kind} ${String(one)} must name an earlier task in this request.`
      if (!linked.some((kept) => 'task' in kept && kept.task === one)) linked.push({ kind, task: one })
      continue
    }
    if (typeof one !== 'string' || one.trim() === '') return shape
    let id: string
    try { id = held.taskId(one.trim()) } catch (error) { return error instanceof Error ? error.message : String(error) }
    const row = listed.find((kept) => kept.id === id)
    if (row === undefined) return `No task ${one.trim()} on this computer.`
    if (rule.waits && (row.status === 'done' || row.status === 'archived')) return `${one.trim()} is ${row.status === 'archived' ? 'Archived' : 'Done'} already.`
    if (!linked.some((kept) => 'id' in kept && kept.id === id)) linked.push({ kind, id })
  }
  if (rule.one && linked.length > 1) return `${kind} takes one task.`
  return linked
}
