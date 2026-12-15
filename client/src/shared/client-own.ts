import { DEFAULT_SETTINGS } from './api'
import type { Settings } from './api'

const PRIVACY = ['analytics', 'analyticsAsked', 'sendErrors', 'client'] as const
/** What a client keeps for itself rather than the computer: how it looks, which projects it shows, and what it sends. */
export const OWN = [
  'theme', 'profile', 'chatProjects', 'chatAll', 'newTaskRoot', 'employeeFilter', 'tagFilter',
  'chatPlace', 'chatGrouping', 'chatView', 'scheduledView', 'navNames', 'sidebarWidth',
  'conversationPlace', 'boardHeight', 'boardColumns', 'boardChildren', 'favorites',
  'progressOrder', 'columnOrders', 'nativeLanguage', 'secondLanguage',
  'chatProvider', 'chatModel', 'codexModel', 'providerModels', 'codexReasoning', 'providerReasoning', 'chatMode',
  'conversationWindows', 'chatBounds', 'panelBounds', 'geckoBounds', ...PRIVACY,
] as const satisfies readonly (keyof Settings)[]
// Even before the first local choice, a server snapshot must never select a view for this client.
const localDefaults = Object.fromEntries(OWN.map((name) => [name, DEFAULT_SETTINGS[name]]))
const DEVICE = 'own:privacy'

/**
 * What a client on a link keeps for itself rather than the computer it reads: how it looks, which projects it shows,
 * and whether it counts and sends its errors. A profile the computer no longer has is All projects again.
 */
export function clientOwn(key: string) {
  const load = (at: string): Partial<Settings> => {
    try { return JSON.parse(localStorage.getItem(at) ?? '{}') as Partial<Settings> } catch { return {} }
  }
  const split = (all: Partial<Settings>, privacy: boolean): Partial<Settings> =>
    Object.fromEntries(Object.entries(all).filter(([name]) => (PRIVACY as readonly string[]).includes(name) === privacy)) as Partial<Settings>
  // The privacy answers belong to the device, so another computer does not ask again; an answer kept per computer moves there.
  let mine: Partial<Settings> = { ...load(key), ...load(DEVICE) }
  let last: Settings | undefined
  const write = (): void => {
    try {
      localStorage.setItem(key, JSON.stringify(split(mine, false)))
      localStorage.setItem(DEVICE, JSON.stringify({ ...load(DEVICE), ...split(mine, true) }))
    } catch { /* kept for this launch only */ }
  }
  if (Object.keys(split(load(key), true)).length > 0) write()
  const isOwn = (name: string): boolean => (OWN as readonly string[]).includes(name)
  return {
    mine: (): Partial<Settings> => mine,
    /** The computer's settings as this client shows them. */
    own: (settings: Settings): Settings => {
      // Start with the host's permission choice instead of silently switching a manual workspace to Auto.
      if (mine.chatMode === undefined && settings.chatMode !== undefined) {
        mine = { ...mine, chatMode: settings.chatMode }
        write()
      }
      last = settings
      const kept = { ...settings, ...localDefaults, ...mine }
      const gone = mine.profile !== undefined && mine.profile !== '' && !settings.profiles.some((one) => one.id === mine.profile)
      return gone ? { ...kept, profile: '', chatProjects: [], chatAll: true } : kept
    },
    /** The computer's settings as last told, before they were made this client's. */
    last: (): Settings | undefined => last,
    /** A change split into what this client keeps and what goes to the computer; what it keeps is kept. */
    take: (change: Partial<Settings>): { readonly here: Partial<Settings>; readonly there: Partial<Settings> } => {
      const here = Object.fromEntries(Object.entries(change).filter(([name]) => isOwn(name))) as Partial<Settings>
      const there = Object.fromEntries(Object.entries(change).filter(([name]) => !isOwn(name))) as Partial<Settings>
      if (Object.keys(here).length > 0) {
        mine = { ...mine, ...here, ...(change.analytics === false ? { client: '' } : {}) }
        write()
      }
      return { here, there }
    },
    /** Who this client is counted as, made up the first time it counts. */
    client: (): string => {
      if ((mine.client ?? '') === '') {
        mine = { ...mine, client: crypto.randomUUID() }
        write()
      }
      return mine.client ?? ''
    },
  }
}
