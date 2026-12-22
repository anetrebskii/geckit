import { initializeApp } from 'firebase/app'
import { browserPopupRedirectResolver, connectAuthEmulator, getRedirectResult, GoogleAuthProvider, initializeAuth, inMemoryPersistence, signInWithRedirect } from 'firebase/auth'

import '../renderer/src/styles.css'
import './secret.css'
import { FIREBASE_KEY, PHOTO_MOST, SIGN_IN_SEAL } from '../shared/account'
import { sealFor } from '../shared/secret-seal'

const ASKED = 'geckit-sign-in'
const GOOGLE = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>'
const DONE = '<svg viewBox="0 0 24 24" class="secret-done" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'

const stage = document.getElementById('signin') as HTMLElement

function say(title: string, line: string, mark = ''): void {
  stage.innerHTML = `${mark}<h1></h1><p class="secret-note"></p>`
  ;(stage.querySelector('h1') as HTMLElement).textContent = title
  ;(stage.querySelector('p') as HTMLElement).textContent = line
}
const notValid = (): void => say('This link is not valid.', 'Go back to GeckIt and sign in again.')

/** Who asked: the key their answer is sealed to, and where it goes, which is only ever GeckIt on this device. */
function askedOf(text: string): { readonly key: string; readonly to: string } | undefined {
  const params = new URLSearchParams(text)
  const key = params.get('key') ?? ''
  const to = params.get('to') ?? ''
  return /^[A-Za-z0-9_-]{80,100}$/.test(key) && (/^http:\/\/127\.0\.0\.1:\d{1,5}\/[A-Za-z0-9_-]{22}$/.test(to) || to === 'geckit://account') ? { key, to } : undefined
}

/** A small copy of the person's Google picture, so that GeckIt never loads it from Google itself. Without one, GeckIt shows their initial. */
async function photoOf(url: string | null): Promise<string | undefined> {
  if (url === null) return undefined
  try {
    const answer = await fetch(url.replace(/=s\d+-c$/, '=s96-c'), { signal: AbortSignal.timeout(5_000), referrerPolicy: 'no-referrer' })
    if (!answer.ok) return undefined
    const picture = await createImageBitmap(await answer.blob())
    const canvas = Object.assign(document.createElement('canvas'), { width: 96, height: 96 })
    const paint = canvas.getContext('2d')
    if (paint === null) return undefined
    paint.fillStyle = '#fff'
    paint.fillRect(0, 0, 96, 96)
    const side = Math.min(picture.width, picture.height)
    paint.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, 96, 96)
    return [0.85, 0.6, 0.4].map((quality) => canvas.toDataURL('image/jpeg', quality)).find((one) => one.length <= PHOTO_MOST)
  } catch (error) { console.warn(error); return undefined }
}

async function start(): Promise<void> {
  const said = location.hash.slice(1)
  if (said === 'done') { say('Signed in', 'You can close this page and return to GeckIt.', DONE); return }
  if (said === 'failed') { notValid(); return }
  if (said !== '') { sessionStorage.setItem(ASKED, said); history.replaceState(null, '', location.pathname) }
  const asked = askedOf(sessionStorage.getItem(ASKED) ?? '')
  if (asked === undefined) { notValid(); return }
  const local = location.hostname === 'localhost'
  // The same address as this page's, so the browser lets Google's answer back through it.
  const app = initializeApp({ apiKey: FIREBASE_KEY, authDomain: local ? 'geckit-signal.firebaseapp.com' : location.host, projectId: 'geckit-signal' })
  // Nothing of the account stays in this browser: it is handed to GeckIt and forgotten with the page.
  const auth = initializeAuth(app, { persistence: inMemoryPersistence, popupRedirectResolver: browserPopupRedirectResolver })
  if (local) connectAuthEmulator(auth, 'http://localhost:9199', { disableWarnings: true })
  let trouble = ''
  try {
    const found = await getRedirectResult(auth)
    if (found !== null) {
      const { user } = found
      const sealed = await sealFor(asked.key, JSON.stringify({ refresh: user.refreshToken, name: user.displayName ?? '', email: user.email ?? '', photo: await photoOf(user.photoURL) }), SIGN_IN_SEAL)
      sessionStorage.removeItem(ASKED)
      say('Signed in', 'You can close this page and return to GeckIt.', DONE)
      location.replace(`${asked.to}?v=${encodeURIComponent(JSON.stringify(sealed))}`)
      return
    }
  } catch (error) {
    console.error(error)
    trouble = 'Google did not sign you in. Try again.'
  }
  stage.innerHTML = `<h1>Sign in to GeckIt</h1><p class="secret-note">People you work with in GeckIt will see your name and email.</p><button type="button" class="signin-google">${GOOGLE}Continue with Google</button><p class="secret-error" role="alert" hidden></p><p class="secret-foot">GeckIt keeps your name, email, your devices, and when and with which version you last used it. Never your conversations or files.</p>`
  const go = stage.querySelector('button') as HTMLButtonElement
  const wrong = stage.querySelector('.secret-error') as HTMLElement
  const fail = (text: string): void => { wrong.textContent = text; wrong.hidden = text === ''; go.disabled = false }
  fail(trouble)
  go.addEventListener('click', () => {
    go.disabled = true
    signInWithRedirect(auth, new GoogleAuthProvider().setCustomParameters({ prompt: 'select_account' }) as GoogleAuthProvider).catch((error: unknown) => { console.error(error); fail('Google could not be reached. Check the connection and try again.') })
  })
  go.focus()
}

void start()
