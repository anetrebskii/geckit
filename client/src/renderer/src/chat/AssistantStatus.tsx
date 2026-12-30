import { TimeToday } from './TimeToday'
import { ManagerStatus } from './ManagerInspection'
import { readAccount } from './accounts'
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { assistantsIn, planLine } from '../../../shared/api'
import type { ClaudeAccount, ProviderUsage, SessionProvider } from '../../../shared/api'
import { accountUsage, providerQuotas, quotaPart } from '../../../shared/provider-usage'
import { llmProviderInfo } from '../../../shared/providers'
import { Icon } from '../ui/Icon'
import { Sheet } from '../ui/Sheet'
import { SignInSheet } from './SignInSheet'
import { accountsOf, usageOf } from './plans'
import { quotaValue } from './ProviderUsage'
import { Meter, until } from './UsageMeter'
import type { Chat } from './useChat'
import './phone-home.css'

export type AssistantStatusChat = Pick<Chat, 'provider' | 'settings' | 'hosts' | 'plans' | 'plan' | 'plansAt'> & Partial<Pick<Chat, 'goTo' | 'change'>>
const measuredTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })

type Snapshot = Required<Pick<ClaudeAccount, 'provider'>> & { readonly account: ClaudeAccount | undefined; readonly state: 'checking' | 'ready' | 'unavailable' }
type Group = Pick<Snapshot, 'account' | 'state'> & { readonly measuredAt: ProviderUsage['measuredAt']; readonly name: string; readonly usage: ProviderUsage | undefined; readonly stale: boolean; readonly remote: boolean }

function useAccounts(providers: readonly SessionProvider[], phone: boolean): readonly Snapshot[] {
  const [held, setHeld] = useState<{ readonly providers: readonly SessionProvider[]; readonly snapshots: readonly Snapshot[] }>({ providers, snapshots: [] })
  useEffect(() => {
    const enabled = providers
    let current = true
    const pending = new Set<SessionProvider>()
    const revisions = new Map<SessionProvider, number>()
    const retries = new Map<SessionProvider, number>()
    const put = (snapshot: Snapshot): void => {
      if (current) setHeld((was) => ({ providers, snapshots: [...(was.providers === providers ? was.snapshots : []).filter((one) => enabled.includes(one.provider) && one.provider !== snapshot.provider), snapshot] }))
    }
    const ask = (targets = enabled): void => {
      for (const provider of targets) {
        if (pending.has(provider)) continue
        pending.add(provider)
        const revision = revisions.get(provider) ?? 0
        void readAccount(provider).then((account) => { if ((revisions.get(provider) ?? 0) !== revision) return; const matches = account === undefined || (account.provider ?? 'claude') === provider; put({ provider, account: matches ? account : undefined, state: account === undefined || !matches ? 'unavailable' : 'ready' }); if (current && phone && account === undefined) { clearTimeout(retries.get(provider)); retries.set(provider, window.setTimeout(() => ask([provider]), 5000)) } }, () => { if ((revisions.get(provider) ?? 0) === revision) put({ provider, account: undefined, state: 'unavailable' }) }).finally(() => pending.delete(provider))
      }
    }
    ask()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') ask() }, 5 * 60_000)
    const focus = (): void => ask()
    window.addEventListener('focus', focus)
    const off = window.geckit.chat.onAccount((account) => {
      const provider = account.provider ?? 'claude'
      if (enabled.includes(provider)) { clearTimeout(retries.get(provider)); retries.delete(provider); revisions.set(provider, (revisions.get(provider) ?? 0) + 1); put({ provider, account, state: 'ready' }) }
    })
    return () => { current = false; clearInterval(timer); window.removeEventListener('focus', focus); retries.forEach((timer) => clearTimeout(timer)); off() }
  }, [providers, phone])
  return held.providers === providers ? held.snapshots : []
}

function stateLine(group: Group): string | undefined {
  if (group.state === 'checking') return 'Checking...'
  if (group.state === 'unavailable') return 'Unavailable'
  if (group.account?.here === false) return 'Not installed'
  if (group.account?.signedIn === false) return 'Sign in required'
  if (group.stale) return 'Last measured'
  return group.usage?.quotas?.length ? undefined : group.usage?.unavailableReason ?? 'Limits unavailable'
}

