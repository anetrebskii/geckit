import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserProxy } from '../shared/api'
import { SECRET_NAME } from '../shared/secrets'

/** The server a profile sets to turn the default proxy off. */
export const DIRECT = 'direct'

const ADDRESS = /^(https?|socks5):\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+):(\d{1,5})$/i

export function normalizeBrowserProxy(input: BrowserProxy): BrowserProxy {
  if (input === null || typeof input !== 'object' || typeof input.server !== 'string') throw new Error('Enter the proxy as http://host:port, https://host:port or socks5://host:port.')
  const server = input.server.trim()
  if (server.toLowerCase() === DIRECT) return { server: DIRECT }
  const parts = ADDRESS.exec(server)
  const port = Number(parts?.[3])
  if (parts === null || port < 1 || port > 65535) throw new Error('Enter the proxy as http://host:port, https://host:port or socks5://host:port.')
  const normalized = `${parts[1]?.toLowerCase()}://${parts[2]?.toLowerCase()}:${port}`
  if (input.secret === undefined || input.secret === '') return { server: normalized }
  if (typeof input.secret !== 'string' || !SECRET_NAME.test(input.secret)) throw new Error('Choose a saved secret for the proxy password.')
  if (normalized.startsWith('socks5:')) throw new Error('A SOCKS5 proxy works here without a password. Use its HTTP address for a proxy that signs in.')
  return { server: normalized, secret: input.secret }
}

const fileIn = (directory: string): string => join(directory, 'geckit-proxy.json')

export function readBrowserProxy(directory: string): BrowserProxy | undefined {
  try { return normalizeBrowserProxy(JSON.parse(readFileSync(fileIn(directory), 'utf8')) as BrowserProxy) } catch { return undefined }
}

/** Saves a proxy, Direct, or nothing to inherit. */
export function writeBrowserProxy(directory: string, proxy: BrowserProxy | null): void {
  const file = fileIn(directory)
  if (proxy === null) { rmSync(file, { force: true }); return }
  const part = `${file}.${process.pid}.part`
  writeFileSync(part, JSON.stringify(normalizeBrowserProxy(proxy)), { mode: 0o600 })
  renameSync(part, file)
}

/** The proxy a profile starts with: its own, else the shared default, address and secret together; Direct is none. */
export function effectiveProxy(shared: string, profile: string): BrowserProxy | undefined {
  const proxy = readBrowserProxy(profile) ?? readBrowserProxy(shared)
  return proxy === undefined || proxy.server === DIRECT ? undefined : proxy
}

/** Firefox prefs that keep WebRTC from showing the computer's own address while a proxy carries the pages. */
export const PROXY_PREFS = {
  'media.peerconnection.ice.proxy_only': true,
  'media.peerconnection.ice.no_host': true,
  'media.peerconnection.ice.default_address_only': true,
  'network.proxy.socks_remote_dns': true,
} as const

/** What the service hands the driver on standard input for a proxy that signs in. */
export interface ProxyLogin { readonly username?: string; readonly password?: string; readonly error?: string }
