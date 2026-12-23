import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import type { AccountView, Person } from '../../../shared/account'
import { useAccount, usePhoto } from '../own-account'
import { Icon } from './Icon'
import { Sheet } from './Sheet'

const OFFER = 'Sign in so people you work with can see who is who. Optional: GeckIt works the same without an account.'
const KEPT = 'GeckIt keeps your name, email, your devices, and when and with which version you last used it. Never your conversations or files.'
const SEEN = 'People connected to the same computer see your name, email and picture, and which task or page you have open.'
const GONE = 'Your name, email and devices are removed from our server. Conversations on your computers stay.'

function Google({ size }: { readonly size: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}

/** The person's picture, or their initial without one; grey once their sign-in has ended. */
function Face({ view, large = false }: { readonly view: AccountView; readonly large?: boolean }): React.JSX.Element {
  const shape = `account-face${large ? ' large' : ''}${view.state === 'signed' ? '' : ' off'}`
  return view.photo !== undefined ? <img className={shape} src={view.photo} alt="" /> : <span className={shape} aria-hidden="true">{(view.person?.name ?? '').slice(0, 1).toUpperCase()}</span>
}

/** Someone beside what they did: their picture or initial, or the device where nobody was signed in on it. */
export function PersonFace({ person }: { readonly person: Person }): React.JSX.Element {
  const photo = usePhoto(person)
  if (person.email === '') return <Icon name={/phone/i.test(person.name) ? 'phone' : 'display'} size={14} />
  return <Face view={{ state: 'signed', person, ...(photo === undefined ? {} : { photo }) }} />
}

/** Runs one of the account's calls, and says what went wrong with it. */
function useAsk(): { readonly busy: boolean; readonly wrong: string | undefined; readonly forget: () => void; readonly ask: (run: () => Promise<void>, then?: () => void) => void } {
  const [busy, setBusy] = useState(false)
  const [wrong, setWrong] = useState<string>()
  return {
    busy,
    wrong,
    forget: () => setWrong(undefined),
    ask: (run, then) => {
      setBusy(true)
      setWrong(undefined)
      void run().then(() => then?.(), (error: unknown) => setWrong((error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''))).finally(() => setBusy(false))
    },
  }
}

/** The person in the bottom corner of the sidebar: signing in, and everything about the account, in one card over the button. */
export function AccountButton({ folded }: { readonly folded: boolean }): React.JSX.Element {
  const view = useAccount()
  const [from, setFrom] = useState<HTMLButtonElement>()
  const name = view.person?.name ?? 'Sign in'
  const said = view.person === undefined ? name : `Account: ${name}`
  return (
    <>
      <button type="button" className="nav-item no-drag" aria-haspopup="dialog" aria-expanded={from !== undefined} {...(folded ? { 'aria-label': said, title: said } : {})} onClick={(event) => { const on = event.currentTarget; setFrom((was) => (was === undefined ? on : undefined)) }}>
        {view.person === undefined ? <Icon name="person" /> : <Face view={view} />}
        <span className="nav-name">{name}</span>
      </button>
      {from === undefined ? null : <AccountCard view={view} button={from} onClose={() => setFrom(undefined)} />}
    </>
  )
}

function AccountCard({ view, button, onClose }: { readonly view: AccountView; readonly button: HTMLButtonElement; readonly onClose: () => void }): React.JSX.Element {
  const [deleting, setDeleting] = useState(false)
  const { busy, wrong, forget, ask } = useAsk()
  const card = useRef<HTMLDivElement>(null)
  const account = window.geckit.account
  const at = button.getBoundingClientRect()

  // Each step puts the keyboard on its first control, as the one before is gone; once signed in on the card, so that Enter does not sign out.
  useEffect(() => { (card.current?.querySelector<HTMLElement>('[data-first]') ?? card.current)?.focus() }, [view.state, deleting])
  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (deleting) { forget(); setDeleting(false); return }
      onClose()
      button.focus()
    }
    const press = (event: PointerEvent): void => {
      const on = event.target as Node
      if (card.current?.contains(on) !== true && !button.contains(on)) onClose()
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('pointerdown', press, true)
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', press, true) }
  }, [button, deleting, forget, onClose])

  const signIn = (): void => ask(() => account.signIn())
  const problem = wrong === undefined ? null : <p className="account-wrong" role="alert">{wrong}</p>
  const who = <div className="account-who"><Face view={view} large /><div><strong>{view.person?.name}</strong><span>{view.person?.email}</span></div></div>
  const inside =
    view.state === 'waiting' ? (
      <div className="account-part">
        <h3>Finish in your browser</h3>
        <p>Google's sign-in page is open there.</p>
        {problem}
        <div className="account-actions">
          <button type="button" className="quiet" onClick={() => ask(() => account.cancel())}>Cancel</button>
          <button type="button" className="quiet" data-first onClick={signIn}>Open the page again</button>
        </div>
      </div>
    ) : view.state === 'late' ? (
      <div className="account-part">
        <h3>Not signed in</h3>
        <p>The sign-in link ran out.</p>
        {problem}
        <div className="account-actions"><button type="button" className="quiet" data-first disabled={busy} onClick={signIn}>Try again</button></div>
      </div>
    ) : view.state === 'out' ? (
      <div className="account-part">
        <h3>GeckIt account</h3>
        <p>{OFFER}</p>
        {problem}
        <button type="button" className="account-google" data-first disabled={busy} onClick={signIn}><Google size={16} />Sign in with Google</button>
      </div>
    ) : deleting ? (
      <div className="account-part">
        {who}
        <p>Delete your GeckIt account? {GONE}</p>
        {problem}
        <div className="account-actions">
          <button type="button" className="quiet" data-first onClick={() => { forget(); setDeleting(false) }}>Cancel</button>
          <button type="button" className="primary danger" disabled={busy} onClick={() => ask(() => account.remove(), () => setDeleting(false))}>Delete</button>
        </div>
      </div>
    ) : view.state === 'expired' ? (
      <>
        <div className="account-part">
          {who}
          <p>Sign in again so people you work with can see it is you.</p>
          {problem}
          <button type="button" className="account-google" data-first disabled={busy} onClick={signIn}><Google size={14} />Sign in again</button>
        </div>
        <div className="account-rows"><button type="button" onClick={() => ask(() => account.signOut())}>Sign out</button></div>
      </>
    ) : (
      <>
        <div className="account-part">{who}</div>
        <div className="account-part"><p className="account-hint">Sign in with this account on your phone too, and it stays quiet while you use this computer.</p><p className="account-hint">{SEEN}</p></div>
        <div className="account-rows">
          {problem}
          <button type="button" disabled={busy} onClick={() => ask(() => account.signOut())}>Sign out</button>
          <button type="button" className="danger" onClick={() => setDeleting(true)}>Delete account</button>
        </div>
      </>
    )
  return createPortal(<div ref={card} tabIndex={-1} className="floating account-card" role="dialog" aria-label="Account" style={{ left: at.left, bottom: window.innerHeight - at.top + 6 }}>{inside}</div>, document.body)
}

