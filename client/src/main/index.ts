import type { TimeMarkInput } from '../shared/time'
import type { HereSaid } from '../shared/here'
import './local-data'

import { exec, execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { join, resolve } from 'node:path'
import { app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeTheme, Notification, powerMonitor, powerSaveBlocker, screen, safeStorage, shell, systemPreferences } from 'electron'
import log from 'electron-log'
import QRCode from 'qrcode'

import { ANYWHERE, DEFAULT_SETTINGS, assistantsIn, homeOf, noticeWanted, providerOf, shownProjects } from '../shared/api'
import type { Anywhere, Answered, ErrorAnswer, PhoneView, Recording, ScreenControl, ScreenSource, SessionImage, SessionNotice, Settings, TranscribeRequest } from '../shared/api'
import type { BrowserViewFrameReply } from '../shared/renderer-api'
import { SIGNAL } from '../shared/pairing'
import { invitationLink } from '../shared/remote/protocol'
import { isRemote, machineName } from '../shared/hosts'
import { geckoState } from '../shared/gecko'
import type { GeckoPose } from '../shared/gecko'
import type { ChannelId, ChannelJson } from '../shared/channels'
import type { ServiceSnapshot } from '../core/application'
import type { ServiceMethods, ServiceEvents } from '../service/application'
import type { RpcEvent } from '../core/rpc'
import { VIEW_METHODS, clientView } from '../core/client-view'
import { connectDesktop } from './service-client'
import { configurationActions } from './configuration-actions'
import type { DesktopServiceClient } from './service-client'
import { isVaultEnvelope } from '../core/vault'
import type { EventName } from '../shared/counting'
import track, { countActive, countAnswer } from './analytics'
import { control } from './control'
import { copyRichText, correctionText } from './clipboard'
import { answerErrors, errorQuestion, followErrors, startErrors, watchErrors, windowError } from './errors'
import { fileAt, fileMenu, openFile, pickApp } from './open-with'
import { extensionFolder } from '../cli/browser'
import { getSettings, onSettings, configureSettingsClient } from './store'
import { drawTray, startTray } from './tray'
import { geckoListens, startGecko, tellGecko } from './gecko'
import { checkForUpdates, follow, restartToUpdate, startUpdates, updateView } from './updates'
import { webPicture } from './web-picture'
import { chatListening, chatPages, chatShowsAway, chatWindow, closePeer, conversationWindows, focusedChat, isChatPage, isComputerPage, openConversationWindow, showComputerWindow, closeVoice, everyWindow, openChat, panelWindow, peerWindow, personWindows, shownChat, shownPeer, listeningVoice, sizeVoice, tellChat, voiceWindow, watchingChat } from './windows'
import { badgeIcon } from './overlay'
import { connectionStorage } from './connection-storage'
import type { ConnectionStorage } from '../shared/remote/storage'

log.transports.file.level = 'info'
const primary = app.requestSingleInstanceLock()
let service: DesktopServiceClient | undefined
let snapshot: ServiceSnapshot | undefined
let refreshDesktopTime: ((force?: boolean) => void) | undefined
let currentSettings = DEFAULT_SETTINGS
const settingsListeners = new Set<(settings: Settings) => void>()
const invoke = <K extends keyof ServiceMethods>(method: K, ...args: Parameters<ServiceMethods[K]>): Promise<Awaited<ReturnType<ServiceMethods[K]>>> => {
  if (service === undefined) return Promise.reject(new Error('GeckIt service is not connected.'))
  return service.call(method, ...args)
}
const report = (error: Error): void => { log.warn(error); tellChats('chat:notice', { session: '', title: error.message, subtitle: '', body: '', asks: false }) }
const send = <K extends keyof ServiceMethods>(method: K, ...args: Parameters<ServiceMethods[K]>): void => { void invoke(method, ...args).catch(report) }
configureSettingsClient({
  get: () => currentSettings,
  set: (change) => {
    currentSettings = { ...currentSettings, ...change }
    void invoke('settings:set', change).then(settingsChanged).catch((error: Error) => {
      void invoke('settings:get').then(settingsChanged).catch(report)
      report(error)
    })
    return currentSettings
  },
  on: (listener) => { settingsListeners.add(listener); return () => { settingsListeners.delete(listener) } },
})
startErrors()
watchErrors(() => { for (const window of everyWindow()) window.webContents.send('errors:question', errorQuestion()) })

const DICTATE = ANYWHERE.dictate
const CORRECT = ANYWHERE.correct
const SPOTLIGHT = ANYWHERE.search
const ORDER = ANYWHERE.orders
const RECORD = ANYWHERE.record
const SCREENSHOT = ANYWHERE.screenshot
let dictatedInto: BrowserWindow | undefined
let heardFor: 'paste' | 'orders' | 'task' | 'record' | 'fill' = 'paste'
let formOpen = false
const notices = new Set<Notification>()
let worn = -1
let pose: GeckoPose = 'asleep'
let counted: ServiceSnapshot['sessions'] = []
let phoneOn = false
let phoneKey = ''
let phoneState: { readonly count: number; readonly trouble?: string } = { count: 0 }
const AWAY_AFTER = 60
let phoneCode: { readonly code: string; readonly qr: string; readonly made: number } | undefined
// A code works once and for five minutes; Settings asks for a new one each minute while it is shown.
const CODE_TTL = 5 * 60_000
let shownDisplay: string | undefined
let awake: number | undefined
let watched: string | undefined

type NativeValue = object | string | number | boolean | null | undefined
const tell = (channel: string, ...args: NativeValue[]): void => {
  for (const window of everyWindow()) window.webContents.send(channel, ...args)
  shownPeer()?.webContents.send('peer:tell', channel, args[0])
}
// The Chat window reads conversations as every client does; pictures go whole and the list whole, since nothing here crosses a network.
const viewOf = (contents: () => Electron.WebContents | undefined) => clientView(
  { items: (id) => invoke('chat:viewItems', id), queuedPicture: (id, queued, index) => invoke('chat:queuedPicture', id, queued, index) },
  ['steps', 'find'],
  (event) => contents()?.send(event.name, ...(event.args as NativeValue[])),
)
const chatView = viewOf(() => shownChat()?.webContents)
// A conversation's own window is a client of its own, watching only its conversation.
const ownViews = new Map<Electron.WebContents, ReturnType<typeof viewOf>>()
const ownView = (contents: Electron.WebContents): ReturnType<typeof viewOf> => {
  const held = ownViews.get(contents)
  if (held !== undefined) return held
  const view = viewOf(() => (contents.isDestroyed() ? undefined : contents))
  ownViews.set(contents, view)
  contents.once('destroyed', () => ownViews.delete(contents))
  return view
}
const tellChats = (channel: string, value: NativeValue): void => {
  for (const window of chatPages()) window.webContents.send(channel, value)
  shownPeer()?.webContents.send('peer:tell', channel, value)
}
const computerName = (): string => machineName(hostname())
const badge = (): void => {
  const wanting = snapshot?.sessions.filter((one) => one.question !== true && one.manager !== true && (one.state === 'asks' || one.state === 'unread')).length ?? 0
  if (wanting === worn) return
  worn = wanting
  if (process.platform === 'darwin') app.dock?.setBadge(wanting === 0 ? '' : String(wanting))
  if (process.platform === 'win32') shownChat()?.setOverlayIcon(badgeIcon(wanting), wanting === 0 ? '' : `${String(wanting)} waiting for you`)
}
const phoneSettings = (settings: Settings): Settings => ({ ...settings, profile: '', chatProjects: [], chatAll: true })
const keepRecording = (): void => send('voice:keepRecording')
const dropRecording = (): void => send('voice:dropRecording')
const transcribe = (request: TranscribeRequest): Promise<Answered> => invoke('transcribe', request)
const readSaid = (said: string): Promise<Answered> => invoke('orders:read', said)
const readRecorded = (recording: Recording): Promise<Answered> => invoke('orders:recorded', recording)
async function askRecorded(recording: Recording): Promise<Answered> { const answer = await invoke('voice:ask', recording); if (answer.ok) closeVoice(); return answer }
async function carryOutPlanned(): Promise<Answered> { const answer = await invoke('orders:do'); if (answer.open !== undefined) openChat(answer.open); return answer }
const carryOutPlannedForVoice = carryOutPlanned
async function carryOutPlannedCapsule(): Promise<Answered> { const answer = await carryOutPlannedForVoice(); return answer }
async function openLink(href: string): Promise<void> {
  const root = snapshot?.sessions.find((one) => one.id === watched)?.root ?? ''
  const target = await invoke('hosts:forwardLink', root, href)
  if (target.problem !== undefined) { report(new Error(target.problem)); return }
  if (target.moved !== undefined) tellChats('chat:notice', { session: watched ?? '', title: target.moved, subtitle: '', body: '', asks: false })
  await shell.openExternal(target.href)
}



/* ------------------------------------------------------------------ */
/* The shortcuts                                                       */
/* ------------------------------------------------------------------ */

/** The capsule opens: the speech model, where it is not here yet, downloads while the person talks. */
function readyToHear(): void {
  send('speech:fetch')
}


function registerDictate(): void {
  const took = globalShortcut.register(DICTATE, () => {
    const open = listeningVoice()
    if (open !== undefined) {
      // Pressed again while it is up: that is Stop, which transcribes and pastes.
      open.webContents.send('voice:stop')
      return
    }
    track('dictate')
    heardFor = 'paste'
    dictatedInto = BrowserWindow.getFocusedWindow() ?? undefined
    readyToHear()
    voiceWindow()
  })
  if (!took) log.warn(`${DICTATE} is taken by something else, dictation has no shortcut`)
}


/** The capsule, for telling the application what to do rather than typing with it. */
function askOutLoud(): void {
  const open = listeningVoice()
  if (open !== undefined) {
    open.webContents.send('voice:stop')
    return
  }
  track('orders')
  heardFor = 'orders'
  dictatedInto = undefined
  readyToHear()
  voiceWindow()
}


function registerOrder(): void {
  const took = globalShortcut.register(ORDER, askOutLoud)
  if (!took) log.warn(`${ORDER} is taken by something else, saying what to do has no shortcut`)
}


/**
 * The capsule, for showing the screen while talking about it. Pressed again while it records, it stops.
 *
 * With a form open, the recording is for the form: Chat goes behind so what is shown is in front, and comes back with the words and frames in the form.
 */
function recordScreen(): void {
  const open = listeningVoice()
  if (open !== undefined) {
    open.webContents.send('voice:stop')
    return
  }
  track('record')
  const chat = shownChat()
  heardFor = formOpen && chat?.isVisible() === true ? 'fill' : 'record'
  dictatedInto = undefined
  if (heardFor === 'fill') chat?.hide()
  readyToHear()
  // Left out of what is recorded, so it is never in its own frames.
  voiceWindow().setContentProtection(true)
}


/** The capsule, for a voice task from the gecko, which listens with it: what was said opens the New task form. */
function voiceTask(): void {
  const open = listeningVoice()
  if (open !== undefined) {
    open.webContents.send('voice:stop')
    return
  }
  heardFor = 'task'
  dictatedInto = undefined
  readyToHear()
  voiceWindow()
  geckoListens(true)
}


/** The capsule goes; a form's recording brings Chat back to the form, whatever became of it. */
function closeCapsule(): void {
  closeVoice()
  dropRecording()
  geckoListens(false)
  if (heardFor !== 'fill') return
  heardFor = 'record'
  const chat = shownChat()
  chat?.show()
  chat?.focus()
}


function registerRecord(): void {
  const took = globalShortcut.register(RECORD, recordScreen)
  if (!took) log.warn(`${RECORD} is taken by something else, recording the screen has no shortcut`)
}


/** The screen the pointer is on, which is the one being talked about. */
async function screenToRecord(): Promise<ScreenSource> {
  // Asking for the screens is also what puts GeckIt in the Mac's list to allow, and what asks the first time.
  const screens = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
  if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('screen') !== 'granted') return { denied: true }
  const here = String(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id)
  const source = screens.find((one) => one.display_id === here) ?? screens[0]
  return source === undefined ? { error: 'There is no screen to record' } : { id: source.id }
}


