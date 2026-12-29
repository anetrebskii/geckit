import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

import { cartesiaStore, cartesiaVoice, synthesize } from '../src/main/cartesia'

const voice = 'db6b0ed5-d5d3-463d-ae85-518a07d3c2b4'
const token = 'fixture-token'
const play = (text: string) => synthesize(text, token, '', new AbortController().signal)

afterEach(() => { vi.unstubAllGlobals() })

it('keeps only the encrypted key, retains it on voice changes and removes it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cartesia-'))
  try {
    const file = join(dir, 'voice.json')
    const protection = {
      isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'gnome_libsecret' as const,
      encryptString: (value: string) => Buffer.from(value.split('').reverse().join('')),
      decryptString: (value: Buffer) => value.toString().split('').reverse().join(''),
    }
    const store = cartesiaStore(file, protection)
    expect(store.read()).toBeNull()
    expect(() => store.save('', '')).toThrow('API key')
    expect(() => store.save(token, 'bad')).toThrow('voice ID')
    store.save(token, '')
    expect(readFileSync(file, 'utf8')).not.toContain(token)
    store.save('', voice)
    expect(cartesiaStore(file, protection).read()).toEqual({ key: token, voice })
    protection.isEncryptionAvailable = () => false
    expect(() => store.save('replacement', '')).toThrow('secure storage')
    store.remove()
    expect(store.read()).toBeNull()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

it('sends Russian prose once and excludes links, fenced code and the skills footer', async () => {
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => new Response('RIFFtestWAVE'))
  vi.stubGlobal('fetch', fetch)
  await play('**Привет** [мир](https://example.org)\n```sh\nprivate\n```\n\nSkills used\n- a')
  expect(fetch).toHaveBeenCalledTimes(1)
  const call = fetch.mock.calls[0]!
  expect(call[0]).toBe('https://api.cartesia.ai/tts/bytes')
  expect(call[1].headers).toMatchObject({ Authorization: 'Bearer fixture-token', 'Cartesia-Version': '2026-08-14' })
  expect(JSON.parse(String(call[1].body))).toMatchObject({ language: 'ru', transcript: 'Привет мир', voice, model_id: 'sonic-3.6' })
})

it('does not send empty, sensitive or overlong text', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  for (const text of ['~~~\ncode', 'x'.repeat(5001), token, 'sk_car_other', 'sk-abcdefghijklmnop']) await expect(play(text)).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
})

it('keeps server details out of errors and rejects invalid audio', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response(token, { status: 401 })).mockResolvedValueOnce(new Response(token, { status: 429 })).mockResolvedValueOnce(new Response('html'))
  vi.stubGlobal('fetch', fetch)
  await expect(play('hello')).rejects.toThrow('Check your Cartesia API key and access.')
  await expect(play('hello')).rejects.toThrow('credits')
  await expect(play('hello')).rejects.toThrow('WAV')
})

it('stops only the playback of the client that asked', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cartesia-'))
  try {
    const storage = { isEncryptionAvailable: () => true, encryptString: (value: string) => Buffer.from(value), decryptString: (value: Buffer) => value.toString() }
    const service = cartesiaVoice(join(dir, 'cartesia.json'), storage)
    await expect(service.speak('one', 'hello')).rejects.toThrow('Add a Cartesia API key')
    service.save(token, '')
    vi.stubGlobal('fetch', vi.fn((_url: string, options: RequestInit) => new Promise<Response>((done, fail) => {
      options.signal?.addEventListener('abort', () => fail(new Error('aborted')))
      setTimeout(() => done(new Response('RIFFtestWAVE')), 20)
    })))
    const one = service.speak('one', 'hello')
    const two = service.speak('two', 'hello')
    service.stop('one')
    await expect(one).rejects.toThrow('stopped')
    expect((await two).byteLength).toBe(12)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
