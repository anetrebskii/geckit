import { existsSync, readFileSync, rmSync } from 'node:fs'
import type { IpcMain, SafeStorage, WebContents } from 'electron'

import { writeJson } from '../core/configuration'
import { containsSecret, skillsOf } from '../shared/channel-safety'

const DEFAULT_VOICE = 'db6b0ed5-d5d3-463d-ae85-518a07d3c2b4'
const SETUP = 'Add a Cartesia API key in Settings under Voice mode.'
const STORAGE = 'Cannot access secure storage for Cartesia on this computer.'

type Protection = Pick<SafeStorage, 'isEncryptionAvailable' | 'getSelectedStorageBackend' | 'encryptString' | 'decryptString'>

export function cartesiaStore(path: string, storage: Protection) {
  function protectedStorage(): void {
    if (!storage.isEncryptionAvailable() || (process.platform === 'linux' && storage.getSelectedStorageBackend() === 'basic_text')) throw new Error(STORAGE)
  }
  function read() {
    if (!existsSync(path)) return null
    try {
      protectedStorage()
      const { key, voice } = JSON.parse(readFileSync(path, 'utf8')) as { key: string; voice: string }
      return { key: storage.decryptString(Buffer.from(key, 'base64')), voice }
    } catch { throw new Error(STORAGE) }
  }
  return {
    read,
    save(key: string, voice: string): void {
      if (typeof key !== 'string' || typeof voice !== 'string' || (voice !== '' && !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(voice))) throw new Error('Enter a Cartesia voice ID or leave it blank.')
      const token = key.trim() || read()?.key
      if (!token || !/^[!-~]{1,1024}$/.test(token)) throw new Error(SETUP)
      try {
        protectedStorage()
        writeJson(path, { key: storage.encryptString(token).toString('base64'), voice })
      } catch { throw new Error(STORAGE) }
    },
    remove(): void {
      try { rmSync(path, { force: true }) } catch { throw new Error(STORAGE) }
    },
  }
}

export async function synthesize(text: string, key: string, voice: string, signal: AbortSignal): Promise<ArrayBuffer> {
  if (typeof text !== 'string') throw new Error('Expected text.')
  let fence = ''
  const transcript = skillsOf(text).text.split('\n').filter((line) => {
    const marker = line.trimStart().slice(0, 3)
    if (marker !== '```' && marker !== '~~~') return !fence
    if (!fence) fence = marker
    else if (marker === fence) fence = ''
    return false
  }).join('\n')
    .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+|[*`#]/g, '').trim()
  if (!transcript) throw new Error('No text to read aloud.')
  if (transcript.length > 5000) throw new Error('Cartesia playback is limited to 5,000 characters.')
  if (containsSecret(transcript) || /\bsk_car_/.test(transcript) || transcript.includes(key)) throw new Error('This answer may contain a secret. Playback skipped.')
  const request = AbortSignal.any([signal, AbortSignal.timeout(60_000)])
  const failed = () => new Error(request.aborted ? 'Cartesia request stopped or timed out.' : 'Could not reach Cartesia. Check your connection.')
  const response = await fetch('https://api.cartesia.ai/tts/bytes', {
    method: 'POST', redirect: 'error', signal: request,
    headers: { Authorization: `Bearer ${key}`, 'Cartesia-Version': '2026-08-14', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model_id: 'sonic-3.6', transcript, voice: voice || DEFAULT_VOICE,
      language: /[а-яё]/i.test(transcript) ? 'ru' : 'en',
      output_format: { container: 'wav', encoding: 'pcm_s16le', sample_rate: 44100 },
    }),
  }).catch(() => { throw failed() })
  if (response.status === 401 || response.status === 403) throw new Error('Check your Cartesia API key and access.')
  if (response.status === 402 || response.status === 429) throw new Error('Check your Cartesia credits or try again later.')
  if (!response.ok) throw new Error('Could not generate speech. Check the Cartesia voice ID or try again later.')
  const audio = await response.arrayBuffer().catch(() => { throw failed() })
  if (audio.byteLength < 12 || Buffer.from(audio, 0, 4).toString() !== 'RIFF' || Buffer.from(audio, 8, 4).toString() !== 'WAVE') throw new Error('Cartesia did not return WAV audio.')
  return audio
}

export function registerCartesia(ipc: IpcMain, storage: Protection, path: string, allowed: (sender: WebContents) => boolean): void {
  const store = cartesiaStore(path, storage)
  const pending = new WeakMap<WebContents, AbortController>()
  function check(sender: WebContents): void {
    if (!allowed(sender)) throw new Error('Open Cartesia in the desktop chat.')
  }
  ipc.handle('cartesia:voice', ({ sender }) => { check(sender); return store.read()?.voice ?? null })
  ipc.handle('cartesia:save', ({ sender }, key: string, voice: string) => { check(sender); store.save(key, voice) })
  ipc.handle('cartesia:remove', ({ sender }) => { check(sender); store.remove() })
  ipc.on('cartesia:stop', ({ sender }) => pending.get(sender)?.abort())
  ipc.handle('cartesia:speak', async ({ sender }, text: string) => {
    check(sender)
    const saved = store.read()
    if (!saved) throw new Error(SETUP)
    pending.get(sender)?.abort()
    const controller = new AbortController()
    pending.set(sender, controller)
    try { return await synthesize(text, saved.key, saved.voice, controller.signal) }
    finally { if (pending.get(sender) === controller) pending.delete(sender) }
  })
}
