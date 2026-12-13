import type { TabHandoffLink } from './live-view'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, watch, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { requestingSession } from './start'
import { askSecrets } from './secrets'
import { conversationTestName, TEST_BROWSER_CLOSING } from './browser-lifecycle'
import { profileArchiveCommand } from './profile-archive'
import { proxyCommand } from './proxy-command'
import { findModelServer, findModelState, findModelUsable, pickRefs } from './find-model'
import { currentProfile, downloading, profilesFolder, TEST_BROWSER, TEST_PREFIX, testBrowsersState, testingFolder, testLog, testName, validTestName } from './testing'
import type { TestBrowserRequest } from './testing'
import { isServer, presentationNow } from './desktop-identity'
import { BROWSER_STORE_URL } from '../shared/api'
import type { BrowserBridgeState } from '../shared/api'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'

import background from '../../extension/background.js?raw'
import manifest from '../../extension/manifest.json?raw'
import popup from '../../extension/popup.html?raw'
import popupScript from '../../extension/popup.js?raw'
import icon16 from '../../extension/icons/16.png?inline'
import icon32 from '../../extension/icons/32.png?inline'
import icon48 from '../../extension/icons/48.png?inline'
import icon128 from '../../extension/icons/128.png?inline'

export const BROWSER_HOST = 'org.geckit.browser'
export const EXTENSION_ID = 'ndoeihcbgkfaajhjeojbhmajkiojkjjp'
/** Ids the Chrome Web Store gave the extension; an install from the store has one of these instead of the unpacked id. */
export const STORE_EXTENSION_IDS: readonly string[] = ['mjllmbfhnbeihgghghnbbkfcpahljnkp']

const home = (): string => join(homedir(), '.geckit')
export const extensionFolder = (): string => join(home(), 'chrome-extension')
/** Where a request is left for the extension and its answer is picked up: a folder rather than a socket, so a sandboxed conversation needs only leave to write there. */
export const browserFolder = (): string => join(home(), 'browser')
const wrapperPath = (root: string = homedir(), platform: NodeJS.Platform = process.platform): string => join(root, '.geckit', 'bin', platform === 'win32' ? 'geckit-browser-host.bat' : 'geckit-browser-host')
/** Left while an update replaces the app on Windows, so Chrome cannot start the host from the folder being replaced; the next start takes it away. */
export const updatingMarker = (root: string = homedir()): string => join(root, '.geckit', 'browser', 'updating')
const windowsHostKey = `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${BROWSER_HOST}`
const windowsRegistry = (): string => join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'reg.exe')

let bridgeOn = false
/** Whether Chrome through GeckIt is turned on in this process: the guides and Codex's sandbox follow it. */
export const browserBridgeOn = (): boolean => bridgeOn
export const setBrowserBridgeOn = (on: boolean): void => { bridgeOn = on }

export interface Reply { readonly ok: boolean; readonly result?: unknown; readonly error?: string }

/** One Chrome profile with the extension: each starts its own host, which says here who it is and which tabs are its own. */
interface Profile { readonly pid: number; readonly label: string; readonly tabs: readonly number[]; readonly focused: number; readonly t: number; readonly display?: string; readonly engine?: 'camoufox'; readonly name?: string; readonly description?: string; readonly incognito?: Incognito }

/** Whether the person let the extension into Incognito, and how many Incognito tabs are open. */
interface Incognito { readonly allowed: boolean; readonly tabs: number }

/** The name and description the person gave a profile in the extension, kept so a closed profile still shows them. */
interface About { readonly name?: string; readonly description?: string }
const aboutFile = (folder: string, label: string): string => join(folder, 'about', `${encodeURIComponent(label)}.json`)
function aboutOf(folder: string, label: string): About {
  try { return JSON.parse(readFileSync(aboutFile(folder, label), 'utf8')) as About } catch { return {} }
}

/** Chrome's own folders for native messaging hosts of the current user, for the browsers present here. */
function hostFolders(platform: NodeJS.Platform, root: string): string[] {
  const where = platform === 'darwin'
    ? ['Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome Canary', 'Chromium'].map((one) => join(root, 'Library', 'Application Support', one))
    : platform === 'linux' ? ['google-chrome', 'google-chrome-beta', 'chromium'].map((one) => join(root, '.config', one)) : []
  return where.filter((one) => existsSync(one)).map((one) => join(one, 'NativeMessagingHosts'))
}

/** Puts the extension where the person loads it from, and registers the program Chrome starts for it. */
export function installBrowserBridge(executable: string, script: string, platform: NodeJS.Platform = process.platform, root: string = homedir(), llama: string | undefined = process.env['GECKIT_LLAMA_SERVER']): void {
  rmSync(updatingMarker(root), { force: true })
  const folder = join(root, '.geckit', 'chrome-extension')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'manifest.json'), manifest)
  writeFileSync(join(folder, 'background.js'), background)
  writeFileSync(join(folder, 'popup.html'), popup)
  writeFileSync(join(folder, 'popup.js'), popupScript)
  mkdirSync(join(folder, 'icons'), { recursive: true })
  for (const [size, data] of Object.entries({ 16: icon16, 32: icon32, 48: icon48, 128: icon128 })) writeFileSync(join(folder, 'icons', `${size}.png`), Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'))
  const wrapper = wrapperPath(root, platform)
  mkdirSync(dirname(wrapper), { recursive: true })
  const described = `${JSON.stringify({ name: BROWSER_HOST, description: 'GeckIt Browser', path: wrapper, type: 'stdio', allowed_origins: [EXTENSION_ID, ...STORE_EXTENSION_IDS].map((id) => `chrome-extension://${id}/`) }, undefined, 2)}\n`
  if (platform === 'win32') {
    const batchPath = (path: string): string => path.replace(/%/g, '%%')
    writeFileSync(wrapper, [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      'chcp 65001 >nul',
      `if exist "${batchPath(updatingMarker(root))}" exit /b 1`,
      'set "ELECTRON_RUN_AS_NODE=1"',
      ...(llama === undefined ? [] : [`set "GECKIT_LLAMA_SERVER=${batchPath(llama)}"`]),
      `"${batchPath(executable)}" "${batchPath(script)}" browser-host`,
      '',
    ].join('\r\n'))
    const hostManifest = join(dirname(wrapper), `${BROWSER_HOST}.json`)
    writeFileSync(hostManifest, described)
    try {
      execFileSync(windowsRegistry(), ['add', windowsHostKey, '/ve', '/t', 'REG_SZ', '/d', hostManifest, '/f', '/reg:32'], { windowsHide: true, stdio: 'ignore' })
    } catch (error) { console.warn('Could not register GeckIt Browser with Chrome:', error instanceof Error ? error.message : String(error)) }
    return
  }
  const quoted = (path: string): string => `"${path.replace(/(["\\$`])/g, '\\$1')}"`
  writeFileSync(wrapper, ['#!/bin/sh', '# Written by GeckIt when it starts. Anything changed here is written over.', `${llama === undefined ? '' : `GECKIT_LLAMA_SERVER=${quoted(llama)} `}ELECTRON_RUN_AS_NODE=1 exec ${quoted(executable)} ${quoted(script)} browser-host "$@"`, ''].join('\n'))
  chmodSync(wrapper, 0o755)
  for (const one of hostFolders(platform, root)) {
    try {
      mkdirSync(one, { recursive: true })
      writeFileSync(join(one, `${BROWSER_HOST}.json`), described)
    } catch { continue }
  }
}

/** Takes away what lets Chrome start GeckIt for the extension; the extension's own files stay, since Chrome loads it from there until the person removes it. */
export function removeBrowserBridge(platform: NodeJS.Platform = process.platform, root: string = homedir()): void {
  for (const one of hostFolders(platform, root)) rmSync(join(one, `${BROWSER_HOST}.json`), { force: true })
  const wrapper = wrapperPath(root, platform)
  rmSync(wrapper, { force: true })
  if (platform === 'win32') {
    rmSync(join(dirname(wrapper), `${BROWSER_HOST}.json`), { force: true })
    try { execFileSync(windowsRegistry(), ['delete', windowsHostKey, '/f', '/reg:32'], { windowsHide: true, stdio: 'ignore' }) } catch { /* The key may already be absent. */ }
  }
}

const fresh = (folder: string): boolean => { try { return Date.now() - statSync(join(folder, 'alive')).mtimeMs <= 15_000 } catch { return false } }

export function browserBridgeState(): BrowserBridgeState {
  return { supported: true, connected: fresh(browserFolder()), folder: extensionFolder(), modelServer: findModelServer(), model: findModelState(), testing: testBrowsersState() }
}

