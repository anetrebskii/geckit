import { useMover } from '../own-account'
import { PersonFace } from '../ui/Account'
import { AssigneePicker } from './Assignee'
import { useEffect, useState } from 'react'
import { LINK_KINDS, parentOf } from '../../../shared/task-links'

import { homeOf, SESSION_MODES, SESSION_STATUSES } from '../../../shared/api'
import type { SessionStatus } from '../../../shared/api'
import { EmployeeAssignment } from '../employees/Employees'
import { Icon } from '../ui/Icon'
import { isCodexProvider } from '../../../shared/providers'
import { accountUsage, money, providerQuotas } from '../../../shared/provider-usage'
import type { ClaudeAccount, CodexLimitWindow, CodexRateLimit, PlanUsage, PlanWindow } from '../../../shared/api'
import { shortUrl } from '../../../shared/links'
import { hostOf } from '../../../shared/hosts'
import type { Link } from '../../../shared/links'
import { Menu } from '../ui/Menu'
import { Cell, Drawer } from './PhoneKit'
import { TagChips } from './Tags'
import { TagPicker, tagState } from './TagPicker'
import { projectLabel } from './project'
import { quotaValue } from './ProviderUsage'
import { childSaid } from './Request'
import { TaskLinks } from './TaskRefs'
import { startedFrom } from './started'
import { ago } from './time'
import { Meter, tokens, until, useGit } from './Status'
import type { Chat } from './useChat'

/** When a window starts again: the time today, the weekday and time within a week, the date beyond. */
const resetClock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const resetWeekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const resetDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

export function resetsAt(at: number, now: number): string {
  const when = new Date(at)
  const time = resetClock.format(when)
  if (when.toDateString() === new Date(now).toDateString()) return `at ${time}`
  if (at - now < 6 * 86_400_000) return `${resetWeekday.format(when)} ${time}`
  return `${resetDate.format(when)} ${time}`
}

/** How much of the plan's window is spent and when it starts again, as a row of a grouped list. */
export function Limit({ name, window, now }: { readonly name: string; readonly window: PlanWindow; readonly now: number }): React.JSX.Element {
  return (
    <Cell
      label={name}
      says={`Resets ${resetsAt(window.resetsAt, now)}, in ${until(window.resetsAt, now)}`}
      value={
        <span className="phone-meter">
          <Meter part={window.part} />
          {Math.round(window.part * 100)}%
        </span>
      }
    />
  )
}

/** The plan's windows, shared by every conversation on the Mac. */
export function Limits({ chat, usage }: { readonly chat: Chat; readonly usage?: PlanUsage | undefined }): React.JSX.Element | null {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(tick)
  }, [])
  // An account's own windows where one is given, this computer's otherwise.
  const plan = usage ?? chat.plan
  if (plan?.fiveHour === undefined && plan?.sevenDay === undefined) return null
  return (
    <div className="phone-group">
      {plan.fiveHour === undefined ? null : <Limit name="5-hour window" window={plan.fiveHour} now={now} />}
      {plan.sevenDay === undefined ? null : <Limit name="Week" window={plan.sevenDay} now={now} />}
    </div>
  )
}

export function codexWindowName(window: CodexLimitWindow, limit: CodexRateLimit, count: number): string {
  const minutes = window.windowDurationMins
  const duration = minutes === null ? 'Limit' : minutes === 10080 ? 'Week' : minutes % 1440 === 0 ? `${String(minutes / 1440)}-day window` : minutes % 60 === 0 ? `${String(minutes / 60)}-hour window` : `${String(minutes)}-minute window`
  return count === 1 || limit.limitId === 'codex' ? duration : `${limit.limitName ?? limit.limitId ?? 'Codex'} ${duration}`
}