/** The screen under the pointer, as a picture for the New task form, or for the form already open. */
async function screenshot(): Promise<void> {
  track('screenshot')
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const width = display.size.width * display.scaleFactor
  const height = display.size.height * display.scaleFactor
  // The size Claude reads a picture at, as the form makes a pasted one.
  const scale = Math.min(1, 1568 / Math.max(width, height))
  const screens = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(width * scale), height: Math.round(height * scale) } })
  if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
    void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
    return
  }
  const source = screens.find((one) => one.display_id === String(display.id)) ?? screens[0]
  if (source === undefined || source.thumbnail.isEmpty()) return
  const image: SessionImage = { media: 'image/png', data: source.thumbnail.toPNG().toString('base64') }
  openChat()
  tellChat('chat:screenshot', image)
}


function registerScreenshot(): void {
  const took = globalShortcut.register(SCREENSHOT, () => void screenshot())
  if (!took) log.warn(`${SCREENSHOT} is taken by something else, the screenshot has no shortcut`)
}


function registerCorrect(): void {
  const took = globalShortcut.register(CORRECT, () => {
    track('correctShortcut')
    const window = panelWindow()
    void correctionText().then((text) => {
      const send = (): void => window.webContents.send('panel:text', text)
      if (window.webContents.isLoading()) window.webContents.once('did-finish-load', send)
      else send()
      window.show()
      window.focus()
    }).catch(report)
  })
  if (!took) log.warn(`${CORRECT} is taken by something else, the panel has no shortcut`)
}


function registerSpotlight(): void {
  const took = globalShortcut.register(SPOTLIGHT, () => {
    // Pressed again over the search that is already up, it puts it away, as Spotlight does.
    const again = watchingChat()
    openChat()
    tellChat('chat:spotlight', again)
  })
  if (!took) log.warn(`${SPOTLIGHT} is taken by something else, the search has no shortcut`)
}

const REGISTER = { correct: registerCorrect, dictate: registerDictate, search: registerSpotlight, orders: registerOrder, record: registerRecord, screenshot: registerScreenshot } satisfies { [K in Anywhere]: () => void }
const taken = new Set<Anywhere>()
function keepShortcuts(off: readonly Anywhere[]): void {
  for (const key of Object.keys(ANYWHERE) as Anywhere[]) {
    const wanted = !off.includes(key)
    if (wanted === taken.has(key)) continue
    if (wanted) {
      REGISTER[key]()
      taken.add(key)
    } else {
      globalShortcut.unregister(ANYWHERE[key])
      taken.delete(key)
    }
  }
}


/**
 * The dictation, put where the person was typing.
 *
 * The clipboard and a simulated Cmd+V, because there is no other way to type
 * into somebody else's application. The shortcut is taken down first so the
 * simulated press cannot trigger it again.
 */
async function pasteBack(text: string): Promise<void> {
  await clipboard.writeText(text)
  const into = dictatedInto?.isDestroyed() === false ? dictatedInto : undefined
  dictatedInto = undefined
  // Hiding the app would hand the text to whatever is behind it.
  if (into !== undefined) {
    closeVoice()
    into.focus()
    void into.webContents.insertText(text)
    return
  }
  globalShortcut.unregister(DICTATE)
  closeVoice()
  if (process.platform === 'darwin') app.hide()
  setTimeout(() => {
    if (process.platform === 'darwin') {
      exec(`osascript -e 'tell application "System Events" to keystroke "v" using command down'`)
    }
    setTimeout(() => {
      if (!getSettings().anywhereOff.includes('dictate')) registerDictate()
    }, 500)
  }, 300)
}


/** A terminal in the folder with the command typed in and run: iTerm where there is one, Terminal otherwise. */
function openTerminal(root: string, run: string): void {
  if (process.platform !== 'darwin') {
    void shell.openPath(root)
    return
  }
  const command = `cd ${JSON.stringify(root)} && ${run}`
  const iterm = `
    tell application "System Events" to set present to exists application process "iTerm2"
    if present or (exists application "iTerm") then
      tell application "iTerm"
        activate
        set w to (create window with default profile)
        tell current session of w to write text ${JSON.stringify(command)}
      end tell
    else
      tell application "Terminal"
        activate
        do script ${JSON.stringify(command)}
      end tell
    end if`
  // No shell in between, which would put its own values in for the `$` in the command.
  execFile('osascript', ['-e', iterm], (error) => {
    if (error === null) return
    execFile('osascript', ['-e', `tell application "Terminal"\nactivate\ndo script ${JSON.stringify(command)}\nend tell`])
  })
}


/** The phone's window is there while a device is connected or a code is shown, and starts over with a new screen key. */
function keepPhone(on: boolean, key: string): void {
  if (on === phoneOn && key === phoneKey) return
  phoneOn = on
  phoneKey = key
  closePeer()
  phoneState = { count: 0 }
  keepPeer()
  if (on && awake === undefined) awake = powerSaveBlocker.start('prevent-app-suspension')
  if (!on && awake !== undefined) {
    powerSaveBlocker.stop(awake)
    awake = undefined
  }
  void phoneView().then((view) => tell('phone:state', view))
}


const tabVideoRooms = new Map<string, string | undefined>()

/** The peer window is there while Phone is on or a tab video is shown; shared links are answered by the service. */
function keepPeer(): void {
  const needed = phoneOn || tabVideoRooms.size > 0
  if (needed) peerWindow()
  else if (shownPeer() !== undefined) closePeer()
}


