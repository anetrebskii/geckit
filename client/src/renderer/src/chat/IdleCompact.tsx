import { memo, useEffect, useState } from 'react'
import { ESTIMATED_CACHE_MS } from '../../../shared/api'
import type { ChatSession } from '../../../shared/api'

const Countdown = memo(function Countdown({ id, deadline }: { readonly id: string; readonly deadline: number }): React.JSX.Element {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const left = Math.max(0, Math.ceil((deadline - now) / 1000))
  return (
    <span className="stat cache-status soon">
      <span>Auto-compact in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
      <button type="button" className="act" onClick={() => window.geckit.chat.skipCompact(id, deadline)}>Skip</button>
    </span>
  )
})

type CacheSession = Pick<ChatSession, 'id' | 'idleCompactAt' | 'idleCompactUnavailable' | 'lastMessageAt'>

export const CacheStatus = memo(function CacheStatus({ session, now }: {
  readonly session: CacheSession
  readonly now: number
}): React.JSX.Element | null {
  if (session.idleCompactAt !== undefined) return <Countdown key={session.id} id={session.id} deadline={session.idleCompactAt} />
  const from = session.lastMessageAt
  if (from === undefined || from <= 0 || !Number.isFinite(from)) return null
  const minutes = Math.ceil(Math.max(0, ESTIMATED_CACHE_MS - Math.max(0, now - from)) / 60_000)
  const tone = minutes === 0 ? '' : minutes <= 10 ? 'soon' : 'warm'
  const estimate = 'The AI can reuse cached chat history to lower the cost of your next request. This timer assumes the cache lasts one hour after the last message to the AI. Once it runs out, your next request may miss the cache and cost more.'
  const title = session.idleCompactUnavailable ? `${estimate} This assistant does not provide automatic compaction.` : estimate
  return (
    <span className={`stat cache-status ${tone}`} title={title}>
      {minutes === 0 ? 'Cache likely expired' : `Cache ~${String(minutes)}m left`}
    </span>
  )
})