function groupsOf(provider: SessionProvider, snapshot: Snapshot | undefined, chat: AssistantStatusChat): Group[] {
  const base = { account: snapshot?.account, state: snapshot?.state ?? 'checking', stale: false } as const
  if (provider !== 'claude') return [{ ...base, name: '', remote: false, usage: accountUsage(base.account), measuredAt: base.account?.usage?.measuredAt }]
  const hostName = (place: string): string => place === '' ? 'Local' : chat.hosts.find((host) => host.id === place)?.name ?? place
  return accountsOf(['', ...chat.plans.map((one) => one.place)], chat.plans, hostName).map((item) => {
    const local = item.places.includes('')
    const place = item.places[0] ?? ''
    const host = chat.hosts.find((one) => one.id === place)
    const account = local ? base.account : host === undefined ? undefined : { here: host.state !== 'missing', signedIn: host.state === 'signin' ? false : undefined, ...(host.plan === undefined ? {} : { plan: host.plan }), ...(host.version === undefined ? {} : { program: { version: host.version } }) }
    const plan = usageOf(item, chat.plan)
    const quotas = providerQuotas(plan === undefined ? {} : { plan })
    const localUsage = chat.plan === undefined ? accountUsage(account) ?? (quotas === undefined ? undefined : { quotas }) : { quotas: providerQuotas({ plan: chat.plan }) ?? [] }
    return { account, remote: !local, state: local ? base.state : host === undefined ? 'unavailable' : host.state === 'connecting' && plan === undefined ? 'checking' : 'ready', name: item.places.map(hostName).join(' · '), usage: local ? localUsage : quotas === undefined ? undefined : { quotas }, stale: !local && host?.state !== 'up', measuredAt: chat.plansAt[place] }
  })
}

function Summary({ group, now }: { readonly group: Group; readonly now: number }): React.JSX.Element {
  const state = stateLine(group)
  const quotas = group.usage?.quotas?.slice(0, 2) ?? []
  return <>{state === undefined ? null : <span className="assistant-state">{state}</span>}{state !== undefined && state !== 'Last measured' ? null : quotas.map((quota) => {
    const part = quotaPart(quota)
    return <span className="assistant-quota" key={quota.id} title={`${quota.name}: ${quotaValue(quota)}${quota.resetsAt === undefined ? '' : `, resets in ${until(quota.resetsAt, now)}`}`}><span>{quota.name}</span>{part === undefined ? null : <Meter part={part} />}<span>{part === undefined ? quotaValue(quota) : `${String(Math.round(part * 100))}%`}</span></span>
  })}</>
}

// The desktop bar holds every enabled assistant, so each is its icon inside rings, as Apple's battery widget and activity rings: outer the first window (usually 5h), inner the second (usually week). The last window, the week people count by, is also an exact number, or the balance left where only credits are reported; the rest is in the title and details.
function chipOf({ group, now }: { readonly group: Group; readonly now: number }): { readonly parts: readonly (number | undefined)[]; readonly count: { readonly text: string; readonly tone: string } | undefined; readonly title: string; readonly quiet: boolean; readonly alert: boolean } {
  const state = stateLine(group)
  const quotas = group.usage?.quotas ?? []
  const lines = quotas.map((quota) => `${quota.name}: ${quotaValue(quota)}${quota.resetsAt === undefined ? '' : `, resets in ${until(quota.resetsAt, now)}`}`)
  const title = [state, ...(state === undefined || state === 'Last measured' ? lines : [])].filter((line) => line !== undefined).join('\n')
  if (state !== undefined && state !== 'Last measured') return { title, parts: [], count: undefined, quiet: true, alert: state !== 'Limits unavailable' && state !== 'Checking...' }
  const parts = quotas.slice(0, 2).map(quotaPart)
  const last = quotas.slice(0, 2).at(-1)
  const lastPart = last === undefined ? undefined : quotaPart(last)
  const count = lastPart !== undefined ? { text: `${String(Math.round(lastPart * 100))}%`, tone: ringTone(lastPart) } : last?.remaining === undefined ? undefined : { text: `${last.remaining.toLocaleString()} left`, tone: last.remaining <= 0 ? 'high' : 'low' }
  return { title, parts, count, quiet: state !== undefined || parts.length === 0, alert: false }
}

const ringTone = (part: number): string => part >= 0.9 ? 'high' : part >= 0.7 ? 'mid' : 'low'

function Rings({ parts, children }: { readonly parts: readonly (number | undefined)[]; readonly children: React.ReactNode }): React.JSX.Element {
  return <span className="assistant-rings">
    <svg className="assistant-ring-art" viewBox="0 0 24 24" aria-hidden="true">{parts.map((part, index) => {
      const radius = index === 0 ? 10.75 : 8
      const length = 2 * Math.PI * radius
      return <g key={index}><circle className="assistant-ring-track" cx="12" cy="12" r={radius} />{part === undefined ? null : <circle className={`assistant-ring ${ringTone(part)}`} cx="12" cy="12" r={radius} strokeDasharray={`${String(Math.min(1, part) * length)} ${String(length)}`} />}</g>
    })}</svg>
    {children}
  </span>
}

