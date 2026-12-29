import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { unlinkSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import type { Answered, TranscribeRequest } from '../shared/api'
import { samples } from '../shared/wav'
import { speechEnd } from './silero'
import { fetchSpeechModel, installedSpeechModel, whisperCli } from './whisper'

const run = promisify(execFile)

/** What whisper-cli prints, one line a segment, as one run of text, less its mark for silence. */
const heard = (printed: string): string =>
  printed
    .split('\n')
    .map((line) => line.replace(/\[BLANK_AUDIO\]/g, '').trim())
    .filter((line) => line !== '')
    .join(' ')

/**
 * Speech to text, on this computer with whisper.cpp.
 *
 * The recording arrives from a window as base64, already decoded into a WAV
 * at 16 kHz mono. It goes to disk because whisper-cli wants a file, and the
 * file goes as soon as it has been read.
 */
export async function transcribe(request: TranscribeRequest): Promise<Answered> {
  const path = join(tmpdir(), `geckit-${randomUUID()}.wav`)
  try {
    const wav = Buffer.from(request.audio, 'base64')
    if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
        wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 || wav.readUInt32LE(24) !== 16000 || wav.readUInt16LE(34) !== 16) {
      throw new Error('Expected a 16 kHz mono PCM16 WAV recording')
    }
    const pcm = samples(wav)
    if (!pcm.length || pcm.length % 2) throw new Error('Invalid recording')
    const end = await speechEnd(pcm)
    if (!end) return { ok: true, noSpeech: true, text: '' }
    const start = pcm.byteOffset - wav.byteOffset
    wav.writeUInt32LE(start + end - 8, 4)
    wav.writeUInt32LE(end, start - 4)
    writeFileSync(path, wav.subarray(0, start + end))
    const model = await fetchSpeechModel()
    const threads = String(Math.min(8, availableParallelism()))
    const language = /^[a-z]{2}$/.test(request.language ?? '') ? (request.language ?? 'auto') : 'auto'
    const { stdout } = await run(whisperCli(), ['-m', model, '-f', path, '-l', language,'-t', threads, '-nt', '-np'], { maxBuffer: 16 * 1024 * 1024 })
    return { ok: true, text: heard(stdout) }
  } catch (error) {
    const failed = error as { code?: string }
    if (failed.code === 'ENOENT') return { ok: false, error: 'whisper-cli is missing: run scripts/whisper.sh in client/' }
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  } finally {
    try {
      unlinkSync(path)
    } catch {
      // Already gone, or never written.
    }
  }
}

export async function transcribeInstalledFile(path: string): Promise<string> {
  const model = installedSpeechModel()
  if (model === undefined) throw new Error('Local transcription unavailable: install the speech model in GeckIt Transcribe first. Automatic intake never downloads a model.')
  const { stdout } = await run(whisperCli(), ['-m', model, '-f', path, '-l', 'auto', '-t', String(Math.min(8, availableParallelism())), '-nt', '-np'], { timeout: 300_000, maxBuffer: 16 * 1024 * 1024 })
  return heard(stdout)
}
