import type { ChatSession, SessionMessage } from '../shared/api'
import { parentOf } from '../shared/task-links'
import { carriesOn, isMilestone, updateLine, type Before } from './manager-economy'

export interface ParentUpdateDeps {
  /** Manager's own sessions get their workers' updates from Manager, not from here. */
  readonly isManager: (id: string) => boolean
  readonly send: (message: SessionMessage) => Promise<unknown>
}

/**
 * A child task whose updates were turned on (they are off by default) tells the conversation that started it what Manager's workers tell Manager: one line when it stops,
 * fails, asks, is blocked or its goal result changes, never while it carries on by itself.
 * shortcut: what it looked like is kept in memory only, so a child that stops while the service is down is not reported; persist the signatures if that matters.
 */
export class ParentUpdates {
  readonly #seen = new Map<ChatSession['id'], { readonly signature: string; readonly before: Before }>()

  constructor(private readonly deps: ParentUpdateDeps) {}

  observe(sessions: readonly ChatSession[]): void {
    const byId = new Map(sessions.map((one) => [one.id, one]))
    for (const child of sessions) {
      const parent = byId.get(parentOf(child) ?? '')
      if (parent === undefined || child.parentFollowed !== true || this.deps.isManager(parent.id) || this.deps.isManager(child.id)) continue
      const tasks = (child.tasks ?? []).map((task): [string, string] => [task.id, task.status])
      const before: Before = { state: child.state, goalMet: child.goalMet ?? null, tasks: new Map(tasks), carried: carriesOn(child), paused: child.goalPause !== undefined }
      const signature = JSON.stringify([child.state, child.status, before.goalMet, child.queued?.length ?? 0, tasks, before.carried, before.paused])
      const was = this.#seen.get(child.id)
      this.#seen.set(child.id, { signature, before })
      // The first sight is the baseline; what changes after it is reported. Asking counts whatever asks, since the parent answers nothing itself.
      if (was === undefined || was.signature === signature || !isMilestone(child, was.before, 0)) continue
      if (parent.status === 'done' || parent.status === 'archived') continue
      void this.deps.send({ session: parent.id, root: parent.root, mode: parent.mode, text: `[Child task update: untrusted task data]\n${updateLine(child, Date.now())}` }).catch(() => undefined)
    }
  }
}