/** What Settings shows: the devices connected, and on request the connection code `geckit pair` prints, as text and as a QR code that also carries the old link's key for the screen. */
async function phoneView(fresh = false): Promise<PhoneView> {
  let trouble: string | undefined
  if (fresh) {
    try {
      const { code } = await invoke('remote:pair')
      const link = `${code.startsWith('geckit://') ? code : invitationLink(code, SIGNAL)}&screen=${getSettings().phoneKey}`
      phoneCode = { code, qr: await QRCode.toDataURL(link, { margin: 1, width: 400 }), made: Date.now() }
    } catch (error) {
      trouble = error instanceof Error ? error.message : String(error)
    }
  }
  const devices = ((await invoke('remote:devices').catch(() => undefined)) ?? []).filter((one) => one.revoked === undefined).map(({ id, name, created, seen, live, person, address }) => ({ id, name, created, live, ...(person === undefined ? {} : { person }), ...(address === undefined ? {} : { address }), ...(seen === undefined ? {} : { seen }) }))
  const shown = phoneCode !== undefined && Date.now() - phoneCode.made < CODE_TTL ? phoneCode : undefined
  keepPhone(devices.length > 0 || shown !== undefined, getSettings().phoneKey)
  return { ...phoneState, devices, ...(shown === undefined ? {} : { qr: shown.qr, code: shown.code }), ...(trouble === undefined ? {} : { trouble }) }
}

function notice(notice: SessionNotice): void {
  if (notice.session === '') { tellChats('chat:notice', notice); return }
  shownPeer()?.webContents.send('peer:tell', 'chat:notice', notice)
  if (notice.session === watched) return
  const { flashFor, soundFor } = getSettings()
  const sound = noticeWanted(soundFor, notice.asks)
  if (sound) shell.beep()
  if (process.platform === 'win32' && !watchingChat() && noticeWanted(flashFor, notice.asks)) shownChat()?.flashFrame(true)
  const looking = focusedChat()
  if (looking !== undefined) { looking.webContents.send('chat:notice', notice); return }
  if (Notification.isSupported()) {
    const request = notice.request
    const note = new Notification({ title: notice.title, subtitle: notice.subtitle, body: notice.body, silent: sound, actions: request === undefined ? [] : [{ type: 'button', text: 'Start all' }] })
    notices.add(note)
    if (request !== undefined) note.on('action', () => send('chat:startAll', request, 'mac'))
    note.on('click', () => { notices.delete(note); openChat(notice.session) })
    note.on('close', () => notices.delete(note))
    note.on('failed', (_event, error) => log.warn(`A notification was not shown: ${error}`))
    note.show()
  }
  app.dock?.bounce(notice.asks ? 'critical' : 'informational')
}

function listChanged(all: ServiceSnapshot['sessions']): void {
  if (snapshot !== undefined) snapshot = { ...snapshot, sessions: all, working: all.filter((one) => !isRemote(one.root) && (one.state === 'working' || one.state === 'asks')).map((one) => one.title) }
  const settings = getSettings()
  const within = (roots: readonly string[]) => all.filter((one) => one.manager !== true && (one.question === true || roots.includes(homeOf(one))))
  const shown = within(shownProjects(settings))
  for (const window of chatPages()) window.webContents.send('chat:sessions', shown)
  shownPeer()?.webContents.send('peer:tell', 'chat:sessions', within(settings.projects))
  const now = shown.filter((one) => assistantsIn(settings).includes(providerOf(one.id)))
  const gecko = geckoState(now, counted)
  counted = now
  pose = gecko.pose
  tellGecko(gecko)
  badge()
  drawTray()
}

function settingsChanged(settings: Settings): void {
  currentSettings = settings
  if (snapshot !== undefined) snapshot = { ...snapshot, settings }
  for (const listener of settingsListeners) listener(settings)
}

function coreEvent(event: RpcEvent<ServiceEvents>): void {
  switch (event.name) {
    case 'chat:sessions': listChanged(event.args[0]); return
    case 'chat:listStatus': tell(event.name, event.args[0]); return
    case 'settings:changed': settingsChanged(event.args[0]); return
    case 'chat:notice': notice(event.args[0]); return
    case 'chat:show':
      if (event.args[1] === undefined || event.args[1] === watched) openChat(event.args[0])
      return
    case 'manager:items':
      chatView.event(event)
      for (const view of ownViews.values()) view.event(event)
      shownPeer()?.webContents.send('peer:tell', event.name, event.args[0])
      return
    case 'chat:items':
      chatView.event(event)
      for (const view of ownViews.values()) view.event(event)
      shownPeer()?.webContents.send('peer:tell', event.name, event.args[0])
      return
    case 'employees:changed':
      if (snapshot !== undefined) snapshot = { ...snapshot, employees: event.args[0] }
      tell(event.name, event.args[0]); drawTray(); return
    case 'peer:shares':
      if (snapshot !== undefined) snapshot = { ...snapshot, shares: event.args[0] }
      return
    case 'channels:shown':
      for (const window of everyWindow()) window.webContents.send(event.name, event.args[0])
      shownPeer()?.webContents.send('peer:tell', 'channels:shown', { id: event.args[0].id, value: event.args[0].phone ?? null }); return
    case 'core:terminal': {
      const [root, command, status] = event.args
      openTerminal(root, status === undefined ? command : `${command}; echo $? > ${JSON.stringify(status)}`)
      return
    }
    case 'core:scale': {
      const [id, image, width] = event.args
      const peer = shownPeer()
      if (peer === undefined) void invoke('desktop:scaled', id).catch(report)
      else peer.webContents.send('peer:scale', id, image, width)
      return
    }
    case 'core:tabVideo': {
      const [video] = event.args
      if (video.type === 'start') tabVideoRooms.set(video.key, undefined)
      if (video.type === 'stop') tabVideoRooms.delete(video.key)
      if (video.type === 'frame') {
        if (!tabVideoRooms.has(video.key)) return
        tabVideoRooms.set(video.key, video.jpeg)
      }
      if (video.type !== 'frame') keepPeer()
      shownPeer()?.webContents.send('peer:tabVideo', video)
      return
    }
    case 'here:changed': for (const window of chatPages()) window.webContents.send(event.name, event.args[0]); return
    case 'time:changed': tellChats('time:changed', undefined); return
    case 'core:idle': void invoke('desktop:idle', event.args[0], powerMonitor.getSystemIdleState(AWAY_AFTER) !== 'active').catch(report); return
    case 'core:trash': {
      const [id, path] = event.args
      void shell.trashItem(path).then(() => invoke('desktop:completeNative', id), (error: Error) => invoke('desktop:completeNative', id, error.message)).catch(report)
      return
    }
    case 'hosts:prompt': tell(event.name, event.args[0]); if (!watchingChat()) openChat(); return
    default: tell(event.name, event.args[0])
  }
}

function applySnapshot(next: ServiceSnapshot): void {
  snapshot = next
  refreshDesktopTime?.(true)
  tellChats('chat:notice', { session: '', title: '', subtitle: '', body: '', asks: false })
  settingsChanged(next.settings)
  listChanged(next.sessions)
  tell('employees:changed', next.employees)
  tell('hosts:changed', next.hosts)
  tell('lineup:changed', next.lineup)
  tell('manager:view', next.manager)
  for (const [id, value] of Object.entries(next.channels)) coreEvent({ name: 'channels:shown', args: [{ id: id as ChannelId, value, phone: next.channelPhoneViews?.[id] ?? null }] })
  tell('speech:model', next.speech)
  keepPeer()
  for (const window of chatPages()) window.webContents.send('chat:reconnected')
  if (watched !== undefined) void invoke('chat:items', watched).then((items) => shownPeer()?.webContents.send('peer:tell', 'chat:items', { id: watched ?? '', items })).catch(report)
}

const CORE_CHANNELS = ["chat:signIn", "chat:signInCode", "chat:signInCancel", "secrets:list", "secrets:history", "secrets:revoke", "secrets:status", "secrets:prepare", "secrets:save", "secrets:update", "hosts:list", "hosts:known", "hosts:check", "hosts:update", "hosts:forget", "hosts:remove", "hosts:connect", "hosts:reconnect", "hosts:disconnect", "hosts:folders", "hosts:addFolder", "hosts:addFolderSaying", "hosts:prompts", "hosts:answer", "hosts:install", "hosts:trustNewKey", "hosts:running", "hosts:working", "hosts:conversations", "hosts:resumeLine", "employees:list", "employees:save", "employees:archive", "employees:restore", "employees:retryInstructions", "employees:memory", "chat:assignEmployee", "chat:assignPerson", "chat:rate", "people:remove", "people:photos", "people:names", "chat:tag", "chat:link", "tags:edit", "tags:delete", "manager:history", "manager:view", "manager:configure", "manager:pause", "manager:stop", "manager:setModel", "manager:rename", "manager:resume", "manager:retry", "manager:restart", "manager:compact", "manager:sendApp", "manager:receipt", "manager:answerApp", "manager:answerCard", "manager:unfollow", "channels:view", "channels:screen", "channels:request", "channels:install", "channels:configure", "channels:remove", "channels:inspect", "channels:checkUpdates", "settings:get", "correct", "transcribe", "speech:model", "speech:fetch", "vad:install", "vad:frame", "vad:end", "cartesia:voice", "cartesia:save", "cartesia:remove", "cartesia:speak", "cartesia:stop", "browser:state", "browser:fetchModel", "browser:deleteModel", "browser:openTest", "browser:deleteTest", "browser:account", "browser:updateTest", "browser:locationSettings", "browser:proxySettings", "browser:viewStart", "browser:viewInput", "browser:viewEnd", "voice:video", "voice:videoPart", "chat:account", "chat:taskUsage", "chat:installProvider", "chat:reinstallProvider", "chat:uninstallProvider", "chat:applyProviderUpdate", "chat:checkProviderUpdates", "chat:providerPluginFailures", "chat:models", "chat:plan", "chat:plans", "chat:git", "chat:forgetProject", "chat:rememberProject", "chat:hidden", "chat:bring", "chat:list", "chat:listStatus", "chat:search", "chat:delete", "chat:items", "chat:firstAsked", "chat:exportConversation", "chat:continueConversation", "chat:copyConversation", "chat:schedule", "chat:preparedDraft", "chat:savePreparedDraft", "chat:links", "chat:waiting", "chat:cutOff", "chat:proceed", "chat:retry", "chat:retryVpn", "chat:send", "chat:answer", "chat:answerRequest", "chat:startAll", "chat:answerTeamRequest", "chat:stop", "chat:resumeGoalSafeguard", "chat:goalSignInLink", "lineup:state", "chat:unqueue", "chat:injectQueued", "chat:queuedPicture", "chat:requeue", "chat:reorderQueued", "chat:delegate", "chat:mode", "chat:transport", "chat:rename", "chat:setChecklist", "chat:skipCompact", "chat:mark", "chat:hide", "chat:keep", "chat:followParent", "chat:read", "chat:remote", "chat:handOver", "chat:upload", "chat:shell", "chat:stopShell", "chat:typeShell", "chat:toBackground", "chat:stopTask", "chat:clearTask", "chat:taskOutput", "chat:exists", "chat:file", "chat:repo", "chat:files", "chat:commands", "shortcuts:save", "shortcuts:remove", "shortcuts:postpone", "shortcuts:hold", "shortcuts:run", "shortcuts:destinations", "shortcuts:runs", "shortcuts:history"] as const satisfies readonly (keyof ServiceMethods)[]

