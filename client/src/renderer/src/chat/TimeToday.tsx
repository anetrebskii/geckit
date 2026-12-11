import { memo, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { timeDuration } from '../../../shared/time-report'
import type { DayTotals } from '../../../shared/time-report'
import { TimeDashboard } from './TimeDashboard'

const minute = 60_000

function Rank({ heading, empty, entries }: { readonly heading: string; readonly empty: string; readonly entries: DayTotals['longestOpen'] }): React.JSX.Element {
  return <div><strong>{heading}</strong>{entries.length === 0 ? <div>{empty}</div> : <ol>{entries.map(({ name, seconds }, index) => <li key={index}><span>{name}</span><span>{timeDuration(seconds)}</span></li>)}</ol>}</div>
}

export const TimeToday = memo(function TimeToday(): React.JSX.Element | null {
  const [totals, setTotals] = useState<DayTotals>()
  const [dashboard, setDashboard] = useState(false)
  const [position, setPosition] = useState<{ right: number; bottom: number; maxHeight: number }>()
  const over = useRef(false)
  const focused = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  useEffect(() => {
    const api = window.geckit.time
    if (api === undefined) return
    let alive = true
    let pending = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = (): void => {
      if (!alive || pending || document.visibilityState !== 'visible') return
      pending = true
      void api.today().then((value) => { if (alive) setTotals(value) }, () => undefined).finally(() => { pending = false })
    }
    const soon = (): void => {
      if (timer !== undefined) return
      timer = setTimeout(() => { timer = undefined; load() }, 400)
    }
    load()
    const every = setInterval(load, minute)
    const off = api.onChanged(soon)
    window.addEventListener('focus', load)
    document.addEventListener('visibilitychange', load)
    return () => {
      alive = false
      clearInterval(every)
      clearTimeout(timer)
      off()
      window.removeEventListener('focus', load)
      document.removeEventListener('visibilitychange', load)
    }
  }, [])

  useEffect(() => {
    if (position === undefined) return
    const dismiss = (event: KeyboardEvent): void => { if (event.key === 'Escape') setPosition(undefined) }
    const hide = (): void => setPosition(undefined)
    window.addEventListener('keydown', dismiss)
    window.addEventListener('resize', hide)
    window.addEventListener('blur', hide)
    return () => {
      window.removeEventListener('keydown', dismiss)
      window.removeEventListener('resize', hide)
      window.removeEventListener('blur', hide)
    }
  }, [position])

  if (totals === undefined) return null
  const values = [
    ['Typing', 'Typing', totals.typing],
    ['Dictation', 'Dictation', totals.dictation],
    ['Open', 'Conversations open', totals.open],
    ['AI', 'AI working', totals.ai],
  ] as const
  const show = (): void => {
    const bounds = trigger.current?.getBoundingClientRect()
    if (bounds !== undefined) {
      const right = Math.max(8, Math.min(window.innerWidth - bounds.right, window.innerWidth - 438))
      setPosition({ right, bottom: window.innerHeight - bounds.top, maxHeight: bounds.top - 8 })
    }
  }
  const hide = (): void => { if (!focused.current && !over.current) setPosition(undefined) }
  return <>
    <button type="button" className="assistant-chip assistant-today" ref={trigger} onClick={() => {
      if (window.geckit.time?.activity === undefined) { show(); return }
      setPosition(undefined)
      setDashboard(true)
    }} aria-haspopup={window.geckit.time?.activity === undefined ? undefined : 'dialog'}
      aria-label={`Today, ${values.map(([, label, seconds]) => `${label} ${timeDuration(seconds)}`).join(', ')}`}
      aria-describedby={position === undefined ? undefined : id}
      onFocus={() => { focused.current = true; show() }} onBlur={() => { focused.current = false; hide() }}
      onMouseEnter={() => { over.current = true; show() }} onMouseLeave={(event) => {
        if (event.relatedTarget instanceof Element && event.relatedTarget.closest('.assistant-today-tooltip') !== null) return
        over.current = false
        hide()
      }}>
      <span className="assistant-name">Today</span>{values.map(([label, , seconds]) => <span key={label} className="assistant-quota">{label} {timeDuration(seconds)}</span>)}
    </button>
    {dashboard ? <TimeDashboard close={() => { setDashboard(false); trigger.current?.focus() }} /> : null}
    {position === undefined || dashboard ? null : createPortal(
      <div className="assistant-today-tooltip" id={id} role="tooltip" style={position}
        onMouseEnter={() => { over.current = true }} onMouseLeave={(event) => {
          if (event.relatedTarget instanceof Element && trigger.current?.contains(event.relatedTarget) === true) return
          over.current = false
          hide()
        }}>
        <strong>Your time in GeckIt today</strong>
        <div>{values.map(([, label, seconds]) => `${label} ${timeDuration(seconds)}`).join(' · ')}</div>
        <Rank heading="Open longest:" empty="No conversation open yet today." entries={totals.longestOpen} />
        <Rank heading="AI worked longest on:" empty="The AI has not worked yet today." entries={totals.longestAi} />
        {totals.parallelAi ? <div>AI time adds up each conversation, so it can exceed the hours in the day.</div> : null}
        <span>Earlier days: <code>geckit time &lt;date&gt;</code></span>
      </div>, document.body)}
  </>
})
