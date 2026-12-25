import type { ChatSession } from '../shared/api'
import type { Employee } from '../shared/employees'
import type { ManagerThread, ManagerView } from '../shared/manager'
import { awaitingApproval } from '../shared/checklists'
import { containsSecret } from '../shared/channel-safety'
import { commandSaid, say, workerDoing } from './manager-voice'
import type { Speech } from './manager-voice'

export interface ThreadWorker {
  readonly id: ChatSession['id']
  readonly title?: ChatSession['title']
  readonly line: string
  readonly active: boolean
}

/** What a channel conversation's status message says about Manager and the workers of that thread, as docs/ux/channel-status.md lists it. */
export interface ThreadActivity {
  readonly manager: string
  readonly ending: string
  readonly active: boolean
  readonly workers: readonly ThreadWorker[]
  /** What Manager itself is doing while it prepares an answer, in words; absent while it is not working on a message. */
  readonly answering?: string
  /** The language the lines are in, so the status message words its own lines the same way. */
  readonly language?: Speech
}

const WORKERS = 8
const REASON = 200
const TITLE = 80
const STANDS = 120
const TASKS = 3

function workerSaid(worker: ChatSession, speech?: Speech): { readonly said: string; readonly active: boolean } {
  const said = say(speech).worker
  if (worker.goalPause !== undefined) return { said: said.paused, active: false }
  if (worker.state === 'working') return { said: said.working, active: true }
  if (worker.state === 'asks') return { said: said.asks, active: false }
  const approve = awaitingApproval(worker.checklist)
  if (approve !== undefined) return { said: containsSecret(approve.title) ? said.approval : `${said.approval}: ${clip(approve.title, TITLE)}`, active: false }
  if (worker.delivery?.status === 'pending') return { said: said.pending, active: true }
  if (worker.waits === true || (worker.queued?.length ?? 0) > 0) return { said: said.slot, active: true }
  if (worker.state === 'limit') return { said: said.limit, active: true }
  if (worker.state === 'failed') return { said: said.failed, active: false }
  if (running(worker).length > 0) return { said: said.background, active: true }
  return { said: said.finished, active: false }
}

const running = (worker: ChatSession): NonNullable<ChatSession['tasks']> => (worker.tasks ?? []).filter((task) => task.status === 'running' || task.status === 'asks')
const clip = (text: string, limit: number): string => text.length > limit ? `${text.slice(0, limit - 1)}…` : text
const oneLine = (text: string): string => text.replace(/[\r\n]+/g, ' ').trim()
const titled = (title: string, speech?: Speech): string => containsSecret(title) ? say(speech).task : clip(oneLine(title), TITLE) || say(speech).task

function workerLine(worker: ChatSession, title: ChatSession['title'], employeeName: Employee['name'] | undefined, speech?: Speech): string {
  const words = say(speech)
  const doing = worker.goalPause === undefined && worker.state === 'working' ? workerDoing(worker.stands.split('\n')[0] ?? '', speech) : undefined
  const said = doing === undefined || containsSecret(doing) ? workerSaid(worker, speech).said : clip(doing, STANDS)
  const name = employeeName === undefined || containsSecret(employeeName) ? '' : clip(oneLine(employeeName), TITLE)
  const lines = [`• ${title} - ${name === '' ? said : words.namedWorker(name, said)}`]
  const tasks = running(worker)
  for (const task of tasks.slice(0, TASKS)) {
    const what = task.command !== undefined && task.what.trim() === task.command.split('\n')[0]?.trim() ? commandSaid(task.command, speech) : task.what
    lines.push(`  - ${containsSecret(what) ? words.backgroundTask : clip(what, TITLE)}: ${task.status === 'asks' ? words.taskAsks : words.taskRuns}`)
  }
  if (tasks.length > TASKS) lines.push(`  - ${words.moreBackground(tasks.length - TASKS)}`)
  return lines.join('\n')
}

export function threadActivity(view: ManagerView, id: ManagerThread['id'], now = Date.now(), employees: readonly Pick<Employee, 'id' | 'name'>[] = []): ThreadActivity | undefined {
  const thread = view.threads?.find((one) => one.id === id)
  if (thread === undefined || thread.closed !== undefined) return undefined
  const reason = (thread.error ?? '').split('\n')[0]?.slice(0, REASON) ?? ''
  const failed = thread.state === 'failed'
  const asks = view.decisions.some((one) => one.thread === id)
  const speech = thread.language
  const words = say(speech)
  const manager = failed ? words.stopped(reason) : asks ? words.asks : words.progress
  let paused = false
  const workers = thread.owns.flatMap((worker) => {
    const found = view.workers.find((one) => one.id === worker)
    if (found === undefined) return []
    if (found.goalPause !== undefined) paused = true
    const title = titled(found.title, speech)
    const name = found.employeeId === undefined ? undefined : employees.find((one) => one.id === found.employeeId)?.name
    return [{ id: worker, title, line: workerLine(found, title, name, speech), active: workerSaid(found).active }]
  })
  const ending = failed ? words.stopped(reason) : asks ? words.asks : paused ? words.goalPaused : words.done
  const active = !failed && thread.manager !== undefined
  const doing = thread.manager === 'received' ? words.doing.starting : thread.note ?? workerDoing(thread.conversation?.stands.split('\n')[0] ?? '', speech) ?? words.doing.thinking
  const line = containsSecret(doing) ? words.doing.thinking : clip(doing, STANDS)
  const minutes = thread.since === undefined ? 0 : Math.max(0, Math.floor((now - thread.since) / 60_000))
  const answering = active ? words.answering(minutes, `${line.charAt(0).toUpperCase()}${line.slice(1)}`) : undefined
  const skills = thread.skills?.length ? '\n' + thread.skills.join('\n') : ''
  return { manager: manager + skills, ending, active, workers, ...(answering === undefined ? {} : { answering: answering + skills }), ...(speech === undefined ? {} : { language: speech }) }
}

