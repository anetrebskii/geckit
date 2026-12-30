import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import type { SessionProvider, SignInView } from '../../../shared/api'
import { llmProviderInfo } from '../../../shared/providers'
import type { Settings } from '../../../shared/api'
import { Sheet } from '../ui/Sheet'

const live = (view: SignInView | undefined): boolean => view === undefined || view.state === 'starting' || view.state === 'waiting' || view.state === 'checking'

/** Signs an assistant in on the computer GeckIt runs on, without a terminal: its page, then the code it gives back or the code it asks for. */
export function SignInSheet({ provider, settings, phone, onClose }: { readonly provider: SessionProvider; readonly settings: Pick<Settings, 'providerPlugins'>; readonly phone: boolean; readonly onClose: () => void }): React.JSX.Element {
  const title = useId()
  const name = llmProviderInfo(provider, undefined, settings.providerPlugins).name
  const [view, setView] = useState<SignInView>()
  const [code, setCode] = useState('')
  const [error, setError] = useState<string>()
  const [refused, setRefused] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const waiting = useRef(false)
  useEffect(() => { waiting.current = error === undefined && live(view) }, [error, view])
  // Closed any way at all, such as with the panel under it, a sign-in still waiting is stopped.
  useEffect(() => () => { if (waiting.current) void window.geckit.chat.signInCancel(provider) }, [provider])

  useEffect(() => {
    let current = true
    const off = window.geckit.chat.onSignIn((said) => { if (current && said.provider === provider) setView(said) })
    window.geckit.chat.signIn(provider).then((said) => { if (current) setView(said) }, (failed: Error) => { if (current) setError(failed.message) })
    return () => { current = false; off() }
  }, [provider, attempt])

  useEffect(() => {
    if (view?.state !== 'signedIn') return
    const timer = window.setTimeout(onClose, 2000)
    return () => window.clearTimeout(timer)
  }, [view?.state, onClose])

  const close = (): void => {
    if (error === undefined && live(view)) void window.geckit.chat.signInCancel(provider)
    onClose()
  }
  // A refused code leaves the sign-in waiting, so it is said under the field and another can be pasted.
  const send = (): void => {
    setRefused(undefined)
    window.geckit.chat.signInCode(provider, code).then(() => setCode(''), (failed: Error) => setRefused(failed.message))
  }
  const again = (): void => { setCode(''); setRefused(undefined); setView(undefined); setError(undefined); setAttempt((was) => was + 1) }

  const reason = error ?? (view?.state === 'failed' ? view.reason : undefined)
  const body = <div className="sign-in">
    <h2 id={title}>Sign in to {name}</h2>
    {reason !== undefined ? <>
      <p className="sign-in-error" role="alert">{reason}</p>
      <div className="dialog-actions"><button type="button" className="quiet" onClick={close}>Close</button><button type="button" className="primary" autoFocus onClick={again}>Try again</button></div>
    </> : view === undefined || view.state === 'starting' ? <p role="status">Getting a sign-in link…</p>
      : view.state === 'signedIn' ? <p className="sign-in-done" role="status">Signed in to {name}</p>
      : view.state === 'cancelled' ? <>
        <p role="status">The sign-in was stopped.</p>
        <div className="dialog-actions"><button type="button" className="quiet" onClick={onClose}>Close</button><button type="button" className="primary" autoFocus onClick={again}>Try again</button></div>
      </> : <>
        <ol className="sign-in-steps">
          <li><button type="button" className="primary" autoFocus onClick={() => { if (view.link !== undefined) window.geckit.chat.openLink(view.link) }}>Open the sign-in page</button></li>
          {view.show !== undefined ? <li>
            <span>Enter this code there:</span>
            <span className="sign-in-code"><code>{view.show}</code><button type="button" className="quiet" onClick={() => { void navigator.clipboard.writeText(view.show ?? '') }}>Copy</button></span>
            <span className="sign-in-wait" role="status">Waiting for you to finish…</span>
          </li> : <li>
            <label htmlFor={`${title}-code`}>Paste the code the page shows</label>
            <form className="sign-in-code-form" onSubmit={(event) => { event.preventDefault(); if (code.trim() !== '' && view.state === 'waiting') send() }}>
              <input id={`${title}-code`} type="text" autoComplete="one-time-code" spellCheck={false} value={code} disabled={view.state === 'checking'} aria-invalid={refused !== undefined} aria-describedby={refused === undefined ? undefined : `${title}-refused`} onChange={(event) => { setCode(event.target.value); setRefused(undefined) }} />
              <button type="submit" className="primary" disabled={code.trim() === '' || view.state === 'checking'}>{view.state === 'checking' ? 'Signing in…' : 'Sign in'}</button>
            </form>
            {refused === undefined ? null : <p id={`${title}-refused`} className="sign-in-error" role="alert">{refused}</p>}
          </li>}
        </ol>
        {view.show === undefined && !phone ? <p className="sign-in-note">On this computer the page may finish by itself.</p> : null}
        <div className="dialog-actions"><button type="button" className="quiet" onClick={close}>Cancel</button></div>
      </>}
  </div>
  if (phone) return <Sheet className="sign-in-sheet" cancel={false} onClose={close}>{body}</Sheet>
  return createPortal(<div className="dialog-scrim" onMouseDown={close}><div className="dialog sign-in-dialog" role="dialog" aria-modal="true" aria-labelledby={title} onMouseDown={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); close() } }}>{body}</div></div>, document.body)
}
