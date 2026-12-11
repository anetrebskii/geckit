import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { calendarDate } from '../../../shared/recurrence'
import { timeKinds } from '../../../shared/time'
import { timeDuration, timeLabels } from '../../../shared/time-report'
import type { ActivityDay, ActivityRange, ActivityTask } from '../../../shared/time-report'
import './time-dashboard.css'

type Metric = typeof timeKinds[number]
type Report = { readonly days: readonly ActivityDay[] } | { readonly failed: true }
const views = [{ id: 'days', name: 'By day' }, { id: 'tasks', name: 'By task' }, { id: 'trend', name: 'Trend' }] as const
const ranges = [7, 30] as const
const fullDate = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
const count = new Intl.NumberFormat()
const chartLabels = { ...timeLabels, ai: 'AI work' }
const channelName = (via: string): string => via === 'geckit' ? 'GeckIt' : via.charAt(0).toUpperCase() + via.slice(1)
const dateValue = (day: string): Date => new Date(`${day}T00:00:00Z`)

function ReportTable({ first, name, children }: { readonly first: string; readonly name: string; readonly children: React.ReactNode }): React.JSX.Element {
  return <div className="activity-table" role="region" aria-label={name} tabIndex={0}>
    <table aria-label={name}>
      <thead><tr><th scope="col">{first}</th>{timeKinds.map((kind) => <th scope="col" key={kind}>{chartLabels[kind]}</th>)}<th scope="col">Messages</th></tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>
}

function Amounts({ values }: { readonly values: Pick<ActivityTask, Metric | 'messages'> | undefined }): React.JSX.Element {
  return <>{timeKinds.map((kind) => {
    const seconds = values?.[kind] ?? 0
    return <td key={kind}>{seconds > 0 && seconds < 60 ? `${Math.max(1, Math.floor(seconds))}s` : timeDuration(seconds)}</td>
  })}<td>{count.format(values?.messages ?? 0)}</td></>
}

function TaskHistory({ task, days, back }: { readonly task: ActivityTask; readonly days: readonly { readonly date: string; readonly task: ActivityTask | undefined }[]; readonly back: () => void }): React.JSX.Element {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [task.id])
  return <>
    <header><div><h2 ref={heading} tabIndex={-1}>{task.name}</h2>
      {task.task === undefined || task.name === `T-${task.task}` ? null : <small>T-{task.task}</small>}</div>
      <button className="activity-table-back" type="button" onClick={back}>All tasks</button>
    </header>
    <ReportTable first="Day" name={`Daily activity for ${task.name}`}>
      {days.map((day) => <tr key={day.date}>
        <th scope="row"><time dateTime={day.date}>{shortDate.format(dateValue(day.date))}</time></th>
        <Amounts values={day.task} />
      </tr>)}
    </ReportTable>
  </>
}

function Trend({ days, metric, selected, choose }: { readonly days: readonly ActivityDay[]; readonly metric: Metric; readonly selected: string; readonly choose: (date: string) => void }): React.JSX.Element {
  const maximum = Math.max(0, ...days.map((day) => day[metric]))
  const step = maximum > 3600 ? 3600 : 900
  const ceiling = Math.max(step, Math.ceil(maximum / step) * step)
  const first = days[0]
  const last = days.at(-1)
  return <div className="activity-trend">
    <div className="activity-chart-scale" aria-hidden="true"><span>{timeDuration(ceiling)}</span><span>0m</span></div>
    <div className="activity-chart" role="group" aria-label={`${chartLabels[metric]} by day`}>
      {days.map((day, index) => <button key={day.date} type="button" className="activity-chart-day"
        aria-pressed={day.date === selected} tabIndex={day.date === selected ? 0 : -1}
        aria-label={`${fullDate.format(dateValue(day.date))}, ${timeDuration(day[metric])}`}
        title={`${shortDate.format(dateValue(day.date))} · ${timeDuration(day[metric])}`}
        onClick={() => choose(day.date)} onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          const next = index + (event.key === 'ArrowLeft' ? -1 : 1)
          const target = days[next]
          if (target === undefined) return
          event.preventDefault()
          choose(target.date)
          event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
        }}>
        <span style={{ height: day[metric] === 0 ? '2px' : `max(2px, ${100 * day[metric] / ceiling}%)` }} />
      </button>)}
    </div>
    <div className="activity-chart-dates" aria-hidden="true">
      <span>{first === undefined ? '' : shortDate.format(dateValue(first.date))}</span>
      <span>{last === undefined ? '' : shortDate.format(dateValue(last.date))}</span>
    </div>
  </div>
}

