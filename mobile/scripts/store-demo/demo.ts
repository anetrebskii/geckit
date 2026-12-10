const RealDate = Date
const shift = new RealDate(2026, 10, 19, 9, 41, 0).getTime() - RealDate.now()
class FixedDate extends RealDate { constructor(...a: any[]) { if (a.length === 0) super(RealDate.now() + shift); else super(...(a as [])) } static now() { return RealDate.now() + shift } }
;(globalThis as any).Date = FixedDate
const { fake } = await import('./fake')
const { macStream } = await import('./mac')
;(window as any).geckitMacs = { list: () => [{ name: 'MacBook Pro', current: true }], switchTo: () => undefined, add: () => undefined, forget: () => undefined, rename: () => undefined }
;(window as any).geckitScreen = { start: async () => macStream(), stop: () => undefined, control: async () => ({ x: 0, y: 0 }) }
window.addEventListener('unhandledrejection', (e) => { (window as any).__err = ((window as any).__err ?? '') + '\n' + (e.reason?.stack ?? e.reason) })
window.addEventListener("error", (e) => { (window as any).__err = ((window as any).__err ?? "") + "\n" + (e.error?.stack ?? e.message) })
declare const __REPO__: string
const R = `/@fs${__REPO__}/client/src/renderer/src`
const q = new URLSearchParams(location.search)
const dark = q.get('theme') === 'dark'
document.documentElement.dataset.theme = dark ? 'dark' : 'light'
localStorage.clear()
localStorage.setItem('remote:demo:server:demo:own', JSON.stringify({ analyticsAsked: true, analytics: false, sendErrors: false, theme: dark ? 'dark' : 'light' }))
const style = document.createElement('style')
style.textContent = `html.phone { --top: 59px !important; --bottom: 34px !important }
#demo-bar { position: fixed; z-index: 2147483647; top: 0; left: 0; right: 0; height: 54px; pointer-events: none; display: flex; align-items: center; justify-content: space-between; padding: 6px 34px 0 52px; font: 600 17px/1 -apple-system, 'SF Pro Text', system-ui; color: var(--bar, #000) }
#demo-island { position: fixed; z-index: 2147483647; top: 11px; left: 50%; width: 126px; height: 37px; margin-left: -63px; border-radius: 20px; background: #000; pointer-events: none }
#demo-home { position: fixed; z-index: 2147483647; bottom: 8px; left: 50%; width: 140px; height: 5px; margin-left: -70px; border-radius: 3px; background: var(--bar, #000); pointer-events: none }`
document.head.append(style)
document.documentElement.style.setProperty('--bar', dark ? '#fff' : '#000')
const bar = document.createElement('div')
bar.id = 'demo-bar'
bar.innerHTML = `<span>9:41</span><span style="display:flex;gap:6px;align-items:center">
<svg width="19" height="12" viewBox="0 0 19 12" fill="currentColor"><rect x="0" y="8" width="3.2" height="4" rx="1"/><rect x="5" y="5.5" width="3.2" height="6.5" rx="1"/><rect x="10" y="3" width="3.2" height="9" rx="1"/><rect x="15" y="0" width="3.2" height="12" rx="1"/></svg>
<svg width="17" height="12" viewBox="0 0 17 12" fill="currentColor"><path d="M8.5 2.3c2.4 0 4.6.9 6.3 2.5l1.2-1.2C14 1.6 11.4.6 8.5.6S3 1.6 1 3.6l1.2 1.2c1.7-1.6 3.9-2.5 6.3-2.5zm0 3.4c1.5 0 2.8.5 3.9 1.5l1.2-1.2C12.2 4.6 10.4 4 8.5 4s-3.7.6-5.1 2l1.2 1.2c1.1-1 2.4-1.5 3.9-1.5zm0 3.4c.6 0 1.2.2 1.6.6L8.5 11.3 6.9 9.7c.4-.4 1-.6 1.6-.6z"/></svg>
<svg width="27" height="13" viewBox="0 0 27 13"><rect x=".5" y=".5" width="23" height="12" rx="3.8" fill="none" stroke="currentColor" stroke-opacity=".4"/><rect x="2" y="2" width="20" height="9" rx="2.5" fill="currentColor"/><path d="M25 4.5v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2z" fill="currentColor" fill-opacity=".45"/></svg></span>`
document.documentElement.append(bar)
const island = document.createElement('div'); island.id = 'demo-island'; document.documentElement.append(island)
const home = document.createElement('div'); home.id = 'demo-home'; document.documentElement.append(home)
if (q.get('view') === 'connect') {
  document.documentElement.classList.add('phone')
  await import(/* @vite-ignore */ `${R}/styles.css`)
  await import('../../src/pair.css')
  const [{ createRoot }, { createElement }, { Servers }] = await Promise.all([import('react-dom/client'), import('react'), import(/* @vite-ignore */ `${R}/remote/Servers.tsx`)])
  createRoot(document.getElementById('root')!).render(createElement(Servers, { onClose: () => undefined, onWorkspace: () => undefined, onConnected: () => undefined, onForgotten: () => undefined, scan: async () => undefined }))
  throw new Error('connect view')
}
await import(/* @vite-ignore */ `${R}/remote/workspace-entry.ts`)
const server = { id: 'demo', name: 'MacBook Pro', key: 'k', signal: 's', added: Date.now() }
await (window as any).mountRemoteWorkspace({ connection: fake, server, phone: true, onSignIn: async () => undefined })
