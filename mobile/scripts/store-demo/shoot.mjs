import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electron from 'electron'
const { app, BrowserWindow } = electron
const [theme, stepsFile, outDir] = process.argv.slice(-3)
app.commandLine.appendSwitch('force-color-profile', 'srgb')
app.setPath('userData', mkdtempSync(join(tmpdir(), 'geckit-store-demo-')))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 440, height: 956, show: false, useContentSize: true, enableLargerThanScreen: true, webPreferences: { offscreen: false } })
  const errs = []
  win.webContents.on('console-message', (e) => { const m = e.message ?? e; if (e.level === 'error' || e.level === 3) errs.push(String(m).slice(0, 300)) })
  await win.loadURL(`http://localhost:5633/?theme=${theme}${process.env.VIEW ? "&view=" + process.env.VIEW : ""}`)
  win.webContents.debugger.attach('1.3')
  const cdp = (m, p) => win.webContents.debugger.sendCommand(m, p)
  await cdp('Emulation.setDeviceMetricsOverride', { width: 440, height: 956, deviceScaleFactor: 3, mobile: false })
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const js = (code) => win.webContents.executeJavaScript(code, true)
  const shot = async (name) => { await sleep(400); const { data } = await cdp('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${outDir}/${name}.png`, Buffer.from(data, 'base64')); console.log('shot', name) }
  const tap = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }); await sleep(400) }
  const touch = async (x, y) => { await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await sleep(60); await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(400) }
  const where = (sel, text) => js(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((o) => o.textContent.trim().includes(${JSON.stringify(text)}) && o.getClientRects().length); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  const touchText = async (sel, text) => { const at = await where(sel, text); if (!at) { console.log('MISSING', sel, text); return false } await touch(at.x, at.y); return true }
  const tapText = async (sel, text) => { const at = await js(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((o) => o.textContent.trim().includes(${JSON.stringify(text)}) && o.getClientRects().length); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`); if (!at) { console.log('MISSING', sel, text); return false } await tap(at.x, at.y); return true }
  await sleep(2500)
  const steps = (await import(stepsFile)).default
  try { await steps({ js, shot, tap, tapText, touch, touchText, where, sleep, cdp, win }) } catch (e) { console.log('STEP ERROR', e.message) }
  console.log('CALLS\n' + (await js('JSON.stringify([...new Set(window.__calls)].filter(c => c.includes("(default)")).map(c => c.split(" ")[0]))')))
  console.log('ERRORS\n' + [...new Set(errs)].join('\n'))
  app.quit()
})
