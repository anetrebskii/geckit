import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DEFAULT_SETTINGS } from '../../shared/api'
import type { ProviderQuota } from '../../shared/api'
import type { LlmProviderInfo } from '../../shared/providers'
import { registerProviderInfo } from '../../shared/providers'
import type { Chat } from './chat/useChat'
import './styles.css'
import './chat/phone-home.css'

const query = new URLSearchParams(location.search)
const phone = query.has('phone')
if (phone) document.documentElement.classList.add('phone')
document.documentElement.dataset.theme = query.get('theme') === 'light' ? 'light' : 'dark'
Object.assign(window, { geckit: { platform: 'darwin', chat: { openLink: () => undefined } } })
const { Status } = await import('./chat/Status')
const { QuotaRows } = await import('./chat/ProviderUsage')
const provider: LlmProviderInfo = { id: 'plugin:codex-mirror', family: 'plugin:codex-mirror', name: 'Codex Mirror', shortName: 'Mirror', icon: 'mirror', iconPath: 'M8 1.8 14.2 8 8 14.2 1.8 8Z M8 4.6 11.4 8 8 11.4 4.6 8Z', browser: 'none', loginCommand: 'codex login', planName: 'ChatGPT' }
registerProviderInfo([provider])

function Preview(): React.JSX.Element {
  const [state, setState] = useState('complete')
  const [theme, setTheme] = useState(document.documentElement.dataset.theme)
  const [now] = useState(Date.now)
  const quotas: readonly ProviderQuota[] = state === 'many' ? Array.from({ length: 20 }, (_item, i) => ({ id: String(i), name: `Quota ${String(i + 1)} with a long descriptive name`, part: i / 20, resetsAt: now + 3600_000 })) : state === 'missing' ? [] : [{ id: 'hour', name: '5h', part: 0.42, resetsAt: now + 3600_000 }, { id: 'week', name: 'Week', part: 0.75 }, { id: 'requests', name: 'Daily requests', used: 25, limit: 100, unit: 'requests' }]
  const chat: Pick<Chat, 'provider' | 'settings' | 'account' | 'hosts' | 'plans' | 'plan' | 'plansAt'> = {
    provider: provider.family,
    settings: { ...DEFAULT_SETTINGS, providerPlugins: [provider] },
    account: { provider: provider.family, here: true, signedIn: true, plan: 'Pro', program: { version: '1.2.3' }, usage: { quotas, measuredAt: now } },
    hosts: [], plans: [], plan: undefined, plansAt: {},
  }
  return <main className="provider-preview">
    <header className="provider-preview-controls">
      <label>Theme <select aria-label="Theme" value={theme} onChange={(event) => { document.documentElement.dataset.theme = event.target.value; setTheme(event.target.value) }}><option value="dark">Dark</option><option value="light">Light</option></select></label>
      <label>State <select aria-label="State" value={state} onChange={(event) => setState(event.target.value)}><option value="complete">Complete</option><option value="missing">Missing limits</option><option value="many">Many quotas</option></select></label>
    </header>
    <section className="provider-preview-content"><h1>Provider information</h1><p>Actual GeckIt components. Values on this preview are fixtures.</p><QuotaRows usage={chat.account?.usage} now={now} /></section>
    {!phone ? <Status chat={chat} /> : null}
  </main>
}
createRoot(document.getElementById('root')!).render(<Preview />)