function Details({ chat, snapshots, providers, phone, now, onClose }: { readonly chat: AssistantStatusChat; readonly snapshots: readonly Snapshot[]; readonly providers: readonly SessionProvider[]; readonly phone: boolean; readonly now: number; readonly onClose: () => void }): React.JSX.Element {
  const title = useId()
  const body = useRef<HTMLDivElement>(null)
  const [signingIn, setSigningIn] = useState<SessionProvider>()
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    const dialog = body.current?.closest('[role="dialog"]')
    dialog?.setAttribute('aria-modal', 'true')
    dialog?.setAttribute('aria-labelledby', title)
    body.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const key = (event: KeyboardEvent): void => {
      // The sign-in sheet over this closes first.
      if (event.key === 'Escape' && document.querySelector('.sign-in-dialog') !== null) return
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); onClose(); return }
      if (event.key !== 'Tab') return
      const controls = body.current?.querySelectorAll<HTMLElement>('button, a[href], [tabindex="0"]')
      const first = controls?.[0]
      const last = controls?.[controls.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('keydown', key, true); opener?.focus() }
  }, [onClose, title])
  const content = <div className="assistant-details" ref={body}>
    <header className="assistant-details-header"><h2 id={title}>Assistants</h2><button type="button" className="assistant-close" aria-label="Close assistants" onClick={onClose}><Icon name="close" size={16} /></button></header>
    <div className="assistant-details-list" tabIndex={0} aria-label="Assistant account details">
      {providers.map((provider) => {
        const info = llmProviderInfo(provider, undefined, chat.settings.providerPlugins)
        const groups = groupsOf(provider, snapshots.find((one) => one.provider === provider), chat)
        return <section className="assistant-section" key={provider}>
          <h3><Icon name={info.icon} size={18} />{info.name}</h3>
          {groups.map((group) => {
            const state = stateLine(group)
            const ready = group.state === 'ready' && group.account?.here !== false && group.account?.signedIn !== false
            const plan = group.account === undefined ? undefined : ready ? group.account.key === true ? 'API key' : group.remote && group.account.plan === undefined ? 'Plan unavailable' : info.planName === '' ? 'On this computer' : [info.planName, group.account.plan, 'plan'].filter((part) => part !== undefined).join(' ') : planLine(group.account, provider)
            const program = group.account?.program
            const metadata = [program === undefined ? undefined : `CLI ${program.version}`, program?.from, group.measuredAt === undefined ? undefined : `Measured ${measuredTime.format(group.measuredAt)}`].filter((part) => part !== undefined).join(' · ')
            return <div className="assistant-account" key={group.name}>
              {group.name === '' || (groups.length === 1 && !group.remote) ? null : <h4>{group.name}</h4>}
              {plan === undefined ? null : <p className="assistant-plan">{plan}</p>}
              {state === undefined ? null : <p className="assistant-state" role="status">{state}</p>}
              {group.remote || (group.account?.signedIn !== false && !endsSoon(group.account, now)) ? null : <p className="assistant-sign-in">
                {group.account?.signedIn === false || group.account?.expiresAt === undefined ? null : <span>Sign-in ends in {until(group.account.expiresAt, now)}</span>}
                <button type="button" className="primary" onClick={() => setSigningIn(provider)}>Sign in</button>
              </p>}
              {!ready || !group.usage?.quotas?.length ? null : <ul className="assistant-quota-list">{group.usage.quotas.map((quota) => {
                const part = quotaPart(quota)
                return <li key={quota.id} className="assistant-quota-row">
                  <span className="assistant-quota-label"><span>{quota.name}</span>{quota.resetsAt === undefined ? null : <span className="assistant-quota-reset">Resets in {until(quota.resetsAt, now)}</span>}</span>
                  {part === undefined ? null : <Meter part={part} />}
                  <strong>{quotaValue(quota)}</strong>
                </li>
              })}</ul>}
              {metadata === '' ? null : <p className="assistant-metadata" title={program?.path}>{metadata}</p>}
            </div>
          })}
        </section>
      })}
    </div>
  </div>
  const sheet = signingIn === undefined ? null : <SignInSheet provider={signingIn} settings={chat.settings} phone={phone} onClose={() => setSigningIn(undefined)} />
  if (phone) return <><Sheet className="assistant-details-sheet" cancel={false} onClose={onClose}>{content}</Sheet>{sheet}</>
  // Beside the panel, not in it: React passes a press in the sheet's scrim up its own tree, which would close the panel too.
  return <>{createPortal(<div className="dialog-scrim" onMouseDown={onClose}><div className="dialog assistant-details-dialog" role="dialog" aria-modal="true" aria-labelledby={title} onMouseDown={(event) => event.stopPropagation()}>{content}</div></div>, document.body)}{sheet}</>
}

