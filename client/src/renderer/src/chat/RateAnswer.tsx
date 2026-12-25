import { useEffect, useRef, useState } from 'react'

import { samePerson } from '../../../shared/account'
import type { Person } from '../../../shared/account'
import { RATING_REASONS } from '../../../shared/ratings'
import type { RatingKind, RatingReason, ShownRating } from '../../../shared/ratings'
import { Icon } from '../ui/Icon'
import { useMe } from '../own-account'

// The note that answers are measured is shown once per device, at its first rating (docs/ux/answer-ratings.md).
const EXPLAINED = 'geckit.ratingsExplained'
const explained = (): boolean => { try { return localStorage.getItem(EXPLAINED) === '1' } catch { return false } }
const explain = (): void => { try { localStorage.setItem(EXPLAINED, '1') } catch { /* shown again next time */ } }

export const MEASURED = 'GeckIt measures answers. Your rating is saved on this computer with the model, versions and skills that wrote the answer.'
const TIP = { up: 'Good answer', down: 'Bad answer' } as const

/** 👍 and 👎 under a final answer: one rating per person, pressed again to take it back. */
export function RateAnswer({ answer, ratings, onRate }: {
  readonly answer: string
  readonly ratings: readonly ShownRating[] | undefined
  readonly onRate: (answer: string, kind: RatingKind | null, reason?: RatingReason) => Promise<void>
}): React.JSX.Element {
  const me = useMe()
  const isMe = (by: Person | undefined): boolean => (by === undefined ? me === undefined : samePerson(by, me))
  const saved = ratings?.find((one) => isMe(one.by))?.kind
  // What was pressed, until the computer says it back.
  const [pressed, setPressed] = useState<{ readonly kind: RatingKind | undefined; readonly over: RatingKind | undefined } | undefined>()
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<'measured' | 'why' | undefined>()
  const panel = useRef<HTMLDivElement>(null)
  const group = useRef<HTMLSpanElement>(null)
  const mine = pressed !== undefined && pressed.over === saved ? pressed.kind : saved

  useEffect(() => {
    if (open === undefined) return
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const outside = (event: MouseEvent): void => { if (!panel.current?.contains(event.target as Node)) setOpen(undefined) }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open])

  const rate = (kind: RatingKind | null, reason?: RatingReason): void => {
    setFailed(false)
    setPressed({ kind: kind ?? undefined, over: saved })
    onRate(answer, kind, reason).catch(() => { setPressed(undefined); setFailed(true); setOpen(undefined) })
  }
  const press = (kind: RatingKind): void => {
    const next = mine === kind ? null : kind
    rate(next)
    setOpen(next === 'down' ? 'why' : next === 'up' && !explained() ? 'measured' : undefined)
    if (next !== null) explain()
  }

  return (
    <span ref={group} className={`rate${mine !== undefined || (ratings?.length ?? 0) > 0 ? ' held' : ''}`}>
      {(['up', 'down'] as const).map((kind) => {
        const others = (ratings ?? []).filter((one) => one.kind === kind && !isMe(one.by))
        const named = others.map((one) => one.by?.name ?? 'This computer').join(', ')
        return (
          <button
            key={kind}
            type="button"
            className={`icon-button rate-${kind}${mine === kind ? ' on' : ''}`}
            aria-label={TIP[kind]}
            aria-pressed={mine === kind}
            title={[mine === kind ? 'Your rating. Press to take it back.' : `${TIP[kind]}. Saved with the model, versions and skills used, to measure answers.`, ...(named ? [`Rated by ${named}`] : [])].join('\n')}
            onClick={() => press(kind)}
          >
            <Icon name={kind === 'up' ? 'thumbsUp' : 'thumbsDown'} size={13} />
            {others.length > 0 ? <span className="rate-count">{others.length + (mine === kind ? 1 : 0)}</span> : null}
          </button>
        )
      })}
      {failed ? <span className="rate-failed" role="status">Couldn't save</span> : null}
      {open === undefined ? null : (
        <div ref={panel} className="rate-panel" role="dialog" aria-label={open === 'why' ? 'What was wrong?' : 'Answers are measured'} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(undefined); group.current?.querySelector<HTMLButtonElement>(`.rate-${mine ?? 'down'}`)?.focus() } }}>
          {open === 'why' ? (
            <>
              <div className="rate-panel-title">What was wrong?</div>
              <div className="rate-reasons">
                {(Object.entries(RATING_REASONS) as [RatingReason, string][]).map(([reason, label]) => (
                  <button key={reason} type="button" className="chip" onClick={() => { rate('down', reason); setOpen(undefined) }}>{label}</button>
                ))}
              </div>
              <div className="rate-panel-note">{MEASURED}</div>
            </>
          ) : (
            <>
              <div className="rate-panel-note">{MEASURED}</div>
              <button type="button" className="quiet" onClick={() => setOpen(undefined)}>Got it</button>
            </>
          )}
        </div>
      )}
    </span>
  )
}