/** Takes each request left in the folder for this program, once, and leaves its answer beside it; returns the look to run whenever the folder changes. */
export function serveAsks(folder: string, mine: (to: number | undefined) => boolean, handle: (request: object) => Promise<Reply>): () => void {
  const taken = new Set<string>()
  const answer = (name: string, reply: Reply): void => {
    const file = join(folder, `${name}.told`)
    writeFileSync(`${file}.part`, JSON.stringify(reply))
    renameSync(`${file}.part`, file)
    taken.delete(name)
  }
  return () => {
    let files: string[]
    try { files = readdirSync(folder) } catch { return }
    for (const file of files) {
      if (!file.endsWith('.ask')) continue
      const name = file.slice(0, -4)
      const to = /\.(\d+)$/.exec(name)?.[1]
      if (!mine(to === undefined ? undefined : Number(to))) continue
      if (taken.has(name)) continue
      taken.add(name)
      let request: object
      let text: string
      try { text = readFileSync(join(folder, file), 'utf8') } catch { taken.delete(name); continue }
      rmSync(join(folder, file), { force: true })
      try { request = JSON.parse(text) as object } catch { answer(name, { ok: false, error: 'That was not a request.' }); continue }
      void handle(request).then((reply) => answer(name, reply), (error: Error) => answer(name, { ok: false, error: error.message }))
    }
  }
}

/** find: the lines of read that match a description, picked by the local model, or by words until it is here. */
export async function findIn(send: (request: { readonly cmd: string; readonly tab?: number; readonly find?: string }) => Promise<Reply>, tab: number | undefined, query: string): Promise<Reply> {
  const read = await send({ cmd: 'read', ...(tab === undefined ? {} : { tab }), find: query })
  if (!read.ok) return read
  const page = read.result as { readonly title: string; readonly url: string; readonly lines: readonly string[] }
  const byWords = (note: string): Reply => {
    const words = query.toLowerCase().split(/\s+/).filter((one) => one !== '')
    return { ok: true, result: { ...page, lines: page.lines.filter((line) => words.every((one) => line.toLowerCase().includes(one))), note } }
  }
  if (!findModelUsable()) {
    const state = findModelState()
    return byWords(!findModelServer() ? 'Matched by words: the find model is not part of this GeckIt.' : `Matched by words: the find model is not downloaded yet, ${Math.round((state.received / state.total) * 100)}%.`)
  }
  try {
    const refs = await pickRefs(query, page.lines)
    const lines = refs.flatMap((ref) => page.lines.filter((line) => line.startsWith(`[${ref}] `)))
    return { ok: true, result: { ...page, lines } }
  } catch (error) { return byWords(`Matched by words: ${error instanceof Error ? error.message : String(error)}`) }
}

/** The program Chrome starts for the extension: carries each request left in the folder to the extension and its answer back. */
export function browserHost(folder: string = browserFolder()): void {
  const waiting = new Map<number, (reply: Reply) => void>()
  let next = 1
  let held = Buffer.alloc(0)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  mkdirSync(join(folder, 'hosts'), { recursive: true })
  const card = join(folder, 'hosts', `${process.pid}.json`)
  let me: Profile = { pid: process.pid, label: '', tabs: [], focused: 0, t: 0 }
  const say = (): void => {
    me = { ...me, t: Date.now() }
    writeFileSync(`${card}.part`, JSON.stringify(me))
    renameSync(`${card}.part`, card)
  }
  const tell = (message: object): void => {
    const body = Buffer.from(JSON.stringify(message))
    const head = Buffer.alloc(4)
    head.writeUInt32LE(body.length)
    process.stdout.write(Buffer.concat([head, body]))
  }
  process.stdin.on('data', (chunk: Buffer) => {
    held = Buffer.concat([held, chunk])
    while (held.length >= 4) {
      const size = held.readUInt32LE(0)
      if (held.length < 4 + size) break
      const message = JSON.parse(held.subarray(4, 4 + size).toString('utf8')) as Reply & { readonly id: number; readonly event?: string; readonly label?: string; readonly tabs?: number[]; readonly focused?: number; readonly name?: string; readonly description?: string; readonly incognito?: Incognito }
      held = held.subarray(4 + size)
      if (message.event === 'profile') {
        me = { ...me, label: message.label || `profile ${process.pid}`, tabs: message.tabs ?? [], focused: message.focused ?? 0, name: message.name ?? '', description: message.description ?? '', ...(message.incognito === undefined ? {} : { incognito: message.incognito }) }
        say()
        if (message.label) {
          mkdirSync(join(folder, 'about'), { recursive: true })
          writeFileSync(aboutFile(folder, message.label), JSON.stringify({ name: me.name, description: me.description }))
        }
        continue
      }
      const back = waiting.get(message.id)
      waiting.delete(message.id)
      back?.(message)
    }
  })
  process.stdin.on('end', () => { rmSync(join(folder, 'alive'), { force: true }); rmSync(card, { force: true }); process.exit(0) })
  const pick = serveAsks(folder, (to) => to === undefined || to === process.pid, (request) => {
    const asked = request as { readonly cmd?: string; readonly tab?: number; readonly query?: string }
    return asked.cmd === 'find' ? findIn(extension, asked.tab, asked.query ?? '') : extension(request)
  })
  const extension = (request: object): Promise<Reply> => new Promise((done) => {
    const id = next++
    const timer = setTimeout(() => { if (waiting.delete(id)) done({ ok: false, error: 'Chrome did not answer within 60 seconds.' }) }, 60_000)
    waiting.set(id, (reply) => { clearTimeout(timer); done(reply) })
    tell({ ...request, id })
  })
  const beat = (): void => {
    if (!existsSync(wrapperPath())) { rmSync(join(folder, 'alive'), { force: true }); rmSync(card, { force: true }); process.exit(0) }
    writeFileSync(join(folder, 'alive'), String(process.pid))
    if (me.label !== '') say()
    for (const file of readdirSync(folder)) {
      if (file.endsWith('.told') && Date.now() - statSync(join(folder, file)).mtimeMs > 300_000) rmSync(join(folder, file), { force: true })
    }
  }
  void extension({ cmd: 'ping' }).then((reply) => {
    const loaded = reply.result as { version?: string; id?: string } | undefined
    if (!reply.ok || (loaded?.id !== undefined && loaded.id !== EXTENSION_ID)) return
    let onDisk: string | undefined
    try { onDisk = (JSON.parse(readFileSync(join(extensionFolder(), 'manifest.json'), 'utf8')) as { version?: string }).version } catch { return }
    if (onDisk !== undefined && loaded?.version !== onDisk) tell({ id: next++, cmd: 'reload' })
  })
  beat()
  setInterval(beat, 5_000)
  watch(folder, pick)
  setInterval(pick, 1_000)
  pick()
}

const percent = (part: number, whole: number): number => whole === 0 ? 0 : Math.round((part / whole) * 100)

async function launchTest(name: string, folder: string, conversation: TestBrowserRequest['conversation'], previous?: Profile['pid']): Promise<Profile> {
  const label = `${TEST_PREFIX}${name}`
  const launch = join(folder, `${randomUUID()}.launch`)
  try {
    mkdirSync(folder, { recursive: true })
    writeFileSync(`${launch}.part`, JSON.stringify({ name, conversation, previous }))
    renameSync(`${launch}.part`, launch)
    for (let waited = 0; waited < 15 * 60_000; waited += 500) {
      if (conversation !== undefined && conversationTestName(conversation, folder, name) !== name) throw new Error('This test browser belongs to another project or account profile.')
      const open = profiles(folder).find((one) => one.label === label && one.pid !== previous)
      if (open !== undefined) return open
      const fetching = downloading()
      if (fetching?.error !== undefined && waited > 2_000) throw new Error(`Camoufox did not download: ${fetching.error}.`)
      if (waited >= 60_000 && fetching === undefined) break
      await new Promise((done) => setTimeout(done, 500))
    }
    const fetching = downloading()
    if (fetching !== undefined) throw new Error(`Camoufox is still downloading, ${percent(fetching.received, fetching.total)}%. Try opening the profile again.`)
    let log = ''
    try { log = readFileSync(testLog(name), 'utf8').trim().split('\n').at(-1) ?? '' } catch { /* A driver may never have started. */ }
    throw new Error(`${label} could not start${log === '' ? '.' : `: ${log}`}`)
  } finally {
    rmSync(launch, { force: true })
    rmSync(`${launch}.part`, { force: true })
  }
}

/** Closes a test browser; its profile stays for next time. */
export async function stopTest(name: string, folder: string = browserFolder()): Promise<{ readonly ok: boolean; readonly said: string }> {
  const label = `${TEST_PREFIX}${name}`
  const open = profiles(folder).find((one) => one.label === label)
  if (open === undefined) return { ok: true, said: `${label} is not open.` }
  const reply = await askTest(name, { cmd: 'quit' }, folder)
  if (!reply.ok) return { ok: false, said: reply.error ?? 'It did not close.' }
  for (let waited = 0; waited < 10_000; waited += 250) {
    if (!profiles(folder).some((one) => one.label === label)) return { ok: true, said: `Closed ${label}. Its profile stays.` }
    await new Promise((done) => setTimeout(done, 250))
  }
  return { ok: false, said: `${label} did not close within 10 seconds.` }
}

