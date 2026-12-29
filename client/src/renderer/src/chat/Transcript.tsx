import { Fragment, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { isStep, runKey } from '../../../shared/steps'
import type { BackgroundTask, CardAnswer, ChatSession, SessionCard, SessionImage, SessionItem, SkillFile } from '../../../shared/api'
import { Icon } from '../ui/Icon'
import { skillsOf } from '../../../shared/channel-safety'
import { Code, CopyButton } from './Code'
import { Preview } from './Preview'
import { ElicitationForm } from './Elicitation'
import { ManagerSaid } from './ManagerSaid'
import { managerSaid } from './manager-said'
import { PersonFace } from '../ui/Account'
import { Request } from './Request'
import { TeamRequest } from './TeamRequest'
import { Files, opensTitle, Prose } from './Prose'
import type { FileHow } from './Prose'
import { richOf, richSelection } from './rich'
import type { Seek } from './Switcher'
import { running } from './Tasks'
import { stamp } from './time'
import { Linked, usePictureMenu } from './ContextMenus'
import { PlayVoice } from '../ui/Cartesia'
import { RateAnswer } from './RateAnswer'
import type { RatingKind, RatingReason } from '../../../shared/ratings'
import { ON_PHONE } from '../on-phone'

/**
 * The conversation, as it happened.
 *
 * Every item is drawn from its own kind: what was said, what was done, what is
 * being asked. A line that is going has a turning glyph; pressing it opens
 * what it produced. Nothing is hidden that changes what the assistant did.
 *
 * A turn is drawn once and then left alone, and only the end of a long
 * conversation is drawn at all: a year of work in one folder runs to thousands
 * of turns, and drawing them all again on every keystroke is what makes a
 * window feel slow.
 */

/** How much of a conversation is drawn at once, and how much more each press adds. */
const PAGE = 300
/** What is drawn the moment a conversation opens, its end; the rest of the page follows once that is on screen. */
const FIRST = 40

function Did({
  item,
  active,
  going,
  onFile,
  onBackground,
  onPicture,
  readOnly,
}: {
  readonly readOnly: boolean
  readonly item: Extract<SessionItem, { kind: 'did' }>
  readonly active: boolean
  /** What it started still runs in the background. */
  readonly going: boolean
  readonly onFile: (path: string, how: FileHow) => void
  readonly onBackground: (item: string) => void
  readonly onPicture: (src: string) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const files = useContext(Files)
  const live = (active && item.live === true) || going
  const has = item.detail !== undefined || item.path !== undefined
  const line = (
    <button
      type="button"
      className="did"
      disabled={!has}
      {...(item.detail === undefined && item.path !== undefined ? { title: opensTitle(files?.root) } : {})}
      onClick={(event) => {
        if (item.detail !== undefined) setOpen(!open)
        else if (item.path !== undefined) onFile(item.path, event.metaKey ? 'reveal' : 'open')
      }}
      onContextMenu={(event) => {
        if (item.path === undefined) return
        event.preventDefault()
        onFile(item.path, 'menu')
      }}
    >
      <span className={`glyph${live ? ' spinning' : ''}`}>
        <Icon name={live ? 'spinner' : item.detail === undefined ? 'check' : open ? 'down' : 'right'} size={12} />
      </span>
      <span className="what">{item.what}</span>
    </button>
  )
  return (
    <>
      {!readOnly && active && item.live === true && item.lasting === true ? (
        <div className="did-row">
          {line}
          <button type="button" className="quiet small" onClick={() => onBackground(item.id)} title="Ctrl+B">
            Run in the background
          </button>
        </div>
      ) : (
        line
      )}
      {open && item.detail !== undefined ? <Code detail>{item.detail}</Code> : null}
      {item.images === undefined ? null : (
        <div className="pictures did-pictures">
          {item.images.map((one, index) => (
            <Picture key={index} image={one} onPicture={onPicture} />
          ))}
        </div>
      )}
    </>
  )
}

function Question({ choices = [], onAnswer }: Pick<SessionCard, 'choices'> & {
  readonly onAnswer: (answer: string) => void
}): React.JSX.Element {
  const [answer, setAnswer] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const field = useId()
  const mcp = choices.includes('Enable selected') && choices.includes('Reject all') && choices.some((choice) => /^\[[ ✓✔xX]\]\s/.test(choice))
  const options = choices.map((choice) => {
    const marker = /^\[([ ✓✔xX])\]\s/.exec(choice)
    const label = marker === null ? choice : choice.slice(marker[0].length)
    return { choice, label, checked: marker === null ? undefined : marker[1] !== ' ', custom: !mcp && /^(?:type something\.?|other)$/i.test(label), primary: mcp ? choice === 'Enable selected' : /^(?:submit(?: answers)?|next)$/i.test(label), secondary: mcp ? choice === 'Reject all' : /^(?:chat about this|cancel)$/i.test(label) }
  })
  const checkboxes = options.some((option) => option.checked !== undefined)
  const review = choices.length === 2 && choices.some((choice) => /^submit answers$/i.test(choice)) && choices.some((choice) => /^cancel$/i.test(choice))
  const actions = [...options.filter((option) => option.secondary), ...options.filter((option) => option.primary)]
  return <>
    {checkboxes ? <p className="question-hint">{mcp ? 'Choose servers, then enable selected or reject all.' : 'Choose one or more, then submit.'}</p> : null}
    <div className="question-options">
      {options.filter((option) => !option.primary && !option.secondary).map((option) => <button
        key={option.choice}
        type="button"
        className="quiet question-option"
        {...(option.checked === undefined || option.custom ? {} : { role: 'checkbox', 'aria-checked': option.checked })}
        onClick={() => { if (option.custom) input.current?.focus(); else onAnswer(option.choice) }}
      >
        {option.checked === undefined || option.custom ? null : <span className="question-check" aria-hidden="true">{option.checked ? <Icon name="check" size={14} /> : null}</span>}
        <span>{option.label}</span>
      </button>)}
    </div>
    {review || mcp ? null : <form className="question-custom" onSubmit={(event) => {
      event.preventDefault()
      if (answer.trim() !== '') onAnswer(answer.trim())
    }}>
      <label htmlFor={field}>Something else
        <input ref={input} id={field} type="text" value={answer} onChange={(event) => setAnswer(event.target.value)} />
      </label>
      <button type="submit" className="quiet" disabled={answer.trim() === ''}>Send</button>
    </form>}
    {actions.length > 0 ? <div className="question-footer">
      {actions.map((option) => <button key={option.choice} type="button" className={option.primary ? 'primary' : 'quiet'} onClick={() => onAnswer(option.choice)}>{option.label}</button>)}
    </div> : null}
  </>
}

function Card({
  item,
  onAnswer,
  readOnly,
  manager,
}: {
  readonly item: Extract<SessionItem, { kind: 'card' }>
  readonly readOnly: boolean
  readonly manager: boolean
  readonly onAnswer: (card: string, answer: CardAnswer | string) => void | Promise<boolean>
}): React.JSX.Element {
  const card = item.card
  if (card.answered !== undefined) {
    return (
      <div className="card answered">
        <span className="glyph">
          <Icon name="check" size={12} />
        </span>
        <span>{card.answered}</span>
      </div>
    )
  }
  if (readOnly) return <div className="card">
    <div className="card-title">{card.title}</div>
    {card.where === undefined ? null : <div className="where">{card.where}</div>}
    {card.detail === undefined ? null : <Code detail>{card.detail}</Code>}
    {card.elicitation === undefined ? null : <><p>{card.elicitation.message}</p>{card.elicitation.url === undefined ? null : <Code detail>{card.elicitation.url}</Code>}{card.elicitation.fields.map((field) => <p key={field.name}>{field.label}{field.required ? ' (required)' : ''}{field.description === undefined ? '' : ` - ${field.description}`}</p>)}</>}
    {card.choices === undefined ? null : <ul>{card.choices.map((choice) => <li key={choice}>{choice}</li>)}</ul>}
    <p>{manager ? 'Replies are unavailable. Check Manager status below.' : 'Open GeckIt on your computer to answer this request.'}</p>
  </div>
  if (card.kind === 'elicitation' && card.elicitation !== undefined) return <div className="card elicitation">
    <div className="card-title">{card.title}</div>
    <div className="where">{card.where}</div>
    {card.detail === undefined ? null : <Code detail>{card.detail}</Code>}
    <ElicitationForm request={card.elicitation} onAnswer={(answer) => onAnswer(item.id, answer)} />
  </div>
  return (
    <div className="card">
      <div className="card-title">{card.title}</div>
      {card.where === undefined ? null : <div className="where">{card.where}</div>}
      {card.detail === undefined ? null : <Code detail>{card.detail}</Code>}
      {card.kind === 'question' ? <Question choices={card.choices ?? []} onAnswer={(answer) => onAnswer(item.id, answer)} /> : <div className="card-actions">
        {card.kind === 'start' ? (
          <>
            <button type="button" className="quiet" onClick={() => onAnswer(item.id, 'no')}>
              Keep reading only
            </button>
            <button type="button" className="primary" onClick={() => onAnswer(item.id, 'once')}>
              Start
            </button>
          </>
        ) : (
          <>
            <button type="button" className="quiet" onClick={() => onAnswer(item.id, 'no')}>
              No
            </button>
            <button type="button" className="quiet" onClick={() => onAnswer(item.id, 'session')}>
              Allow this session
            </button>
            <button type="button" className="primary" onClick={() => onAnswer(item.id, 'once')}>
              Allow once
            </button>
          </>
        )}
      </div>}
    </div>
  )
}

/** What a command asks when what is typed to it should not be shown. */
const SECRET = /(password|passphrase)[^\n]*:\s*$/i

/** A command typed after `!`, with what it printed under it and a line to type to it while it runs. */
function Shell({
  item,
  onStop,
  onType,
  readOnly,
}: {
  readonly readOnly: boolean
  readonly item: Extract<SessionItem, { kind: 'shell' }>
  readonly onStop: (item: string) => void
  readonly onType: (item: string, text: string) => void
}): React.JSX.Element {
  const [typed, setTyped] = useState('')
  const terminal = item.terminal === true
  const ended =
    item.stopped === true
      ? terminal
        ? 'Not waited for'
        : 'Stopped'
      : item.code !== undefined
        ? `Exit code ${String(item.code)}${terminal ? ' in the terminal' : ''}`
        : terminal
          ? 'Done in the terminal'
          : ''
  return (
    <div className="shell">
      <div className="shell-head">
        <span className="shell-command">!{item.command}</span>
        {item.running === true ? (
          <>
            {terminal ? <span className="shell-ended">In a terminal, since it wants a keyboard</span> : null}
            <span className="glyph spinning">
              <Icon name="spinner" size={12} />
            </span>
            {readOnly ? null : <button type="button" className="quiet small" onClick={() => onStop(item.id)}>
              {terminal ? 'Stop waiting' : 'Stop'}
            </button>}
          </>
        ) : ended === '' ? null : (
          <span className={`shell-ended${item.code === undefined ? '' : ' failed'}`}>{ended}</span>
        )}
      </div>
      {item.output === '' ? null : <Code detail>{item.output}</Code>}
      {!readOnly && item.running === true && !terminal ? (
        <input
          type={SECRET.test(item.output) ? 'password' : 'text'}
          className="shell-typed"
          value={typed}
          placeholder="Type to it here, Enter sends the line"
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            onType(item.id, `${typed}\n`)
            setTyped('')
          }}
        />
      ) : null}
    </div>
  )
}