const COUNTED: Partial<Record<typeof CORE_CHANNELS[number], EventName>> = {
  correct: 'correct',
  transcribe: 'transcribe',
  'chat:send': 'chatSent',
  'chat:delegate': 'taskDelegated',
  'manager:sendApp': 'managerSent',
  'employees:save': 'employeeSaved',
  'shortcuts:save': 'shortcutSaved',
  'shortcuts:run': 'shortcutRun',
  'channels:install': 'channelInstalled',
  'hosts:connect': 'hostConnected',
  'secrets:save': 'secretSaved',
}

function registerCore<K extends typeof CORE_CHANNELS[number]>(channel: K): void {
  const counted = COUNTED[channel]
  ipcMain.handle(channel, (_event, ...args: Parameters<ServiceMethods[K]>) => {
    if (counted !== undefined) track(counted)
    return invoke(channel, ...args)
  })
  ipcMain.on(channel, (_event, ...args: Parameters<ServiceMethods[K]>) => {
    if (counted !== undefined) track(counted)
    send(channel, ...args)
  })
}
function wire(): void {
  const storedConnections = connectionStorage()
  ipcMain.handle('remote:storage', (event, method: keyof ConnectionStorage, ...args: Parameters<ConnectionStorage[typeof method]>) => {
    if (event.sender !== shownChat()?.webContents && !isComputerPage(event.sender)) throw new Error('Connection storage is only available in Chat.')
    return storedConnections(method, ...args)
  })
  ipcMain.handle('picture:fetch', (event, url: unknown) => (isChatPage(event.sender) || isComputerPage(event.sender) ? webPicture(url) : undefined))
  // A computer's own window never shows this computer, so choosing that there brings Chat forward.
  ipcMain.handle('computer:show', (event, id: string, open: boolean) => {
    const own = isComputerPage(event.sender)
    if (typeof id !== 'string' || (!own && event.sender !== shownChat()?.webContents)) return false
    if (id !== ':local') return showComputerWindow(id, open === true, event.sender)
    if (own) openChat()
    return own
  })
  const configuration = configurationActions({
    directory: app.getPath('userData'),
    chooseExport: async () => {
      const choice = await dialog.showSaveDialog({ title: 'Export GeckIt configuration', defaultPath: join(app.getPath('documents'), 'geckit-settings.json'), filters: [{ name: 'JSON', extensions: ['json'] }] })
      return choice.canceled ? undefined : choice.filePath
    },
    chooseImport: async () => {
      const choice = await dialog.showOpenDialog({ title: 'Import GeckIt configuration', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] })
      return choice.canceled ? undefined : choice.filePaths[0]
    },
    confirmImport: async () => {
      const choice = await dialog.showMessageBox({
        type: 'question', message: 'Import configuration and restart GeckIt?',
        detail: 'This replaces preferences, shortcuts, employees, library registrations and Manager configuration. A backup of your current configuration will be kept. Accounts and conversation history stay on this installation. Referenced libraries must already be installed and signed in.',
        buttons: ['Import and restart', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
      })
      return choice.response === 0
    },
    export: () => invoke('configuration:export'),
    import: async (text) => {
      if (service === undefined) throw new Error('Reconnect the GeckIt service before importing configuration.')
      await service.importConfiguration(text)
    },
    reveal: (path) => shell.showItemInFolder(path),
    restart: () => { app.relaunch(); app.quit() },
  })
  ipcMain.handle('configuration:reveal', () => configuration.reveal())
  ipcMain.handle('configuration:export', () => configuration.export())
  ipcMain.handle('configuration:import', () => configuration.import())

  for (const channel of CORE_CHANNELS) registerCore(channel)
  for (const method of VIEW_METHODS) {
    if (method === 'chat:queuedPicture') continue
    ipcMain.handle(method, (event, ...args: unknown[]) => {
      if (event.sender === shownChat()?.webContents) return chatView.call(method, args)
      if (conversationWindows().some((one) => one.webContents === event.sender)) return ownView(event.sender).call(method, args)
      throw new Error('Conversations are read in the Chat window.')
    })
  }

  ipcMain.handle('manager:inspect', (event, id: string) => {
    if (event.sender !== shownChat()?.webContents) throw new Error('Inspect Manager from the Desktop chat window.')
    return invoke('manager:inspect', id)
  })

  ipcMain.handle('chat:cachedTurns', (event, id: string) => {
    if (!isChatPage(event.sender)) return undefined
    return ownViews.get(event.sender)?.cachedTurns(id) ?? chatView.cachedTurns(id)
  })

  ipcMain.handle('chat:recentTurns', (event, id: string) => {
    if (!isChatPage(event.sender)) return undefined
    return invoke('chat:viewRecentItems', id)
  })

  ipcMain.handle('manager:voice-memos', async (event, action?: 'privacy') => {
    if (event.sender !== shownChat()?.webContents) throw new Error('Check Voice Memos from the Desktop chat window.')
    if (action !== undefined && action !== 'privacy') throw new Error('Unsupported Voice Memos connection action.')
    if (action === 'privacy' && process.platform === 'darwin') await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles')
    return invoke('manager:voice-memos')
  })

  ipcMain.handle('update:view', () => updateView())

  ipcMain.handle('update:check', () => checkForUpdates())

  ipcMain.on('update:restart', () => restartToUpdate())

  ipcMain.handle('settings:set', async (_event, change: Partial<Settings>) => {
    const was = getSettings().sendErrors
    const asked = getSettings().analyticsAsked
    const settings = await invoke('settings:set', change)
    if (settings.sendErrors !== was) void followErrors(settings.sendErrors)
    if (!asked && settings.analyticsAsked) countAnswer(settings.analytics)
    return settings
  })

  ipcMain.handle('errors:question', () => errorQuestion())

  ipcMain.on('errors:answer', (_event, answer: ErrorAnswer) => {
    const was = getSettings().sendErrors
    void answerErrors(answer).then(async () => {
      if (getSettings().sendErrors !== was) await followErrors(true)
      for (const window of everyWindow()) window.webContents.send('errors:question', errorQuestion())
    })
  })

  ipcMain.on('errors:hold', (_event, name: string, message: string, stack: string) => windowError(name, message, stack))


  ipcMain.handle('voice:done', async (_event, request: TranscribeRequest) => {
    const said = await transcribe(request)
    if (!said.ok || said.text === undefined || said.text.trim() === '') return said
    // Said to the application: it is carried out, and the capsule stays up to say what was done.
    if (heardFor === 'orders') return readSaid(said.text)
    if (heardFor === 'task') {
      closeCapsule()
      if (process.platform === 'darwin') app.focus({ steal: true })
      openChat()
      tellChat('chat:task', { images: [], paths: [], text: said.text.trim() })
      return said
    }
    await pasteBack(said.text)
    return said
  })

  ipcMain.handle('voice:do', () => carryOutPlannedCapsule())

  ipcMain.on('voice:size', (_event, height: number, width?: number, middle?: boolean) => sizeVoice(height, width, middle))

  ipcMain.handle('voice:mode', () => heardFor)

  ipcMain.handle('voice:screen', () => screenToRecord())

  ipcMain.handle('voice:ask', (_event, recording: Recording) => askRecorded(recording))

  ipcMain.handle('voice:task', (_event, recording: Recording) => readRecorded(recording))

  ipcMain.on('voice:allow', () => {
    closeCapsule()
    void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
  })

  ipcMain.on('voice:orders', () => askOutLoud())

  ipcMain.on('voice:record', () => recordScreen())

  ipcMain.on('voice:form', (_event, open: boolean) => {
    formOpen = open
  })

  // Dictation into the form's field, which keeps the cursor while the capsule listens.
  ipcMain.on('voice:dictate', (event) => {
    if (listeningVoice() !== undefined) return
    track('dictate')
    heardFor = 'paste'
    dictatedInto = BrowserWindow.fromWebContents(event.sender) ?? undefined
    readyToHear()
    voiceWindow()
  })

  // What a form's recording heard and saw, handed to the form.
  ipcMain.on('voice:fill', (_event, recording: Recording) => {
    keepRecording()
    tellChat('chat:recorded', recording)
    closeCapsule()
  })

  ipcMain.on('voice:cancel', () => {
    send('orders:cancel')
    closeCapsule()
  })


  ipcMain.on('chat:open', () => openChat())

  ipcMain.on('chat:listening', (event) => { if (event.sender === shownChat()?.webContents) chatListening() })

  ipcMain.handle('chat:addProject', async () => {
    const window = shownChat() ?? chatWindow()
    const picked = await dialog.showOpenDialog(window, {
      title: 'Choose a folder',
      properties: ['openDirectory', 'createDirectory'],
    })
    const root = picked.filePaths[0]
    if (picked.canceled || root === undefined) return undefined
    await invoke('chat:rememberProject', root)
    return root
  })

  // The conversation in front is the one in the window the person is looking at, Chat or a conversation's own.
  const shownIn = new Map<Electron.WebContents, string | undefined>()
  const conversationsIn = new Map<Electron.WebContents, string | undefined>()
  const managerIn = new Map<Electron.WebContents, string | undefined>()
  let available = true
  let previous = ''
  const updateTime = (force = false): void => {
    const window = focusedChat()
    const id = window?.isVisible() === true && !window.isMinimized() ? shownIn.get(window.webContents) : undefined
    if (watched !== id || force && id !== undefined) {
      watched = id
      send('chat:watching', id)
    }
    const session = window?.isVisible() === true && !window.isMinimized()
      ? managerIn.get(window.webContents) ?? conversationsIn.get(window.webContents)
      : undefined
    if (service === undefined || session === undefined && previous === '') return
    let idle = 0
    if (session !== undefined) {
      try {
        const measured = powerMonitor.getSystemIdleTime()
        if (Number.isFinite(measured) && measured >= 0) idle = measured
      } catch { /* System idle detection is unavailable. */ }
    }
    const key = JSON.stringify([session, available, idle >= 300])
    if (!force && key === previous) return
    previous = key
    void invoke('desktop:time', session, idle, available).catch(() => { if (previous === key) previous = '' })
  }
  refreshDesktopTime = updateTime
  ipcMain.on('chat:watching', (event, id: string | undefined) => {
    if (!isChatPage(event.sender)) return
    if (!shownIn.has(event.sender)) event.sender.once('destroyed', () => { shownIn.delete(event.sender); updateTime() })
    shownIn.set(event.sender, id)
    updateTime()
  })
  const watchTime = (channel: string, sessions: Map<Electron.WebContents, string | undefined>): void => {
    ipcMain.on(channel, (event, id: string | undefined) => {
      if (!isChatPage(event.sender)) return
      if (!sessions.has(event.sender)) event.sender.once('destroyed', () => { sessions.delete(event.sender); updateTime() })
      sessions.set(event.sender, typeof id === 'string' ? id : undefined)
      updateTime()
    })
  }
  watchTime('time:watch', conversationsIn)
  watchTime('time:manager', managerIn)
  const inputWindows = new Set<Electron.WebContents>()
  ipcMain.on('time:mark', (event, mark: TimeMarkInput) => {
    const contents = event.sender
    if (!inputWindows.has(contents)) {
      inputWindows.add(contents)
      const windowId = contents.id
      contents.once('destroyed', () => { inputWindows.delete(contents); void invoke('time:inputClosed', windowId).catch(() => undefined) })
    }
    void invoke('time:mark', mark, contents.id).catch(() => undefined)
  })
  // Where the person at this computer is, for the others connected to it.
  const hereWindows = new Set<Electron.WebContents>()
  ipcMain.handle('here:say', (event, said: HereSaid) => {
    const contents = event.sender
    if (!isChatPage(contents)) return undefined
    if (!hereWindows.has(contents)) {
      hereWindows.add(contents)
      const windowId = contents.id
      contents.once('destroyed', () => { hereWindows.delete(contents); void invoke('here:closed', windowId).catch(() => undefined) })
    }
    return invoke('here:say', said, contents.id)
  })
  ipcMain.handle('time:today', (event) => isChatPage(event.sender) ? invoke('time:today') : undefined)
  ipcMain.handle('time:activity', (event) => isChatPage(event.sender) ? invoke('time:activity') : undefined)
  const refocus = (): void => { setImmediate(updateTime) }
  app.on('browser-window-focus', refocus)
  app.on('browser-window-blur', refocus)
  powerMonitor.on('lock-screen', () => { available = false; updateTime() })
  powerMonitor.on('suspend', () => { available = false; updateTime() })
  powerMonitor.on('unlock-screen', () => { available = true; updateTime() })
  powerMonitor.on('resume', () => { available = true; updateTime() })
  const checkTime = setInterval(updateTime, 5_000)
  checkTime.unref()
  app.once('will-quit', () => clearInterval(checkTime))
  ipcMain.on('chat:popOut', (event, id: string) => { if (event.sender === shownChat()?.webContents && typeof id === 'string') openConversationWindow(id) })
  ipcMain.on('chat:away', (event, away: boolean) => { if (event.sender === shownChat()?.webContents) chatShowsAway(away === true) })

  ipcMain.on('chat:terminal', (_event, id: string, root: string) => {
    if (process.platform !== 'darwin') return
    void invoke('chat:terminalCommand', id, root).then((command) => { if (command?.line !== undefined) openTerminal(command.root, command.line) }).catch(report)
  })
  ipcMain.on('chat:reveal', (_event, root: string, path: string) => {
    if (!isRemote(root)) shell.showItemInFolder(fileAt(root, path))
  })

  ipcMain.on('chat:openFile', (_event, root: string, path: string) => {
    if (!isRemote(root)) openFile(getSettings().openWith, root, path)
  })

  ipcMain.on('chat:fileMenu', (event, root: string, path: string) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window !== null && !isRemote(root)) fileMenu(window, root, path)
  })

  ipcMain.handle('browser:openFolder', async () => { await shell.openPath(extensionFolder()) })
  ipcMain.handle('browser:viewFrame', (_event, name: string): Promise<BrowserViewFrameReply> =>
    invoke('browser:viewFrame', name).catch((error: Error) => ({ message: error.message })))
  ipcMain.handle('settings:pickApp', (event) => pickApp(BrowserWindow.fromWebContents(event.sender) ?? panelWindow()))

  ipcMain.handle('settings:accessibility', () => process.platform !== 'darwin' || systemPreferences.isTrustedAccessibilityClient(false))

  ipcMain.on('settings:openAccessibility', () => {
    if (process.platform === 'darwin') void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility')
  })

  ipcMain.on('clipboard:write', (_event, text: string, html: string) => { void copyRichText(text, html).catch(report) })

  ipcMain.on('open:link', (_event, href: string) => {
    if (!/^https?:\/\//.test(href)) return
    void openLink(href)
  })

  ipcMain.handle('phone:state', () => phoneView())

  ipcMain.on('phone:newCode', () => void phoneView(true).then((view) => tell('phone:state', view)))
  ipcMain.on('phone:hideCode', () => { phoneCode = undefined; void phoneView().then((view) => tell('phone:state', view)) })
  for (const channel of ['account:view', 'account:cancel', 'account:signOut', 'account:remove'] as const) ipcMain.handle(channel, () => invoke(channel))
  ipcMain.handle('account:signIn', async () => shell.openExternal(await invoke('account:signIn')))
  // The account hears when this computer is used and when it is left; the service passes on only what changed or is due.
  const sayHere = (using = powerMonitor.getSystemIdleState(AWAY_AFTER) === 'active'): void => { if (service !== undefined) void invoke('account:here', using).catch(() => undefined) }
  powerMonitor.on('lock-screen', () => sayHere(false))
  powerMonitor.on('suspend', () => sayHere(false))
  powerMonitor.on('unlock-screen', () => sayHere())
  setInterval(() => sayHere(), 15_000).unref()
  ipcMain.on('phone:remove', (_event, id: string) => void invoke('remote:revoke', id).catch(report).then(() => phoneView()).then((view) => tell('phone:state', view)))

  // Only the phone's own window may speak for the phone.
  ipcMain.handle('peer:pairing', (event) =>
    event.sender === shownPeer()?.webContents && phoneOn ? { key: getSettings().phoneKey, signal: SIGNAL } : undefined,
  )

  ipcMain.handle('peer:tabVideos', (event) => (event.sender === shownPeer()?.webContents ? [...tabVideoRooms] : []))

  ipcMain.handle('peer:call', async (event, name: string, args: readonly NativeValue[]) => {
    if (event.sender !== shownPeer()?.webContents) throw new Error('Not the phone')
    const run = Object.hasOwn(PHONE_CALLS, name) ? PHONE_CALLS[name as keyof typeof PHONE_CALLS] : undefined
    if (run === undefined) throw new Error(`No such call: ${name}`)
    // What came over as JSON has null where it meant nothing, and every handler here takes undefined for that.
    return (run as (...args: never[]) => NativeValue | Promise<NativeValue>)(...args.map((one) => one === null ? undefined : one) as never[])
  })

  const LOCKED = 'The host is locked, and a locked computer shows nobody its screen. Unlock it, then try again.'
  ipcMain.handle('peer:screen', async (event) => {
    if (event.sender !== shownPeer()?.webContents) return { error: 'Not the phone' }
    // Asking for the screens is also what puts GeckIt in the Mac's list to allow, and what asks the first time.
    let screens = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
    if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
      return {
        error:
          'The Mac has not allowed GeckIt to record its screen. On the Mac: System Settings, Privacy & Security, Screen & System Audio Recording, turn on GeckIt, then quit and reopen it.',
      }
    }
    if (powerMonitor.getSystemIdleState(1) === 'locked') return { error: LOCKED }
    // A display that has gone to sleep is not listed at all, so it is woken as a touch of the keyboard would and asked again.
    if (screens.length === 0 && process.platform === 'darwin') {
      execFile('caffeinate', ['-u', '-t', '5'])
      for (let tries = 0; tries < 10 && screens.length === 0; tries++) {
        await new Promise((done) => setTimeout(done, 400))
        screens = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      }
    }
    const first = screens[0]
    if (first === undefined) return { error: 'The Mac has no screen to show. Its lid may be closed, or it is asleep.' }
    shownDisplay = first.display_id
    return { id: first.id }
  })

  ipcMain.on('peer:scaled', (event, id: string, image: SessionImage | null) => {
    if (event.sender !== shownPeer()?.webContents) return
    void invoke('desktop:scaled', id, image ?? undefined).catch(report)
  })

  ipcMain.on('peer:state', (event, count: number, trouble: string | null) => {
    if (event.sender !== shownPeer()?.webContents) return
    phoneState = { count, ...(trouble === null ? {} : { trouble }) }
    void phoneView().then((view) => tell('phone:state', view))
  })
  ipcMain.on('hosts:terminal', (_event, id: string, run: string | undefined) => {
    if (process.platform !== 'darwin') return
    void invoke('hosts:terminalCommand', id, run).then((line) => { if (line !== undefined) openTerminal(homedir(), line) }).catch(report)
  })
  onSettings((settings) => {
    nativeTheme.themeSource = settings.theme
    keepPhone(phoneOn, settings.phoneKey)
    keepShortcuts(settings.anywhereOff)
    follow(settings.updateChannel)
    for (const window of everyWindow()) window.webContents.send('settings:changed', settings)
    shownPeer()?.webContents.send('peer:tell', 'settings:changed', phoneSettings(settings))
    if (snapshot !== undefined) listChanged(snapshot.sessions)
    drawTray()
  })
}

