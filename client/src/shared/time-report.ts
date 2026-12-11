import { timeKinds } from './time'
import type { TimeDevice, TimeMessage, TimeSpan } from './time'

export const timeLabels = { typing: 'Typing', dictation: 'Dictation', open: 'Open', ai: 'AI' }
const deviceNames = { mac: 'Mac', windows: 'Windows', linux: 'Linux', iphone: 'iPhone', android: 'Android' }

type TimeIdentity = Pick<TimeSpan, 'session' | 'manager' | 'task'>
type TimeAmounts = { typing: number; dictation: number; open: number; ai: number }
export type DayTotals = TimeAmounts & {
  readonly date: string
  readonly longestOpen: readonly { readonly name: string; readonly seconds: number }[]
  readonly longestAi: DayTotals['longestOpen']
  readonly parallelAi: boolean
}
export type ActivityRange = 7 | 30
export type ActivityTask = TimeAmounts & Pick<TimeGroup, 'task' | 'folder' | 'messages'> & { readonly id: string; readonly name: string }
export type ActivityDay = DayTotals & {
  readonly messages: number
  readonly tasks: readonly ActivityTask[]
  readonly channels: readonly (Pick<TimeMessage, 'via'> & Pick<MessageCount, 'count'>)[]
}
type TimeGroup = TimeIdentity & TimeAmounts & { messages: number; folder?: string }
type MessageCount = { count: number; chars: number; threads: Set<string> }
const amounts = (): TimeAmounts => ({ typing: 0, dictation: 0, open: 0, ai: 0 })
const groupKey = ({ task, manager, session }: TimeIdentity): string | undefined => task !== undefined ? `task:${task}` : manager !== undefined ? `manager:${manager}` : session === undefined ? undefined : `session:${session}`

export function timeTotals(spans: readonly TimeSpan[], messages: readonly TimeMessage[]) {
  const total = amounts()
  const devices = new Map<TimeDevice, TimeAmounts>()
  const groups = new Map<string, TimeGroup>()
  const channels = new Map<TimeMessage['via'], MessageCount>()
  let keys = 0
  let chars = 0
  for (const span of spans) {
    total[span.kind] += span.seconds
    keys += span.keys ?? 0
    if (span.device !== undefined) {
      const device = devices.get(span.device) ?? amounts()
      device[span.kind] += span.seconds
      devices.set(span.device, device)
    }
    const key = groupKey(span)
    if (key !== undefined) {
      const group = groups.get(key) ?? { ...amounts(), messages: 0 }
      group[span.kind] += span.seconds
      groups.set(key, { ...group, ...timeIdentity(span), ...(span.folder === undefined ? {} : { folder: span.folder }) })
    }
  }
  for (const message of messages) {
    const key = groupKey(message)
    if (key !== undefined) {
      const group = groups.get(key) ?? { ...amounts(), messages: 0, ...timeIdentity(message) }
      group.messages++
      groups.set(key, group)
    }
    const channel = channels.get(message.via) ?? { count: 0, chars: 0, threads: new Set<string>() }
    channel.count++
    channel.chars += message.chars ?? 0
    chars += message.chars ?? 0
    if (message.thread !== undefined || message.chat !== undefined) channel.threads.add(JSON.stringify([message.chat, message.thread]))
    channels.set(message.via, channel)
  }
  return { ...total, devices, groups, channels, keys, chars }
}

function timeIdentity({ session, task, manager }: TimeIdentity): TimeIdentity {
  return { ...(session === undefined ? {} : { session }), ...(task === undefined ? {} : { task }), ...(manager === undefined ? {} : { manager }) }
}

export function timeDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  return hours === 0 ? `${minutes}m` : `${hours}h ${String(minutes % 60).padStart(2, '0')}m`
}

export function timeSummary(heading: string, spans: readonly TimeSpan[], messages: readonly TimeMessage[], skipped: number, title: (session: string) => string | undefined): string {
  const totals = timeTotals(spans, messages)
  const lines = [heading]
  for (const kind of timeKinds) {
    lines.push(`${timeLabels[kind]} ${timeDuration(totals[kind])}`)
    const devices = [...totals.devices].filter(([, one]) => one[kind] > 0).sort(([, one], [, other]) => other[kind] - one[kind])
    if (totals.devices.size > 1 && devices.length > 0) lines.push(`  ${devices.map(([device, one]) => `${deviceNames[device]} ${timeDuration(one[kind])}`).join('  ')}`)
  }
  const number = new Intl.NumberFormat('en-US')
  lines.push(`Messages ${messages.length}  ${number.format(totals.chars)} chars`)
  for (const [via, one] of totals.channels) lines.push(`  ${via === 'geckit' ? 'GeckIt' : via.charAt(0).toUpperCase() + via.slice(1)} ${one.count}  ${number.format(one.chars)} chars  ${one.threads.size} threads`)
  for (const group of totals.groups.values()) {
    const name = group.session === undefined ? undefined : title(group.session)
    const label = group.task !== undefined ? `#${group.task}` : group.manager !== undefined ? 'Manager' : group.session ?? 'Conversation'
    lines.push(`  ${label}  ${timeDuration(group.open)} open  ${timeDuration(group.ai)} AI  ${timeDuration(group.typing)} typing  ${group.messages} messages${group.folder === undefined ? '' : `  ${group.folder}`}${name === undefined ? '' : `  ${name}`}`)
  }
  if (skipped > 0) lines.push(`Skipped ${skipped} unended ${skipped === 1 ? 'start' : 'starts'}.`)
  return lines.join('\n')
}

export function timeCsvRow(cells: readonly (string | number | boolean | undefined)[]): string {
  return cells.map((cell) => {
    const text = String(cell ?? '')
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }).join(',')
}

function messageLink(message: TimeMessage): string | undefined {
  if (message.link !== undefined) return message.link
  if (message.via === 'slack' && /^[CDG][A-Z0-9]+$/.test(message.chat ?? '') && /^\d+\.\d+$/.test(message.id ?? '')) {
    return `https://app.slack.com/archives/${message.chat}/p${message.id?.replace('.', '')}`
  }
  if (message.via === 'telegram' && /^-100\d+$/.test(message.chat ?? '') && /^\d+$/.test(message.id ?? '')) return `https://t.me/c/${message.chat?.slice(4)}/${message.id}`
  return undefined
}

export function timeCsv(spans: readonly TimeSpan[], messages: readonly TimeMessage[]): string {
  const rows = [
    ...spans.map((span) => ({ at: span.start, line: timeCsvRow([span.kind, span.session, span.task, span.manager, span.device, span.folder, span.start, span.end, span.seconds, span.keys, span.recovered, ...Array<undefined>(9)]) })),
    ...messages.map((message) => ({ at: message.at, line: timeCsvRow([message.kind, message.session, message.task, message.manager, message.device, undefined, message.at, undefined, undefined, undefined, undefined, message.source, message.via, message.by, message.name, message.chat, message.thread, message.id, message.chars, messageLink(message)]) })),
  ]
  return ['kind,session,task,manager,device,folder,start,end,seconds,keys,recovered,source,via,by,name,chat,thread,id,chars,link', ...rows.sort((one, other) => Date.parse(one.at) - Date.parse(other.at)).map((row) => row.line)].join('\n')
}
