import { useEffect, useState } from 'react'

import type { ChatSession } from '../../../shared/api'

type Task = Pick<ChatSession, 'id' | 'goalWarning' | 'goalPause' | 'goalSignInUntil' | 'state' | 'status'>

export function GoalSafeguard({ task }: { readonly task: Task }): React.JSX.Element | null {
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(false)
  const until = task.goalSignInUntil
  useEffect(() => {
    if (until === undefined) return
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, until - Date.now()))
    return () => window.clearTimeout(timer)
  }, [until])

  const reason = task.goalPause ?? task.goalWarning
  if (reason === undefined || task.status === 'done' || task.status === 'archived') return null

  const signIn = async (): Promise<void> => {
    const link = await window.geckit.chat.goalSignInLink(task.id)
    if (link === undefined) { setExpired(true); return }
    window.geckit.chat.openLink(link)
  }

  const resume = async (): Promise<void> => {
    setSending(true)
    setError('')
    try { await window.geckit.chat.resumeGoalSafeguard(task.id) }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not resume the goal.') }
    finally { setSending(false) }
  }

  return (
    <section className="card goal-safeguard" aria-live="polite">
      <div className="card-title">{task.goalPause === undefined ? 'Goal may be stuck' : 'Goal paused'}</div>
      <div>{reason}</div>
      {task.goalPause === undefined || (until !== undefined && expired) ? null : <div>Resume the goal, or send a message to change direction. Automatic and queued work waits until then.</div>}
      {until !== undefined && expired ? <div>The sign-in link expired. Resume to request a new link.</div> : null}
      {error === '' ? null : <div role="alert">{error}</div>}
      {task.goalPause === undefined ? null : (
        <div className="card-actions">
          {until === undefined || expired ? null : (
            <button type="button" className="quiet" onClick={() => { void signIn().catch(() => setError('Could not open the sign-in link.')) }}>Open sign-in</button>
          )}
          <button type="button" className="quiet" disabled={sending || task.state === 'working' || task.state === 'asks'} onClick={() => { void resume() }}>Resume goal</button>
        </div>
      )}
    </section>
  )
}