export function CodexLimits({ limits }: { readonly limits: ClaudeAccount['limits'] }): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(tick)
  }, [])
  return (
    <div className="phone-group">
      {limits === undefined ? <Cell label="Limits" value="Unavailable" /> : limits.flatMap((limit, index) => [limit.primary, limit.secondary].flatMap((window, at) => window === null ? [] : [
        <Cell key={`${limit.limitId ?? String(index)}:${String(at)}`} label={codexWindowName(window, limit, limits.length)} says={window.resetsAt === null ? undefined : `Resets ${resetsAt(window.resetsAt * 1000, now)}, in ${until(window.resetsAt * 1000, now)}`} value={<span className="phone-meter"><Meter part={window.usedPercent / 100} />{Math.round(window.usedPercent)}%</span>} />,
      ]))}
    </div>
  )
}

/** What a link row says first: what the link was called, or the site a bare address is on. */
const linkLabel = (link: Link): string => link.text ?? shortUrl(link.url).split('/')[0] ?? link.url

/** Under it: the whole address of a named link, the rest of a bare one's. */
const linkSays = (link: Link): string | undefined => {
  if (link.text !== undefined) return shortUrl(link.url)
  const rest = shortUrl(link.url).split('/').slice(1).join('/')
  return rest === '' ? undefined : rest
}

/** A conversation's context, as the phone's bar says it under the title. */
export const contextLine = (chat: Chat): string | undefined => {
  const spend = chat.session?.spend
  if (spend?.used === undefined || spend.window === undefined) return undefined
  return `${String(Math.round((spend.used / spend.window) * 100))}% context`
}

/**
 * What the Mac's window shows under a conversation and along its bottom, as a
 * drawer: its context, cost, checkout, the plan's windows, and
 * Compact and Clear, each asked about first.
 */
const STATUS_CHOICES: readonly { readonly status: SessionStatus | ''; readonly label: string }[] = [{ status: 'todo', label: 'To do' }, { status: '', label: 'In progress' }, ...SESSION_STATUSES.filter((one) => one.status !== 'todo')]

export function StatusName({ status, label }: { readonly status: SessionStatus | ''; readonly label: string }): React.JSX.Element {
  return <span className={`status-choice ${status === '' ? 'progress' : status}`}><Icon name={status === '' ? 'progress' : status} size={16} /><span>{label}</span></span>
}

