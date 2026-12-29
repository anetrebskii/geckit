import type { ChatSession } from '../../../shared/api'
import { closedStatus, parentOf } from '../../../shared/task-links'

/** Every conversation one started, in the order each was started, with what those started under them. */
export function startedFrom(sessions: readonly ChatSession[], id: string, depth = 0): { readonly session: ChatSession; readonly depth: number }[] {
  return sessions
    .filter((one) => parentOf(one) === id)
    .sort((one, other) => (one.created ?? 0) - (other.created ?? 0))
    .flatMap((one) => [{ session: one, depth }, ...startedFrom(sessions, one.id, depth + 1)])
}

/** Indent only under a visible parent, even when a closed task has open descendants. */
export function subtasksToClose(sessions: readonly ChatSession[], ids: readonly string[]): ReturnType<typeof startedFrom> {
  const rows: ReturnType<typeof startedFrom> = []
  const depths = new Map<string, number>()
  for (const id of ids) {
    for (const { session } of startedFrom(sessions, id)) {
      if (closedStatus(session.status) || ids.includes(session.id) || depths.has(session.id)) continue
      const parent = parentOf(session)
      const depth = parent === undefined ? 0 : (depths.get(parent) ?? -1) + 1
      depths.set(session.id, depth)
      rows.push({ session, depth })
    }
  }
  return rows
}

/** "Started 3", the conversations one asked for, counted as its request blocks and card count them. */
export const startedCount = (sessions: readonly ChatSession[], id: string): number => sessions.filter((one) => parentOf(one) === id).length