function Ranking({ title, empty, rows }: { readonly title: string; readonly empty: string; readonly rows: ActivityDay['longestOpen'] }): React.JSX.Element {
  return <section className="activity-card activity-details">
    <h3>{title}</h3>
    {rows.length === 0 ? <p>{empty}</p> : <ul>{rows.map((row, index) => <li key={index}><span>{row.name}</span><strong>{timeDuration(row.seconds)}</strong></li>)}</ul>}
  </section>
}

export function TimeDashboard({ close }: { readonly close: () => void }): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const dateLabel = useId()
  const taskButton = useRef<HTMLButtonElement>(null)
  const [today] = useState(() => calendarDate(Date.now()))
  const [range, setRange] = useState<ActivityRange>(7)
  const [through, setThrough] = useState<string>()
  const [dateField, setDateField] = useState(today)
  const [date, setDate] = useState<string>()
  const [view, setView] = useState<typeof views[number]['id']>('days')
  const [taskId, setTaskId] = useState<string>()
  const [metric, setMetric] = useState<Metric>('open')
  const [attempt, setAttempt] = useState(0)
  const [report, setReport] = useState<Report>()

  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let live = true
    const failed = (): void => { if (live) setReport({ failed: true }) }
    void window.geckit.time.activity(range, through).then((days) => {
      if (days === undefined || days.length === 0) failed()
      else if (live) setReport({ days })
    }, failed)
    return () => { live = false }
  }, [range, through, attempt])

  const days = report !== undefined && 'days' in report ? report.days : undefined
  const taskDays = useMemo(() => taskId === undefined ? undefined : days?.slice().reverse().map((day) => ({ date: day.date, task: day.tasks.find((task) => task.id === taskId) })), [days, taskId])
  const task = taskDays?.find((day) => day.task !== undefined)?.task
  const selected = days?.find((day) => day.date === date) ?? days?.at(-1)
  const empty = selected !== undefined && selected.messages === 0 && timeKinds.every((key) => selected[key] === 0)
  const jump = (value: string): void => {
    const end = value === today ? undefined : value
    setDate(value)
    setDateField(value)
    if (end !== through) { setReport(undefined); setThrough(end) }
  }
  const openDay = (day: string): void => {
    setDate(day)
    setTaskId(undefined)
    setView('tasks')
    taskButton.current?.focus()
  }

  return createPortal(<dialog ref={dialog} className="activity-dashboard" aria-labelledby={title} onClose={close}>
    <header className="activity-header">
      <h1 id={title}>Activity</h1>
      <button type="button" className="activity-done" onClick={() => dialog.current?.close()}>Done</button>
    </header>
    <div className="activity-body">
      <div className="activity-toolbar">
        <div className="activity-range" role="group" aria-label="Date range">
          {ranges.map((option) => <button key={option} type="button" aria-pressed={range === option} onClick={() => {
            if (range !== option) { setReport(undefined); setRange(option) }
          }}>{option} days</button>)}
        </div>
        <form className="activity-jump" onSubmit={(event) => { event.preventDefault(); jump(dateField) }}>
          <label>End date <input aria-label="End date" type="date" required min="0001-01-01" max={today} value={dateField} onChange={(event) => setDateField(event.target.value)} /></label>
          <button type="submit">Go</button>
          {through === undefined ? null : <button type="button" onClick={() => jump(today)}>Today</button>}
        </form>
      </div>
      {report === undefined ? <p className="activity-state" role="status">Loading activity…</p> : null}
      {report !== undefined && 'failed' in report ? <div className="activity-state" role="status"><p>Couldn’t load activity.</p><button type="button" onClick={() => { setReport(undefined); setAttempt(attempt + 1) }}>Retry</button></div> : null}
      {days === undefined || selected === undefined ? null : <>
        <h2 className="activity-date" id={dateLabel}><time dateTime={selected.date}>{fullDate.format(dateValue(selected.date))}</time></h2>
        <dl className="activity-metrics" aria-labelledby={dateLabel}>{timeKinds.map((key) => <div key={key} className="activity-card">
          <dt>{chartLabels[key]}</dt><dd>{timeDuration(selected[key])}</dd>
        </div>)}</dl>
        <section className="activity-card activity-reports">
          <div className="activity-range" role="group" aria-label="Activity breakdown">
            {views.map((option) => <button key={option.id} type="button" aria-pressed={view === option.id}
              ref={option.id === 'tasks' ? taskButton : undefined} onClick={() => setView(option.id)}>{option.name}</button>)}
          </div>
          {view === 'trend' ? <>
            <header><h2>Daily trend</h2><select aria-label="Chart activity" value={metric} onChange={(event) => {
              const kind = timeKinds.find((key) => key === event.target.value)
              if (kind !== undefined) setMetric(kind)
            }}>{timeKinds.map((key) => <option key={key} value={key}>{chartLabels[key]}</option>)}</select></header>
            <Trend days={days} metric={metric} selected={selected.date} choose={setDate} />
          </> : view === 'tasks' && task !== undefined && taskDays !== undefined ? <TaskHistory task={task} days={taskDays} back={() => { setTaskId(undefined); taskButton.current?.focus() }} /> : view === 'tasks' ? <>
            <header><h2>Tasks on {fullDate.format(dateValue(selected.date))}</h2>
              <select aria-label="Task report date" value={selected.date} onChange={(event) => setDate(event.target.value)}>
                {[...days].reverse().map((day) => <option key={day.date} value={day.date}>{shortDate.format(dateValue(day.date))}</option>)}
              </select>
            </header>
            {selected.tasks.length === 0 ? <p className="activity-no-tasks">No task activity on this day.</p> : <ReportTable first="Task" name="Activity by task">
              {selected.tasks.map((task) => <tr key={task.id}>
                <th scope="row"><button className="activity-task-link" type="button" onClick={() => setTaskId(task.id)}>{task.name}</button>{task.task === undefined || task.name === `T-${task.task}` ? null : <small>T-{task.task}</small>}
                  {task.folder === undefined ? null : <small title={task.folder}>{task.folder}</small>}</th>
                <Amounts values={task} />
              </tr>)}
            </ReportTable>}
          </> : <>
            <header><h2>Daily totals</h2></header>
            <ReportTable first="Day" name="Activity by day">
              {[...days].reverse().map((day) => <tr key={day.date} data-current={day.date === selected.date}>
                <th scope="row"><button type="button" onClick={() => openDay(day.date)} aria-label={`View tasks for ${fullDate.format(dateValue(day.date))}`}>
                  <time dateTime={day.date}>{shortDate.format(dateValue(day.date))}</time>
                </button></th>
                <Amounts values={day} />
              </tr>)}
            </ReportTable>
          </>}
        </section>
        {empty ? <section className="activity-card activity-state"><h2>No activity recorded for this day.</h2><p>Open a conversation in Chat to start recording Open time.</p></section> : <div className="activity-breakdown">
          <Ranking title="Open longest" rows={selected.longestOpen} empty="No conversations opened." />
          <Ranking title="AI worked longest on" rows={selected.longestAi} empty="No AI work recorded." />
          <section className="activity-card activity-details">
            <h3>Messages by channel</h3>
            {selected.channels.length === 0 ? <p>No messages recorded.</p> : <ul>{selected.channels.map(({ via, count: messages }) => <li key={via}><span>{channelName(via)}</span><strong>{count.format(messages)}</strong></li>)}</ul>}
          </section>
        </div>}
        {selected.parallelAi ? <p className="activity-note">AI time adds up each conversation, so it can exceed the hours in the day.</p> : null}
      </>}
    </div>
  </dialog>, document.body)
}
