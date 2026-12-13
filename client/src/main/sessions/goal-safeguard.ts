export interface GoalSafeguard {
  readonly elapsed: number
  readonly item?: string
  readonly seen?: number
  readonly failures?: number
  readonly warning?: string
  readonly pause?: string
  readonly browserSignIn?: true
  readonly resumeNative?: true
}

/** A provider can report the same check in its stream and again in its saved history. */
export function observedGoalChecks(previous: GoalSafeguard, item: string, checks: number): GoalSafeguard {
  const sameItem = previous.item === item
  const seen = sameItem ? previous.seen ?? 0 : 0
  if (sameItem && checks <= seen) return previous
  const failures = (sameItem ? previous.failures ?? 0 : 0) + Math.max(0, checks - seen)
  const { warning, ...rest } = previous
  return { ...rest, item, seen: checks, failures, ...(sameItem && warning !== undefined ? { warning } : {}) }
}
