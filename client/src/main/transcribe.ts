import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { unlinkSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import type { Answered, TranscribeRequest } from '../shared/api'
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
    writeFileSync(path, request.audio, 'base64')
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
