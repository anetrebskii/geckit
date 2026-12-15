import type { ClaudeAccount, SessionProvider } from '../../../shared/api'
import { providerModels } from '../provider-models'

const requests = new Map<SessionProvider, Promise<ClaudeAccount | undefined>>()

// The account describes this workspace's own tool. SSH hosts have independent catalogs.
export function accountChanged(account: ClaudeAccount): void {
  const provider = account.provider ?? 'claude'
  const version = account.program?.version
  if (!version) return
  // An account read started before this notification may still report the old version.
  requests.delete(provider)
  providerModels(window.geckit, provider).observeVersion(version, 'event')
}

export function readAccount(provider: SessionProvider): Promise<ClaudeAccount | undefined> {
  const held = requests.get(provider)
  if (held !== undefined) return held
  const source = window.geckit
  const result = source.chat.account(provider)
  requests.set(provider, result)
  const clear = (): void => { if (requests.get(provider) === result) requests.delete(provider) }
  void result.then((account) => {
    if (requests.get(provider) !== result) return
    clear()
    const version = account?.program?.version
    if (version && source === window.geckit && (account?.provider ?? 'claude') === provider) {
      providerModels(source, provider).observeVersion(version)
    }
  }, clear)
  return result
}
