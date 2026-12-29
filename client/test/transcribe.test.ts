import { expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

import { transcribe } from '../src/main/transcribe'
import { speechEnd } from '../src/main/silero'
import { join } from '../src/shared/wav'

vi.mock('../src/main/silero', () => ({ speechEnd: vi.fn() }))
vi.mock('../src/main/whisper', () => ({ fetchSpeechModel: async () => 'model', whisperCli: () => 'whisper' }))
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util')
  return { execFile: Object.assign(vi.fn(), { [promisify.custom]: run }) }
})
const run = vi.hoisted(() => vi.fn(async (_cli: string, args: string[]) => {
  const path = args[args.indexOf('-f') + 1]
  if (!path) throw new Error('Missing WAV')
  const wav = readFileSync(path)
  expect(wav.readUInt32LE(4)).toBe(wav.length - 8)
  expect(wav.readUInt32LE(40)).toBe(2048)
  expect(wav.length).toBe(44 + 2048)
  return { stdout: 'Thank you.' }
}))

const wav = Buffer.from(join('', ''), 'base64')
wav.writeUInt32LE(4096, 40)
wav.writeUInt32LE(4132, 4)
const audio = Buffer.concat([wav, Buffer.alloc(4096)]).toString('base64')

it('skips Whisper for silence, trims trailing silence and preserves genuine thanks', async () => {
  vi.mocked(speechEnd).mockResolvedValueOnce(0).mockResolvedValueOnce(2048)
  expect(await transcribe({ audio })).toEqual({ ok: true, noSpeech: true, text: '' })
  expect(run).not.toHaveBeenCalled()
  expect(await transcribe({ audio })).toEqual({ ok: true, text: 'Thank you.' })
  expect(run).toHaveBeenCalledTimes(1)
})