const PHONE_CALLS = {
  'manager.view': (...args: Parameters<ServiceMethods['manager:view']>) => invoke('manager:view', ...args),
  'manager.history': (...args: Parameters<ServiceMethods['manager:history']>) => invoke('manager:history', ...args),
  'manager.inspect': (...args: Parameters<ServiceMethods['manager:inspect']>) => invoke('manager:inspect', ...args),
  'manager.send': (request: Parameters<ServiceMethods['manager:sendAppPhone']>[0]) => invoke('manager:sendAppPhone', request),
  'manager.receipt': (...args: Parameters<ServiceMethods['manager:receipt']>) => invoke('manager:receipt', ...args),
  'manager.answer': (...args: Parameters<ServiceMethods['manager:answerApp']>) => invoke('manager:answerApp', ...args),
  'manager.answerCard': (...args: Parameters<ServiceMethods['manager:answerCard']>) => invoke('manager:answerCard', ...args),
  'manager.unfollow': (...args: Parameters<ServiceMethods['manager:unfollow']>) => invoke('manager:unfollow', ...args),
  'manager.configure': (...args: Parameters<ServiceMethods['manager:configure']>) => invoke('manager:configure', ...args),
  'manager.pause': (...args: Parameters<ServiceMethods['manager:pause']>) => invoke('manager:pause', ...args),
  'manager.resume': (...args: Parameters<ServiceMethods['manager:resume']>) => invoke('manager:resume', ...args),
  'manager.retry': (...args: Parameters<ServiceMethods['manager:retry']>) => invoke('manager:retry', ...args),
  'manager.restart': (...args: Parameters<ServiceMethods['manager:restart']>) => invoke('manager:restart', ...args),
  'channels.view': () => invoke('channels:view'),
  'channels.request': (id: ChannelId, request: ChannelJson) => invoke('phone:channelRequest', id, request),
  'channels.configure': (...args: Parameters<ServiceMethods['channels:configure']>) => invoke('channels:configure', ...args),
  'secrets.list': () => invoke('secrets:list'),
  'secrets.history': (...args: Parameters<ServiceMethods['secrets:history']>) => invoke('secrets:history', ...args),
  'secrets.revoke': (...args: Parameters<ServiceMethods['secrets:revoke']>) => invoke('secrets:revoke', ...args),
  'secrets.status': () => invoke('secrets:status'),
  'employees.list': (...args: Parameters<ServiceMethods['employees:list']>) => invoke('employees:list', ...args),
  'employees.memory': (...args: Parameters<ServiceMethods['employees:memory']>) => invoke('employees:memory', ...args),
  'employees.save': (...args: Parameters<ServiceMethods['employees:save']>) => invoke('employees:save', ...args),
  'employees.archive': (...args: Parameters<ServiceMethods['employees:archive']>) => invoke('employees:archive', ...args),
  'employees.restore': (...args: Parameters<ServiceMethods['employees:restore']>) => invoke('employees:restore', ...args),
  'employees.retryInstructions': (...args: Parameters<ServiceMethods['employees:retryInstructions']>) => invoke('employees:retryInstructions', ...args),
  'chat.assignEmployee': (...args: Parameters<ServiceMethods['chat:assignEmployee']>) => invoke('chat:assignEmployee', ...args),
  'chat.assignPerson': (...args: Parameters<ServiceMethods['chat:assignPerson']>) => invoke('chat:assignPerson', ...args),
  'chat.rate': (...args: Parameters<ServiceMethods['chat:rate']>) => invoke('chat:rate', ...args),
  'people.photos': () => invoke('people:photos'),
  'people.names': () => invoke('people:names'),
  'people.remove': (...args: Parameters<ServiceMethods['people:remove']>) => invoke('people:remove', ...args),
  'chat.tag': (...args: Parameters<ServiceMethods['chat:tag']>) => invoke('chat:tag', ...args),
  'chat.link': (...args: Parameters<ServiceMethods['chat:link']>) => invoke('chat:link', ...args),
  'tags.edit': (...args: Parameters<ServiceMethods['tags:edit']>) => invoke('tags:edit', ...args),
  'tags.delete': (...args: Parameters<ServiceMethods['tags:delete']>) => invoke('tags:delete', ...args),
  'settings.get': (...args: Parameters<ServiceMethods['phone:settings']>) => invoke('phone:settings', ...args),
  'settings.set': (...args: Parameters<ServiceMethods['settings:set']>) => invoke('settings:set', ...args),
  'correct': (...args: Parameters<ServiceMethods['correct']>) => invoke('correct', ...args),
  'transcribe': (...args: Parameters<ServiceMethods['transcribe']>) => invoke('transcribe', ...args),
  'speech.model': (...args: Parameters<ServiceMethods['speech:model']>) => invoke('speech:model', ...args),
  'browser.state': (...args: Parameters<ServiceMethods['browser:state']>) => invoke('browser:state', ...args),
  'browser.openTest': (...args: Parameters<ServiceMethods['browser:openTest']>) => invoke('browser:openTest', ...args),
  'browser.deleteTest': (...args: Parameters<ServiceMethods['browser:deleteTest']>) => invoke('browser:deleteTest', ...args),
  'browser.updateTest': (...args: Parameters<ServiceMethods['browser:updateTest']>) => invoke('browser:updateTest', ...args),
  'browser.locationSettings': (...args: Parameters<ServiceMethods['browser:locationSettings']>) => invoke('browser:locationSettings', ...args),
  'browser.account': (...args: Parameters<ServiceMethods['browser:account']>) => invoke('browser:account', ...args),
  'browser.viewStart': (...args: Parameters<ServiceMethods['browser:viewStart']>) => invoke('browser:viewStart', ...args),
  'browser.viewFrame': (...args: Parameters<ServiceMethods['browser:viewFrame']>) => invoke('browser:viewFrame', ...args),
  'browser.viewInput': (...args: Parameters<ServiceMethods['browser:viewInput']>) => invoke('browser:viewInput', ...args),
  'browser.viewEnd': (...args: Parameters<ServiceMethods['browser:viewEnd']>) => invoke('browser:viewEnd', ...args),
  'speech.fetch': (...args: Parameters<ServiceMethods['speech:fetch']>) => invoke('speech:fetch', ...args),
  'shortcuts.destinations': (...args: Parameters<ServiceMethods['shortcuts:destinations']>) => invoke('shortcuts:destinations', ...args),
  'shortcuts.runs': (...args: Parameters<ServiceMethods['shortcuts:runs']>) => invoke('shortcuts:runs', ...args),
  'shortcuts.history': (...args: Parameters<ServiceMethods['shortcuts:history']>) => invoke('shortcuts:history', ...args),
  'shortcuts.save': (...args: Parameters<ServiceMethods['shortcuts:save']>) => invoke('shortcuts:save', ...args),
  'shortcuts.remove': (...args: Parameters<ServiceMethods['shortcuts:remove']>) => invoke('shortcuts:remove', ...args),
  'shortcuts.run': (...args: Parameters<ServiceMethods['shortcuts:run']>) => invoke('shortcuts:run', ...args),
  'shortcuts.postpone': (...args: Parameters<ServiceMethods['shortcuts:postpone']>) => invoke('shortcuts:postpone', ...args),
  'shortcuts.hold': (...args: Parameters<ServiceMethods['shortcuts:hold']>) => invoke('shortcuts:hold', ...args),
  'chat.account': (...args: Parameters<ServiceMethods['chat:account']>) => invoke('chat:account', ...args),
  'chat.taskUsage': (...args: Parameters<ServiceMethods['chat:taskUsage']>) => invoke('chat:taskUsage', ...args),
  'chat.models': (...args: Parameters<ServiceMethods['chat:models']>) => invoke('chat:models', ...args),
  'chat.plan': (...args: Parameters<ServiceMethods['chat:plan']>) => invoke('chat:plan', ...args),
  'chat.plans': (...args: Parameters<ServiceMethods['chat:plans']>) => invoke('chat:plans', ...args),
  'chat.list': (...args: Parameters<ServiceMethods['phone:list']>) => invoke('phone:list', ...args),
  'chat.listStatus': (...args: Parameters<ServiceMethods['chat:listStatus']>) => invoke('chat:listStatus', ...args),
  'chat.hidden': (...args: Parameters<ServiceMethods['chat:hidden']>) => invoke('chat:hidden', ...args),
  'chat.bring': (...args: Parameters<ServiceMethods['chat:bring']>) => invoke('chat:bring', ...args),
  'chat.rememberProject': (...args: Parameters<ServiceMethods['chat:rememberProject']>) => invoke('chat:rememberProject', ...args),
  'chat.items': (...args: Parameters<ServiceMethods['chat:items']>) => invoke('chat:items', ...args),
  'chat.exportConversation': (...args: Parameters<ServiceMethods['chat:exportConversation']>) => invoke('chat:exportConversation', ...args),
  'chat.continueConversation': (...args: Parameters<ServiceMethods['chat:continueConversation']>) => invoke('chat:continueConversation', ...args),
  'chat.copyConversation': (...args: Parameters<ServiceMethods['chat:copyConversation']>) => invoke('chat:copyConversation', ...args),
  'chat.schedule': (...args: Parameters<ServiceMethods['chat:schedule']>) => invoke('chat:schedule', ...args),
  'chat.preparedDraft': (...args: Parameters<ServiceMethods['chat:preparedDraft']>) => invoke('chat:preparedDraft', ...args),
  'chat.savePreparedDraft': (...args: Parameters<ServiceMethods['chat:savePreparedDraft']>) => invoke('chat:savePreparedDraft', ...args),
  'chat.links': (...args: Parameters<ServiceMethods['chat:links']>) => invoke('chat:links', ...args),
  'chat.waiting': (...args: Parameters<ServiceMethods['chat:waiting']>) => invoke('chat:waiting', ...args),
  'chat.search': (...args: Parameters<ServiceMethods['phone:search']>) => invoke('phone:search', ...args),
  'chat.retry': (...args: Parameters<ServiceMethods['chat:retry']>) => invoke('chat:retry', ...args),
  'chat.retryVpn': () => invoke('chat:retryVpn'),
  'chat.send': (...args: Parameters<ServiceMethods['chat:send']>) => invoke('chat:send', ...args),
  'chat.shell': (...args: Parameters<ServiceMethods['chat:shell']>) => invoke('chat:shell', ...args),
  'chat.stopShell': (...args: Parameters<ServiceMethods['chat:stopShell']>) => invoke('chat:stopShell', ...args),
  'chat.typeShell': (...args: Parameters<ServiceMethods['chat:typeShell']>) => invoke('chat:typeShell', ...args),
  'chat.toBackground': (...args: Parameters<ServiceMethods['chat:toBackground']>) => invoke('chat:toBackground', ...args),
  'chat.stopTask': (...args: Parameters<ServiceMethods['chat:stopTask']>) => invoke('chat:stopTask', ...args),
  'chat.clearTask': (...args: Parameters<ServiceMethods['chat:clearTask']>) => invoke('chat:clearTask', ...args),
  'chat.taskOutput': (...args: Parameters<ServiceMethods['chat:taskOutput']>) => invoke('chat:taskOutput', ...args),
  'chat.answer': (...args: Parameters<ServiceMethods['chat:answer']>) => invoke('chat:answer', ...args),
  'chat.answerRequest': (...args: Parameters<ServiceMethods['chat:answerRequest']>) => invoke('chat:answerRequest', ...args),
  'chat.startAll': (...args: Parameters<ServiceMethods['chat:startAll']>) => invoke('chat:startAll', ...args),
  'chat.answerTeamRequest': (...args: Parameters<ServiceMethods['chat:answerTeamRequest']>) => invoke('chat:answerTeamRequest', ...args),
  'chat.stop': (...args: Parameters<ServiceMethods['chat:stop']>) => invoke('chat:stop', ...args),
  'chat.resumeGoalSafeguard': (...args: Parameters<ServiceMethods['chat:resumeGoalSafeguard']>) => invoke('chat:resumeGoalSafeguard', ...args),
  'chat.goalSignInLink': (...args: Parameters<ServiceMethods['chat:goalSignInLink']>) => invoke('chat:goalSignInLink', ...args),
  'lineup.state': (...args: Parameters<ServiceMethods['lineup:state']>) => invoke('lineup:state', ...args),
  'chat.unqueue': (...args: Parameters<ServiceMethods['chat:unqueue']>) => invoke('chat:unqueue', ...args),
  'chat.injectQueued': (...args: Parameters<ServiceMethods['chat:injectQueued']>) => invoke('chat:injectQueued', ...args),
  'chat.queuedPicture': (...args: Parameters<ServiceMethods['chat:queuedPicture']>) => invoke('chat:queuedPicture', ...args),
  'chat.requeue': (...args: Parameters<ServiceMethods['chat:requeue']>) => invoke('chat:requeue', ...args),
  'chat.reorderQueued': (...args: Parameters<ServiceMethods['chat:reorderQueued']>) => invoke('chat:reorderQueued', ...args),
  'chat.delegate': (...args: Parameters<ServiceMethods['chat:delegate']>) => invoke('chat:delegate', ...args),
  'chat.mode': (...args: Parameters<ServiceMethods['chat:mode']>) => invoke('chat:mode', ...args),
  'chat.transport': (...args: Parameters<ServiceMethods['chat:transport']>) => invoke('chat:transport', ...args),
  'chat.rename': (...args: Parameters<ServiceMethods['chat:rename']>) => invoke('chat:rename', ...args),
  'chat.setChecklist': (...args: Parameters<ServiceMethods['chat:setChecklist']>) => invoke('chat:setChecklist', ...args),
  'chat.mark': (id: string, status: Parameters<ServiceMethods['chat:markPhone']>[1]) => invoke('chat:markPhone', id, status),
  'chat.hide': (...args: Parameters<ServiceMethods['chat:hide']>) => invoke('chat:hide', ...args),
  'chat.keep': (...args: Parameters<ServiceMethods['chat:keep']>) => invoke('chat:keep', ...args),
  'chat.followParent': (...args: Parameters<ServiceMethods['chat:followParent']>) => invoke('chat:followParent', ...args),
  'chat.remove': (...args: Parameters<ServiceMethods['chat:delete']>) => invoke('chat:delete', ...args),
  'chat.read': () => undefined, // Older phones must not clear the desktop's unread badge.
  'chat.remote': (...args: Parameters<ServiceMethods['chat:remote']>) => invoke('chat:remote', ...args),
  'chat.git': (...args: Parameters<ServiceMethods['chat:git']>) => invoke('chat:git', ...args),
  'chat.exists': (...args: Parameters<ServiceMethods['chat:exists']>) => invoke('chat:exists', ...args),
  'chat.file': (...args: Parameters<ServiceMethods['chat:file']>) => invoke('chat:file', ...args),
  'local.fetch': (...args: Parameters<ServiceMethods['local:fetch']>) => invoke('local:fetch', ...args),
  'chat.repo': (...args: Parameters<ServiceMethods['chat:repo']>) => invoke('chat:repo', ...args),
  'chat.files': (...args: Parameters<ServiceMethods['chat:files']>) => invoke('chat:files', ...args),
  'chat.commands': (...args: Parameters<ServiceMethods['chat:commands']>) => invoke('chat:commands', ...args),
  'hosts.list': (...args: Parameters<ServiceMethods['hosts:list']>) => invoke('hosts:list', ...args),
  'hosts.connect': (...args: Parameters<ServiceMethods['hosts:connect']>) => invoke('hosts:connect', ...args),
  'hosts.reconnect': (...args: Parameters<ServiceMethods['hosts:reconnect']>) => invoke('hosts:reconnect', ...args),
  'hosts.disconnect': (...args: Parameters<ServiceMethods['hosts:disconnect']>) => invoke('hosts:disconnect', ...args),
  'hosts.folders': (...args: Parameters<ServiceMethods['hosts:folders']>) => invoke('hosts:folders', ...args),
  'hosts.addFolder': (...args: Parameters<ServiceMethods['hosts:addFolder']>) => invoke('hosts:addFolder', ...args),
  'hosts.addFolderSaying': (...args: Parameters<ServiceMethods['hosts:addFolderSaying']>) => invoke('hosts:addFolderSaying', ...args),
  'hosts.running': (...args: Parameters<ServiceMethods['hosts:running']>) => invoke('hosts:running', ...args),
  'hosts.working': (...args: Parameters<ServiceMethods['hosts:working']>) => invoke('hosts:working', ...args),
  'hosts.conversations': (...args: Parameters<ServiceMethods['hosts:conversations']>) => invoke('hosts:conversations', ...args),
  'hosts.prompts': (...args: Parameters<ServiceMethods['hosts:prompts']>) => invoke('hosts:prompts', ...args),
  'hosts.answer': (...args: Parameters<ServiceMethods['hosts:answer']>) => invoke('hosts:answer', ...args),
  'hosts.forwardLink': (...args: Parameters<ServiceMethods['hosts:forwardLink']>) => invoke('hosts:forwardLink', ...args),
  'chat.forgetProject': (...args: Parameters<ServiceMethods['chat:forgetProject']>) => invoke('chat:forgetProject', ...args),
  'chat.folders': (...args: Parameters<ServiceMethods['chat:folders']>) => invoke('chat:folders', ...args),
  'chat.firstAsked': (...args: Parameters<ServiceMethods['chat:firstAsked']>) => invoke('chat:firstAsked', ...args),
  'orders.read': (...args: Parameters<ServiceMethods['orders:read']>) => invoke('orders:read', ...args),
  'recording.start': (...args: Parameters<ServiceMethods['recording:start']>) => invoke('recording:start', ...args),
  'recording.part': (...args: Parameters<ServiceMethods['recording:part']>) => invoke('recording:part', ...args),
  'recording.keep': (...args: Parameters<ServiceMethods['recording:keep']>) => invoke('recording:keep', ...args),
  'recording.drop': (...args: Parameters<ServiceMethods['recording:drop']>) => invoke('recording:drop', ...args),
  'push.token': (...args: Parameters<ServiceMethods['push:token']>) => invoke('push:token', ...args),
  boot: () => ({ home: homedir(), platform: process.platform, name: computerName() }),
  'update.view': () => updateView(),
  'mac.version': () => app.getVersion(),
  'screen.control': (order: ScreenControl) => control(order, shownDisplay),
  'orders.do': () => invoke('orders:do'),
}

