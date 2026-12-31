import { ownAccount, setGuest } from '../own-account'
import type { Person } from '../../../shared/account'
import type { WorkspaceMount } from './Workspace'

function scopedStorage(storage: Storage, prefix: string): Storage {
  const keys = (): string[] => Array.from({ length: storage.length }, (_item, index) => storage.key(index)).filter((key): key is string => key !== null && key.startsWith(prefix))
  return {
    get length() { return keys().length },
    key: (index) => keys()[index]?.slice(prefix.length) ?? null,
    getItem: (key) => storage.getItem(prefix + key),
    setItem: (key, value) => { storage.setItem(prefix + key, value) },
    removeItem: (key) => { storage.removeItem(prefix + key) },
    clear: () => { for (const key of keys()) storage.removeItem(key) },
  }
}

declare global {
  interface Window { geckitWorkspaceId?: string }
}

let mounted = false
window.mountRemoteWorkspace = async ({ connection, server, phone, source, onSignIn }: WorkspaceMount): Promise<void> => {
  if (mounted) return
  mounted = true
  document.documentElement.classList.toggle('phone', phone)
  document.documentElement.classList.toggle('framed', phone || window.parent.document.documentElement.classList.contains('framed'))
  document.documentElement.classList.add('remote-workspace-page')
  window.geckitWorkspaceId = server.id
  if (phone) {
    const app = window.parent
    if (app.geckitDictate !== undefined) window.geckitDictate = app.geckitDictate
    if (app.geckitVoice !== undefined) window.geckitVoice = app.geckitVoice
    if (app.geckitLevel !== undefined) window.geckitLevel = app.geckitLevel
  }
  Object.defineProperty(window, 'localStorage', { value: scopedStorage(window.localStorage, `remote:${server.id}:`) })
  Object.defineProperty(window, 'sessionStorage', { value: scopedStorage(window.sessionStorage, `remote:${server.id}:`) })
  window.updateRemoteComputer = (computer) => { window.geckitRemoteComputer = computer; window.dispatchEvent(new Event('geckit:computer')) }
  if (source !== undefined) window.updateRemoteComputer(source)
  const { workspaceApi } = await import('./workspace-api')
  const api = await workspaceApi(connection, server, phone, onSignIn)
  // The account is this device's, whichever computer it shows; that computer is told who it is, so others see a name, and answers what it calls a device nobody is signed in on.
  const account = ownAccount()
  const sayMe = (): void => { void account.view().then((view) => connection.call('account:me' as never, ...([view.state === 'signed' ? { ...view.person, photo: view.photo } : null] as never))).then((me) => setGuest((me as Person | null) ?? undefined)).catch(() => undefined) }
  sayMe()
  window.addEventListener('pagehide', account.onChange(sayMe), { once: true })
  connection.onReconnected?.(sayMe)
  Object.defineProperty(window, 'geckit', { value: { ...api, account } })
  await import('../chat/main')
}
