import type { BrowserProxy } from './api'
import { sealFor, type SealedValue } from './secret-seal'
import type { SecretEntry, SecretLifetime, SecretMetadata } from './secrets'

/** What saving a proxy needs from GeckIt: Settings' own secret calls and the proxy setting. */
export interface ProxySetupApi {
  readonly list: () => Promise<readonly SecretMetadata[]>
  readonly prepare: (entry: SecretEntry) => Promise<{ readonly requestId: string; readonly brokerKey: string }>
  readonly save: (requestId: string, sealed: SealedValue, lifetime: SecretLifetime) => Promise<unknown>
  readonly update: (entry: SecretEntry) => Promise<unknown>
  readonly revoke: (name: string) => Promise<unknown>
  readonly proxy: (name: string | null, proxy: BrowserProxy | null) => Promise<void>
}

export const PROXY_ADDRESS = /^(https?|socks5):\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+):(\d{1,5})$/i
export const PROXY_ADDRESS_SAID = 'Enter the proxy as http://host:port, https://host:port or socks5://host:port.'
export const SOCKS_SIGN_IN_SAID = 'A SOCKS5 proxy works here without a password. Use its HTTP address for a proxy that signs in.'

/** The secret GeckIt keeps a profile's proxy sign-in in, or the defaults' with no name. */
export const proxySecretName = (profile: string | null): string => (profile === null ? 'proxy-defaults' : `proxy-${profile}`).slice(0, 48).replace(/-+$/, '')

/**
 * Saves a proxy in one step: the sign-in goes to the broker as a Website secret for the proxy's address, sealed here,
 * then the profile points at it. server null inherits (a profile) or goes direct (the defaults); a blank password keeps the saved one.
 */
export async function saveProxy(api: ProxySetupApi, profile: string | null, address: string | null, user = '', password = ''): Promise<void> {
  const server = address?.trim().toLowerCase() ?? null
  const name = proxySecretName(profile)
  const existing = (await api.list()).find((one) => one.name === name)
  if (server === null || server === 'direct') {
    await api.proxy(profile, server === null ? null : { server })
    if (existing !== undefined) await api.revoke(name)
    return
  }
  if (!PROXY_ADDRESS.test(server)) throw new Error(PROXY_ADDRESS_SAID)
  if (password !== '' && server.toLowerCase().startsWith('socks5:')) throw new Error(SOCKS_SIGN_IN_SAID)
  const entry: SecretEntry = { name, kind: 'website', places: [server], note: `Proxy sign-in for ${profile === null ? 'Camoufox defaults' : `geckit:${profile}`}`, user, lifetime: 'keep', editing: existing !== undefined }
  if (password !== '') {
    const { requestId, brokerKey } = await api.prepare(entry)
    await api.save(requestId, await sealFor(brokerKey, password, 'geckit-secret-v1'), 'keep')
  } else if (existing !== undefined && user !== '') await api.update(entry)
  else if (user !== '') throw new Error('Enter the proxy password.')
  const signs = password !== '' || (existing !== undefined && user !== '')
  await api.proxy(profile, signs ? { server, secret: name } : { server })
  if (!signs && existing !== undefined) await api.revoke(name)
}
