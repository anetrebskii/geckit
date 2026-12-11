import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { calendarDate } from '../shared/recurrence'
import type { Json } from '../shared/elicitation'
import { jsonObject } from '../shared/elicitation'
import { openTime, pairTime, timeEvent, timeMarkKey } from '../shared/time'
import type { OpenTime, TimeMark } from '../shared/time'
import { writeJson } from './configuration'
import { readTimeText } from './time-log'
import type { TimeLog } from './time-log'

const openPath = (log: TimeLog): string => join(log.folder, 'open.json')

export function readOpenTime(log: TimeLog): OpenTime[] {
  const text = readTimeText(openPath(log))
  if (text === undefined) return []
  const state = jsonObject(JSON.parse(text) as Json)
  if (state?.['v'] !== 1 || !Array.isArray(state['open'])) throw new Error('Unsupported time log open state.')
  return state['open'].flatMap((one) => openTime(one) ?? [])
}

export function nextDay(start: number, end: number, date: string, zone: string): string {
  let low = start + 1
  let high = end
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2)
    if (calendarDate(middle, zone) <= date) low = middle + 1
    else high = middle
  }
  return new Date(low).toISOString()
}

export class TimeOpen {
  readonly #log: TimeLog
  #open: OpenTime[]
  #dirty = false

  constructor(log: TimeLog) {
    this.#log = log
    this.#open = readOpenTime(log)
  }

