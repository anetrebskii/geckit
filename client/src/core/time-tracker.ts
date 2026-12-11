import type { Json } from '../shared/elicitation'
import { calendarDate, dateOf } from '../shared/recurrence'
import { timeEvent, timeMarkKey, timeAt, uniqueTimeMessages } from '../shared/time'
import type { TimeDevice, TimeMark, TimeMarkInput, TimeMessage, TimeMessageInput } from '../shared/time'
import { timeTotals } from '../shared/time-report'
import type { ActivityDay, ActivityRange, DayTotals } from '../shared/time-report'
import { readDay } from './time-command'
import { TimeLog } from './time-log'
import { TimeOpen } from './time-open'

type Desktop = { readonly device: TimeDevice; readonly session?: string | undefined; readonly idle: number; readonly available: boolean }
type Describe = (session: string) => Pick<TimeMark, 'task' | 'manager' | 'folder'> & { readonly title?: string | undefined }

const stamp = (at = Date.now()): string => new Date(at).toISOString()
const idleAfter = 300

export class TimeTracker {
  readonly #log: TimeLog
  readonly #describe: Describe
  readonly #changed: () => void
  #open: TimeOpen | undefined
  #timer: ReturnType<typeof setInterval> | undefined
  #ai = new Set<string>()
  readonly #desktop = new Map<string, Desktop>()
  readonly #remoteMarks = new Map<string, Set<string>>()
  readonly #messages = new Map<string, Set<string>>()

  constructor(directory: string, describe: Describe, changed: () => void) {
    this.#log = new TimeLog(directory)
    this.#describe = describe
    this.#changed = changed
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

  today(now = Date.now()): DayTotals {
    const { channels: _channels, messages: _messages, tasks: _tasks, ...totals } = this.#day(calendarDate(now), now)
    return totals
  }

  activity(range: ActivityRange, through?: string, now = Date.now()): ActivityDay[] {
    if (range !== 7 && range !== 30) throw new Error('Choose 7 or 30 days.')
    const today = calendarDate(now)
    const end = through ?? today
    const last = dateOf(end)
    if (last === undefined || end > today) throw new Error('Choose today or an earlier date.')
    const first = Math.max(Date.parse('0001-01-01'), last.getTime() - (range - 1) * 86_400_000)
    const length = (last.getTime() - first) / 86_400_000 + 1
    const seen = new Set<string>()
    return Array.from({ length }, (_, index) => this.#day(new Date(first + index * 86_400_000).toISOString().slice(0, 10), now, seen))
  }

  #day(date: string, now: number, seen?: Set<string>): ActivityDay {
    const { spans, messages: recorded } = readDay(this.#log, date, this.#open?.entries ?? [], now, true)
    const messages = seen === undefined ? [] : uniqueTimeMessages(recorded, seen)
    const { groups, channels, typing, dictation, open, ai } = timeTotals(spans, messages)
    const tasks = [...groups].map(([id, { session, manager, task, ...metrics }]) => {
      const conversation = session === undefined ? undefined : this.#describe(session)
      const name = conversation?.title ?? (task === undefined ? manager === undefined ? 'Conversation' : 'Manager' : `T-${task}`)
      const folder = metrics.folder ?? conversation?.folder
      return { id, task, name, ...metrics, ...(folder === undefined ? {} : { folder }) }
    })
    const rank = (kind: 'open' | 'ai') => tasks
      .filter((one) => one[kind] > 0).sort((one, other) => other[kind] - one[kind]).slice(0, 5)
      .map((one) => ({ name: one.name, seconds: one[kind] }))
    let until = 0
    const parallelAi = spans.filter((one) => one.kind === 'ai' && one.seconds > 0).sort((one, other) => Date.parse(one.start) - Date.parse(other.start)).some((one) => {
      const overlaps = Date.parse(one.start) < until
      until = Math.max(until, Date.parse(one.end))
      return overlaps
    })
    return { date, typing, dictation, open, ai, longestOpen: rank('open'), longestAi: rank('ai'), parallelAi,
      messages: messages.length, tasks: seen === undefined ? [] : tasks.sort((left, right) => (left.task ?? Infinity) - (right.task ?? Infinity) || left.name.localeCompare(right.name)),
      channels: [...channels].map(([via, { count }]) => ({ via, count })).sort((left, right) => right.count - left.count || left.via.localeCompare(right.via)) }
  }
}
