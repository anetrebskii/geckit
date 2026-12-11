import type { Json } from '../shared/elicitation'
import { calendarDate } from '../shared/recurrence'
import { timeEvent, timeMarkKey, timeAt } from '../shared/time'
import type { TimeDevice, TimeMark, TimeMarkInput, TimeMessage, TimeMessageInput } from '../shared/time'
import { activityTotal, countedOnce, groupKey } from '../shared/time-report'
import type { ActivityDay, ActivityFolder, ActivitySplit, ActivityTask } from '../shared/time-report'
import { readDay } from './time-command'
import { TimeLog } from './time-log'
import { TimeOpen } from './time-open'

type Desktop = { readonly device: TimeDevice; readonly session?: string | undefined; readonly idle: number; readonly available: boolean }
type Describe = (session: string) => Pick<TimeMark, 'task' | 'manager' | 'folder'> & { readonly title?: string | undefined; readonly done?: boolean }
/** When each parent task still Done or Archived last reached Done. */
type Finished = () => readonly number[]

const stamp = (at = Date.now()): string => new Date(at).toISOString()
const idleAfter = 300

export class TimeTracker {
  readonly #log: TimeLog
  readonly #describe: Describe
  readonly #changed: () => void
  readonly #finished: Finished
  #open: TimeOpen | undefined
  #timer: ReturnType<typeof setInterval> | undefined
  #ai = new Set<string>()
  readonly #desktop = new Map<string, Desktop>()
  readonly #remoteMarks = new Map<string, Set<string>>()
  readonly #messages = new Map<string, Set<string>>()

  constructor(directory: string, describe: Describe, changed: () => void, finished: Finished = () => []) {
    this.#log = new TimeLog(directory)
    this.#describe = describe
    this.#changed = changed
    this.#finished = finished
  }