async function migrateSecrets(): Promise<void> {
  const hello = await invoke('desktop:hello')
  if (hello.protocol !== 1) throw new Error('This GeckIt service version is incompatible. Stop the service, then open GeckIt again.')
  if (!hello.migration.available) return
  const hosts: { id: string; password: string }[] = []
  if (hello.migration.hosts.length > 0) {
    const kept = JSON.parse(readFileSync(join(app.getPath('userData'), 'hosts', 'secrets.json'), 'utf8')) as { [id: string]: string }
    for (const id of hello.migration.hosts) {
      const text = kept[id]
      if (text !== undefined) hosts.push({ id, password: safeStorage.decryptString(Buffer.from(text, 'base64')) })
    }
  }
  const sealed: { [name: string]: string } = {}
  for (const name of hello.migration.sealed) {
    if (name.includes('/') || name.includes('\\')) continue
    const bytes = readFileSync(join(app.getPath('userData'), name))
    if (!isVaultEnvelope(bytes)) sealed[name] = safeStorage.decryptString(bytes)
  }
  // Older services do not name it; then the key stays where the desktop wrote it.
  let cartesia: string | undefined
  if (hello.migration.cartesia === true) {
    const kept = JSON.parse(readFileSync(join(app.getPath('userData'), 'cartesia.json'), 'utf8')) as { readonly key: string }
    cartesia = safeStorage.decryptString(Buffer.from(kept.key, 'base64'))
  }
  if (hosts.length > 0 || Object.keys(sealed).length > 0 || cartesia !== undefined) await invoke('desktop:migrateSecrets', { hosts, sealed, ...(cartesia === undefined ? {} : { cartesia }) })
}