const NOT_CONNECTED = (): string => `The GeckIt Browser extension is not connected to Chrome. Ask the person to add it from the Chrome Web Store, ${BROWSER_STORE_URL}, or to load it unpacked from ${extensionFolder()} in chrome://extensions with Developer mode on. If it is already there, Chrome may be closed.`

/** The profiles whose host said who it is within the last 15 s. */
export function profiles(folder: string = browserFolder()): Profile[] {
  const where = join(folder, 'hosts')
  let files: string[]
  try { files = readdirSync(where).filter((one) => one.endsWith('.json')) } catch { return [] }
  return files.flatMap((one) => {
    try {
      const said = JSON.parse(readFileSync(join(where, one), 'utf8')) as Profile
      return Date.now() - said.t <= 15_000 ? [{ ...said, label: currentProfile(said.label) }] : []
    } catch { return [] }
  })
}

/** A Chrome profile on this computer, as Chrome's own Local State lists it. */
export interface ChromeProfile { readonly app: string; readonly folder: string; readonly dir: string; readonly name: string; readonly email: string; readonly extension: boolean }

const CHROMES: readonly (readonly [string, string])[] = [['Google/Chrome', 'Google Chrome'], ['Google/Chrome Beta', 'Google Chrome Beta'], ['Google/Chrome Canary', 'Google Chrome Canary'], ['Chromium', 'Chromium']]
const LINUX_CHROMES: readonly (readonly [string, string])[] = [['google-chrome', 'google-chrome'], ['google-chrome-beta', 'google-chrome-beta'], ['chromium', 'chromium']]

export function chromeProfiles(platform: NodeJS.Platform = process.platform, root: string = homedir()): ChromeProfile[] {
  const where = platform === 'darwin' ? CHROMES.map(([dir, app]) => [join(root, 'Library', 'Application Support', dir), app] as const)
    : platform === 'linux' ? LINUX_CHROMES.map(([dir, app]) => [join(root, '.config', dir), app] as const) : []
  return where.flatMap(([folder, app]) => {
    let cache: Record<string, { name?: string; user_name?: string }>
    try { cache = (JSON.parse(readFileSync(join(folder, 'Local State'), 'utf8')) as { profile: { info_cache: typeof cache } }).profile.info_cache } catch { return [] }
    return Object.entries(cache).map(([dir, one]) => {
      const has = ['Secure Preferences', 'Preferences'].some((file) => {
        try { return [EXTENSION_ID, ...STORE_EXTENSION_IDS].some((id) => readFileSync(join(folder, dir, file), 'utf8').includes(`"${id}"`)) } catch { return false }
      })
      return { app, folder, dir, name: one.name ?? dir, email: one.user_name ?? '', extension: has }
    })
  })
}

const matches = (profile: ChromeProfile, named: string): boolean => [profile.email, profile.name, profile.dir, aboutOf(browserFolder(), profile.email || profile.name).name ?? ''].some((one) => one !== '' && one.toLowerCase().includes(named.toLowerCase()))

/** Opens a window of a Chrome profile, so a profile that has the extension but is closed can be worked in. */
async function startProfile(named: string | undefined): Promise<{ readonly ok: boolean; readonly said: string }> {
  if (named === undefined) return { ok: false, said: 'Give the profile: its email or name from geckit browser profiles.' }
  const found = chromeProfiles().filter((one) => matches(one, named))
  const profile = found[0]
  if (profile === undefined || found.length > 1) return { ok: false, said: `${found.length === 0 ? 'No' : 'More than one'} Chrome profile matches ${named}. Run geckit browser profiles.` }
  if (!profile.extension) return { ok: false, said: `${profile.name} does not have GeckIt Browser. Ask the person to add it there from the Chrome Web Store, ${BROWSER_STORE_URL}, or unpacked from ${extensionFolder()}.` }
  const label = profile.email || profile.name
  if (profiles().some((one) => one.label === label)) return { ok: true, said: `${label} is already open.` }
  const child = process.platform === 'darwin'
    ? spawn('open', ['-na', profile.app, '--args', `--profile-directory=${profile.dir}`], { detached: true, stdio: 'ignore' })
    : spawn(profile.app, [`--profile-directory=${profile.dir}`], { detached: true, stdio: 'ignore' })
  child.on('error', () => undefined)
  child.unref()
  for (let waited = 0; waited < 40_000; waited += 500) {
    if (profiles().some((one) => one.label === label)) return { ok: true, said: `${label} is open and connected.` }
    await new Promise((done) => setTimeout(done, 500))
  }
  return { ok: false, said: `Opened ${profile.name}, but GeckIt Browser did not connect from it within 40 seconds.` }
}

export async function openTest(name: string, conversation?: TestBrowserRequest['conversation']): Promise<{ readonly ok: boolean; readonly said: string }> {
  const reply = await askTest(name, { cmd: 'start', ...(conversation === undefined ? {} : { conversation }) })
  return reply.ok ? { ok: true, said: `${TEST_PREFIX}${name} is open.` } : { ok: false, said: reply.error ?? 'The test browser refused.' }
}

const incognitoText = (host: Profile): string => host.incognito === undefined ? '' : !host.incognito.allowed ? ', Incognito not allowed' : `, Incognito allowed, ${host.incognito.tabs} Incognito tabs`

function listProfiles(): string {
  const known = profiles()
  const last = [...known].sort((a, b) => b.focused - a.focused)[0]
  const chrome = chromeProfiles()
  const folder = browserFolder()
  const described = (label: string, own: string | undefined, line: string): string => {
    const description = own ?? aboutOf(folder, label).description
    return description ? `${line}\n${''.padEnd(35)}for: ${description}` : line
  }
  const lines = chrome.map((one) => {
    const label = one.email || one.name
    const open = known.find((host) => host.label === one.email && one.email !== '')
    const state = !one.extension ? 'no GeckIt Browser' : open !== undefined ? `open, ${open.tabs.length} tabs${open === last ? ', used last' : ''}${incognitoText(open)}` : known.length === 0 && fresh(folder) ? 'GeckIt Browser, an older one that does not say whether it is open: reload it in chrome://extensions' : 'GeckIt Browser, closed: start opens it'
    const name = open?.name || aboutOf(folder, label).name || one.name
    return described(label, open?.description, `${label.padEnd(34)} ${name.padEnd(20)} ${state}`)
  })
  const unnamed = known.filter((host) => testName(host.label) === undefined && !chrome.some((one) => one.email === host.label)).map((host) => described(host.label, host.description, `${host.label.padEnd(34)} ${(host.name ?? '').padEnd(20)} open, ${host.tabs.length} tabs${host === last ? ', used last' : ''}${incognitoText(host)}`))
  const testing = testBrowsersState()
  const tests = testing.profiles.map((one) => {
    const open = known.find((host) => host.label === `${TEST_PREFIX}${one.name}`)
    const shown = !isServer() ? '' : presentationNow(testingFolder(), profilesFolder(), one.name) === 'desktop' ? ', server desktop' : `, as before (profiles device ${one.name} --desktop)`
    return `${`${TEST_PREFIX}${one.name}`.padEnd(34)} ${'Camoufox'.padEnd(20)} ${open !== undefined ? `open, ${open.tabs.length} tabs` : 'closed: start opens it'}${shown}${one.note === undefined ? '' : `, ${one.note}`}`
  })
  return [...lines, ...unnamed, ...tests].join('\n') || 'No Chrome profile found.'
}

/** Which profile a request goes to: the one that owns its tab, the one asked for by name, or the one the person used last. */
export function pickProfile(known: readonly Profile[], request: { readonly tab?: number }, asked?: string): Profile | string {
  const named = asked === undefined ? undefined : currentProfile(asked)
  if (named !== undefined) {
    const exact = known.find((one) => one.label.toLowerCase() === named.toLowerCase())
    if (exact !== undefined) return exact
    const byName = known.filter((one) => one.name !== undefined && one.name !== '' && one.name.toLowerCase() === named.toLowerCase())
    if (byName.length === 1 && byName[0] !== undefined) return byName[0]
    if (named.startsWith(TEST_PREFIX)) return `${named} is not open. Run geckit browser start ${named}.`
    const emails = chromeProfiles().filter((one) => matches(one, named)).map((one) => one.email)
    const match = known.filter((one) => one.label.toLowerCase().includes(named.toLowerCase()) || emails.includes(one.label))
    if (match.length === 1 && match[0] !== undefined) return match[0]
    return `${match.length === 0 ? 'No' : 'More than one'} Chrome profile matches ${named}. Profiles: ${known.map((one) => one.label).join(', ')}.`
  }
  if (request.tab !== undefined) {
    const owner = known.find((one) => one.tabs.includes(request.tab as number))
    if (owner !== undefined) return owner
    if (known.length > 1) return `No tab ${request.tab} in any Chrome profile. Run geckit browser pages for the current ids.`
  }
  const own = known.filter((one) => testName(one.label) === undefined)
  return [...(own.length > 0 ? own : known)].sort((a, b) => b.focused - a.focused)[0] ?? 'No Chrome profile is connected.'
}

