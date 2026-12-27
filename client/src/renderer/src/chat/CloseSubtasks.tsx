import { homeOf, taskNumber } from '../../../shared/api'
import type { ChatSession, SessionStatus } from '../../../shared/api'
import { projectColor } from '../../../shared/project-color'
import { closedStatus } from '../../../shared/task-links'
import { projectName, tint } from './project'
import { childSaid } from './Request'
import type { Chat } from './useChat'

/** Tasks being closed while tasks started under them are still open: every subtask with how it stands, and closing the open ones together. */
export interface Closing {
  readonly ids: readonly string[]
  readonly status: Extract<SessionStatus, 'done' | 'archived'>
  readonly subtasks: readonly { readonly session: ChatSession; readonly depth: number }[]
}

const said = (session: ChatSession): string => (session.title === '' ? 'Untitled' : session.title)

export function CloseSubtasks({
  closing,
  chat,
  onClose,
  onConfirm,
}: {
  readonly closing: Closing
  readonly chat: Pick<Chat, 'everyone' | 'settings'>
  readonly onClose: () => void
  readonly onConfirm: () => void
}): React.JSX.Element {
  const done = closing.status === 'done'
  const first = chat.everyone.find((one) => one.id === closing.ids[0])
  const what = closing.ids.length === 1 && first !== undefined ? `"${said(first)}"` : `${String(closing.ids.length)} tasks`
  const count = closing.subtasks.filter(({ session }) => !closedStatus(session.status)).length
  return (
    <div className="dialog-scrim" onMouseDown={onClose}>
      <div className="dialog close-subtasks" role="alertdialog" aria-labelledby="close-subtasks-head" onMouseDown={(event) => event.stopPropagation()}>
        <h2 id="close-subtasks-head">
          {done ? 'Mark' : 'Archive'} {what}
          {done ? ' Done' : ''} with {closing.ids.length === 1 ? 'its' : 'their'} subtasks?
        </h2>
        <p>
          {count === 1 ? 'One subtask is' : `${String(count)} subtasks are`} still open. A task closes only after everything started under it,
          so {count === 1 ? 'it is' : 'they are'} {done ? 'marked Done' : 'archived'} too.
        </p>
        <ul className="close-subtasks-list">
          {closing.subtasks.map(({ session, depth }) => {
            const state = childSaid(session)
            return (
              <li key={session.id} style={{ '--depth': Math.min(depth, 2) } as React.CSSProperties}>
                <span className={`state-said ${state.tone}`}>
                  <span className="state-dot" />
                </span>
                <span className="started-words">
                  <span className="started-title">
                    {session.number === undefined ? null : <span className="close-subtasks-number">{taskNumber(session.number)}</span>}
                    {said(session)}
                  </span>
                  <span className="started-meta">
                    <span className="tinted" style={tint(projectColor(homeOf(session), chat.settings))}>
                      {projectName(homeOf(session))}
                    </span>
                    {' · '}
                    <span className={`state-said ${state.tone}`}>{state.words}</span>
                  </span>
                </span>
              </li>
            )
          })}
        </ul>
        <div className="dialog-actions">
          <button type="button" className="quiet" autoFocus onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={onConfirm}>
            {done ? 'Mark all Done' : 'Archive all'}
          </button>
        </div>
      </div>
    </div>
  )
}
