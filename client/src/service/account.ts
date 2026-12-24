import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { hostname } from 'node:os'
import { join } from 'node:path'

import { deviceAccount } from '../shared/account'
import type { AccountPlaces, AccountView, KeptAccount } from '../shared/account'
import type { ServiceSecurity } from './application'

interface Kept { readonly device: string; readonly account?: KeptAccount }

const KINDS = { darwin: 'mac', win32: 'windows' } as const

/** The account of the person at this computer, kept sealed beside the service's other secrets. */
export function serviceAccount(directory: string, security: Pick<ServiceSecurity, 'vault'>, version: string, changed: (view: AccountView) => void, places?: AccountPlaces, computer: (given?: string) => string = (given) => given ?? randomUUID()) {
  const path = join(directory, 'account.sealed')
  let opened: Kept | undefined
  if (existsSync(path)) {
    try { opened = JSON.parse(security.vault.decrypt(readFileSync(path))) as Kept }
    catch { console.warn('The saved account could not be opened; sign in again.') }
  }
  // The ID this computer is known by, with or without an account; the one the account server knows, where it does.
  let kept: Kept = { ...opened, device: computer(opened?.device) }
  const keep = (account: KeptAccount | undefined): void => {
    kept = { device: kept.device, ...(account === undefined ? {} : { account }) }
    if (account === undefined) { rmSync(path, { force: true }); return }
    writeFileSync(`${path}.new`, security.vault.encrypt(JSON.stringify(kept)), { mode: 0o600 })
    renameSync(`${path}.new`, path)
  }
  let answers: Server | undefined
  const hush = (): void => { answers?.close(); answers = undefined }
  const account = deviceAccount({
    kept: kept.account,
    keep,
    changed: (view) => { if (view.state !== 'waiting') hush(); changed(view) },
    device: () => ({ id: kept.device, name: hostname().replace(/\.local$/, '').slice(0, 80) || 'Computer', kind: process.platform === 'darwin' || process.platform === 'win32' ? KINDS[process.platform] : 'linux', version }),
    ...(places === undefined ? {} : { places }),
  })
  const page = places?.page ?? 'https://geckit-signal.firebaseapp.com/signin'
  return {
    ...account,
    /** This computer's client ID. */
    client: kept.device,
    /** The page to open. Its answer comes to an address only this link knows, on this computer alone. */
    signIn: async (): Promise<string> => {
      if (!security.vault.available()) throw new Error('Secure storage is unavailable.')
      if (answers === undefined) {
        const only = `/${randomBytes(16).toString('base64url')}`
        const server = createServer((request, response) => {
          const asked = new URL(request.url ?? '/', 'http://127.0.0.1')
          if (request.method !== 'GET' || asked.pathname !== only) { response.writeHead(404).end(); return }
          void account.finish(asked.searchParams.get('v') ?? '').catch(() => false).then((signed) => { response.writeHead(302, { location: `${page}#${signed ? 'done' : 'failed'}`, connection: 'close' }).end() })
        })
        await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
        answers = server
        try { return await account.begin(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}${only}`) } catch (error) { hush(); throw error }
      }
      return account.begin('')
    },
    dispose: (): void => { account.here(false); account.cancel(); hush() },
  }
}
export type ServiceAccount = ReturnType<typeof serviceAccount>