export async function askTest(name: string, request: TestBrowserRequest, folder: string = browserFolder()): Promise<Reply> {
  if (!existsSync(wrapperPath())) return { ok: false, error: 'Chrome through GeckIt is off. Turn it on in GeckIt Settings > Web Browser.' }
  if (!validTestName(name)) return { ok: false, error: 'Name the test profile geckit:<name>, with lowercase letters, digits and hyphens, such as geckit:store.' }
  const label = `${TEST_PREFIX}${name}`
  const opensTab = ['start', 'open', 'view-open'].includes(request.cmd)
  try {
    let open = profiles(folder).find((one) => one.label === label)
    if (opensTab) {
      if (request.conversation !== undefined && conversationTestName(request.conversation, folder, name) !== name) return { ok: false, error: 'This test browser belongs to another project or account profile.' }
      open ??= await launchTest(name, folder, request.conversation)
      if (open.engine !== 'camoufox') return { ok: false, error: `Close the older ${label} browser window and try again.` }
    }
    if (open === undefined) return { ok: false, error: `${label} is not open.` }
    const reply = await ask(request, folder, open.pid, true)
    if (!opensTab || reply.error !== TEST_BROWSER_CLOSING) return reply
    const next = await launchTest(name, folder, request.conversation, open.pid)
    return ask(request, folder, next.pid, true)
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
}

/** Leaves a request the GeckIt service answers, outside any sandbox: making an account profile, or a sign-in link. */
async function askService(kind: 'account' | 'signin' | 'device', request: object, folder: string = browserFolder()): Promise<Reply & Partial<TabHandoffLink>> {
  if (!existsSync(wrapperPath())) return { ok: false, error: 'Chrome through GeckIt is off. Turn it on in GeckIt Settings > Web Browser.' }
  const file = join(folder, `${randomUUID()}.${kind}`)
  try {
    mkdirSync(folder, { recursive: true })
    writeFileSync(`${file}.part`, JSON.stringify(request))
    renameSync(`${file}.part`, file)
  } catch { return { ok: false, error: `This sandbox may not write to ${folder}. GeckIt's own conversations may; elsewhere ask the person to allow writing there.` } }
  for (let waited = 0; waited < 20_000; waited += 100) {
    await new Promise((done) => setTimeout(done, 100))
    try {
      const told = JSON.parse(readFileSync(`${file}.told`, 'utf8')) as Reply & Partial<TabHandoffLink>
      rmSync(`${file}.told`, { force: true })
      return told
    } catch { continue }
  }
  rmSync(file, { force: true })
  return { ok: false, error: 'The GeckIt service did not answer. Is GeckIt running?' }
}

async function accountCommand(rest: readonly string[]): Promise<{ readonly ok: boolean; readonly said: string }> {
  const [how, named, ...more] = rest
  const name = testName(named ?? '') ?? named ?? ''
  const note = how === 'note' ? more.join(' ') : option(rest, '--note') ?? ''
  if (!validTestName(name)) return { ok: false, said: 'Name the profile with lowercase letters, digits and hyphens, such as github-work.' }
  if (how === 'create' && testBrowsersState().profiles.some((one) => one.name === name)) return { ok: false, said: `${TEST_PREFIX}${name} already exists. Change its description with geckit browser profiles note ${name} "<text>".` }
  if (how === 'note' && !testBrowsersState().profiles.some((one) => one.name === name)) return { ok: false, said: `There is no ${TEST_PREFIX}${name}. Make it with geckit browser profiles create ${name}.` }
  const told = await askService('account', { name, note, create: how === 'create' })
  if (!told.ok) return { ok: false, said: told.error ?? 'The profile was not made.' }
  return { ok: true, said: how === 'create' ? `Made ${TEST_PREFIX}${name}${note.trim() === '' ? '' : ` for ${note.trim()}`}. It is signed in to nothing yet: geckit browser signin ${name} gives the person a link to sign in.` : note.trim() === '' ? `${TEST_PREFIX}${name} has no description now.` : `${TEST_PREFIX}${name} is now described as ${note.trim()}.` }
}

async function deviceCommand(rest: readonly string[]): Promise<{ readonly ok: boolean; readonly said: string }> {
  const named = rest.slice(1).find((one) => !one.startsWith('--'))
  const name = testName(named ?? '') ?? named ?? ''
  if (!rest.includes('--desktop') || !validTestName(name)) return { ok: false, said: 'Give the profile to move, such as geckit browser profiles device zabookni --desktop.' }
  const told = await askService('device', { name })
  return told.ok ? { ok: true, said: (told as Reply & { readonly said?: string }).said ?? '' } : { ok: false, said: told.error ?? 'The profile was not moved.' }
}

async function signInCommand(rest: readonly string[]): Promise<{ readonly ok: boolean; readonly said: string }> {
  const named = rest[0] ?? ''
  const name = testName(named) ?? named
  if (!validTestName(name)) return { ok: false, said: 'Give the profile to sign in to, such as geckit browser signin github-work.' }
  if (rest.includes('--tab')) {
    if (rest.length !== 3 || rest[1] !== '--tab') return { ok: false, said: 'Use geckit browser signin <profile> --tab <id>.' }
    const tab = Number(option(rest, '--tab'))
    const conversation = requestingSession()
    if (!Number.isSafeInteger(tab) || tab <= 0 || conversation === undefined) return { ok: false, said: 'Give the tab ID from geckit browser pages in the conversation that opened it.' }
    const told = await askService('signin', { name, tab, conversation })
    if (!told.ok || told.link === undefined) return { ok: false, said: told.error ?? 'No link was made.' }
    return { ok: true, said: `${told.link}
Give this link only to the person in a private conversation. It opens the existing tab once within 15 minutes. Ask them to press Done. ${told.paused === true ? 'GeckIt paused this goal. The person can resume it after returning the tab.' : 'GeckIt resumes this conversation when Done returns the tab.'} End the turn without a timer or polling.` }
  }
  if (rest.length !== 1) return { ok: false, said: 'Use geckit browser signin <profile> [--tab <id>].' }
  if (!testBrowsersState().profiles.some((one) => one.name === name)) return { ok: false, said: `There is no ${TEST_PREFIX}${name}. Make it first with geckit browser profiles create ${name}.` }
  const told = await askService('signin', { name })
  if (!told.ok || told.link === undefined) return { ok: false, said: told.error ?? 'No link was made.' }
  const minutes = Math.round(((told.expires ?? Date.now()) - Date.now()) / 60_000)
  return { ok: true, said: `${told.link}
Give the person this link. It opens in GeckIt paired with this computer, once, within ${minutes} minutes, and shows ${TEST_PREFIX}${name} live so they sign in themselves. Ask them to close that view with Done when they finish.` }
}

async function signInDone(named: string | undefined): Promise<{ readonly ok: boolean; readonly said: string }> {
  const name = testName(named ?? '') ?? named ?? ''
  if (requestingSession() !== undefined) return { ok: false, said: 'Ask the person to close the sign-in view in GeckIt. Their sign-in stays saved.' }
  const reply = await askTest(name, { cmd: 'view-close' })
  if (!reply.ok && reply.error !== `${TEST_PREFIX}${name} is not open.`) return { ok: false, said: reply.error ?? 'The sign-in view did not close.' }
  return { ok: true, said: `${TEST_PREFIX}${name} is saved with its sign-in on this computer. Use it with --profile ${TEST_PREFIX}${name}.` }
}

async function ask(request: object, folder: string = browserFolder(), to?: number, managed = false): Promise<Reply> {
  if (!existsSync(wrapperPath())) return { ok: false, error: 'Chrome through GeckIt is off. Turn it on in GeckIt Settings > Web Browser.' }
  if (!managed && !fresh(folder) && profiles(folder).length === 0) return { ok: false, error: NOT_CONNECTED() }
  const name = to === undefined ? randomUUID() : `${randomUUID()}.${to}`
  const asked = join(folder, `${name}.ask`)
  try {
    writeFileSync(`${asked}.part`, JSON.stringify(request))
    renameSync(`${asked}.part`, asked)
  } catch { return { ok: false, error: `This sandbox may not write to ${folder}, where requests for Chrome are left. GeckIt's own Codex conversations may; elsewhere ask the person to allow writing there.` } }
  const told = join(folder, `${name}.told`)
  return new Promise((resolve, reject) => {
    const cleanup = (): void => { watcher?.close(); clearInterval(poll); clearTimeout(deadline) }
    const check = (): void => {
      if (!existsSync(told)) {
        if (!managed || existsSync(join(folder, 'hosts', `${to}.json`))) return
        cleanup()
        const pending = existsSync(asked)
        rmSync(asked, { force: true })
        resolve({ ok: false, error: pending ? TEST_BROWSER_CLOSING : 'The test browser closed before confirming the action.' })
        return
      }
      cleanup()
      try {
        const reply = JSON.parse(readFileSync(told, 'utf8')) as Reply
        rmSync(told, { force: true })
        resolve(reply)
      } catch (error) { reject(error) }
    }
    let watcher: ReturnType<typeof watch> | undefined
    const poll = setInterval(check, 100)
    const deadline = setTimeout(() => {
      cleanup()
      rmSync(asked, { force: true })
      resolve({ ok: false, error: 'The GeckIt Browser bridge did not answer within 70 seconds.' })
    }, 70_000)
    try {
      watcher = watch(folder, { persistent: false }, (_event, file) => { if (file === null || file === `${name}.told`) check() })
      watcher.on('error', () => { watcher?.close(); watcher = undefined })
    } catch { /* Poll if the file watcher is unavailable. */ }
    check()
  })
}

export const BROWSER_HELP = `geckit browser: the person's own Chrome, through the GeckIt Browser extension, and test browsers, Camoufox driven by GeckIt.

  profiles                      the Chrome profiles here: email, the name and what it is for as the person set them in GeckIt Browser, whether it is open, which was used last, whether Incognito is allowed;
                                then the test profiles, geckit:<name>, with their descriptions
  profiles create <name> [--note "<description>"]
                                make a test profile, such as github-work --note "GitHub as alex"; the description is optional;
                                any conversation may then use it with --profile geckit:<name>
  profiles note <name> "<description>"  change or clear its description
  profiles device <name> --desktop
                                on a Linux server, move a profile made before the desktop identity to it; sites see a new device
  profiles proxy <name>|--default <address>|direct|default [--user <username>]
                                the person routes a profile, or all of them, through an http, https or socks5 proxy;
                                with --user it asks for the password without echo and keeps it in GeckIt's secrets;
                                not for conversations
  profiles export <name> --output <file>
                                back up a closed test profile to a private .geckit-profile.gz archive
  profiles import <file> --name <new-name>
                                restore a new profile without overwriting an existing name
                                copy the archive yourself; paths belong to the computer executing the CLI
                                archives can contain sensitive website data; sign-ins and saved passwords
                                may need to be set up again on another computer
  signin <name>                 a link the person opens in GeckIt to see geckit:<name> live and sign in themselves
  signin <name> --tab <id>      a private HTTPS link the person opens once to take over your existing test tab
  signin <name> --done          outside conversations: close the manual sign-in tab, keeping the sign-in
  start <profile>               open a window of a profile that has GeckIt Browser but is closed
  start geckit                  start or reuse this conversation project test browser; no profile name needed
  start geckit:<name>           outside conversations: explicitly open a separate account profile
                                conversations may select only accounts configured by the person in
                                ~/.geckit/browser-state/test-project-profiles.json
  stop geckit:<name>            outside conversations: close a test browser; its profile stays
                                conversation tabs close on Done; the last tab closes the browser
  pages [--profile <name>]      tabs: id, title, url (* is the tab shown in its window), under each Chrome profile's email;
                                [incognito] marks Incognito tabs; popups show their opener; other owners' test tabs show [read-only]
  open <url> [--profile <name>] open a tab and wait for it to load; starts a closed test profile when named
  go <tab> <url>                load a url in the specified tab, including from New Incognito Tab
  close <tab>
  text <tab> [--max <n>]        the page's main text, 6000 characters unless --max
  read <tab> [--all]            headings and what can be clicked or typed into, as [ref] role "name"; 200 lines unless --all;
                                what is inside frames (payment forms, embedded editors) follows its --- frame --- line,
                                with refs such as 57.3 that every command takes
  find <tab> <what>             the lines of read that match a description, picked by a small local model
  click <tab> <ref> [--double|--right]
                                move the mouse to an element and click it, twice, or with the right button;
                                says which tab or dialog the click opened
  type <tab> <ref> <text> [--append]
                                click into a field, clear it and type the text key by key; --append types after what it holds
  key <tab> <key>               a key or a combination: Enter, Tab, Escape, Backspace, Delete, arrows, Home, End, PageUp,
                                PageDown, Space, F1-F12 or one character, after Meta+ (Cmd), Control+ (Ctrl), Alt+ (Option)
                                or Shift+, such as Meta+Enter, Meta+a, Shift+Tab, Control+Shift+k
  select <tab> <ref> <option>   choose an option of a list by the text it shows or its value
  upload <tab> <ref> <file>...  click the button or field that opens a file chooser and choose these files in it
  drop <tab> <ref> <file>...    drag these files from the computer onto an element, such as a drop zone
  download <tab> <ref> [-o <folder>]
                                click and wait for the download; prints the file's path, in ~/Downloads unless -o
  drag <tab> <ref> <ref>        press on an element, move onto another and release; drag and drop, reordering
  drag <tab> <ref> --by <dx>,<dy>
                                press and move by an offset in pixels: sliders, resizing, a map
  paste <tab> [<ref>] --text <text> | <image file>
                                put the text or image on the clipboard, paste it into the field with Cmd+V (Ctrl+V),
                                then put back what the clipboard held
  clipboard [-o <file>]         what was copied last: its text, or the path of a PNG of the image
  wait <tab> [--text <text>|--gone <text>|--url <part>|--load] [--timeout <s>]
                                until the text shows or goes away, the address holds the part, or the page has loaded;
                                15 seconds unless --timeout, up to 50
  dialog <tab> accept|dismiss [--text <answer>]
                                answer an alert, confirm, prompt or leave-page dialog the page opened; --text answers a prompt
  permission <tab> notifications|geolocation|camera|microphone|clipboard allow|block|ask
                                what the site may use, for its origin; only when the person asked for it
  scroll <tab> [<ref>|up|down]  bring an element into view, or a screen down or up
  eval <tab> <js>               run JavaScript in the page, - reads it from stdin; prints the value as JSON
  shot <tab> [<ref>] [-o <file>] a PNG of what the tab shows, or of one element at full resolution; GeckIt's pointer is hidden unless --pointer
  hover <tab> <ref>             move the mouse over an element, to see its hover state
  style <tab> <ref>             the element's computed style, values every element has left out
  view <tab> [--size <w>x<h>] [--phone] [--dark|--light] [--reduced-motion|--motion]
                                emulate a window size, a colour scheme or reduced motion in this tab; --reset ends it
  record <tab> [<ref>] [--click <ref>|--hover <ref>|--key <key>] [--for <ms>] [--slow <n>] [-o <folder>]
                                frames of an animation: starts, does the action, keeps recording --for 1500 ms of page time;
                                --slow 4 plays the page's animations four times slower; prints a sheet of up to 12 frames
                                with their times, a GIF, and the folder of every frame; <ref> crops the sheet and GIF to it
  status                        whether the extension is connected`

function tabOf(word: string | undefined): number {
  const id = Number(word)
  if (word === undefined || !Number.isInteger(id)) throw new Error('Give the tab id from geckit browser pages.')
  return id
}

const REF = /^\d+(\.\d+)?$/

function refOf(word: string | undefined): string {
  if (word === undefined || !REF.test(word)) throw new Error('Give the ref from geckit browser read, the number in brackets.')
  return word
}

function filesOf(words: readonly string[]): string[] {
  if (words.length === 0) throw new Error('Give the files, by their paths on this computer.')
  return words.map((one) => {
    const path = resolve(one.startsWith('~/') ? join(homedir(), one.slice(2)) : one)
    let file: boolean
    try { file = statSync(path).isFile() } catch { file = false }
    if (!file) throw new Error(`There is no file ${path}.`)
    return path
  })
}

const PERMISSION_KINDS = ['notifications', 'geolocation', 'camera', 'microphone', 'clipboard']

/** The system clipboard, read and written with the platform's own tools, so the browser pastes from it as a person's would. */
interface Clip { readonly text?: string; readonly png?: Buffer }

function hasProgram(name: string): boolean { try { execFileSync('sh', ['-c', `command -v ${name}`], { stdio: 'ignore' }); return true } catch { return false } }

/** A test browser on a server's virtual display keeps its clipboard there, which only xclip given that display reaches. */
const onDisplay = (display: string | undefined): { readonly env?: NodeJS.ProcessEnv } => display === undefined ? {} : { env: { ...process.env, DISPLAY: display } }

export function readClipboard(platform: NodeJS.Platform = process.platform, display?: string): Clip {
  if (platform === 'darwin') {
    const info = execFileSync('osascript', ['-e', 'clipboard info'], { encoding: 'utf8' })
    if (/«class PNGf»|TIFF picture/.test(info)) {
      const said = execFileSync('osascript', ['-e', 'the clipboard as «class PNGf»'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).trim()
      const hex = /«data PNGf([0-9A-F]+)»/i.exec(said)?.[1]
      if (hex !== undefined) return { png: Buffer.from(hex, 'hex') }
    }
    return { text: execFileSync('pbpaste', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }) }
  }
  if (display === undefined && hasProgram('wl-paste')) {
    const types = execFileSync('wl-paste', ['--list-types'], { encoding: 'utf8' }).split('\n')
    if (types.includes('image/png')) return { png: execFileSync('wl-paste', ['--type', 'image/png'], { maxBuffer: 256 * 1024 * 1024 }) }
    return { text: execFileSync('wl-paste', ['--no-newline'], { encoding: 'utf8' }) }
  }
  if (hasProgram('xclip')) {
    const own = onDisplay(display)
    let types: string[]
    try { types = execFileSync('xclip', ['-selection', 'clipboard', '-t', 'TARGETS', '-o'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], ...own }).split('\n') } catch { return { text: '' } }
    if (types.includes('image/png')) return { png: execFileSync('xclip', ['-selection', 'clipboard', '-t', 'image/png', '-o'], { maxBuffer: 256 * 1024 * 1024, ...own }) }
    return { text: execFileSync('xclip', ['-selection', 'clipboard', '-o'], { encoding: 'utf8', ...own }) }
  }
  throw new Error('Reading the clipboard here needs wl-paste or xclip.')
}