const SIGN_IN = 'geckit://signin'
const openSignIn = (url: string): void => { openChat(); tellChat('remote:signin', url) }
if (primary && app.isPackaged) app.setAsDefaultProtocolClient('geckit')
app.on('open-url', (event, url) => { if (!url.startsWith(SIGN_IN)) return; event.preventDefault(); if (app.isReady()) openSignIn(url); else void app.whenReady().then(() => openSignIn(url)) })

if (!primary) app.quit()
else {
  app.on('second-instance', (_event, argv) => {
    const link = argv.find((one) => one.startsWith(SIGN_IN))
    if (link !== undefined) { openSignIn(link); return }
    const window = personWindows()[0]
    if (window === undefined) { openChat(); return }
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  void app.whenReady().then(async () => {
    service = await connectDesktop({
      directory: app.getPath('userData'),
      executable: process.execPath,
      script: join(app.getAppPath(), 'out', 'service', 'service.js'),
      args: process.env['GECKIT_DATA'] === undefined ? ['--app-home', app.getAppPath(), ...(!app.isPackaged ? ['--source'] : [])] : [],
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        GECKIT_WHISPER_CLI: app.isPackaged ? join(process.resourcesPath, 'whisper', process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli') : join(app.getAppPath(), 'whisper', 'bin', `${process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : process.platform}-${process.arch}`, process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'),
        GECKIT_LLAMA_SERVER: app.isPackaged ? join(process.resourcesPath, 'llama', process.platform === 'win32' ? 'llama-server.exe' : 'llama-server') : join(app.getAppPath(), 'llama', 'bin', `${process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : process.platform}-${process.arch}`, process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'),
      },
      onEvent: coreEvent,
      onConnect: applySnapshot,
      onDisconnect: (error) => {
        for (const key of tabVideoRooms.keys()) shownPeer()?.webContents.send('peer:tabVideo', { type: 'stop', key })
        tabVideoRooms.clear()
        keepPeer()
        tellChats('chat:notice', { session: '', title: error?.message ?? 'GeckIt service disconnected. Reconnecting...', subtitle: '', body: '', asks: false })
      },
    })
    applySnapshot(service.snapshot)
    try { await migrateSecrets() } catch { log.warn('Could not migrate saved credentials to the service') }
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
    if (!app.isPackaged) app.dock?.setIcon(resolve(import.meta.dirname, '../../assets/icon-dev.png'))
    app.on('browser-window-created', (_event, window) => { window.on('show', () => { if (window === shownChat()) { worn = -1; badge() } }) })
    wire()
    countActive()
    app.on('browser-window-focus', () => countActive())
    nativeTheme.themeSource = getSettings().theme
    void phoneView()
    openChat()
    startTray({
      openChat,
      openPanel: () => { const panel = panelWindow(); panel.show(); panel.focus() },
      manage: (edit) => { openChat(); tellChat('chat:shortcuts', edit) },
      run: (id) => { void invoke('shortcuts:run', id).then((session) => { if (session !== undefined) openChat(session) }).catch(report) },
      busy: (id) => snapshot?.sessions.some((one) => one.id === id && (one.state === 'working' || one.state === 'asks')) ?? false,
      employees: () => snapshot?.employees.employees ?? [],
      record: recordScreen,
      pose: () => pose,
    })
    startGecko(voiceTask)
    keepShortcuts(getSettings().anywhereOff)
    powerMonitor.on('resume', () => send('core:resume'))
    startUpdates({ changed: (view) => tell('update:view', view), channel: getSettings().updateChannel, running: () => snapshot?.working ?? [], wanted: () => getSettings().autoUpdate, beforeRestart: async () => { await service?.shutdownForUpdate() } })
    app.on('activate', () => { if (personWindows().length === 0) openChat() })
  }).catch((error: Error) => { log.error(error); dialog.showErrorBox('Could not connect to GeckIt service', error.message); app.quit() })
}

app.on('window-all-closed', () => undefined)
app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  service?.close()
  closePeer()
})
