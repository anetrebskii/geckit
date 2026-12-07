import type { ChatSession } from './api'

/** What a conversation may do to the tasks it started, as Manager does to its workers. Native permission answers stay with the person. */
export const CHILD_COMMANDS = ['show', 'waiting', 'task-output', 'send', 'steer', 'stop', 'retry', 'proceed', 'mark', 'rename', 'tag', 'stop-task', 'follow', 'unfollow'] as const

export interface ChildrenCliAsked {
  readonly action: 'children'
  readonly args: readonly string[]
  readonly session?: ChatSession['id']
}