export function writeClipboard(clip: Clip, platform: NodeJS.Platform = process.platform, display?: string): void {
  if (platform === 'darwin') {
    if (clip.png === undefined) { execFileSync('pbcopy', { input: clip.text ?? '' }); return }
    const file = join(tmpdir(), `geckit-clip-${randomUUID()}.png`)
    writeFileSync(file, clip.png)
    try { execFileSync('osascript', ['-e', `set the clipboard to (read (POSIX file "${file}") as «class PNGf»)`]) } finally { rmSync(file, { force: true }) }
    return
  }
  const [program, ...args] = display === undefined && hasProgram('wl-copy') ? ['wl-copy', ...(clip.png === undefined ? [] : ['--type', 'image/png'])] : hasProgram('xclip') ? ['xclip', '-selection', 'clipboard', ...(clip.png === undefined ? [] : ['-t', 'image/png'])] : []
  if (program === undefined) throw new Error('Writing the clipboard here needs wl-copy or xclip.')
  execFileSync(program, args, { input: clip.png ?? clip.text ?? '', stdio: ['pipe', 'ignore', 'ignore'], timeout: 10_000, ...onDisplay(display) })
}

/** An image as PNG bytes for the clipboard: a PNG as it is, anything else converted by the system. */
function pngOf(file: string): Buffer {
  if (extname(file).toLowerCase() === '.png') return readFileSync(file)
  const out = join(tmpdir(), `geckit-clip-${randomUUID()}.png`)
  try {
    if (process.platform === 'darwin') execFileSync('sips', ['-s', 'format', 'png', file, '--out', out], { stdio: 'ignore' })
    else execFileSync('convert', [file, out], { stdio: 'ignore' })
    return readFileSync(out)
  } catch { throw new Error(`Could not turn ${basename(file)} into a PNG for the clipboard. Give a PNG.`) } finally { rmSync(out, { force: true }) }
}