export interface StatusPoster {
  format?(text: string, bold?: boolean): string
  post(text: string): Promise<string>
  edit(id: string, text: string): Promise<void>
  remove(id: string): Promise<void>
}

/**
 * The status message of a channel conversation, docs/ux/channel-status.md: shown while Manager is free and the thread's workers run, edited as they change at most once per `gap`, saying what Manager does while it works on a message and taken away when it sends something, then posted again below it, and left with its ending when the work is over until Manager sends something or the person writes, which deletes it.
 */
export class StatusMessage {
  readonly #poster: StatusPoster
  readonly #gap: number
  readonly #now: () => number
  readonly #wait: (ms: number) => Promise<void>
  readonly #failed: (error: unknown) => void
  #stretch = false
  readonly #seen: string[] = []
  readonly #lines = new Map<ThreadWorker['id'], ThreadWorker>()
  #id: string | undefined
  #left: string | undefined
  #shown = ''
  #want: string | undefined
  #closing = false
  #lower = false
  /** What is wanted is the line saying what Manager does while it prepares an answer. */
  #answering = false
  #after: Promise<unknown> = Promise.resolve()
  #flushing = false
  #edited = 0

  constructor(poster: StatusPoster, options: { readonly gap?: number; readonly now?: () => number; readonly wait?: (ms: number) => Promise<void>; readonly failed?: (error: unknown) => void } = {}) {
    this.#poster = poster
    this.#gap = options.gap ?? 3_000
    this.#now = options.now ?? Date.now
    this.#wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.#failed = options.failed ?? (() => undefined)
  }

  update(activity: ThreadActivity | undefined): void {
    if (activity === undefined) { this.#stretch = false; this.#id = undefined; this.#shown = ''; this.#want = undefined; this.#closing = false; return }
    if (activity.active) this.#drop()
    const answering = activity.active && activity.answering !== undefined
      ? this.#format(activity.answering)
      : undefined
    const working = activity.workers.some((one) => one.active)
    if (!this.#stretch) {
      if (!working) {
        if (answering !== undefined || this.#answering) { this.#answering = answering !== undefined; this.#closing = false; this.#want = answering; void this.#flush() }
        return
      }
      this.#stretch = true
      this.#seen.length = 0
      this.#lines.clear()
    }
    this.#closing = false
    for (const worker of activity.workers) {
      if (worker.active && !this.#seen.includes(worker.id)) this.#seen.push(worker.id)
      if (this.#seen.includes(worker.id)) this.#lines.set(worker.id, worker)
    }
    // Manager's turn is over: its line goes, and the workers' status comes back below what it sent.
    if (this.#answering && answering === undefined && this.#id !== undefined) this.#lower = true
    this.#answering = answering !== undefined
    if (activity.active) this.#want = answering
    else if (working) this.#want = this.#text(activity.manager, activity.language)
    else {
      this.#stretch = false
      if (this.#want === undefined) { void this.#flush(); return }
      this.#want = this.#text(activity.ending, activity.language)
      this.#closing = true
    }
    void this.#flush()
  }

  /** Something Manager sends is on its way: the status goes below it once it is there. */
  after(sent: Promise<unknown>): void {
    this.#after = Promise.all([this.#after, sent.catch(() => undefined)])
    if (this.#answering) { this.#answering = false; this.#want = undefined }
    this.#drop()
    if (this.#id !== undefined && !this.#closing) { this.#lower = true; void this.#flush() }
  }

  #drop(): void {
    const id = this.#left
    if (id === undefined) return
    this.#left = undefined
    this.#poster.remove(id).catch(this.#failed)
  }

  #text(first: string, speech: Speech | undefined): string {
    const workers = this.#seen.slice(0, WORKERS).map((id) => {
      const worker = this.#lines.get(id)
      if (worker === undefined) return ''
      if (worker.title === undefined) return this.#format(worker.line)
      const prefix = `• ${worker.title}`
      return `• ${this.#format(worker.title, true)}${this.#format(worker.line.slice(prefix.length))}`
    })
    const more = this.#seen.length - WORKERS
    return [this.#format(first, first === say(speech).progress), ...workers, ...(more > 0 ? [say(speech).more(more)] : [])].join('\n')
  }

  #format(text: string, bold?: boolean): string {
    return this.#poster.format?.(text, bold) ?? text
  }

  async #flush(): Promise<void> {
    if (this.#flushing) return
    this.#flushing = true
    try {
      for (;;) {
        const want = this.#want
        if (this.#id !== undefined && (want === undefined || this.#lower)) {
          const id = this.#id
          this.#id = undefined
          this.#shown = ''
          this.#lower = false
          await this.#poster.remove(id)
          continue
        }
        this.#lower = false
        if (want === undefined) break
        if (want === this.#shown) {
          if (this.#closing) { this.#left = this.#id; this.#id = undefined; this.#shown = ''; this.#want = undefined; this.#closing = false }
          break
        }
        if (this.#id === undefined) {
          await this.#after
          if (this.#want !== want || this.#lower) continue
          this.#drop()
          this.#id = await this.#poster.post(want)
        } else {
          const left = this.#edited + this.#gap - this.#now()
          if (left > 0) { await this.#wait(left); continue }
          await this.#poster.edit(this.#id, want)
        }
        this.#edited = this.#now()
        this.#shown = want
      }
    } catch (error) {
      this.#failed(error)
      if (this.#shown === '') this.#id = undefined
    } finally { this.#flushing = false }
  }
}
