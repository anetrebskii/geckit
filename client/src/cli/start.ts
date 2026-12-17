/** What `geckit start` sends and prints, apart from the socket, so it can be tested. */

import type { ReasoningEffort, RequestTask, SessionProvider } from '../shared/api'
import { LINK_KINDS, LINK_USAGE, START_LINK_KINDS, linkFlag } from '../shared/task-links'
import type { RefusedLink, StartLinksAnswered, StartLinksSaid } from '../shared/task-links'

export type Task = Pick<RequestTask, 'project' | 'text' | 'goal' | 'provider' | 'model' | 'reasoning'> & Partial<Pick<RequestTask, 'title'>> & {
  /** A saved checklist's id or name, turned into the goal by GeckIt. */
  readonly checklist?: string
  /** Items typed for this task alone. */
  readonly items?: unknown
} & StartLinksSaid



export function requestingSession(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const thread = env['CODEX_THREAD_ID']?.trim()
  if (thread) return thread.startsWith('codex:') ? thread : `codex:${thread}`
  return env['CLAUDE_CODE_SESSION_ID']?.trim() || undefined
}

/** The program a `start --app` comes from, '' where the flag has no name after it, and undefined without the flag. */
export function appNamed(args: readonly string[]): string | undefined {
  const at = args.indexOf('--app')
  if (at < 0) return undefined
  const name = (args[at + 1] ?? '').trim()
  return name.startsWith('--') ? '' : name
}

const EFFORTS: readonly ReasoningEffort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']

export const requestedProvider = (value: string): SessionProvider | undefined =>
  value === 'codex' || value === 'claude' || /^plugin:[^:]+$/.test(value) ? value as SessionProvider : undefined

export interface Answer {
  readonly ok: boolean
  readonly error?: string
  readonly tasks?: readonly ({ readonly answer: 'started' | 'queued' | 'refused'; readonly id?: string; readonly number?: number; readonly note?: string; readonly refused?: readonly RefusedLink[] } & StartLinksAnswered)[]
  readonly reply?: string
}