/** Moves a finished download from GeckIt's folder to where the person keeps them, under its own name, never over another file. */
function keepDownload(from: string, name: string, folder: string): string {
  const safe = basename(name.replaceAll('\\', '/')) || 'download'
  const extension = extname(safe)
  for (const into of [folder, dirname(from)]) {
    try { mkdirSync(into, { recursive: true }) } catch { continue }
    for (let next = 0; next < 1000; next++) {
      const target = join(into, next === 0 ? safe : `${safe.slice(0, safe.length - extension.length)} (${next})${extension}`)
      if (existsSync(target)) continue
      try { renameSync(from, target); return target } catch { break }
    }
  }
  return from
}

const VALUED = ['--max', '-o', '--size', '--click', '--hover', '--key', '--for', '--slow', '--profile', '--note', '--secret', '--text', '--gone', '--url', '--timeout', '--by']

function option(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name)
  return at < 0 ? undefined : args[at + 1]
}

export async function browser(args: readonly string[]): Promise<{ readonly ok: boolean; readonly said: string }> {
  const [what, ...rest] = args
  if (what === undefined || what === 'help' || what === '--help') return { ok: true, said: BROWSER_HELP }
  if (what === 'profiles' && (rest[0] === 'create' || rest[0] === 'note')) return accountCommand(rest)
  if (what === 'profiles' && (rest[0] === 'export' || rest[0] === 'import')) return profileArchiveCommand(rest)
  if (what === 'profiles' && rest[0] === 'device') return deviceCommand(rest)
  if (what === 'profiles' && rest[0] === 'proxy') return proxyCommand(rest)
  if (what === 'profiles' && rest.length > 0) return { ok: false, said: `Unknown profiles command ${rest[0]}.\n\n${BROWSER_HELP}` }
  if (what === 'profiles') return { ok: true, said: listProfiles() }
  if (what === 'signin') return rest.includes('--done') && !rest.includes('--tab') ? signInDone(rest.find((one) => !one.startsWith('--'))) : signInCommand(rest)
  if (what === 'clipboard') {
    try {
      const clip = readClipboard(process.platform, process.env['DISPLAY'] === undefined ? profiles().find((one) => one.display !== undefined)?.display : undefined)
      if (clip.png === undefined) return { ok: true, said: clip.text === '' ? 'The clipboard is empty.' : clip.text ?? '' }
      const file = resolve(option(rest, '-o') ?? join(tmpdir(), `geckit-clipboard-${Date.now()}.png`))
      writeFileSync(file, clip.png)
      return { ok: true, said: `An image: ${file}` }
    } catch (error) { return { ok: false, said: error instanceof Error ? error.message : String(error) } }
  }
  const conversation = requestingSession()
  if (what === 'start' || what === 'stop') {
    try {
      const target = currentProfile(rest[0] ?? '')
      const test = target === TEST_BROWSER || target.startsWith(TEST_PREFIX)
      if (!test) return what === 'start' ? startProfile(rest[0]) : { ok: false, said: 'Give a test profile to stop.' }
      const name = conversation === undefined ? target.slice(TEST_PREFIX.length) : conversationTestName(conversation, browserFolder(), target.slice(TEST_PREFIX.length))
      if (what === 'start') return openTest(name, conversation)
      if (conversation !== undefined) return { ok: false, said: 'Move this conversation card to Done to release its test tabs; other conversations keep their browser.' }
      return stopTest(name)
    } catch (error) { return { ok: false, said: error instanceof Error ? error.message : String(error) } }
  }
  const words = rest.filter((one, at) => !(one.startsWith('--') || one === '-o') && !VALUED.includes(rest[at - 1] ?? ''))
  try {
    const request = (): TestBrowserRequest => {
      switch (what) {
        case 'status': return { cmd: 'ping' }
        case 'pages': return { cmd: 'pages' }
        case 'open': if (words[0] === undefined) throw new Error('Give the url.'); return { cmd: 'open', url: words[0] }
        case 'go': if (words[1] === undefined) throw new Error('Give the tab and the url.'); return { cmd: 'go', tab: tabOf(words[0]), url: words[1] }
        case 'close': return { cmd: 'close', tab: tabOf(words[0]) }
        case 'text': return { cmd: 'text', tab: tabOf(words[0]) }
        case 'read': return { cmd: 'read', tab: tabOf(words[0]) }
        case 'find': if (words.length < 2) throw new Error('Give the tab and what to find, in words.'); return { cmd: 'find', tab: tabOf(words[0]), query: words.slice(1).join(' ') }
        case 'click': return { cmd: 'click', tab: tabOf(words[0]), ref: refOf(words[1]), ...(rest.includes('--double') ? { count: 2 } : {}), ...(rest.includes('--right') ? { button: 'right' } : {}) }
        case 'type': {
          const secret = option(rest, '--secret')
          if (secret !== undefined) { if (words.length < 2) throw new Error('Give the tab and the ref of the password field.'); return { cmd: 'secret-key', tab: tabOf(words[0]), ref: refOf(words[1]) } }
          if (words.length < 3) throw new Error('Give the tab, the ref and the text.')
          return { cmd: 'type', tab: tabOf(words[0]), ref: refOf(words[1]), text: words.slice(2).join(' '), ...(rest.includes('--append') ? { append: true } : {}) }
        }
        case 'select': if (words.length < 3) throw new Error('Give the tab, the ref of the list and the option.'); return { cmd: 'select', tab: tabOf(words[0]), ref: refOf(words[1]), text: words.slice(2).join(' ') }
        case 'upload': case 'drop': return { cmd: what, tab: tabOf(words[0]), ref: refOf(words[1]), files: filesOf(words.slice(2)) }
        case 'download': {
          const folder = join(browserFolder(), 'downloads')
          mkdirSync(folder, { recursive: true })
          return { cmd: 'download', tab: tabOf(words[0]), ref: refOf(words[1]), folder }
        }
        case 'drag': {
          const by = option(rest, '--by')
          if (by !== undefined) {
            const moved = /^(-?\d+),(-?\d+)$/.exec(by)
            if (moved === null) throw new Error('Give --by as <dx>,<dy> in pixels, such as 120,0.')
            return { cmd: 'drag', tab: tabOf(words[0]), ref: refOf(words[1]), offset: { x: Number(moved[1]), y: Number(moved[2]) } }
          }
          if (words[2] === undefined) throw new Error('Give the ref to drag onto, or --by <dx>,<dy>.')
          return { cmd: 'drag', tab: tabOf(words[0]), ref: refOf(words[1]), to: refOf(words[2]) }
        }
        case 'paste': {
          const ref = words[1] !== undefined && REF.test(words[1]) ? words[1] : undefined
          const image = words[ref === undefined ? 1 : 2]
          if (option(rest, '--text') === undefined && image === undefined) throw new Error('Give --text <text> or an image file to paste.')
          if (image !== undefined) filesOf([image])
          return { cmd: 'paste', tab: tabOf(words[0]), ...(ref === undefined ? {} : { ref }) }
        }
        case 'wait': {
          const seconds = Number(option(rest, '--timeout') ?? 15)
          if (!(seconds > 0 && seconds <= 50)) throw new Error('--timeout takes 1 to 50 seconds.')
          const text = option(rest, '--text')
          const gone = option(rest, '--gone')
          const url = option(rest, '--url')
          const load = rest.includes('--load') || (text === undefined && gone === undefined && url === undefined)
          return { cmd: 'wait', tab: tabOf(words[0]), ms: seconds * 1000, load, ...(text === undefined ? {} : { text }), ...(gone === undefined ? {} : { gone }), ...(url === undefined ? {} : { url }) }
        }
        case 'dialog': {
          if (words[1] !== 'accept' && words[1] !== 'dismiss') throw new Error('Give the tab and accept or dismiss.')
          const text = option(rest, '--text')
          return { cmd: 'dialog', tab: tabOf(words[0]), accept: words[1] === 'accept', ...(text === undefined ? {} : { text }) }
        }
        case 'permission': {
          const [, kind, setting] = words
          if (kind === undefined || setting === undefined || !PERMISSION_KINDS.includes(kind) || !['allow', 'block', 'ask'].includes(setting)) throw new Error(`Give the tab, one of ${PERMISSION_KINDS.join(', ')}, and allow, block or ask.`)
          return { cmd: 'permission', tab: tabOf(words[0]), kind, setting }
        }
        case 'key': if (words[1] === undefined) throw new Error('Give the tab and the key.'); return { cmd: 'key', tab: tabOf(words[0]), key: words[1] }
        case 'scroll': {
          const where = words[1] ?? 'down'
          return REF.test(where) ? { cmd: 'scroll', tab: tabOf(words[0]), ref: where } : { cmd: 'scroll', tab: tabOf(words[0]), by: where === 'up' ? -1 : 1 }
        }
        case 'eval': {
          const code = words[1] === '-' ? readFileSync(0, 'utf8') : words.slice(1).join(' ')
          if (code.trim() === '') throw new Error('Give the JavaScript to run.')
          return { cmd: 'eval', tab: tabOf(words[0]), code }
        }
        case 'shot': return { cmd: 'shot', tab: tabOf(words[0]), ...(words[1] === undefined ? {} : { ref: refOf(words[1]) }), pointer: rest.includes('--pointer') }
        case 'hover': return { cmd: 'hover', tab: tabOf(words[0]), ref: refOf(words[1]) }
        case 'style': return { cmd: 'style', tab: tabOf(words[0]), ref: refOf(words[1]) }
        case 'view': {
          if (rest.includes('--reset')) return { cmd: 'view', tab: tabOf(words[0]), reset: true }
          const size = option(rest, '--size')
          const measured = size === undefined ? undefined : /^(\d+)x(\d+)$/.exec(size)
          if (size !== undefined && measured === null) throw new Error('Give the size as <width>x<height>, such as 1280x800.')
          const set: NonNullable<TestBrowserRequest['set']> = {
            ...(rest.includes('--phone') ? { width: 390, height: 844, phone: true } : {}),
            ...(measured ? { width: Number(measured[1]), height: Number(measured[2]), phone: false } : {}),
            ...(rest.includes('--dark') ? { scheme: 'dark' } : rest.includes('--light') ? { scheme: 'light' } : {}),
            ...(rest.includes('--reduced-motion') ? { motion: 'reduce' } : rest.includes('--motion') ? { motion: 'no-preference' } : {}),
          }
          if (Object.keys(set).length === 0) throw new Error('Give what to emulate: --size, --phone, --dark, --light, --reduced-motion, --motion, or --reset.')
          return { cmd: 'view', tab: tabOf(words[0]), set }
        }
        case 'record': {
          const ms = Number(option(rest, '--for') ?? 1500)
          const slow = Number(option(rest, '--slow') ?? 1)
          if (!(ms > 0 && ms * slow <= 20_000)) throw new Error('Record from 1 ms up to 20 seconds of real time, --for times --slow.')
          if (!(slow >= 1 && slow <= 20)) throw new Error('--slow takes 1 to 20.')
          const click = option(rest, '--click')
          const hover = option(rest, '--hover')
          const key = option(rest, '--key')
          const then = click !== undefined ? { cmd: 'click', ref: refOf(click) } : hover !== undefined ? { cmd: 'hover', ref: refOf(hover) } : key !== undefined ? { cmd: 'key', key } : undefined
          return { cmd: 'record', tab: tabOf(words[0]), ms, slow, pointer: rest.includes('--pointer'), ...(words[1] === undefined ? {} : { ref: refOf(words[1]) }), ...(then === undefined ? {} : { then }) }
        }
        default: throw new Error(`Unknown command ${what}.\n\n${BROWSER_HELP}`)
      }
    }
    const asked = { ...request(), ...(conversation === undefined ? {} : { conversation }) }
    const known = profiles()
    const given = option(rest, '--profile')
    const selected = given === undefined ? undefined : currentProfile(given)
    const named = selected === TEST_BROWSER || (conversation !== undefined && selected?.startsWith(TEST_PREFIX) === true) ? `${TEST_PREFIX}${conversationTestName(conversation ?? '', browserFolder(), selected?.slice(TEST_PREFIX.length))}` : selected
    const scoped = known.filter((one) => {
      if (!one.label.startsWith(TEST_PREFIX) || conversation === undefined) return true
      try { return one.label === `${TEST_PREFIX}${conversationTestName(conversation, browserFolder(), testName(one.label))}` } catch { return false }
    })
    if (asked.cmd === 'open' && named !== undefined && named.startsWith(TEST_PREFIX)) {
      const reply = await askTest(named.slice(TEST_PREFIX.length), asked)
      return reply.ok ? { ok: true, said: shown(what, rest, words, reply.result) } : { ok: false, said: reply.error ?? 'The test browser refused.' }
    }
    const send = (request: TestBrowserRequest, target?: Profile): Promise<Reply> => {
      const name = target === undefined ? undefined : testName(target.label)
      return name === undefined ? ask(request, browserFolder(), target?.pid) : askTest(name, request)
    }
    if (asked.cmd === 'pages' && scoped.length > 1 && named === undefined) {
      const replies = await Promise.all(scoped.map(async (one) => ({ one, reply: await send(asked, one) })))
      const failed = replies.find((one) => !one.reply.ok)
      if (failed !== undefined) return { ok: false, said: `${failed.one.label}: ${failed.reply.error ?? 'Chrome refused.'}` }
      return { ok: true, said: replies.map(({ one, reply }) => `${one.label}\n${shown(what, rest, words, reply.result)}`).join('\n\n') }
    }
    if (asked.tab !== undefined && known.some((one) => one.label.startsWith(TEST_PREFIX) && one.tabs.includes(asked.tab as number)) && !scoped.some((one) => one.tabs.includes(asked.tab as number))) return { ok: false, said: 'This test tab belongs to another project or an unowned legacy browser.' }
    const target = known.length === 0 && !named?.startsWith(TEST_PREFIX) ? undefined : pickProfile(scoped, asked, named)
    if (typeof target === 'string') return { ok: false, said: target }
    let reply: Reply
    if (asked.cmd === 'paste') {
      const text = option(rest, '--text')
      const image = words.slice(1).find((one) => !REF.test(one))
      const display = typeof target === 'object' ? target?.display : undefined
      const saved = readClipboard(process.platform, display)
      writeClipboard(text !== undefined ? { text } : { png: pngOf(filesOf([image ?? ''])[0] ?? '') }, process.platform, display)
      try { reply = await send(asked, target) } finally {
        await new Promise((done) => setTimeout(done, 300))
        writeClipboard(saved, process.platform, display)
      }
    } else reply = await send(asked, target)
    if (!reply.ok) return { ok: false, said: reply.error ?? 'Chrome refused.' }
    if (asked.cmd === 'download') {
      const got = reply.result as { guid: string; name: string; bytes?: number }
      const file = keepDownload(join(browserFolder(), 'downloads', got.guid), got.name, resolve(option(rest, '-o') ?? join(homedir(), 'Downloads')))
      return { ok: true, said: `Downloaded ${file}${got.bytes === undefined ? '' : `, ${got.bytes} bytes`}.` }
    }
    if (asked.cmd === 'secret-key') {
      const field = reply.result as { origin: string; field: string; password: boolean; endpointKey: string; keyId: string }
      const sealed = await askSecrets({ op: 'fill', name: option(rest, '--secret'), origin: field.origin, field: field.field, password: field.password, endpointKey: field.endpointKey })
      if (!sealed.ok) return { ok: false, said: sealed.error ?? 'The secrets broker refused.' }
      const typed = await send({ cmd: 'type-secret', ...(asked.tab === undefined ? {} : { tab: asked.tab }), ...(asked.ref === undefined ? {} : { ref: asked.ref }), keyId: field.keyId, ...(sealed.sealed === undefined ? {} : { sealed: sealed.sealed as NonNullable<TestBrowserRequest['sealed']> }), ...(conversation === undefined ? {} : { conversation }) }, target)
      if (!typed.ok) return { ok: false, said: typed.error ?? 'Chrome refused.' }
      return { ok: true, said: `Typed ${option(rest, '--secret') ?? 'the secret'} into the field. Its value is not shown to you.` }
    }
    return { ok: true, said: [shown(what, rest, words, reply.result), ...notes(words[0] ?? '', reply.result)].join('\n') }
  } catch (error) { return { ok: false, said: error instanceof Error ? error.message : String(error) } }
}

