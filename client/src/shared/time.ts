import type { ChatSession } from './api'
import type { ManagerThread } from './manager'
import type { Json } from './elicitation'
import { jsonObject } from './elicitation'
import { dateOf } from './recurrence'

export const timeKinds = ['typing', 'dictation', 'open', 'ai'] as const
export const timeDevices = ['mac', 'windows', 'linux', 'iphone', 'android'] as const
export type TimeKind = typeof timeKinds[number]
export type TimeDevice = typeof timeDevices[number]
export const timeDesktop = (platform: string): 'mac' | 'windows' | 'linux' => platform === 'darwin' ? 'mac' : platform === 'win32' ? 'windows' : 'linux'

interface TimeConversation {
  readonly session?: ChatSession['id'] | undefined
  readonly task?: NonNullable<ChatSession['number']> | undefined
  readonly manager?: ManagerThread['id'] | undefined
}

interface TimeActivity extends TimeConversation {
  readonly kind: TimeKind
  readonly device?: TimeDevice | undefined
  readonly folder?: ChatSession['root'] | undefined
  readonly owner?: string | undefined
}

export interface TimeMark extends TimeActivity {
  readonly at: string
  readonly phase: 'start' | 'end'
  readonly keys?: number | undefined
  readonly recovered?: true | undefined
}

export type TimeMarkInput = Pick<TimeMark, 'at' | 'phase' | 'session' | 'keys' | 'recovered'> & { readonly kind: Exclude<TimeKind, 'ai'>; readonly began?: TimeMark['at'] }

export interface TimeMessage extends TimeConversation {
  readonly kind: 'message'
  readonly at: TimeMark['at']
  readonly device?: TimeDevice | undefined
  readonly source: 'desktop' | 'phone' | 'channel' | 'cli' | 'event' | 'operator'
  readonly via: string
  readonly by?: string | undefined
  readonly name?: string | undefined
  readonly chat?: string | undefined
  readonly thread?: string | undefined
  readonly id?: string | undefined
  readonly chars?: number | undefined
  readonly link?: string | undefined
}

export type TimeMessageInput = Omit<TimeMessage, 'kind' | 'at' | 'session' | 'manager' | 'task'> & { readonly at?: TimeMessage['at'] | undefined }

export interface TimeFile {
  readonly kind: 'file'
  readonly v: 1
  readonly date: string
  readonly zone: string
}

export type TimeEvent = TimeMark | TimeMessage | { readonly kind: 'zone'; readonly at: TimeMark['at']; readonly zone: TimeFile['zone'] }

export interface OpenTime extends TimeActivity {
  readonly start: TimeMark['at']
  readonly seen: TimeMark['at']
  readonly zone?: TimeFile['zone']
  readonly date?: TimeFile['date']
}

export interface TimeSpan extends TimeActivity, Pick<TimeMark, 'keys' | 'recovered'> {
  readonly start: TimeMark['at']
  readonly end: TimeMark['at']
  readonly seconds: number
}

export const timeAt = (at: Json | undefined): at is string => typeof at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(at) && Number.isFinite(Date.parse(at))
const count = (value: Json | undefined): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const timeKind = (value: Json | undefined): value is TimeKind => timeKinds.some((kind) => kind === value)

function conversation(values: ReturnType<typeof jsonObject>): TimeConversation {
  const session = values?.['session']
  const task = values?.['task']
  const manager = values?.['manager']
  return typeof session !== 'string' ? {} : {
    session,
    ...(count(task) && task > 0 ? { task } : {}),
    ...(typeof manager === 'string' ? { manager } : {}),
  }
}

function activity(values: ReturnType<typeof jsonObject>, kind: TimeKind): TimeActivity {
  const device = timeDevices.find((one) => one === values?.['device'])
  const folder = values?.['folder']
  const owner = values?.['owner']
  return { ...conversation(values), kind, ...(device === undefined || kind === 'ai' ? {} : { device }), ...(typeof folder === 'string' ? { folder } : {}), ...(typeof owner === 'string' ? { owner } : {}) }
}