/** The tasks a `start` asks for, from its flags or from the file it names, or what is wrong with them. */
export function tasksFrom(args: readonly string[], read: (file: string) => string): readonly Task[] | string {
  const flags = new Map<string, string>()
  const words: string[] = []
  for (let at = 0; at < args.length; at++) {
    const one = args[at] ?? ''
    if (['--project', '--goal', '--checklist', '--items', '--title', '--conversations', '--tasks', '--provider', '--model', '--reasoning', '--app', ...START_LINK_KINDS.map(linkFlag)].includes(one)) {
      flags.set(one, args[at + 1] ?? '')
      at++
    } else if (one !== '--json') words.push(one)
  }
  const file = flags.get('--conversations') ?? flags.get('--tasks')
  let tasks: unknown
  if (file !== undefined) {
    const named = file === '-' ? 'stdin' : file
    try {
      tasks = JSON.parse(read(file))
    } catch {
      return `${named} is not a JSON array of conversations.`
    }
    if (!Array.isArray(tasks)) return `${named} is not a JSON array of conversations.`
  } else {
    const project = flags.get('--project')
    if (project === undefined || project === '') return `geckit start --project <name> [--title <title>] [--goal <condition>|--checklist <name>|--items <JSON array>] ${LINK_USAGE} <text>`
    const itemsSaid = flags.get('--items')
    let items: unknown
    if (itemsSaid !== undefined) {
      try { items = JSON.parse(itemsSaid) } catch { return '--items is not a JSON array of items.' }
    }
    const linksSaid = Object.fromEntries(START_LINK_KINDS.flatMap((kind) => {
      const said = flags.get(linkFlag(kind))?.split(',').map((one) => one.trim()).filter((one) => one !== '')
      return said === undefined ? [] : [[kind, said]]
    })) as StartLinksSaid
    tasks = [{ project, text: words.join(' '), title: flags.get('--title'), goal: flags.get('--goal'), checklist: flags.get('--checklist'), items, provider: flags.get('--provider'), model: flags.get('--model'), reasoning: flags.get('--reasoning'), ...linksSaid }]
  }
  const list = tasks as readonly Task[]
  if (list.length === 0) return 'Conversation 1 has no text.'
  if (list.length > 20) return 'At most 20 conversations at once.'
  const said = (value: string | undefined): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
  const out: Task[] = []
  for (const [index, task] of list.entries()) {
    const text = said(task.text)
    if (text === undefined) return `Conversation ${String(index + 1)} has no text.`
    const title = said(task.title)
    const goal = said(task.goal)
    const choice = said(task.provider)
    const provider = choice === undefined ? undefined : requestedProvider(choice)
    if (choice !== undefined && provider === undefined) return `Conversation ${String(index + 1)}: unsupported provider ${choice}.`
    const model = said(task.model)
    const reasoning = said(task.reasoning)?.toLowerCase()
    if (reasoning !== undefined && !EFFORTS.includes(reasoning as ReasoningEffort)) return `Conversation ${String(index + 1)}: reasoning is one of ${EFFORTS.join(', ')}; leave it out for the model's default.`
    const checklist = said(task.checklist)
    if ([goal, checklist, task.items].filter((one) => one !== undefined).length > 1) return `Conversation ${String(index + 1)}: give one of goal, checklist or items.`
    const links: { -readonly [Kind in keyof StartLinksSaid]: StartLinksSaid[Kind] } = {}
    for (const kind of START_LINK_KINDS) {
      const linked: unknown = task[kind]
      if (linked === undefined) continue
      if (!Array.isArray(linked) || linked.some((one) => typeof one !== 'string' && typeof one !== 'number')) return `Conversation ${String(index + 1)}: ${kind} is a list of tasks, T-140 or the number of an earlier conversation.`
      const earlier = (linked as readonly (string | number)[]).find((one) => typeof one === 'number' && (!Number.isInteger(one) || one < 1 || one > index))
      if (earlier !== undefined) return `Conversation ${String(index + 1)}: ${kind} ${String(earlier)} must name an earlier conversation.`
      links[kind] = linked as readonly (string | number)[]
    }
    out.push({ project: said(task.project) ?? '', text, ...(title === undefined ? {} : { title }), ...(goal === undefined ? {} : { goal }), ...(checklist === undefined ? {} : { checklist }), ...(task.items === undefined ? {} : { items: task.items }), ...(provider === undefined ? {} : { provider }), ...(model === undefined ? {} : { model }), ...(reasoning === undefined ? {} : { reasoning: reasoning as ReasoningEffort }), ...links })
  }
  return out
}

/** The answer as the command prints it: a line per task in the order sent, then the reply. */
export function answerLines(answer: Answer, json: boolean): string {
  const tasks = answer.tasks ?? []
  if (json) {
    return JSON.stringify(
      { tasks: tasks.map((one, index) => ({ task: index + 1, ...one })), ...(answer.reply === undefined ? {} : { reply: answer.reply }) },
      undefined,
      2,
    )
  }
  return [
    ...tasks.map((one, index) => {
      if (one.answer === 'refused') return `${String(index + 1)} Refused`
      const named = [one.number === undefined ? undefined : `T-${String(one.number)}`, one.id].filter((part) => part !== undefined).join(' ')
      const linked = START_LINK_KINDS.map((kind) => ((to) => (to === undefined || to.length === 0 ? '' : `, ${LINK_KINDS[kind].out.toLowerCase()} ${to.join(', ')}`))(one[kind])).join('')
      const refused = START_LINK_KINDS.map((kind) => {
        const tasks = (one.refused ?? []).filter((link) => link.kind === kind).map((link) => String(link.task))
        if (tasks.length === 0) return ''
        const which = `${tasks.join(', ')}, which ${tasks.length === 1 ? 'was' : 'were'} refused`
        return LINK_KINDS[kind].waits ? `, no longer waits for ${which}` : `, not ${LINK_KINDS[kind].out.toLowerCase()} ${which}`
      }).join('')
      return `${String(index + 1)} ${one.answer === 'started' ? 'Started' : 'Queued'} ${named}${linked}${refused}${one.note === undefined ? '' : `: ${one.note}`}`
    }),
    ...(answer.reply === undefined ? [] : [`Reply: ${answer.reply}`]),
  ].join('\n')
}