/** What an action set off besides itself: a tab or popup the page opened, or a dialog waiting for an answer. */
export function notes(tab: string, result: unknown): string[] {
  if (result === null || typeof result !== 'object') return []
  const { opened, dialog } = result as { opened?: (Page & { id: number })[]; dialog?: { type: string; message: string; prompt?: string } }
  return [
    ...(opened ?? []).map((one) => `It opened tab ${one.id}: ${one.title || 'untitled'}  ${one.url}`),
    ...(dialog === undefined ? [] : [`The page opened ${dialog.type === 'alert' ? 'an' : 'a'} ${dialog.type} dialog: "${dialog.message}"${dialog.prompt ? `, its answer field holding "${dialog.prompt}"` : ''}. Nothing else works in tab ${tab} until it is answered: geckit browser dialog ${tab} accept or dismiss.`]),
  ]
}

interface Page { readonly title: string; readonly url: string }

function shown(what: string, args: readonly string[], words: readonly string[], result: unknown): string {
  switch (what) {
    case 'status': { const known = profiles(); const version = (result as { version: string }).version; return `Connected, ${version.startsWith('Camoufox') ? version : `extension ${version}`}${known.length > 1 ? `, in ${known.length} Chrome profiles: ${known.map((one) => one.label).join(', ')}` : ''}.` }
    case 'pages': return (result as (Page & { id: number; active: boolean; opener?: number; readOnly?: boolean; incognito?: boolean })[]).map((one) => {
      const incognito = one.incognito ? '  [incognito]' : ''
      const readOnly = one.readOnly ? '  [read-only]' : ''
      const opener = one.opener === undefined ? '' : `  (opened by ${one.opener})`
      return `${one.active ? '*' : ' '} ${String(one.id).padEnd(10)} ${one.title.slice(0, 70)}  ${one.url}${incognito}${readOnly}${opener}`
    }).join('\n')
    case 'open': case 'go': { const page = result as Page & { id: number }; return `${page.id}  ${page.title}  ${page.url}` }
    case 'close': return 'Closed.'
    case 'text': {
      const page = result as Page & { text: string }
      const max = Number(option(args, '--max') ?? 6000)
      const more = page.text.length - max
      return `${page.title}\n${page.url}\n\n${page.text.slice(0, max)}${more > 0 ? `\n\n... ${more} more characters, --max ${page.text.length} shows them` : ''}`
    }
    case 'read': case 'find': {
      const page = result as Page & { lines: string[]; note?: string }
      const limit = what === 'read' && !args.includes('--all') ? 200 : page.lines.length
      const more = page.lines.length - limit
      return [`${page.title}`, page.url, ...(page.note === undefined ? [] : [page.note]), '', ...page.lines.slice(0, limit), ...(more > 0 ? [`... ${more} more lines, --all shows them, find narrows them`] : []), ...(page.lines.length === 0 ? ['Nothing matches.'] : [])].join('\n')
    }
    case 'click': return `${args.includes('--double') ? 'Double-clicked' : args.includes('--right') ? 'Right-clicked' : 'Clicked'} ${(result as { clicked: string }).clicked}.`
    case 'select': return `Chose ${(result as { typed: string }).typed}.`
    case 'upload': { const done = result as { chosen: number; into: string }; return `Chose ${done.chosen} file${done.chosen === 1 ? '' : 's'} in the file chooser of ${done.into}. Check the page shows them.` }
    case 'drop': { const done = result as { dropped: number; onto: string }; return `Dropped ${done.dropped} file${done.dropped === 1 ? '' : 's'} onto ${done.onto}. Check the page shows them.` }
    case 'drag': { const done = result as { dragged: string; to: string }; return `Dragged ${done.dragged} to ${done.to}.` }
    case 'paste': { const done = result as { typed?: string }; return done.typed === undefined ? 'Pasted where the cursor was.' : `Pasted. The field now holds: ${done.typed}` }
    case 'wait': { const done = result as Page & { waited: number }; return `There after ${(done.waited / 1000).toFixed(1)} s: ${done.title}  ${done.url}` }
    case 'dialog': { const done = result as { answered: { type: string; message: string }; accept: boolean }; return `${done.accept ? 'Accepted' : 'Dismissed'} the ${done.answered.type} dialog "${done.answered.message}".` }
    case 'permission': {
      const done = result as { kind: string; setting: string; origin: string; profile?: string; others?: string[] }
      if (done.profile !== undefined) return `From its next start, ${done.profile} ${done.setting === 'allow' ? 'lets every site use' : done.setting === 'block' ? 'refuses every site' : 'asks before any site uses'} the ${done.kind}. Firefox sets the ${done.kind} for the whole profile, not one site, and only when it starts.`
      const said = `${done.origin} ${done.setting === 'allow' ? 'may use' : done.setting === 'block' ? 'may not use' : 'asks again for'} ${done.kind} from its next page load; if the page already asked, open it again with go.`
      return done.others === undefined || done.others.length === 0 ? said : `${said} Until allowed, it may not use ${done.others.join(' or ')} either.`
    }
    case 'type': return `The field now holds: ${(result as { typed: string }).typed}`
    case 'key': return `Pressed ${(result as { pressed: string }).pressed}.`
    case 'scroll': { const at = result as { y: number; height: number; viewport: number }; return `At ${at.y} of ${at.height}, a screen is ${at.viewport}.` }
    case 'eval': return JSON.stringify((result as { value: unknown }).value, undefined, 2) ?? 'undefined'
    case 'shot': {
      const file = resolve(option(args, '-o') ?? join(tmpdir(), `geckit-tab-${words[0] ?? ''}-${Date.now()}.png`))
      writeFileSync(file, Buffer.from((result as { png: string }).png, 'base64'))
      return file
    }
    case 'hover': return `Hovering over ${(result as { hovered: string }).hovered}.`
    case 'style': { const style = result as { name: string; lines: string[] }; return [style.name, ...style.lines].join('\n') }
    case 'view': {
      const view = result as { reset?: boolean; width: number; height: number; dark: boolean; still: boolean }
      if (view.reset === true) return 'The tab shows itself as Chrome does again.'
      return `The page sees ${view.width}x${view.height}, ${view.dark ? 'dark' : 'light'}, ${view.still ? 'reduced motion' : 'full motion'}, until view --reset. Chrome shows a debugging bar meanwhile.`
    }
    case 'record': {
      const taken = result as { did: string; slow: number; frames: { ms: number; data: string }[]; sheet: string; gif: string; total: number }
      const folder = resolve(option(args, '-o') ?? join(tmpdir(), `geckit-record-${words[0] ?? ''}-${Date.now()}`))
      mkdirSync(join(folder, 'frames'), { recursive: true })
      taken.frames.forEach((one, at) => writeFileSync(join(folder, 'frames', `${String(at).padStart(3, '0')}-${one.ms}ms.jpg`), Buffer.from(one.data, 'base64')))
      writeFileSync(join(folder, 'sheet.png'), Buffer.from(taken.sheet, 'base64'))
      writeFileSync(join(folder, 'animation.gif'), Buffer.from(taken.gif, 'base64'))
      const last = taken.frames.at(-1)?.ms ?? 0
      return [
        `Recorded ${taken.total} frames over ${last} ms of page time${taken.slow === 1 ? '' : `, played ${taken.slow} times slower`}, about ${Math.round((taken.total * 1000) / Math.max(1, last * taken.slow))} a second of real time; ${taken.did === 'nothing' ? 'did nothing' : taken.did}.`,
        `Sheet, ${Math.min(12, taken.frames.length)} frames with their times: ${join(folder, 'sheet.png')}`,
        `GIF: ${join(folder, 'animation.gif')}`,
        `Every frame: ${join(folder, 'frames')}`,
      ].join('\n')
    }
    default: return JSON.stringify(result)
  }
}