/** A sign-in that ends within a day is offered again before it does. */
const endsSoon = (account: ClaudeAccount | undefined, now: number): boolean => account?.expiresAt !== undefined && account.expiresAt - now < 24 * 60 * 60_000

function AssistantStatusView({ chat, phone = false, onManagerSettings }: { readonly chat: AssistantStatusChat; readonly phone?: boolean; readonly onManagerSettings?: (() => void) | undefined }): React.JSX.Element {
  // Every settings broadcast arrives as a fresh array; keyed by content so an unrelated setting does not reset the accounts to Checking.
  const providersKey = chat.settings.chatProviders.join(',')
  const providers = useMemo(() => assistantsIn({ chatProviders: providersKey === '' ? [] : providersKey.split(',') as SessionProvider[] }), [providersKey])
  const snapshots = useAccounts(providers, phone)
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(Date.now)
  const close = useCallback(() => setOpen(false), [])
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer) }, [])
  const current = providers.includes(chat.provider) ? chat.provider : providers[0] ?? 'claude'
  const currentInfo = llmProviderInfo(current, undefined, chat.settings.providerPlugins)
  const icons = providers.map((provider) => llmProviderInfo(provider, undefined, chat.settings.providerPlugins).icon)
  return <>
    {phone ? <button type="button" className="assistant-phone-row" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}><span>Assistants <span className="assistant-count">{providers.length}</span></span><span className="assistant-phone-summary"><span className="assistant-phone-name">{currentInfo.shortName}</span><span>·</span><Summary group={groupsOf(current, snapshots.find((one) => one.provider === current), chat)[0]!} now={now} /></span><Icon name="chevron" size={14} /></button> : <div className="status-bar assistant-status"><div className="assistant-summaries" aria-label="Enabled assistant status">{providers.flatMap((provider) => {
      const info = llmProviderInfo(provider, undefined, chat.settings.providerPlugins)
      const groups = groupsOf(provider, snapshots.find((one) => one.provider === provider), chat)
      return groups.map((group) => {
        const chip = chipOf({ group, now })
        const label = `${info.name}${group.name === '' ? '' : ` · ${group.name}`}${chip.title === '' ? '' : `\n${chip.title}`}`
        // Icons are the identity here; a word is added only where two chips would look the same.
        const tag = groups.length > 1 ? group.name : icons.filter((icon) => icon === info.icon).length > 1 ? info.shortName : ''
        return <button type="button" className={`assistant-chip${chip.quiet && !chip.alert ? ' assistant-faded' : ''}`} key={`${provider}:${group.name}`} title={label} aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}><span className={`assistant-icon${chip.alert ? ' alert' : ''}`}><Rings parts={chip.parts}><Icon name={info.icon} size={chip.parts.length > 1 ? 9 : 12} /></Rings></span>{tag === '' ? null : <span className="assistant-name">{tag}</span>}{chip.count === undefined ? null : <span className={`assistant-quota ${chip.count.tone}`}>{chip.count.text}</span>}</button>
      })
    })}</div>{onManagerSettings === undefined ? null : <ManagerStatus settings={chat.settings} onSettings={onManagerSettings} onOpen={chat.goTo} />}<TimeToday onOpen={chat.change === undefined ? undefined : () => chat.change?.({ chatPlace: 'activity' })} /><button type="button" className="assistant-open" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>Assistants<span className="assistant-count">{providers.length}</span><Icon name="chevron" size={10} /></button></div>}
    {open ? <Details chat={chat} providers={providers} snapshots={snapshots} phone={phone} now={now} onClose={close} /> : null}
  </>
}

export const AssistantStatus = memo(AssistantStatusView, (previous, next) => previous.phone === next.phone && previous.onManagerSettings === next.onManagerSettings && previous.chat.provider === next.chat.provider && previous.chat.settings.chatProviders.join(',') === next.chat.settings.chatProviders.join(',') && previous.chat.settings.providerPlugins === next.chat.settings.providerPlugins && previous.chat.settings.managerAvatar === next.chat.settings.managerAvatar && previous.chat.hosts === next.chat.hosts && previous.chat.plans === next.chat.plans && previous.chat.plan === next.chat.plan && previous.chat.plansAt === next.chat.plansAt)