/** The footer GeckIt adds to a final answer, drawn as chips: `[Job · ]name (v1, inferred), name (v2)` per line. */
function SkillsUsed({ lines, files, onFile }: { readonly lines: readonly string[]; readonly files: readonly SkillFile[] | undefined; readonly onFile: (path: string, how: FileHow) => void }): React.JSX.Element | null {
  if (!lines.length) return null
  return (
    <div className="skills-used" aria-label="Skills used">
      {lines.map((line, index) => {
        const at = line.indexOf(' · ')
        return (
          <div key={index} className="skills-used-line">
            {at < 0 ? <Icon name="bolt" size={11} /> : <span className="skills-used-job">{line.slice(0, at)}</span>}
            {/* Saved footers and older hosts still carry the whole hash. */}
            {line.slice(at < 0 ? 0 : at + 3).replace(/\bsha256 ([\da-f]{7})[\da-f]{57}\b/gi, '$1').split(/(?<=\)), /).map((skill) => {
              const [, name = skill, about] = /^(.*?) \((.*)\)$/.exec(skill) ?? []
              const file = at < 0 || line.startsWith('Manager · ') ? files?.find((one) => one.name === name)?.file : undefined
              const inside = <>{name}{about ? <span className="skill-chip-about">{about}</span> : null}</>
              return file === undefined ? (
                <span key={skill} className="skill-chip" title={skill}>{inside}</span>
              ) : (
                <button key={skill} type="button" className="skill-chip" title={file} onClick={() => onFile(file, 'open')}>{inside}</button>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

function Note({ item }:{ readonly item: Extract<SessionItem, { kind: 'note' }> }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const summary = item.note === 'summarised'
  return (
    <div className={`note ${item.note}`}>
      {item.text}
      {item.detail === undefined ? null : (
        <>
          {' '}
          <button
            type="button"
            style={{ color: 'inherit', textDecoration: 'underline' }}
            onClick={() => setOpen(!open)}
          >
            {summary ? (open ? 'Hide the summary' : 'Read the summary') : open ? 'Hide what it said' : 'What it said'}
          </button>
          {!open ? null : summary ? (
            <div className="note-summary">
              <Prose text={item.detail} />
            </div>
          ) : (
            <Code detail>{item.detail}</Code>
          )}
        </>
      )}
    </div>
  )
}

function When({
  at,
  said,
  onCopy,
  voice,
  rate,
}: {
  readonly at: number
  readonly said: string
  readonly onCopy?: (() => void) | undefined
  readonly voice?: React.ReactNode
  readonly rate?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="when">
      <span title={new Date(at).toLocaleString()}>{said}</span>
      {onCopy === undefined ? null : (
        <CopyButton className="copy-answer" title="Copy the answer, formatting and all" copy={onCopy} />
      )}
      {voice}
      {rate}
    </div>
  )
}

const Turn = memo(function Turn({
  item,
  readOnly,
  manager,
  active,
  going,
  when,
  onAnswer,
  onAgain,
  onFile,
  onPicture,
  onCopyAnswer,
  onRate,
  onStopShell,
  onTypeShell,
  onBackground,
}: {
  readonly item: SessionItem
  readonly readOnly: boolean
  /** The Manager session, where GeckIt writes the messages that carry worker and CLI results. */
  readonly manager: boolean
  readonly active: boolean
  readonly going: boolean
  /** When it was said, where it is one to date: a message, or the end of an answer. */
  readonly when: string | undefined
  readonly onAnswer: (card: string, answer: CardAnswer | string) => void | Promise<boolean>
  readonly onAgain: ((id: string) => void) | undefined
  readonly onFile: (path: string, how: FileHow) => void
  readonly onPicture: (src: string) => void
  /** Copies an answer, which is the piece it ends with: what came before it is what was being done. */
  readonly onCopyAnswer: (id: string, text: string) => void
  /** Rates a final answer; none where answers are not rated here (read-only, Manager). */
  readonly onRate?: ((answer: string, kind: RatingKind | null, reason?: RatingReason) => Promise<void>) | undefined
  readonly onStopShell: (item: string) => void
  readonly onTypeShell: (item: string, text: string) => void
  readonly onBackground: (item: string) => void
}): React.JSX.Element {
  const files = useContext(Files)
  const at = item.kind === 'mine' || item.kind === 'theirs' ? item.at : undefined
  const by = item.kind === 'mine' ? item.by : undefined
  // A line of what was done sits close to the next one, so a run of them reads as one list.
  const step =
    item.kind === 'did' ||
    item.kind === 'thought' ||
    item.kind === 'wrote' ||
    (item.kind === 'card' && item.card.answered !== undefined)
  return (
    <div className={`turn${step ? ' step' : ''}`} data-item={item.id}>
      {item.kind === 'mine' && manager && managerSaid(item.text) !== undefined ? (
        <ManagerSaid said={managerSaid(item.text) ?? { kind: 'channel', marks: [], text: item.text }} />
      ) : item.kind === 'mine' ? (
        <div className={`mine${item.unsent === true ? ' unsent' : ''}`}>
          {by === undefined ? null : <div className="mine-by" title={by.email}><PersonFace person={by} /><span>{by.name}</span></div>}
          <Linked text={manager && item.text.startsWith('[User request]\n') ? item.text.slice('[User request]\n'.length) : item.text} />
          {item.images === undefined ? null : (
            <div className="pictures">
              {item.images.map((one, index) => (
                <Picture key={index} image={one} onPicture={onPicture} />
              ))}
            </div>
          )}
          {item.unsent === true && onAgain !== undefined ? (
            <div style={{ marginTop: 6 }}>
              <button type="button" className="quiet" onClick={() => onAgain(item.id)}>
                Send again
              </button>
            </div>
          ) : null}
        </div>
      ) : item.kind === 'theirs' ? (
        <>
          {item.phase === 'commentary' ? <div className="reply-phase">Progress update</div> : null}
          <div className="theirs" data-said={item.id}>
            <Prose text={skillsOf(item.text).text} />
            <SkillsUsed lines={skillsOf(item.text).lines} files={item.skills} onFile={onFile} />
          </div>
        </>
      ) : item.kind === 'did' ? (
        <Did readOnly={readOnly || manager} item={item} active={active} going={going} onFile={onFile} onBackground={onBackground} onPicture={onPicture} />
      ) : item.kind === 'thought' ? (
        <div className="thought">{item.text === '' ? 'Thought about it' : item.text}</div>
      ) : item.kind === 'card' ? (
        <Card readOnly={readOnly} manager={manager} item={item} onAnswer={onAnswer} />
      ) : item.kind === 'request' ? (
        (readOnly || manager) && item.answer === undefined ? <div className="card request"><div className="card-title">Requested conversations</div>{item.tasks.map((task, index) => <details key={index}><summary>{task.title} - {task.project}</summary><p>{task.text}</p>{task.goal === undefined ? null : <p>{task.goal}</p>}</details>)}<p>{manager ? 'Review the pending requests below.' : 'Review requests in Telegram.'}</p></div> : <Request item={item} />
      ) : item.kind === 'team-request' ? (
        <><TeamRequest item={item} readOnly={readOnly || manager} />{manager && item.answer === undefined ? <p className="manager-inspection-hint">Review the pending requests below.</p> : null}</>
      ) : item.kind === 'shell' ? (
        <Shell readOnly={readOnly || manager} item={item} onStop={onStopShell} onType={onTypeShell} />
      ) : item.kind === 'wrote' ? (
        <div className="wrote">
          Changed
          {item.paths.map((path) => (
            <button
              key={path}
              type="button"
              className="chip"
              title={opensTitle(files?.root)}
              onClick={(event) => onFile(path, event.metaKey ? 'reveal' : 'open')}
              onContextMenu={(event) => {
                event.preventDefault()
                onFile(path, 'menu')
              }}
            >
              <Icon name="file" size={11} />
              {path}
            </button>
          ))}
        </div>
      ) : (
        item.kind === 'steps' ? null : <Note item={item} />
      )}
      {at === undefined || when === undefined ? null : (
        <When
          at={at}
          said={when}
          onCopy={item.kind === 'theirs' ? () => onCopyAnswer(item.id, skillsOf(item.text).text) : undefined}
          voice={item.kind === 'theirs' && !active && !readOnly && item.phase !== 'commentary' && !ON_PHONE && window.geckit.cartesia && <PlayVoice api={window.geckit.cartesia} text={item.text} />}
          rate={item.kind === 'theirs' && item.phase !== 'commentary' && onRate !== undefined ? <RateAnswer answer={item.id} ratings={item.ratings} onRate={onRate} /> : undefined}
        />
      )}
    </div>
  )
})

// A picture is drawn at most 220 points wide, and fills the screen when pressed; the phone asks for each size when it is wanted, and keeps it.
const DRAWN = 220 * 3
const WHOLE = 1200
// shortcut: the service may send it as WebP when that is smaller, so a saved copy can be lossy; ask for the source bytes if that matters.
const ORIGINAL = 100_000
const asked = new Map<string, Promise<string | undefined>>()
const PICTURES_KEPT = 80

function pictureAt(ref: string, width: number): Promise<string | undefined> {
  const key = `${ref}\n${String(width)}`
  let held = asked.get(key)
  if (held === undefined) {
    held = window.geckit.chat
      .picture(ref, width)
      .then((one) => (one === undefined ? undefined : `data:${one.media};base64,${one.data}`))
      .catch(() => {
        asked.delete(key)
        return undefined
      })
    asked.set(key, held)
    if (asked.size > PICTURES_KEPT) asked.delete(asked.keys().next().value ?? '')
  }
  return held
}

/** A picture, carried whole or, on the phone, asked for once it comes into view. */
function Picture({ image, onPicture }: { readonly image: SessionImage; readonly onPicture: (src: string) => void }): React.JSX.Element {
  const ref = image.data === '' ? image.ref : undefined
  const [src, setSrc] = useState(ref === undefined ? `data:${image.media};base64,${image.data}` : undefined)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = box.current
    if (ref === undefined || element === null) return
    let gone = false
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((one) => one.isIntersecting)) return
      seen.disconnect()
      void pictureAt(ref, DRAWN).then((got) => {
        if (!gone && got !== undefined) setSrc(got)
      })
    })
    seen.observe(element)
    return () => {
      gone = true
      seen.disconnect()
    }
  }, [ref])
  const menu = usePictureMenu(async () => (ref === undefined ? undefined : await pictureAt(ref, ORIGINAL)) ?? src ?? '')
  if (src === undefined) return <div ref={box} className="picture-waiting" aria-busy="true" />
  return (
    <>
      <img
        src={src}
        alt=""
        title="Press to see it bigger"
        onClick={() => {
          if (ref === undefined) return onPicture(src)
          void pictureAt(ref, WHOLE).then((whole) => onPicture(whole ?? src))
        }}
        onContextMenu={menu.onContextMenu}
      />
      {menu.menu}
    </>
  )
}

/** The one line a run of steps is drawn as, with the pictures its steps handed back while it is shut, and the line over it once it is open. */
function Fold({
  said,
  expanded,
  loading = false,
  failed = false,
  onPress,
  images = [],
  onPicture,
}: {
  readonly said: string
  readonly expanded: boolean
  readonly loading?: boolean
  readonly failed?: boolean
  readonly onPress: () => void
  readonly images?: readonly SessionImage[]
  readonly onPicture?: (src: string) => void
}): React.JSX.Element {
  return (
    <div className="turn step">
      <button type="button" className="did" title={failed ? undefined : expanded ? 'Hide what was done' : 'Show what was done'} aria-expanded={expanded} aria-disabled={loading || undefined} onClick={loading ? undefined : onPress}>
        <span className="glyph">
          <Icon name={expanded ? 'down' : 'right'} size={12} />
        </span>
        <span className="what">{said}</span>
      </button>
      {loading ? <div className="skeleton-line short" role="status" aria-label="Loading steps" /> : null}
      {images.length === 0 || onPicture === undefined ? null : (
        <div className="pictures did-pictures fold-pictures">
          {images.map((one, index) => (
            <Picture key={one.ref ?? index} image={one} onPicture={onPicture} />
          ))}
        </div>
      )}
    </div>
  )
}

export const Transcript = memo(function Transcript({
  at,
  readOnly = false,
  manager = false,
  items,
  working,
  onAnswer,
  onAgain,
  onFile,
  onStopShell,
  onTypeShell,
  onBackground,
  onContinue,
  onRetry,
  vpnStartAll,
  checkingIp = false,
  retrying = false,
  queued,
  heldSend = false,
  tasks,
  skills,
  onTasks,
  seek,
  earlier = 0,
  onEarlier,
  onSteps,
  find,
  onFindClose,
  footer,
}: {
  /** Which conversation this is, so another one opens at its end rather than where this one was left. */
  readonly at: string
  readonly readOnly?: boolean
  /** Drawn as the Manager session: what GeckIt wrote into it reads as a worker update or a CLI result. */
  readonly manager?: boolean
  readonly items: readonly SessionItem[]
  readonly working: boolean
  readonly onAnswer: (card: string, answer: CardAnswer | string) => void | Promise<boolean>
  readonly onAgain: (id: string) => void
  /** A file pressed: opened, shown in the Finder, or its menu asked for. */
  readonly onFile: (path: string, how: FileHow) => void
  readonly onStopShell: (item: string) => void
  readonly onTypeShell: (item: string, text: string) => void
  readonly onBackground: (item: string) => void
  /** Sends "continue", offered under a Stop that is the last thing said. */
  readonly onContinue: (() => void) | undefined
  readonly onRetry: (() => void) | undefined
  /** Start all, beside Try again, when the VPN IP check paused this conversation and others. */
  readonly vpnStartAll?: { readonly count: number; readonly go: () => void } | undefined
  readonly checkingIp?: boolean
  readonly retrying?: boolean
  readonly queued?: ChatSession['queued']
  readonly heldSend?: boolean
  /** What Claude Code has in the background for it, and opening the dialog that lists it. */
  readonly tasks: readonly BackgroundTask[] | undefined
  /** The skills the working turn has used so far, shown on its working line before the answer carries them. */
  readonly skills?: readonly string[] | undefined
  readonly onTasks: (open: boolean) => void
  /** A message to go to once this conversation is read, found by the words searched for. */
  readonly seek?: Seek | undefined
  /** How much is before the items and not yet here, and asking for it. */
  readonly earlier?: number
  readonly onEarlier?: () => Promise<void> | void
  /** A run of steps opened that is only a line so far: its steps are to be asked for. */
  readonly onSteps?: (run: Extract<SessionItem, { kind: 'steps' }>) => Promise<void> | void
  /** When finding in it was last asked for, which puts the field there and in focus; none, and there is no field. */
  readonly find?: number | undefined
  readonly onFindClose?: () => void
  readonly footer?: React.ReactNode
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const stuck = useRef(true)
  const was = useRef(at)
  const [preview, setPreview] = useState<string | undefined>()
  // How much is drawn, and of which conversation: one that has just arrived is drawn from its end, before its page is.
  const [drawn, setDrawn] = useState({ at, count: FIRST })
  const [opened, setOpened] = useState<{ readonly at: string; readonly states: ReadonlyMap<string, 'loading' | 'open' | 'failed'> }>({ at, states: new Map() })
  const [now, setNow] = useState(() => Date.now())
  const [query, setQuery] = useState('')
  const [newMessages, setNewMessages] = useState(false)
  const latestItems = useRef(items)
  const seenItems = useRef(items)
  const fromBottom = useRef(0)
  const shownEnds = useRef<readonly [string | undefined, string | undefined]>([items[0]?.id, items.at(-1)?.id])
  useLayoutEffect(() => {
    // Earlier messages put above keep what was on screen where it was.
    const [first, last] = shownEnds.current
    const before = first !== undefined && items[0]?.id !== first && items.at(-1)?.id === last && items.some((item) => item.id === first)
    shownEnds.current = [items[0]?.id, items.at(-1)?.id]
    const scroller = box.current
    if (scroller !== null) {
      if (before && !stuck.current) scroller.scrollTop = scroller.scrollHeight - fromBottom.current
      fromBottom.current = scroller.scrollHeight - scroller.scrollTop
    }
    latestItems.current = items
    if (before) seenItems.current = items
    if (!manager || stuck.current || seenItems.current === items) return
    let here = true
    queueMicrotask(() => { if (here && !stuck.current && seenItems.current !== items) setNewMessages(true) })
    return () => { here = false }
  }, [items, manager])
  // Which of the messages found is gone to, counted back from the newest.
  const [picked, setPicked] = useState(0)
  const field = useRef<HTMLInputElement>(null)

  const picture = useCallback((src: string) => setPreview(src), [])

  const runs = useMemo(() => (tasks ?? []).filter(running), [tasks])
  const going = useMemo(() => new Set(runs.flatMap((task) => (task.use === undefined ? [] : [task.use]))), [runs])
  const queuedAgain = useMemo(() => new Set((queued ?? []).flatMap((message) => message.again === undefined ? [] : [message.again])), [queued])

  // The Markdown it was written in is its plain text.
  const copyAnswer = useCallback((id: string, text: string) => {
    const drawn = box.current?.querySelector(`[data-said="${CSS.escape(id)}"]`)
    window.geckit.copy(text, richOf(drawn === null || drawn === undefined ? [] : [drawn]).html)
  }, [])

  const rateAnswer = useCallback((answer: string, kind: RatingKind | null, reason?: RatingReason) => window.geckit.chat.rate(at, answer, kind, reason), [at])
  const onRate = readOnly || manager ? undefined : rateAnswer

  // Today's "14:05" becomes "Yesterday 14:05" while the window is open.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(tick)
  }, [])

  // Only the person lets go of the bottom, by moving up, and reaching it again takes hold.
  useEffect(() => {
    const scroller = box.current
    const content = scroller?.firstElementChild
    if (scroller === null || content === null || content === undefined) return
    let last = scroller.scrollTop
    const gap = (): number => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
    // Content getting shorter pulls it up too, and then it is still at the bottom.
    const said = (): void => {
      if (scroller.scrollTop < last && gap() > 1) stuck.current = false
      else if (scroller.scrollTop > last && gap() < 16) { stuck.current = true; if (manager) { seenItems.current = latestItems.current; setNewMessages(false) } }
      last = scroller.scrollTop
      fromBottom.current = scroller.scrollHeight - scroller.scrollTop
    }
    const wheel = (event: WheelEvent): void => {
      if (event.deltaY < 0 && scroller.scrollTop > 0) stuck.current = false
    }
    // What grows without a new item, the Working line or a picture loading, is followed too.
    const follow = new ResizeObserver(() => {
      if (stuck.current) { scroller.scrollTop = scroller.scrollHeight; if (manager) { seenItems.current = latestItems.current; setNewMessages(false) } }
      else if (manager && seenItems.current !== latestItems.current) setNewMessages(true)
      fromBottom.current = scroller.scrollHeight - scroller.scrollTop
    })
    follow.observe(scroller)
    follow.observe(content)
    scroller.addEventListener('scroll', said)
    scroller.addEventListener('wheel', wheel, { passive: true })
    return () => {
      follow.disconnect()
      scroller.removeEventListener('scroll', said)
      scroller.removeEventListener('wheel', wheel)
    }
  }, [manager])

  useEffect(() => {
    if (!manager) return
    const follow = (): void => {
      stuck.current = true
      seenItems.current = latestItems.current
      setNewMessages(false)
      if (box.current !== null) box.current.scrollTop = box.current.scrollHeight
    }
    window.addEventListener('manager:sent', follow)
    return () => window.removeEventListener('manager:sent', follow)
  }, [manager])

  // A message the person has just sent takes hold of the bottom again, however far up they were.
  const lastMine = items.findLast((item) => item.kind === 'mine')?.id
  const sent = useRef(lastMine)
  useLayoutEffect(() => {
    if (was.current !== at) {
      was.current = at
      stuck.current = true
    } else if (!manager && sent.current !== lastMine && lastMine !== undefined) stuck.current = true
    sent.current = lastMine
    if (!stuck.current || box.current === null) return
    box.current.scrollTop = box.current.scrollHeight
  }, [at, items, lastMine, manager])

  // The message a search went to, however far back it is.
  const sought = useMemo(
    () =>
      seek === undefined || seek.id !== at
        ? -1
        : items.findLastIndex(
            (item) =>
              (item.kind === 'mine' || item.kind === 'theirs') &&
              seek.words.every((word) => item.text.toLowerCase().includes(word)),
          ),
    [seek, at, items],
  )
  // What is found in this conversation: the messages holding the words, oldest first.
  const word = find === undefined ? '' : query.trim().toLowerCase()
  const loadedHits = useMemo(
    () =>
      word === ''
        ? []
        : items.flatMap((item, index) => ((item.kind === 'mine' || item.kind === 'theirs') && item.text.toLowerCase().includes(word) ? [index] : [])),
    [word, items],
  )
  // The whole conversation is searched where it is kept; a GeckIt that cannot do that is searched in what is loaded.
  const [found, setFound] = useState<{ readonly at: string; readonly word: string; readonly hits: readonly string[] | undefined }>()
  useEffect(() => {
    if (word === '') return
    let gone = false
    const ask = setTimeout(() => {
      void window.geckit.chat.find(at, word).then(
        (said) => { if (!gone) setFound({ at, word, hits: said?.hits }) },
        () => { if (!gone) setFound({ at, word, hits: undefined }) },
      )
    }, 200)
    return () => { gone = true; clearTimeout(ask) }
  }, [at, word])
  const answered = found !== undefined && found.at === at && found.word === word
  const whole = answered ? found.hits : undefined
  const searching = word !== '' && !answered
  const count = whole?.length ?? loadedHits.length
  const back = count === 0 ? 0 : picked % count
  const hitId = whole === undefined ? items[loadedHits[loadedHits.length - 1 - back] ?? -1]?.id : whole[whole.length - 1 - back]
  const hitAt = hitId === undefined ? -1 : items.findIndex((item) => item.id === hitId)
  const hit = hitAt < 0 ? undefined : hitAt
  const hits = useMemo(() => {
    if (whole === undefined) return loadedHits
    const wanted = new Set(whole)
    return items.flatMap((item, index) => (wanted.has(item.id) ? [index] : []))
  }, [whole, loadedHits, items])
  const go = (by: number): void => {
    if (count > 0) setPicked((back + by + count) % count)
  }
  // A message found before what is loaded has what is before it loaded until it is there.
  useEffect(() => {
    if (hitId !== undefined && hitAt < 0 && earlier > 0) void Promise.resolve(onEarlier?.()).catch(() => undefined)
  }, [hitId, hitAt, earlier, items.length, onEarlier])
  useEffect(() => {
    if (seek !== undefined && seek.id === at && sought < 0 && earlier > 0) void Promise.resolve(onEarlier?.()).catch(() => undefined)
  }, [seek, at, sought, earlier, items.length, onEarlier])

  useEffect(() => {
    if (find === undefined) return
    field.current?.focus()
    field.current?.select()
  }, [find])

  const page = drawn.at === at ? drawn.count : FIRST
  // What is before the loaded part is asked for once at a time, and a failure says so on the same row.
  const [asked, setAsked] = useState<{ readonly at: string; readonly count: number; readonly failed: boolean }>()
  const loadingEarlier = asked !== undefined && asked.at === at && !asked.failed && asked.count === items.length && earlier > 0
  const failedEarlier = asked !== undefined && asked.at === at && asked.failed && asked.count === items.length
  useEffect(() => {
    if (page >= PAGE) return
    const more = setTimeout(() => setDrawn({ at, count: PAGE }), 0)
    return () => clearTimeout(more)
  }, [page, at])

  const reach = Math.max(page, sought < 0 ? 0 : items.length - sought + 20, hit === undefined ? 0 : items.length - hit + 20)
  // Pending cards and requests stay at the end until answered, then return to where they were asked.
  const waiting = items.filter((item) => ((item.kind === 'request' || item.kind === 'team-request') && item.answer === undefined) || (item.kind === 'card' && item.card.answered === undefined))
  const inOrder = waiting.length === 0 ? items : items.filter((item) => !waiting.includes(item))
  const shown = inOrder.length > reach ? inOrder.slice(inOrder.length - reach) : inOrder
  const current = useMemo(() => {
    const ids = new Set<string>()
    if (!working) return ids
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index]
      if (item === undefined) continue
      if (item.kind === 'mine' && item.unsent !== true) break
      if (item.kind === 'note' && (item.note === 'stopped' || item.note === 'failed' || item.note === 'limit')) {
        ids.clear()
        break
      }
      ids.add(item.id)
    }
    return ids
  }, [items, working])

  const went = useRef<Seek | undefined>(undefined)
  // The conversation arrives a moment after it is chosen, so this waits for the message to be in it.
  useEffect(() => {
    const target = items[sought]
    if (seek === undefined || went.current === seek || target === undefined) return
    const element = box.current?.querySelector(`[data-item="${CSS.escape(target.id)}"]`)
    if (element === null || element === undefined) return
    went.current = seek
    stuck.current = false
    element.scrollIntoView({ block: 'center' })
    element.classList.add('found')
    setTimeout(() => element.classList.remove('found'), 2400)
  }, [seek, items, sought])

  useEffect(() => {
    if (seek === undefined) return
    // Words that are nowhere in it any more, or a conversation that never came, are not waited on for ever.
    const give = setTimeout(() => {
      went.current = seek
    }, 5000)
    return () => clearTimeout(give)
  }, [seek])

  useEffect(() => {
    if (hitId === undefined) return
    const element = box.current?.querySelector(`[data-item="${CSS.escape(hitId)}"]`)
    if (element === null || element === undefined) return
    stuck.current = false
    element.scrollIntoView({ block: 'center' })
  }, [hitId, back])

  // Each place the words are in what is drawn is marked, the one gone to more than the rest.
  useEffect(() => {
    if (typeof CSS.highlights === 'undefined') return
    const rest: Range[] = []
    const current: Range[] = []
    for (const index of hits) {
      const id = items[index]?.id
      const said = id === undefined ? null : box.current?.querySelector(`[data-item="${CSS.escape(id)}"] > :is(.mine, .theirs)`)
      if (said === null || said === undefined) continue
      const walk = document.createTreeWalker(said, NodeFilter.SHOW_TEXT)
      for (let node = walk.nextNode(); node !== null; node = walk.nextNode()) {
        const text = (node.textContent ?? '').toLowerCase()
        for (let from = text.indexOf(word); from >= 0; from = text.indexOf(word, from + word.length)) {
          const range = new Range()
          range.setStart(node, from)
          range.setEnd(node, from + word.length)
          ;(index === hit ? current : rest).push(range)
        }
      }
    }
    CSS.highlights.set('find', new Highlight(...rest))
    CSS.highlights.set('find-now', new Highlight(...current))
    return () => {
      CSS.highlights.delete('find')
      CSS.highlights.delete('find-now')
    }
  })

  // An answer comes in pieces between the lines of what was done; it is dated where it ends.
  const ends = new Set<string>()
  let open = true
  for (const item of [...shown].reverse()) {
    if (item.kind === 'mine') open = true
    else if (item.kind === 'theirs' && item.phase !== 'commentary' && open) {
      ends.add(item.id)
      open = false
    }
  }
  const when = (item: SessionItem): string | undefined =>
    (item.kind === 'mine' || (item.kind === 'theirs' && ends.has(item.id))) && item.at !== undefined
      ? stamp(item.at, now)
      : undefined
  const last = items.at(-1)
  const retryable = !checkingIp && (heldSend || (!working && last?.kind === 'note' && (last.note === 'failed' || last.note === 'limit')))
  const stopped = !checkingIp && !heldSend && !working && last?.kind === 'note' && last.note === 'stopped'

  // A conversation reads as what was asked and what was answered: each run of steps between them is one line, opened by a press.
  // On the phone a run arrives as one `steps` item, and its steps are asked for when it is opened.
  const folds = new Map<string, { readonly first: string; readonly ids: string[]; latest: string | undefined; readonly images: SessionImage[] }>()
  const foldOf = new Map<string, string>()
  let fold: string | undefined
  for (const item of shown) {
    if (item.kind === 'steps') {
      fold = undefined
      folds.set(item.id, { first: item.id, ids: [...item.ids], latest: item.latest, images: [...(item.images ?? [])] })
      foldOf.set(item.id, item.id)
      continue
    }
    if (!isStep(item)) {
      fold = undefined
      continue
    }
    fold ??= runKey(item.id)
    const held = folds.get(fold) ?? { first: item.id, ids: [], latest: undefined, images: [] }
    held.ids.push(item.id)
    if (item.kind === 'did') {
      held.latest = item.what
      held.images.push(...(item.images ?? []))
    }
    folds.set(fold, held)
    foldOf.set(item.id, fold)
  }
  // The message searched for is shown with what is around it.
  const target = sought < 0 ? undefined : foldOf.get(items[sought]?.id ?? '')
  const foldStates = opened.at === at ? opened.states : undefined
  const hitFold = hitId === undefined ? undefined : foldOf.get(hitId)
  const isOpen = (key: string): boolean => foldStates?.get(key) === 'open' || foldStates?.get(key) === 'loading' || key === target || key === hitFold
  const workingFold = foldOf.get([...shown].reverse().find((item) => current.has(item.id) && foldOf.has(item.id))?.id ?? '')
  const counted = (n: number): string => (n === 1 ? '1 step' : `${String(n)} steps`)

  return (
    <>
    {find === undefined ? null : (
      <div className="find-bar" role="search">
        <Icon name="search" size={13} />
        <input
          ref={field}
          type="text"
          value={query}
          placeholder="Find in this conversation"
          aria-label="Find in this conversation"
          enterKeyHint="search"
          spellCheck={false}
          onChange={(event) => {
            setQuery(event.target.value)
            setPicked(0)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              onFindClose?.()
            } else if (event.key === 'Enter') {
              event.preventDefault()
              go(event.shiftKey ? -1 : 1)
            }
          }}
        />
        <span className="find-count" aria-live="polite">{word === '' ? '' : searching ? 'Searching' : count === 0 ? 'Not found' : `${String(count - back)} of ${String(count)}`}</span>
        {word === '' || earlier === 0 || !answered || whole !== undefined ? null : (
          <button type="button" className="quiet small" title="Only what is loaded is searched" onClick={onEarlier}>
            Load earlier
          </button>
        )}
        <button type="button" className="icon-button" title="Earlier (Enter)" aria-label="Earlier" disabled={count < 2} onClick={() => go(1)}>
          <Icon name="up" size={13} />
        </button>
        <button type="button" className="icon-button" title="Later (Shift+Enter)" aria-label="Later" disabled={count < 2} onClick={() => go(-1)}>
          <Icon name="down" size={13} />
        </button>
        <button type="button" className="icon-button" title="Close (Esc)" aria-label="Close" onClick={onFindClose}>
          <Icon name="close" size={13} />
        </button>
      </div>
    )}
    <div
      className="transcript"
      tabIndex={readOnly || manager ? 0 : undefined}
      aria-label={readOnly || manager ? 'Manager transcript' : undefined}
      ref={box}
      onCopy={(event) => {
        const copied = richSelection(document.getSelection(), event.currentTarget)
        if (copied === undefined) return
        event.preventDefault()
        event.clipboardData.setData('text/html', copied.html)
        event.clipboardData.setData('text/plain', copied.text)
      }}
    >
      <div>
        {inOrder.length > shown.length || earlier > 0 ? (
          <div className="turn">
            <button
              type="button"
              className="quiet"
              disabled={loadingEarlier}
              onClick={() => {
                if (inOrder.length > shown.length) { setDrawn({ at, count: reach + PAGE }); return }
                const count = items.length
                setAsked({ at, count, failed: false })
                void Promise.resolve(onEarlier?.()).catch(() => setAsked({ at, count, failed: true }))
              }}
            >
              {inOrder.length > shown.length ? `Show earlier (${String(inOrder.length - shown.length + earlier)} more)` : loadingEarlier ? 'Loading earlier' : failedEarlier ? 'Could not load. Try again' : `Show earlier (${String(earlier)} more)`}
            </button>
          </div>
        ) : null}

        {shown.map((item) => {
          const key = foldOf.get(item.id)
          const held = key === undefined ? undefined : folds.get(key)
          if (key === undefined || held === undefined) return <Turn readOnly={readOnly} manager={manager} key={item.id} item={item} active={current.has(item.id)} going={going.has(item.id)} when={when(item)} onAnswer={onAnswer} onAgain={readOnly || manager || heldSend || checkingIp || retrying || queuedAgain.has(item.id) ? undefined : onAgain} onFile={onFile} onPicture={picture} onCopyAnswer={copyAnswer} onRate={onRate} onStopShell={onStopShell} onTypeShell={onTypeShell} onBackground={onBackground} />
          const state = foldStates?.get(key)
          const loading = item.kind === 'steps' && state === 'loading'
          const expanded = item.kind === 'steps' ? loading : isOpen(key)
          const first = held.first === item.id
          if (!first && !expanded) return null
          const open = (): void => {
            setOpened({ at, states: new Map(foldStates).set(key, item.kind === 'steps' ? 'loading' : 'open') })
            if (item.kind === 'steps') {
              const loaded = (result: 'open' | 'failed'): void => {
                setOpened((previous) => previous.at === at && previous.states.get(key) === 'loading'
                  ? { at, states: new Map(previous.states).set(key, result) }
                  : previous)
              }
              void Promise.resolve(onSteps?.(item)).then(() => loaded('open'), () => loaded('failed'))
            }
          }
          const close = (): void => {
            const states = new Map(foldStates)
            states.delete(key)
            setOpened({ at, states })
          }
          const failed = item.kind === 'steps' && state === 'failed'
          const latest = !expanded && key === workingFold ? held.latest : undefined
          const said = failed ? 'Could not load. Try again' : `${counted(held.ids.length)}${latest === undefined ? '' : `, ${latest}`}`
          return (
            <Fragment key={first ? key : item.id}>
              {first ? <Fold said={said} expanded={expanded} loading={loading} failed={failed} onPress={expanded ? close : open} images={expanded ? [] : held.images} onPicture={picture} /> : null}
              {expanded && item.kind !== 'steps' ? <Turn
                readOnly={readOnly}
                manager={manager}
                item={item}
                active={current.has(item.id)}
                going={going.has(item.id)}
                when={when(item)}
                onAnswer={onAnswer}
                onAgain={readOnly || manager || heldSend || checkingIp || retrying || queuedAgain.has(item.id) ? undefined : onAgain}
                onFile={onFile}
                onPicture={picture}
                onCopyAnswer={copyAnswer} onRate={onRate}
                onStopShell={onStopShell}
                onTypeShell={onTypeShell}
                onBackground={onBackground}
              /> : null}
            </Fragment>
          )
        })}

        {!readOnly && !manager && onRetry !== undefined && retryable ? (
          <div className="turn retry-actions">
            <button type="button" className="quiet retry" disabled={retrying} onClick={onRetry}>Try again</button>
            {vpnStartAll === undefined ? null : <button type="button" className="quiet retry" disabled={retrying} onClick={vpnStartAll.go}>Start all {vpnStartAll.count} paused</button>}
          </div>
        ) : null}

        {checkingIp ? (
          <div className="turn"><div className="did" role="status">Checking public IP...</div></div>
        ) : null}

        {!readOnly && !manager && onContinue !== undefined && stopped ? (
          <div className="turn">
            <button type="button" className="quiet" onClick={onContinue}>
              Continue
            </button>
          </div>
        ) : null}

        {working && items.at(-1)?.kind !== 'card' && !waiting.some((item) => item.kind === 'card') ? (
          <div className="turn">
            <div className="did" role="status" style={{ cursor: 'default' }}>
              <span className="glyph spinning">
                <Icon name="spinner" size={12} />
              </span>
              <span className="what">Still working</span>
            </div>
            <SkillsUsed lines={skills ?? []} files={undefined} onFile={onFile} />
          </div>
        ) : null}

        {/* Its turn is over, and what it started goes on. */}
        {readOnly || working || runs.length === 0 ? null : (
          <div className="turn">
            <button type="button" className="did" title="What runs in the background (/tasks)" onClick={() => onTasks(true)}>
              <span className="glyph spinning">
                <Icon name="spinner" size={12} />
              </span>
              <span className="what">
                {runs.length === 1 ? `Running in the background: ${runs[0]?.what ?? ''}` : `${String(runs.length)} running in the background`}
              </span>
            </button>
          </div>
        )}

        {waiting.map((item) => (
          <Turn
            readOnly={readOnly}
            manager={manager}
            key={item.id}
            item={item}
            active={false}
            going={false}
            when={undefined}
            onAnswer={onAnswer}
            onAgain={readOnly || manager || heldSend || checkingIp || retrying || queuedAgain.has(item.id) ? undefined : onAgain}
            onFile={onFile}
            onPicture={picture}
            onCopyAnswer={copyAnswer} onRate={onRate}
            onStopShell={onStopShell}
            onTypeShell={onTypeShell}
            onBackground={onBackground}
          />
        ))}
        {footer}
      </div>

      {preview === undefined ? null : <Preview src={preview} onClose={() => setPreview(undefined)} />}
    </div>
    {manager && newMessages ? <button type="button" className="quiet manager-new-messages" onClick={() => { stuck.current = true; seenItems.current = latestItems.current; setNewMessages(false); if (box.current !== null) box.current.scrollTop = box.current.scrollHeight }}>New messages <Icon name="down" size={12} /></button> : null}
    </>
  )
})