export function openTime(value: Json): OpenTime | undefined {
  const values = jsonObject(value)
  const kind = values?.['kind']
  const start = values?.['start']
  const seen = values?.['seen']
  const zone = values?.['zone']
  const date = values?.['date']
  return timeKind(kind) && timeAt(start) && timeAt(seen) && Date.parse(seen) >= Date.parse(start)
    ? { ...activity(values, kind), start, seen, ...(typeof zone === 'string' ? { zone } : {}), ...(typeof date === 'string' && dateOf(date) !== undefined ? { date } : {}) }
    : undefined
}

export function timeEvent(value: Json): TimeEvent | undefined {
  const values = jsonObject(value)
  const kind = values?.['kind']
  const at = values?.['at']
  if (!timeAt(at) || values === undefined) return undefined
  if (kind === 'zone' && typeof values['zone'] === 'string') return { kind, at, zone: values['zone'] }
  if (timeKind(kind)) {
    const phase = values['phase']
    if (phase !== 'start' && phase !== 'end') return undefined
    const { folder, ...mark } = activity(values, kind)
    return {
      ...mark, at, phase,
      ...(phase === 'start' && folder !== undefined ? { folder } : {}),
      ...(kind === 'typing' && phase === 'end' && count(values['keys']) ? { keys: values['keys'] } : {}),
      ...(phase === 'end' && values['recovered'] === true ? { recovered: true } : {}),
    }
  }
  const source = values['source']
  const via = values['via']
  if (kind !== 'message' || typeof via !== 'string' || (source !== 'desktop' && source !== 'phone' && source !== 'channel' && source !== 'cli' && source !== 'event' && source !== 'operator')) return undefined
  const device = via === 'geckit' ? timeDevices.find((one) => one === values['device']) : undefined
  return {
    ...conversation(values), kind, at, source, via,
    ...(device === undefined ? {} : { device }),
    ...(typeof values['by'] === 'string' ? { by: values['by'] } : {}),
    ...(typeof values['name'] === 'string' ? { name: values['name'] } : {}),
    ...(typeof values['chat'] === 'string' ? { chat: values['chat'] } : {}),
    ...(typeof values['thread'] === 'string' ? { thread: values['thread'] } : {}),
    ...(typeof values['id'] === 'string' ? { id: values['id'] } : {}),
    ...(typeof values['link'] === 'string' ? { link: values['link'] } : {}),
    ...(count(values['chars']) ? { chars: values['chars'] } : {}),
  }
}

export const timeMarkKey = ({ kind, session, device, owner }: TimeActivity): string => JSON.stringify([kind, session, device, owner])

export function pairTime(events: readonly TimeEvent[]): { spans: TimeSpan[]; pending: Map<string, TimeMark>; messages: TimeMessage[] } {
  const spans: TimeSpan[] = []
  const pending = new Map<string, TimeMark>()
  const messages: TimeMessage[] = []
  for (const event of events.toSorted((one, other) => Date.parse(one.at) - Date.parse(other.at))) {
    if (event.kind === 'zone') continue
    if (event.kind === 'message') { messages.push(event); continue }
    const key = timeMarkKey(event)
    const start = pending.get(key)
    if (event.phase === 'start' && start !== undefined && Date.parse(start.at) === Date.parse(event.at)) continue
    if (start !== undefined) spans.push(timeSpan(start, event.at, event.keys, event.phase === 'start' ? true : event.recovered))
    if (event.phase === 'start') pending.set(key, event)
    else pending.delete(key)
  }
  return { spans, pending, messages }
}

export function timeSpan(mark: TimeMark, end: TimeMark['at'], keys?: TimeMark['keys'], recovered?: TimeMark['recovered']): TimeSpan {
  const { at: start, phase: _phase, keys: _keys, recovered: _recovered, ...activity } = mark
  return { ...activity, start, end, seconds: (Date.parse(end) - Date.parse(start)) / 1_000, ...(keys === undefined ? {} : { keys }), ...(recovered === undefined ? {} : { recovered }) }
}

export function uniqueTimeMessages(messages: readonly TimeMessage[], seen = new Set<string>()): TimeMessage[] {
  return messages.filter((message) => {
    if (message.id === undefined) return true
    const key = JSON.stringify([message.via, message.chat, message.id])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
