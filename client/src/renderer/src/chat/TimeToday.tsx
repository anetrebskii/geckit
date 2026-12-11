import { memo, useEffect, useState } from 'react'
import { activityTotal, timeDuration } from '../../../shared/time-report'

const minute = 60_000
const spoken = (seconds: number): string => {
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const part = (count: number, unit: string): string => `${String(count)} ${unit}${count === 1 ? '' : 's'}`
  return hours === 0 ? part(minutes, 'minute') : `${part(hours, 'hour')} ${part(minutes % 60, 'minute')}`
}

/** Today's time in GeckIt, one number in the status bar; pressing it goes to Activity. */
export const TimeToday = memo(function TimeToday({ onOpen }: { readonly onOpen?: (() => void) | undefined }): React.JSX.Element | null {
  const [seconds, setSeconds] = useState<number>()
  useEffect(() => {
    const api = window.geckit.time
    if (api === undefined) return
    let alive = true
    let pending = false
    const load = (): void => {
      if (!alive || pending || document.visibilityState !== 'visible') return
      pending = true
      void api.today().then((day) => { if (alive && day !== undefined) setSeconds(activityTotal(day)) }, () => undefined).finally(() => { pending = false })
    }
    load()
    const every = setInterval(load, minute)
    window.addEventListener('focus', load)
    document.addEventListener('visibilitychange', load)
    return () => {
      alive = false
      clearInterval(every)
      window.removeEventListener('focus', load)
      document.removeEventListener('visibilitychange', load)
    }
  }, [])
  if (seconds === undefined) return null
  return <button type="button" className="assistant-chip assistant-today" disabled={onOpen === undefined} onClick={onOpen}
    aria-label={`Today, ${spoken(seconds)} in GeckIt. Show Activity`} title="Show Activity">
    <span className="assistant-name">Today</span><span className="assistant-quota">{timeDuration(seconds)}</span>
  </button>
})
