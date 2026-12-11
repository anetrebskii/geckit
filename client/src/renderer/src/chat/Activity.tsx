import { memo, useEffect, useRef, useState } from 'react'
import { activityTotal, timeDuration } from '../../../shared/time-report'
import type { ActivityDay, ActivityFolder, ActivitySplit } from '../../../shared/time-report'
import { calendarDate } from '../../../shared/recurrence'
import { Icon } from '../ui/Icon'
import { projectName } from './project'
import './activity.css'

type Report = { readonly days: readonly ActivityDay[] } | { readonly failed: true } | undefined

const PARTS = [['reading', 'Reading'], ['writing', 'Writing'], ['dictating', 'Dictating']] as const
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' })
const longDay = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const utc = (date: string): Date => new Date(`${date}T00:00:00Z`)
const dayName = (date: string, today: string): string => date === today ? 'Today' : `${weekday.format(utc(date))} ${String(utc(date).getUTCDate())}`
const duration = (seconds: number): string => seconds > 0 && seconds < 60 ? '<1m' : timeDuration(seconds)
const finishedSaid = (count: number): string => `${String(count)} ${count === 1 ? 'task' : 'tasks'} finished`

/** Asks the service for the last 7 days, giving up after 10 s: the service is on this computer, so an answer that late is not coming. */
function load(): Promise<readonly ActivityDay[]> {
  return new Promise((resolve, reject) => {
    const late = setTimeout(() => reject(new Error('timeout')), 10_000)
    window.geckit.time.activity().then((days) => { clearTimeout(late); if (days === undefined || days.length === 0) reject(new Error('empty')); else resolve(days) }, (error: unknown) => { clearTimeout(late); reject(error instanceof Error ? error : new Error(String(error))) })
  })
}

/** The person's time as one bar: reading, writing and dictating side by side, their widths out of `whole`. */
function SplitBar({ split, whole }: { readonly split: ActivitySplit; readonly whole: number }): React.JSX.Element {
  return <span className="activity-bar" aria-hidden="true">
    {whole === 0 ? null : PARTS.map(([part]) => split[part] === 0 ? null : <span key={part} className={`activity-${part}`} style={{ width: `${100 * split[part] / whole}%` }} />)}
  </span>
}

function Folders({ folders, open }: { readonly folders: readonly ActivityFolder[]; readonly open: (id: string) => void }): React.JSX.Element {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const longest = Math.max(0, ...folders.map(activityTotal))
  const names = folders.map((one) => one.folder === undefined ? 'No folder' : projectName(one.folder))
  if (folders.length === 0) return <p className="activity-empty">No folder time this day.</p>
  return <ul className="activity-folders">
    {folders.map((folder, index) => {
      const key = folder.folder ?? ''
      const name = names[index] ?? ''
      const shown = opened.has(key)
      const twin = names.filter((one) => one === name).length > 1
      return <li key={key}>
        <button type="button" className="activity-folder" aria-expanded={folder.tasks.length === 0 ? undefined : shown} disabled={folder.tasks.length === 0}
          title={folder.folder} onClick={() => setOpened((was) => { const next = new Set(was); if (shown) next.delete(key); else next.add(key); return next })}>
          <Icon name={shown ? 'down' : 'right'} size={12} />
          <span className="activity-folder-name">{name}{twin && folder.folder !== undefined ? <small>{folder.folder}</small> : null}</span>
          <SplitBar split={folder} whole={longest} />
          <span className="activity-time">{duration(activityTotal(folder))}</span>
        </button>
        {shown ? <ul className="activity-tasks">
          {folder.tasks.map((task) => <li key={task.id}>
            <button type="button" className="activity-task" onClick={() => open(task.id)}>
              <span className="activity-task-name">{task.name}</span>
              {task.done === true ? <span className="activity-done">Done</span> : <span />}
              <span className="activity-time">{duration(activityTotal(task))}</span>
            </button>
          </li>)}
        </ul> : null}
      </li>
    })}
  </ul>
}

/**
 * Activity: the person's own time in GeckIt and the tasks they finished, one of the last 7 days at a time.
 * Memoized against every Chat redraw (each streamed line redraws the window); `open` is read at the time from a ref, so its identity does not matter.
 */
