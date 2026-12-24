import type { StatusMove } from './api'

/** For `JSON.stringify` of what an assistant reads: people by name alone, never their email or ID. */
export function namesOnly(key: string, value: unknown): unknown {
  if (key === 'readBy') return undefined
  if ((key !== 'by' && key !== 'person' && key !== 'assignee') || typeof value !== 'object' || value === null) return value
  return 'name' in value ? { name: value.name } : undefined
}

export function formatStatusMove(move: StatusMove): string {
  const who = move.attribution
  const transition = `${move.before ?? 'unknown'} → ${move.status}`
  const time = new Date(move.at).toISOString()
  if (who === undefined) return `${time} · ${transition} · Legacy / unknown`
  const executor = who.executor === 'manager' ? 'Manager session' : who.executor === 'user' ? (who.person?.name ?? 'User') : 'Worker / system'
  return [time, transition, executor, `Origin: ${who.origin}`, ...(['channel', 'session', 'thread', 'operation', 'message'] as const).flatMap((key) => who[key] === undefined ? [] : [`${key}: ${who[key]}`])].join(' · ')
}