  #safely(work: (open: TimeOpen) => void): boolean {
    try {
      if (this.#open === undefined) {
        const open = new TimeOpen(this.#log)
        open.recover()
        this.#open = open
      }
      work(this.#open)
      return true
    } catch (error) {
      console.error('Could not record GeckIt time:', error instanceof Error ? error.message : error)
      return false
    }
  }

  start(): void {
    this.#safely(() => undefined)
    this.#timer ??= setInterval(() => this.#safely((open) => open.tick(stamp())), 60_000)
    this.#timer.unref?.()
  }

  stop(): void {
    clearInterval(this.#timer)
    for (const owner of new Set(this.#open?.entries.flatMap((one) => one.owner?.startsWith('desktop:') === true ? [one.owner] : []))) this.inputClosed(owner)
    this.#desktop.clear()
    for (const session of this.#ai) this.#mark({ kind: 'ai', phase: 'end', session, at: stamp() })
  }

  #mark(mark: TimeMark): boolean {
    const { title: _title, ...conversation } = mark.session === undefined ? {} : this.#describe(mark.session)
    const saved = this.#safely((open) => open.record({ ...conversation, ...mark }))
    if (saved && mark.phase === 'end') this.#changed()
    return saved
  }

  observe(working: ReadonlySet<string>, at = stamp()): void {
    for (const session of this.#ai) if (!working.has(session) && this.#mark({ kind: 'ai', phase: 'end', session, at })) this.#ai.delete(session)
    for (const session of working) if (!this.#ai.has(session) && this.#mark({ kind: 'ai', phase: 'start', session, at })) this.#ai.add(session)
  }

  input(input: TimeMarkInput, device: TimeDevice, owner: string, phone = false): boolean {
    const parsed = timeEvent({ ...input, device } as Json)
    if (parsed === undefined || parsed.kind === 'message' || parsed.kind === 'zone' || parsed.kind === 'ai' || parsed.kind === 'open' && (!phone || parsed.session === undefined)) return true
    if (Date.parse(parsed.at) > Date.now() + 60_000) return true
    const { at, kind, phase, session, keys, recovered } = parsed
    const mark = { at, kind, phase, session, keys, recovered, device, owner }
    if (!phone) return this.#mark(mark)
    const date = calendarDate(Date.parse(at))
    const id = (one: TimeMark): string => JSON.stringify([timeMarkKey(one), one.phase, Date.parse(one.at)])
    const marked = this.#remoteMarks.get(date) ?? new Set((this.#log.read(date)?.events ?? []).flatMap((one) => one.kind !== 'zone' && one.kind !== 'message' && one.owner === owner ? [id(one)] : []))
    this.#remember(this.#remoteMarks, date, marked)
    if (marked.has(id(mark))) return true
    if (mark.phase === 'end' && timeAt(input.began)) this.#resumePhone({ ...mark, at: input.began, phase: 'start' }, at)
    if (!this.#mark(mark)) return false
    marked.add(id(mark))
    return true
  }

  phone(inputs: readonly TimeMarkInput[], device: 'iphone' | 'android', owner: string, seen?: string, live: readonly TimeMarkInput[] = []): { accepted: number } {
    if (!Array.isArray(inputs) || inputs.length > 100) throw new Error('Invalid time marks batch.')
    const key = `phone:${owner}`
    let accepted = 0
    for (const input of inputs) {
      if (!this.input(input, device, key, true)) break
      accepted++
    }
    if (accepted === inputs.length && timeAt(seen) && Date.parse(seen) <= Date.now() + 60_000) {
      if (Array.isArray(live) && live.length <= 100) for (const input of live) {
        const parsed = timeEvent({ ...input, device, owner: key } as Json)
        if (parsed !== undefined && parsed.kind !== 'ai' && parsed.kind !== 'message' && parsed.kind !== 'zone' && parsed.phase === 'start') this.#resumePhone(parsed, seen)
      }
      this.#safely((open) => open.seen(key, seen))
    }
    return { accepted }
  }

  #resumePhone(start: TimeMark, until: string): void {
    const key = timeMarkKey(start)
    if (this.#open?.entries.some((one) => timeMarkKey(one) === key) === true) return
    const from = calendarDate(Date.parse(start.at))
    const to = calendarDate(Date.parse(until))
    let began = false
    let recovered: TimeMark | undefined
    for (const date of this.#log.dates(from, to)) {
      for (const event of this.#log.read(date)?.events ?? []) {
        if (event.kind === 'message' || event.kind === 'zone' || timeMarkKey(event) !== key || Date.parse(event.at) < Date.parse(start.at) || Date.parse(event.at) > Date.parse(until)) continue
        if (event.phase === 'start' && Date.parse(event.at) === Date.parse(start.at)) began = true
        if (event.phase === 'end') recovered = event.recovered === true ? event : undefined
      }
    }
    if (began && recovered !== undefined && Date.parse(recovered.at) < Date.parse(until)) this.#mark({ ...start, at: recovered.at })
  }

  desktop(owner: string, state: Desktop, at = stamp()): void {
    const key = `desktop:${owner}`
    const before = this.#desktop.get(key)
    const session = state.available && state.idle < idleAfter ? state.session : undefined
    if (before?.session !== session) {
      if (before?.session !== undefined) {
        const open = this.#open?.entries.find((one) => one.owner === key && one.kind === 'open')
        const lastInput = Date.parse(at) - state.idle * 1_000
        const end = state.idle >= idleAfter ? stamp(Math.max(lastInput, open === undefined ? lastInput : Date.parse(open.start))) : at
        this.#mark({ kind: 'open', phase: 'end', session: before.session, device: before.device, owner: key, at: end })
      }
      if (session !== undefined) this.#mark({ kind: 'open', phase: 'start', session, device: state.device, owner: key, at })
    }
    this.#desktop.set(key, { ...state, session })
  }

  desktopClosed(owner: string, at = stamp()): void {
    const key = owner.startsWith('desktop:') ? owner : `desktop:${owner}`
    this.#desktop.delete(key)
    const owners = new Set(this.#open?.entries.flatMap((one) => one.owner === key || one.owner?.startsWith(`${key}:`) === true ? [one.owner] : []))
    for (const owner of owners) this.inputClosed(owner, at)
  }

  inputClosed(owner: string, at = stamp()): void {
    if (this.#open?.entries.some((one) => one.owner === owner) !== true) return
    if (this.#safely((open) => open.close(owner, at))) this.#changed()
  }

  message(input: TimeMessageInput & Pick<TimeMessage, 'session' | 'manager'>): void {
    const session = input.session
    const { task, manager } = session === undefined ? {} : this.#describe(session)
    const event: TimeMessage = { kind: 'message', task, manager, ...input, at: input.at ?? stamp() }
    this.#safely(() => {
      const key = (one: TimeMessage): string => JSON.stringify([one.via, one.chat, one.id])
      const date = calendarDate(Date.parse(event.at))
      const seen = this.#messages.get(date) ?? new Set((this.#log.read(date)?.events ?? []).flatMap((one) => one.kind === 'message' && one.id !== undefined ? [key(one)] : []))
      this.#remember(this.#messages, date, seen)
      if (event.id !== undefined && seen.has(key(event))) return
      this.#log.append(event)
      if (event.id !== undefined) seen.add(key(event))
    })
  }

  #remember(cache: Map<string, Set<string>>, date: string, entries: Set<string>): void {
    if (cache.has(date)) return
    if (cache.size === 8) { const oldest = cache.keys().next().value; if (oldest !== undefined) cache.delete(oldest) }
    cache.set(date, entries)
  }

  today(now = Date.now()): ActivityDay {
    return this.#day(calendarDate(now), now)
  }

  /** The last 7 local days, ending today. */
  activity(now = Date.now()): ActivityDay[] {
    const finished = this.#finished()
    return Array.from({ length: 7 }, (_, index) => this.#day(calendarDate(now - (6 - index) * 86_400_000), now, finished))
  }

  #day(date: string, now: number, finished = this.#finished()): ActivityDay {
    const { spans } = readDay(this.#log, date, this.#open?.entries ?? [], now, true)
    const split = (): { reading: number; writing: number; dictating: number } => ({ reading: 0, writing: 0, dictating: 0 })
    const total = split()
    const folders = new Map<string | undefined, { split: ReturnType<typeof split>; tasks: Map<string, Omit<ActivityTask, keyof ActivitySplit> & { split: ReturnType<typeof split> }> }>()
    for (const { span, part, seconds } of countedOnce(spans)) {
      total[part] += seconds
      const conversation = span.session === undefined ? undefined : this.#describe(span.session)
      const path = span.folder ?? conversation?.folder
      const folder = folders.get(path) ?? { split: split(), tasks: new Map() }
      folders.set(path, folder)
      folder.split[part] += seconds
      const key = groupKey(span)
      if (key === undefined || span.session === undefined) continue
      const task = folder.tasks.get(key) ?? { id: span.session, split: split(), ...(span.task === undefined ? {} : { task: span.task }),
        name: conversation?.title ?? (span.task === undefined ? span.manager === undefined ? 'Conversation' : 'Manager' : `T-${span.task}`), ...(conversation?.done === true ? { done: true as const } : {}) }
      folder.tasks.set(key, task)
      task.split[part] += seconds
    }
    const whole = <Shape extends ActivitySplit>(one: Shape): Shape => ({ ...one, reading: Math.round(one.reading), writing: Math.round(one.writing), dictating: Math.round(one.dictating) })
    const longest = (left: ActivitySplit, right: ActivitySplit): number => activityTotal(right) - activityTotal(left)
    const listed: ActivityFolder[] = [...folders].map(([path, one]) => whole({ ...one.split, ...(path === undefined ? {} : { folder: path }),
      tasks: [...one.tasks.values()].map(({ split: amounts, ...task }) => whole({ ...task, ...amounts })).sort(longest) }))
      .sort((left, right) => Number(left.folder === undefined) - Number(right.folder === undefined) || longest(left, right))
    return { date, ...whole(total), finished: finished.filter((at) => calendarDate(at) === date).length, folders: listed }
  }
}
