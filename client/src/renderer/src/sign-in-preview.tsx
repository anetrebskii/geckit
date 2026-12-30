import { createRoot } from 'react-dom/client'
import { DEFAULT_SETTINGS } from '../../shared/api'
import type { SessionProvider, SignInView } from '../../shared/api'
import { SignInSheet } from './chat/SignInSheet'
import './styles.css'

// The sign-in sheet in each state, against a stand-in for the service: ?state=starting|code|device|checking|signed|failed&theme=dark&provider=codex
const query = new URLSearchParams(location.search)
const provider = (query.get('provider') ?? 'claude') as SessionProvider
const state = query.get('state') ?? 'code'
const views: Record<string, SignInView> = {
  code: { provider, state: 'waiting', link: 'https://claude.ai/oauth/authorize?z-preview', asksCode: true },
  device: { provider, state: 'waiting', link: 'https://auth.openai.com/codex/device', show: 'V0YB-2TVLG', asksCode: false },
  checking: { provider, state: 'checking', link: 'https://claude.ai/oauth/authorize?z-preview', asksCode: true },
  signed: { provider, state: 'signedIn', asksCode: true },
  failed: { provider, state: 'failed', asksCode: true, reason: "Couldn't log in: That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt. Sign in again to get a new code." },
}
const never = (): Promise<SignInView> => new Promise(() => undefined)
Object.assign(window, { geckit: { platform: 'darwin', home: '/Users/alex', chat: {
  signIn: () => state === 'starting' ? never() : Promise.resolve(views[state] ?? views['code']),
  signInCode: () => Promise.resolve(),
  signInCancel: () => Promise.resolve(),
  onSignIn: () => () => undefined,
  openLink: () => undefined,
} } })
document.documentElement.dataset.theme = query.get('theme') === 'dark' ? 'dark' : 'light'
createRoot(document.getElementById('root') as HTMLElement).render(<SignInSheet provider={provider} settings={DEFAULT_SETTINGS} phone={query.has('phone')} onClose={() => undefined} />)
