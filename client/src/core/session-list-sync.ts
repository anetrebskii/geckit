import type { ChatSession } from '../shared/api'
import { diffList } from './client-view'
import type { ListChange } from './client-view'

export interface SessionListChange extends ListChange {
  readonly revision: number
  readonly order?: readonly string[]
}

export function applySessionListChange(previous: readonly ChatSession[], change: ListChange & Pick<SessionListChange, 'order'>): ChatSession[] {
  const next = new Map(previous.map((row) => [row.id, row]))
  for (const id of change.gone) next.delete(id)
  for (const row of change.changed) next.set(row.id, row)
  if (change.order !== undefined) return change.order.flatMap((id) => next.get(id) ?? [])
  return [...next.values()].sort((a, b) => b.at - a.at)
}

export function sessionListUpdates(initial: readonly ChatSession[]) {
  let previous = initial
  let sent = diffList(new Map(), initial).rows
  return (sessions: readonly ChatSession[], revision: number): SessionListChange | undefined => {
    if (sessions === previous) return undefined
    const { change, rows } = diffList(sent, sessions)
    // Activity time supplies the order. Send IDs only when applying the delta would break an exact tie.
    const tied = sessions.some((row, at) => row.at === sessions[at - 1]?.at)
    const order = tied && applySessionListChange(previous, change).some((row, at) => row.id !== sessions[at]?.id)
      ? sessions.map((row) => row.id) : undefined
    previous = sessions
    sent = rows
    if (change.changed.length === 0 && change.gone.length === 0 && order === undefined) return undefined
    return { ...change, revision, ...(order === undefined ? {} : { order }) }
  }
}
