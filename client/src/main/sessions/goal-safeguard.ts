import type { BackgroundTask } from '../../shared/api'

export interface GoalSafeguard {
  readonly elapsed: number
  readonly item?: string
  readonly seen?: number
  readonly failures?: number
  readonly staleJob?: string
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

const ci = /\b(?:CI|GitHub Actions|Verify Pull Request|build job|pipeline)\b|\/actions\/runs\//i
const commitRef = /\b(?:commit|sha|head|on)[: ]+([0-9a-f]{7,40})\b/i
const pending = /\b(?:pending|queued|in progress|running|waiting for (?:CI|the build|checks)|not (?:yet )?(?:finished|complete))\b/i
const failed = /\b(?:failed|fails|failure|cancelled|canceled|timed out)\b/i

/** A pending check isn't a failed attempt. A running watch can also identify an obsolete commit. */
export function waitingForCI(reason: string, tasks: readonly BackgroundTask[], replayedJob: boolean): boolean {
  const watches = tasks.filter((task) => task.kind === 'monitor' && task.status === 'running' && ci.test(task.what))
  if (!ci.test(reason) && !(watches.length > 0 && /\b(?:build|checks?|pipeline)\b/i.test(reason))) return false
  if (pending.test(reason) && !failed.test(reason)) return true
  if (replayedJob && watches.length > 0) return true
  const watch = watches[0]
  if (watch === undefined || watches.length > 1) return false
  const head = commitRef.exec(watch.what)?.[1]?.toLowerCase()
  const commit = commitRef.exec(reason)?.[1]?.toLowerCase()
  return head !== undefined && commit !== undefined && !head.startsWith(commit) && !commit.startsWith(head)
}