export function PhoneInfo({
  chat,
  links,
  pulled,
  onClear,
  onClose,
}: {
  readonly chat: Chat
  readonly links: readonly Link[]
  readonly pulled?: number
  readonly onClear: () => void
  readonly onClose: () => void
}): React.JSX.Element | null {
  const [asking, setAsking] = useState<'compact' | 'clear'>()
  const [tagging, setTagging] = useState(false)
  const [choosingStatus, setChoosingStatus] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer) }, [])
  const session = chat.session
  const mover = useMover(session ?? {})
  const git = useGit(session?.root ?? chat.root, session?.state)
  if (session === undefined) return null
  const spend = session.spend
  const up = parentOf(session)
  const parent = up === undefined ? undefined : chat.sessions.find((one) => one.id === up)
  const started = startedFrom(chat.sessions, session.id)
  // A task with a number has its Related section, as in the desktop's details panel; the rows below are for a conversation without one.
  const related = session.number !== undefined && session.manager !== true && session.question !== true
  const upstream = git?.upstream
  const place = hostOf(session.root)
  const remoteClaude = chat.provider === 'claude' && place !== undefined
  const host = remoteClaude ? chat.hosts.find((one) => one.id === place) : undefined
  const account = (chat.account?.provider ?? 'claude') === chat.provider ? chat.account : undefined
  const plan = chat.provider === 'claude' ? remoteClaude ? chat.plans.find((one) => one.place === place)?.usage : chat.plan : undefined
  const planQuotas = providerQuotas(plan === undefined ? {} : { plan })
  const quotas = remoteClaude || planQuotas?.length ? planQuotas : accountUsage(account)?.quotas ?? planQuotas
  const summary = quotas?.slice(0, 2).map((quota) => `${quota.name} ${quotaValue(quota)}`).join(' · ')
  const limits = remoteClaude
    ? host?.state === 'missing' ? 'Not installed' : host?.state === 'signin' ? 'Sign in required' : summary ? host?.state === 'up' ? summary : `Last measured: ${summary}` : host?.state === 'connecting' && quotas === undefined ? 'Checking...' : 'Unavailable'
    : account?.here === false ? 'Not installed' : account?.signedIn === false ? 'Sign in required' : summary || (account === undefined && quotas === undefined ? 'Checking...' : 'Unavailable')

  return (
    <Drawer title="Conversation" {...(pulled === undefined ? {} : { pulled })} onClose={onClose}>
      {tagging ? (
        <TagPicker
          anchor={new DOMRect()}
          catalog={chat.settings.taskTags}
          has={(id) => tagState([session.tags], id)}
          apply={(change) => window.geckit.chat.tag([session.id], change)}
          usedBy={(id) => chat.everyone.filter((one) => one.tags?.includes(id) === true).length}
          onClose={() => setTagging(false)}
        />
      ) : null}
      {choosingStatus ? (
        <Menu
          anchor={new DOMRect()}
          title="Status"
          chosen={session.status ?? ''}
          choices={STATUS_CHOICES.map((one) => ({ value: one.status, label: <StatusName status={one.status} label={one.label} /> }))}
          note="A new message moves it back to In progress."
          onPick={(value) => chat.mark(session.id, value === '' ? undefined : (value as SessionStatus))}
          onClose={() => setChoosingStatus(false)}
        />
      ) : null}
      <div className="phone-head">Properties</div>
      <div className="phone-group">
        <Cell label="Status" value={<StatusName status={session.status ?? ''} label={STATUS_CHOICES.find((one) => one.status === (session.status ?? ''))?.label ?? 'In progress'} />} onPress={() => setChoosingStatus(true)} />
        {session.manager === true || session.question === true ? null : <><Cell label="Assignee" value={<AssigneePicker key={session.id} session={session} people={chat.settings.people} className="employee-chip" />} /><Cell label="Employee" value={<EmployeeAssignment key={session.id} chat={chat} />} /></>}
        <Cell label="Folder" value={projectLabel(homeOf(session))} />
        {session.by === undefined ? null : <Cell label="Created by" {...(session.by.email === '' ? {} : { says: session.by.email })} value={<span className="person-choice"><PersonFace person={session.by} /><span>{session.by.name}</span></span>} />}
        {mover === undefined ? null : <Cell label="Last moved by" value={<span className="person-choice"><PersonFace person={mover} /><span>{mover.name}</span></span>} />}
        {session.manager === true ? null : <Cell label="Tags" value={chat.tagsOf(session).length === 0 ? 'Add tag' : <span className="phone-info-tags"><TagChips tags={chat.tagsOf(session)} limit={1} /></span>} onPress={() => setTagging(true)} />}
      </div>
      <div className="phone-head">AI Assistant</div>
      <div className="phone-group">
        {spend?.used !== undefined ? (
          <Cell
            label="Context"
            value={spend.window === undefined ? `${tokens(spend.used)} tokens` : `${tokens(spend.used)} / ${tokens(spend.window)}`}
          />
        ) : spend?.window === undefined ? null : <Cell label="Context limit" value={`${tokens(spend.window)} tokens`} />}
        <Cell label="Limits" value={<span className="phone-plan-limits" title={limits}>{limits}</span>} />
        {spend?.cost === undefined ? null : <Cell label={spend.costKind === 'billed' ? 'Billed cost' : 'API equivalent'} says={spend.costKind === 'billed' ? 'Reported by the provider' : 'At API prices; not a subscription charge'} value={money(spend.cost, spend.currency)} />}
        <Cell label="Mode" value={SESSION_MODES.find((one) => one.mode === session.mode)?.label ?? '-'} />
        {session.managerThread === undefined ? null : <Cell label="Reports to" value={session.managerThread.said} />}
        {Object.entries(session.labels ?? {}).map(([key, value]) => <Cell key={`label:${key}`} label={key} value={value} />)}
        {related || parent === undefined ? null : (
          <Cell
            label={LINK_KINDS.from.out}
            value={parent.title}
            onPress={() => {
              onClose()
              chat.goTo(parent.id)
            }}
          />
        )}
      </div>

      {related ? (
        <TaskLinks
          session={session}
          sessions={chat.everyone}
          colors={chat.settings.projectColors}
          onGo={(id) => {
            onClose()
            chat.goTo(id)
          }}
        />
      ) : started.length === 0 ? null : (
        <>
          <div className="phone-head">
            Children
          </div>
          <div className="phone-group">
            {started.map(({ session: child, depth }) => {
              const said = childSaid(child)
              return (
                <div key={child.id} className="phone-started" style={{ '--depth': Math.min(depth, 2) } as React.CSSProperties}>
                  <Cell
                    label={child.title}
                    says={projectLabel(homeOf(child))}
                    value={
                      <span className={`state-said ${said.tone}`}>
                        <span className="state-dot" />
                        {said.words}
                      </span>
                    }
                    onPress={() => {
                      onClose()
                      chat.goTo(child.id)
                    }}
                  />
                </div>
              )
            })}
          </div>
        </>
      )}

      {links.length === 0 ? null : (
        <>
          <div className="phone-head">Links</div>
          <div className="phone-group">
            {links.map((link) => (
              <Cell
                key={link.url}
                icon="link"
                label={<span className="phone-cell-clip">{linkLabel(link)}</span>}
                says={linkSays(link)}
                onPress={() => window.geckit.chat.openLink(link.url)}
              />
            ))}
          </div>
          <div className="phone-note">Written in this conversation, the newest first.</div>
        </>
      )}

      {git === undefined ? null : (
        <>
          <div className="phone-head">Git</div>
          <div className="phone-group">
            <Cell label="Branch" value={git.branch} />
            <Cell label="Changed" says={git.changed === 0 ? undefined : 'Not committed'} value={git.changed === 0 ? 'Nothing' : `${String(git.changed)} ${git.changed === 1 ? 'file' : 'files'}`} />
            {upstream === undefined ? (
              <Cell label="Upstream" says="The branch has no upstream yet" value="Not published" />
            ) : (
              <>
                <Cell label="To pull" says={git.incoming[0]} value={String(git.behind)} />
                <Cell label="To push" says={git.outgoing[0]} value={String(git.ahead)} />
              </>
            )}
          </div>
          {upstream === undefined ? null : (
            <div className="phone-note">
              Against {upstream}
              {git.fetched === undefined ? ', as last fetched.' : `, checked ${ago(git.fetched, now) === 'now' ? 'just now' : `${ago(git.fetched, now)} ago`}.`}
            </div>
          )}
        </>
      )}

      <div className="phone-group phone-form-group">
        {isCodexProvider(chat.provider) ? null : chat.working ? (
          <Cell label="Compact" says="Once Claude has finished" />
        ) : (
          <Cell label="Compact" says="Summarise it so far to free up its context" accent onPress={() => setAsking('compact')} />
        )}
        <Cell label="Clear" says="Start a new task in this folder" danger onPress={() => setAsking('clear')} />
      </div>

      {asking === 'compact' ? (
        <Menu
          anchor={new DOMRect()}
          title="Compact the conversation?"
          note="Claude writes a summary of it so far and goes on from the summary. Everything stays here to read, but what the summary leaves out Claude no longer has in mind."
          choices={[{ value: 'compact', label: 'Compact' }]}
          onPick={() => {
            chat.say('/compact')
            onClose()
          }}
          onClose={() => setAsking(undefined)}
        />
      ) : asking === 'clear' ? (
        <Menu
          anchor={new DOMRect()}
          title="Clear the conversation?"
          note={`A new task starts in ${projectLabel(homeOf(session))}, with nothing of this one in mind. This one stays on the board.`}
          choices={[{ value: 'clear', label: 'Clear', danger: true }]}
          onPick={() => {
            onClose()
            onClear()
          }}
          onClose={() => setAsking(undefined)}
        />
      ) : null}
    </Drawer>
  )
}
