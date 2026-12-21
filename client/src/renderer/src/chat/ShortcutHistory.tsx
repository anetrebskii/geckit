import { memo, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ShortcutVersion } from '../../../shared/configuration'
import { revisionText } from '../../../shared/revision-text'
import { shortcutChanges } from '../../../shared/shortcut-changes'
import { useBack } from '../phone-back'
import { Icon } from '../ui/Icon'
import type { ShortcutChat } from './PromptEditor'

const recorded = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

const Revision = memo(function Revision({ entry, previous, current, employees }: Pick<ShortcutChat, 'employees'> & {
  readonly entry: ShortcutVersion
  readonly previous: ShortcutVersion | undefined
  readonly current: boolean
}): React.JSX.Element {
  const changes = shortcutChanges(entry.shortcut, previous?.shortcut, employees)
  const [expanded, setExpanded] = useState(current)
  return (
    <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>
        <Icon name="right" size={14} />
        <strong>v{entry.version}</strong>
        {current ? <span className="shortcut-chip">Current</span> : null}
        <time dateTime={new Date(entry.recordedAt).toISOString()}>{recorded.format(entry.recordedAt)}</time>
        <span className="revision-fields">{previous === undefined ? 'First recorded version' : changes.map((change) => change.label).join(', ') || 'Settings saved'}</span>
      </summary>
      {expanded ? changes.map(({ label, before, after }) => (
        <section key={label}>
          <h4>{label}</h4>
          <div className="revision-text">
            {before === undefined ? after : revisionText(before, after).map(({ kind, text }, index) => {
              if (kind === 'removed') return <del key={index}>{text}</del>
              if (kind === 'added') return <ins key={index}>{text}</ins>
              return text
            })}
          </div>
        </section>
      )) : null}
    </details>
  )
})

type HistoryProps = Pick<ShortcutChat, 'employees'> & Pick<ShortcutVersion['shortcut'], 'id' | 'name'> & { readonly available: boolean }

export function ShortcutHistory(props: HistoryProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  return <>
    <button type="button" className="shortcut-history-link" aria-haspopup="dialog" ref={button} onClick={() => setOpen(true)}>History</button>
    {open ? <HistoryDialog {...props} onClose={() => { setOpen(false); button.current?.focus() }} /> : null}
  </>
}

function HistoryDialog({ id, name, employees, available, onClose }: HistoryProps & { readonly onClose: () => void }): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const [entries, setEntries] = useState<readonly ShortcutVersion[] | 'error'>()
  const [attempt, setAttempt] = useState(0)
  useBack(() => dialog.current?.close(), dialog)
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    if (!available || typeof window.geckit.shortcuts.history !== 'function') return
    let active = true
    async function load(): Promise<void> {
      try {
        const history = await window.geckit.shortcuts.history(id)
        if (active) setEntries(history)
      } catch {
        if (active) setEntries('error')
      }
    }
    void load()
    return () => { active = false }
  }, [id, attempt, available])

  return createPortal(
    <dialog ref={dialog} className="shortcut-history" aria-labelledby="history-heading" onClose={onClose}
      onKeyDown={(event) => event.stopPropagation()} onMouseUp={(event) => event.stopPropagation()}>
      <header>
        <div><h2 id="history-heading">Version history</h2><p>{name}</p></div>
        <button type="button" className="quiet" onClick={() => dialog.current?.close()}>Close</button>
      </header>
      <div className="revision-list">
        {!available || typeof window.geckit.shortcuts.history !== 'function'
          ? <p role="status">Version history needs an updated GeckIt service. Once active tasks finish, restart the service and reopen GeckIt.</p>
          : entries === undefined ? <p role="status">Loading history…</p>
          : entries === 'error' ? <p role="alert">Couldn’t load history. <button className="quiet" type="button" onClick={() => { setEntries(undefined); setAttempt(attempt + 1) }}>Try again</button></p>
            : <HistoryEntries entries={entries} employees={employees} />}
      </div>
    </dialog>, document.body,
  )
}

export function HistoryEntries({ entries, employees }: Pick<HistoryProps, 'employees'> & { readonly entries: readonly ShortcutVersion[] }): React.JSX.Element {
  if (entries.length === 0) return <p role="status">No versions recorded.</p>
  return <>{entries.map((entry, index) => (
    <Revision key={entry.version} entry={entry} previous={entries[index - 1]} current={index === entries.length - 1} employees={employees} />
  )).reverse()}</>
}
