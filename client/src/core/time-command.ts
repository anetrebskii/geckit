import { join } from 'node:path'

import type { Json } from '../shared/elicitation'
import { jsonObject } from '../shared/elicitation'
import { calendarDate, dateOf } from '../shared/recurrence'
import { pairTime, timeMarkKey, timeSpan, uniqueTimeMessages } from '../shared/time'
import type { OpenTime, TimeMessage, TimeSpan } from '../shared/time'
import { timeCsv, timeCsvRow, timeSummary } from '../shared/time-report'
import { canStartService } from './ownership'
import { readTimeText, TimeLog } from './time-log'
import { nextDay, readOpenTime } from './time-open'

export const TIME_USAGE = 'geckit time [today|yesterday|YYYY-MM-DD] [--to YYYY-MM-DD] [--spans] [--messages]'
const BAD_DATE = 'Give a date as YYYY-MM-DD, or today, yesterday.'

export function readDay(log: TimeLog, date: string, open: readonly OpenTime[], now: number, running: boolean) {
  const file = log.read(date)
  const { spans, messages, pending } = pairTime(file?.events ?? [])
  let skipped = 0
  for (const [key, start] of pending) {
    if (!open.some((one) => timeMarkKey(one) === key && Date.parse(one.start) === Date.parse(start.at))) skipped++
  }
  for (const entry of open) {
    const zone = entry.zone ?? file?.header.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    const start = Date.parse(entry.start)
    const end = running && !entry.owner?.startsWith('phone:') ? Math.max(start, now) : Date.parse(entry.seen)
    const first = entry.date ?? calendarDate(start, zone)
    const last = calendarDate(end, zone)
    if (date < first || date > last) continue
    if (date === first && Date.parse(pending.get(timeMarkKey(entry))?.at ?? '') !== start) continue
    const at = date === first ? entry.start : nextDay(start, end, dateOfPrevious(date), zone)
    const until = date === last ? new Date(end).toISOString() : nextDay(Date.parse(at), end, date, zone)
    const { start: _start, seen: _seen, date: _date, zone: _zone, ...activity } = entry
    spans.push(timeSpan({ ...activity, at, phase: 'start' }, until))
  }
  return { spans, messages, skipped }
}

function dateOfPrevious(date: string): string {
  return new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10)
}

export function timeCommand(directory: string, args: readonly string[], now = Date.now()): { readonly code: number; readonly said: string } {
  if (args.length === 1 && args[0] === '--help') return { code: 0, said: TIME_USAGE }
  const today = calendarDate(now)
  let from: string | undefined
  let to: string | undefined
  let spansOnly = false
  let messagesOnly = false
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--spans' && !spansOnly) spansOnly = true
    else if (arg === '--messages' && !messagesOnly) messagesOnly = true
    else if (arg === '--to' && to === undefined) {
      to = args[++index]
      if (to === undefined || dateOf(to) === undefined) return { code: 2, said: BAD_DATE }
    } else if (from === undefined && arg !== undefined && !arg.startsWith('--')) from = arg
    else return { code: 2, said: TIME_USAGE }
  }
  if (from === undefined || from === 'today') from = today
  else if (from === 'yesterday') {
    const yesterday = new Date(`${today}T00:00:00Z`)
    yesterday.setUTCDate(yesterday.getUTCDate() - 1)
    from = yesterday.toISOString().slice(0, 10)
  }
  const date = dateOf(from)
  if (date === undefined || to !== undefined && to < from) return { code: 2, said: BAD_DATE }
  if (spansOnly && messagesOnly) return { code: 2, said: TIME_USAGE }

  try {
    const log = new TimeLog(directory)
    const open = readOpenTime(log)
    const running = open.length > 0 && !canStartService(directory)
    const spans: TimeSpan[] = []
    const messages: TimeMessage[] = []
    const byDate = new Map<string, TimeMessage[]>()
    const seen = new Set<string>()
    let skipped = 0
    const days = new Set(log.dates(from, to ?? from))
    if (open.length > 0) {
      for (let day = Date.parse(from); day <= Date.parse(to ?? from); day += 86_400_000) days.add(new Date(day).toISOString().slice(0, 10))
    }
    for (const day of [...days].sort()) {
      const read = readDay(log, day, open, now, running)
      spans.push(...read.spans)
      const unique = uniqueTimeMessages(read.messages, seen)
      messages.push(...unique)
      byDate.set(day, unique)
      skipped += read.skipped
    }
    if (spansOnly) return { code: 0, said: timeCsv(spans, messages) }
    if (messagesOnly) {
      const channels = [...new Set(['geckit', 'slack', 'discord', 'telegram', ...messages.map((one) => one.via)])]
      const lines = [timeCsvRow(['date', ...channels])]
      const last = new Date(`${to ?? from}T00:00:00Z`)
      for (const cursor = new Date(date); cursor <= last; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
        const day = cursor.toISOString().slice(0, 10)
        const counts = new Map<string, number>()
        for (const message of byDate.get(day) ?? []) counts.set(message.via, (counts.get(message.via) ?? 0) + 1)
        lines.push(timeCsvRow([day, ...channels.map((channel) => counts.get(channel) ?? 0)]))
      }
      return { code: 0, said: lines.join('\n') }
    }
    const heading = to === undefined || from === to ? `${from}, ${date.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })}` : `${from} to ${to}`
    if (spans.length === 0 && messages.length === 0 && skipped === 0) return { code: 0, said: `Nothing recorded on ${to === undefined || to === from ? from : heading}.` }
    let notes: ReturnType<typeof jsonObject>
    try {
      const sessionNotes = readTimeText(join(directory, 'sessions.json'))
      if (sessionNotes !== undefined) notes = jsonObject(JSON.parse(sessionNotes) as Json)
    } catch { /* Reports still have task IDs and folders when notes are unavailable. */ }
    const said = timeSummary(heading, spans, messages, skipped, (session) => {
      const note = jsonObject(notes?.[session])
      return typeof note?.['title'] === 'string' ? note['title'] : undefined
    })
    return { code: 0, said }
  } catch (error) {
    return { code: 1, said: error instanceof Error ? error.message : String(error) }
  }
}