export const Activity = memo(function Activity({ open: given }: { readonly open: (id: string) => void }): React.JSX.Element {
  const latest = useRef(given)
  useEffect(() => { latest.current = given })
  const open = (id: string): void => latest.current(id)
  const [report, setReport] = useState<Report>()
  const [today, setToday] = useState(() => calendarDate(Date.now()))
  const [chosen, setChosen] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    const ask = (): void => { void load().then((days) => { if (live) { setReport({ days }); setToday(calendarDate(Date.now())) } }, () => { if (live) setReport((was) => was !== undefined && 'days' in was ? was : { failed: true }) }) }
    ask()
    // Today grows while it is read; once a minute, as the status bar and the log's own tick.
    const every = setInterval(() => { if (document.visibilityState === 'visible') ask() }, 60_000)
    return () => { live = false; clearInterval(every) }
  }, [attempt])

  const days = report !== undefined && 'days' in report ? report.days : undefined
  const day = days?.find((one) => one.date === chosen) ?? days?.at(-1)
  const total = day === undefined ? 0 : activityTotal(day)
  const most = Math.max(1, ...(days ?? []).map((one) => one.finished))
  const pick = (date: string): void => setChosen(date === today ? undefined : date)
  const step = (event: React.KeyboardEvent, index: number): void => {
    if (days === undefined || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
    const next = days[index + (event.key === 'ArrowLeft' ? -1 : 1)]
    if (next === undefined) return
    event.preventDefault()
    pick(next.date)
    const buttons = event.currentTarget.parentElement?.querySelectorAll('button')
    buttons?.[index + (event.key === 'ArrowLeft' ? -1 : 1)]?.focus()
  }

  if (report !== undefined && 'failed' in report) return <div className="activity activity-failed" role="alert">
    <p>Couldn&rsquo;t load activity.</p>
    <button type="button" className="primary" onClick={() => { setReport(undefined); setAttempt((was) => was + 1) }}>Try Again</button>
  </div>

  return <div className={`activity${day === undefined ? ' loading' : ''}`} aria-busy={day === undefined}>
    <div className="activity-days" role="group" aria-label="Day">
      {(days ?? Array.from({ length: 7 }, () => undefined)).map((one, index) => one === undefined
        ? <span key={index} className="activity-day" />
        : <button key={one.date} type="button" className="activity-day" aria-pressed={one.date === day?.date} tabIndex={one.date === day?.date ? 0 : -1}
          aria-label={one.date === today ? 'Today' : longDay.format(utc(one.date))} onClick={() => pick(one.date)} onKeyDown={(event) => step(event, index)}>
          {dayName(one.date, today)}
        </button>)}
    </div>

    <div className="activity-overview">
      <section className="activity-card" aria-labelledby="activity-time">
        <h2 id="activity-time">Time in GeckIt</h2>
        {day === undefined ? <p className="activity-figure">&nbsp;</p> : total === 0
          ? <p className="activity-empty">{day.date === today ? 'Nothing recorded yet today. Open a conversation to start.' : 'Nothing recorded this day.'}</p>
          : <>
            <p className="activity-figure">{duration(total)}</p>
            <SplitBar split={day} whole={total} />
            <ul className="activity-legend">
              {PARTS.map(([part, label]) => <li key={part}><span className={`activity-dot activity-${part}`} aria-hidden="true" />{label}<span className="activity-time">{duration(day[part])}</span></li>)}
            </ul>
          </>}
      </section>

      <section className="activity-card" aria-labelledby="activity-finished">
        <h2 id="activity-finished">Tasks finished</h2>
        {day === undefined ? <p className="activity-figure">&nbsp;</p> : day.finished === 0
          ? <p className="activity-empty">No tasks finished this day.</p>
          : <p className="activity-figure">{day.finished}</p>}
        <div className="activity-chart" role="group" aria-label="Tasks finished, last 7 days">
          {days?.map((one, index) => <button key={one.date} type="button" tabIndex={-1} aria-pressed={one.date === day?.date}
            aria-label={`${dayName(one.date, today)}, ${finishedSaid(one.finished)}`} title={`${dayName(one.date, today)}, ${finishedSaid(one.finished)}`}
            onClick={() => pick(one.date)} onKeyDown={(event) => step(event, index)}>
            <span className="activity-column" style={{ height: `${100 * one.finished / most}%` }} />
            <span className="activity-chart-day" aria-hidden="true">{one.date === today ? 'Today' : weekday.format(utc(one.date))}</span>
          </button>)}
        </div>
      </section>
    </div>

    <section className="activity-section" aria-labelledby="activity-folders">
      <h2 id="activity-folders">Folders</h2>
      {day === undefined ? null : <Folders key={day.date} folders={day.folders} open={open} />}
    </section>
  </div>
}, () => true)