/** The same account at the foot of the phone's menu, and its sheet. */
export function PhoneAccount(): React.JSX.Element {
  const view = useAccount()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="place-menu-item" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        {view.person === undefined ? <Icon name="person" size={22} /> : <Face view={view} />}
        <span className="place-menu-name">{view.person?.name ?? 'Sign in'}</span>
      </button>
      {open ? <AccountSheet view={view} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

function AccountSheet({ view, onClose }: { readonly view: AccountView; readonly onClose: () => void }): React.JSX.Element {
  const [deleting, setDeleting] = useState(false)
  const { busy, wrong, forget, ask } = useAsk()
  const account = window.geckit.account
  const problem = wrong === undefined ? null : <p className="account-wrong" role="alert">{wrong}</p>
  const google = (said: string): React.JSX.Element => <button type="button" className="account-google" disabled={busy} onClick={() => ask(() => account.signIn())}><Google size={18} />{said}</button>
  const top = (title: string, line: string): React.JSX.Element => <div className="account-top"><h2>{title}</h2><p>{line}</p></div>
  const who = (line?: string): React.JSX.Element => <div className="account-top"><Face view={view} large /><h2>{view.person?.name}</h2><p>{view.person?.email}</p>{line === undefined ? null : <p>{line}</p>}</div>
  const out = <button type="button" className="sheet-option" disabled={busy} onClick={() => ask(() => account.signOut(), onClose)}>Sign out</button>
  return (
    <Sheet onClose={() => { if (!deleting) { onClose(); return } forget(); setDeleting(false) }}>
      {deleting ? (
        <>
          {top('Delete account?', GONE)}
          {problem}
          <div className="sheet-list"><button type="button" className="sheet-option danger" disabled={busy} onClick={() => ask(() => account.remove(), onClose)}>Delete account</button></div>
        </>
      ) : view.state === 'signed' ? (
        <>
          {who()}
          {problem}
          <div className="sheet-list">{out}<button type="button" className="sheet-option danger" onClick={() => setDeleting(true)}>Delete account</button></div>
          <p className="sheet-note">{SEEN}</p>
          {document.documentElement.classList.contains('android') ? null : <p className="sheet-note">This phone stays quiet while you use a computer signed in to this account.</p>}
        </>
      ) : view.person !== undefined ? (
        <>{who('Sign in again so people you work with can see it is you.')}{problem}{google('Sign in again')}<div className="sheet-list account-after">{out}</div></>
      ) : (
        <>{top('GeckIt account', OFFER)}{problem}{google('Sign in with Google')}<p className="account-kept">{KEPT}</p></>
      )}
    </Sheet>
  )
}