  get entries(): readonly OpenTime[] { return this.#open }

  recover(zone = Intl.DateTimeFormat().resolvedOptions().timeZone): void {
    for (const entry of this.#open) {
      const keptZone = entry.zone ?? zone
      const date = entry.date ?? calendarDate(Date.parse(entry.start), keptZone)
      const remaining = pairTime(this.#log.read(date)?.events ?? []).pending.get(timeMarkKey(entry))
      if (remaining !== undefined && Date.parse(remaining.at) === Date.parse(entry.start)) {
        const final = this.#advance(entry.seen, keptZone, timeMarkKey(entry)).find((one) => timeMarkKey(one) === timeMarkKey(entry)) ?? entry
        this.#appendEnd(final, final.seen, final.zone ?? keptZone, final.date ?? date, { recovered: true })
      }
    }
    if (this.#open.length > 0) this.#save([])
  }

  record(mark: TimeMark, zone = Intl.DateTimeFormat().resolvedOptions().timeZone): void {
    const checked = timeEvent({ ...mark } as Json)
    if (checked === undefined || checked.kind === 'zone' || checked.kind === 'message') throw new Error('Invalid time mark.')
    const key = timeMarkKey(checked)
    const found = this.#open.find((one) => timeMarkKey(one) === key)
    if (found !== undefined && Date.parse(found.start) === Date.parse(checked.at) && checked.phase === 'start' ||
        found === undefined && checked.phase === 'end' || found !== undefined && Date.parse(checked.at) < Date.parse(found.start)) {
      if (this.#dirty) this.#save(this.#open)
      return
    }

    const advanced = this.#advance(checked.at, zone, key)
    const open = advanced.find((one) => timeMarkKey(one) === key)
    const next = advanced.filter((one) => timeMarkKey(one) !== key)
    if (open !== undefined) {
      const previousZone = open.zone ?? zone
      this.#appendEnd(open, checked.at, previousZone, open.date ?? calendarDate(Date.parse(open.start), previousZone), checked.phase === 'start' ? { recovered: true } : checked)
    }
    if (checked.phase === 'start') {
      const { at, phase: _phase, keys: _keys, recovered: _recovered, ...activity } = checked
      this.#log.append(checked, zone)
      next.push({ ...activity, start: at, seen: at, zone, date: calendarDate(Date.parse(at), zone) })
    }
    this.#save(next)
  }

  tick(at: string, zone = Intl.DateTimeFormat().resolvedOptions().timeZone): void {
    if (this.#open.length > 0 || this.#dirty) this.#save(this.#advance(at, zone, undefined, true))
  }

  seen(owner: string, at: string, zone = Intl.DateTimeFormat().resolvedOptions().timeZone): void {
    const updated = this.#open.map((entry) => entry.owner === owner && Date.parse(at) > Date.parse(entry.seen)
      ? this.#advanceEntry(entry, at, zone, true)
      : entry)
    if (updated.some((entry, index) => entry !== this.#open[index])) this.#save(updated)
  }

  close(owner: string, at: string): void {
    for (const entry of this.#open.filter((one) => one.owner === owner)) {
      const { start: _start, seen: _seen, date: _date, zone: _zone, ...activity } = entry
      this.record({ ...activity, at, phase: 'end' })
    }
  }

  #advance(at: string, zone: string, only?: string, tick = false): OpenTime[] {
    return this.#open.map((entry) => (only !== undefined && timeMarkKey(entry) !== only || tick && entry.owner?.startsWith('phone:')) ? entry : this.#advanceEntry(entry, at, zone, tick))
  }

  #advanceEntry(entry: OpenTime, at: string, zone: string, tick: boolean): OpenTime {
    if (Date.parse(at) < Date.parse(entry.start)) return entry
    const previousZone = entry.zone ?? zone
    let date = entry.date ?? calendarDate(Date.parse(entry.start), previousZone)
    // Idle and typing ends can arrive with timestamps earlier than this checkpoint.
    const delay = entry.owner === undefined ? 0 : entry.kind === 'typing' ? 30_000 : entry.kind === 'open' && !entry.owner.startsWith('phone:') ? 300_000 : 0
    const last = calendarDate(Date.parse(at) - (tick ? delay : 0), previousZone)
    let open = entry
    while (date < last) {
      const boundary = nextDay(Date.parse(open.start), Date.parse(at), date, previousZone)
      const next = calendarDate(Date.parse(boundary), previousZone)
      this.#split(open, boundary, date, previousZone, next, previousZone)
      open = { ...open, start: boundary, zone: previousZone, date: next }
      date = next
    }
    const today = calendarDate(Date.parse(at), zone)
    if (date !== today && (!tick || previousZone !== zone)) {
      this.#split(open, at, date, previousZone, today, zone)
      open = { ...open, start: at, zone, date: today }
    } else if (previousZone !== zone) {
      this.#log.append({ kind: 'zone', at, zone }, zone, today)
      open = { ...open, zone, date }
    }
    return { ...open, seen: at }
  }

  #split(entry: OpenTime, at: string, date: string, zone: string, next: string, nextZone: string): void {
    const key = timeMarkKey(entry)
    const previous = this.#log.read(date)?.events ?? []
    if (!previous.some((one) => one.kind === entry.kind && one.phase === 'end' && one.at === at && timeMarkKey(one) === key)) this.#appendEnd(entry, at, zone, date)
    const following = this.#log.read(next)?.events ?? []
    if (!following.some((one) => one.kind === entry.kind && one.phase === 'start' && one.at === at && timeMarkKey(one) === key)) {
      const { seen: _seen, start: _start, zone: _zone, date: _date, ...activity } = entry
      this.#log.append({ ...activity, phase: 'start', at }, nextZone, next)
    }
  }

  #appendEnd(entry: OpenTime, at: string, zone: string, date: string, detail?: Pick<TimeMark, 'keys' | 'recovered'>): void {
    const { seen: _seen, start: _start, zone: _zone, date: _date, folder: _folder, ...activity } = entry
    const { keys, recovered } = detail ?? {}
    this.#log.append({ ...activity, phase: 'end', at, ...(keys === undefined ? {} : { keys }), ...(recovered === undefined ? {} : { recovered }) }, zone, date)
  }

  #save(open: OpenTime[]): void {
    this.#open = open
    this.#dirty = true
    mkdirSync(this.#log.folder, { recursive: true, mode: 0o700 })
    writeJson(openPath(this.#log), { v: 1, open })
    this.#dirty = false
  }
}
