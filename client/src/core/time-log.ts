import { appendFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { calendarDate, dateOf } from '../shared/recurrence'
import type { Json } from '../shared/elicitation'
import { jsonObject } from '../shared/elicitation'
import { timeEvent } from '../shared/time'
import type { TimeEvent, TimeFile } from '../shared/time'

export function readTimeText(path: string): string | undefined {
  try { return readFileSync(path, 'utf8') }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
}

export class TimeLog {
  readonly folder: string
  #day: undefined | { date: TimeFile['date']; zone: TimeFile['zone'] }

  constructor(directory: string) {
    this.folder = join(directory, 'time')
  }

  dates(from: string, to: string): string[] {
    try {
      return readdirSync(this.folder).flatMap((name) => {
        const date = name.slice(0, -6)
        return name.endsWith('.jsonl') && dateOf(date) !== undefined && date >= from && date <= to ? [date] : []
      }).sort()
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
      throw error
    }
  }

  read(date: string): { header: TimeFile; events: TimeEvent[] } | undefined {
    const text = readTimeText(this.#path(date))
    return text === undefined || text === '' ? undefined : this.#read(date, text)
  }

  append(event: TimeEvent, zone = Intl.DateTimeFormat().resolvedOptions().timeZone, date?: string): void {
    const checked = timeEvent({ ...event } as Json)
    if (checked === undefined) throw new Error('Invalid time event.')
    const day = date ?? calendarDate(Date.parse(checked.at), zone)
    const path = this.#path(day)
    const lines: (TimeEvent | TimeFile)[] = []
    let prefix = ''
    let previous = this.#day?.date === day ? this.#day.zone : undefined
    if (previous === undefined) {
      const text = readTimeText(path)
      if (text === undefined || text === '') {
        mkdirSync(this.folder, { recursive: true, mode: 0o700 })
        lines.push({ kind: 'file', v: 1, date: day, zone })
        previous = zone
      } else {
        const { header, events } = this.#read(day, text)
        const last = events.findLast((one) => one.kind === 'zone')
        previous = last?.kind === 'zone' ? last.zone : header.zone
        if (!text.endsWith('\n')) prefix = '\n'
      }
    }
    if (checked.kind === 'zone' && previous === checked.zone && lines.length === 0) return
    if (previous !== zone && checked.kind !== 'zone') lines.push({ kind: 'zone', at: checked.at, zone })
    lines.push(checked)
    try { appendFileSync(path, prefix + lines.map((one) => JSON.stringify(one) + '\n').join(''), { mode: 0o600 }) }
    catch (error) { this.#day = undefined; throw error }
    this.#day = { date: day, zone: checked.kind === 'zone' ? checked.zone : zone }
  }

  #path(date: string): string {
    if (dateOf(date) === undefined) throw new Error('Invalid time log date.')
    return join(this.folder, `${date}.jsonl`)
  }

  #read(date: string, text: string): { header: TimeFile; events: TimeEvent[] } {
    const [first = '', ...lines] = text.split('\n')
    const header = jsonObject(JSON.parse(first) as Json)
    if (header?.['kind'] !== 'file' || header['v'] !== 1 || header['date'] !== date || typeof header['zone'] !== 'string') throw new Error(`Unsupported time log header for ${date}.`)
    const events = lines.flatMap((line) => {
      if (line.trim() === '') return []
      let value: Json
      try { value = JSON.parse(line) as Json }
      catch { return [] }
      const event = timeEvent(value)
      return event === undefined ? [] : [event]
    })
    return { header: { kind: 'file', v: 1, date, zone: header['zone'] }, events }
  }
}
