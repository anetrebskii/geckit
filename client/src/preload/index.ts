import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { createRendererApi } from '../shared/renderer-api'
import type { BrowserViewFrameReply, RendererArgument, RendererTransport } from '../shared/renderer-api'
import type { Pairing } from '../shared/pairing'
import type { ConnectionStorage } from '../shared/remote/storage'
import type { CartesiaApi, SessionImage, VadApi } from '../shared/api'
import type { TabVideoEvent } from '../shared/live-view'

const connectionStorage: ConnectionStorage = {
  publicKey: () => ipcRenderer.invoke('remote:storage', 'publicKey'),
  sign: (text) => ipcRenderer.invoke('remote:storage', 'sign', text),
  list: () => ipcRenderer.invoke('remote:storage', 'list'),
  remember: (trust) => ipcRenderer.invoke('remote:storage', 'remember', trust),
  forget: (id) => ipcRenderer.invoke('remote:storage', 'forget', id),
  name: (id, label) => ipcRenderer.invoke('remote:storage', 'name', id, label),
}

const transport: RendererTransport = {
  invoke: <Result>(channel: string, ...args: readonly RendererArgument[]): Promise<Result> => ipcRenderer.invoke(channel, ...args) as Promise<Result>,
  send: (channel, ...args) => { ipcRenderer.send(channel, ...args) },
  listen: <Value>(channel: string, said: (value: Value) => void): (() => void) => {
    const on = (_event: Electron.IpcRendererEvent, value: Value): void => said(value)
    ipcRenderer.on(channel, on)
    return () => { ipcRenderer.off(channel, on) }
  },
}

const rendererApi = createRendererApi(transport, {
  platform: process.platform,
  home: process.env['HOME'] ?? '',
  pathFor: (file) => webUtils.getPathForFile(file),
})

const geckit = {
  vad: {
    install: () => transport.invoke('vad:install'),
    onModel: (update) => transport.listen('vad:model', update),
    frame: (samples, first) => transport.invoke('vad:frame', samples, first),
    end: () => transport.send('vad:end'),
  } satisfies VadApi,
  cartesia: {
    voice: () => transport.invoke('cartesia:voice'),
    save: (key, voice) => transport.invoke('cartesia:save', key, voice),
    remove: () => transport.invoke('cartesia:remove'),
    speak: (text) => transport.invoke('cartesia:speak', text),
    stop: () => ipcRenderer.send('cartesia:stop'),
  } satisfies CartesiaApi,
  connectionStorage,
  /** Shows a paired computer in its own window, a new one when `open`; false when it has none and the window asking should show it. */
  showComputer: (id: string, open: boolean): Promise<boolean> => ipcRenderer.invoke('computer:show', id, open),
  ...rendererApi,
  browser: {
    ...rendererApi.browser,
    viewFrame: async (name: string) => {
      const reply = await transport.invoke<BrowserViewFrameReply>('browser:viewFrame', name)
      if ('message' in reply) throw new Error(reply.message)
      return reply
    },
  },
  /** The hidden window the phone is answered in, and nothing else, uses these. */
  peer: {
    pairing: (): Promise<Pairing | undefined> => ipcRenderer.invoke('peer:pairing'),
    call: (name: string, args: readonly unknown[]): Promise<unknown> => ipcRenderer.invoke('peer:call', name, args),
    onTell: (said: (channel: string, value: unknown) => void): (() => void) => {
      const on = (_event: unknown, channel: string, value: unknown): void => said(channel, value)
      ipcRenderer.on('peer:tell', on)
      return () => {
        ipcRenderer.off('peer:tell', on)
      }
    },
    state: (count: number, trouble: string | undefined): void => ipcRenderer.send('peer:state', count, trouble ?? null),
    /** A picture the service wants at the width a client draws it, which only a window can scale. */
    onScale: (said: (id: string, image: SessionImage, width: number) => void): (() => void) => {
      const on = (_event: unknown, id: string, image: SessionImage, width: number): void => said(id, image, width)
      ipcRenderer.on('peer:scale', on)
      return () => { ipcRenderer.off('peer:scale', on) }
    },
    scaled: (id: string, image: SessionImage | undefined): void => ipcRenderer.send('peer:scaled', id, image ?? null),
    tabVideos: (): Promise<readonly (readonly [string, string | undefined])[]> => ipcRenderer.invoke('peer:tabVideos'),
    onTabVideo: (said: (event: TabVideoEvent) => void): (() => void) => transport.listen('peer:tabVideo', said),
    /** Which screen to capture for a phone, or why this Mac will not let it be. */
    screen: (): Promise<{ readonly id?: string; readonly error?: string }> => ipcRenderer.invoke('peer:screen'),
  },

}

contextBridge.exposeInMainWorld('geckit', geckit)

export type Geckit = Omit<typeof geckit, 'connectionStorage' | 'showComputer' | 'cartesia' | 'vad'> & Partial<Pick<typeof geckit, 'connectionStorage' | 'showComputer' | 'cartesia' | 'vad'>>
