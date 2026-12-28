import { dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'

import type { SpeechModel } from '../shared/api'

const TRIES = 5
/** A download that has said nothing for this long is taken as dropped and picked up again. */
const STALLED = 60_000

const sizeOf = (path: string): number => {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

/** Each local speech model has its own progress, partial file and shared in-flight request. */
export function modelDownload(path: () => string, url: string, total: number, digest: string) {
  const partPath = (): string => `${path()}.part`
  let view: SpeechModel | undefined
  let fetching: Promise<string> | undefined
  let toldAt = 0
  const watchers = new Set<(view: SpeechModel) => void>()

  function status(): SpeechModel {
    view ??= existsSync(path())
      ? { state: 'ready', received: total, total }
      : { state: 'absent', received: sizeOf(partPath()), total }
    return view
  }

  /** Told as the download moves, at most five times a second, and at once whenever its state changes. */
  function watch(watcher: (view: SpeechModel) => void): () => void {
    watchers.add(watcher)
    return () => watchers.delete(watcher)
  }

  function set(next: SpeechModel): void {
    const changed = next.state !== status().state
    view = next
    const now = Date.now()
    if (!changed && now - toldAt < 200) return
    toldAt = now
    for (const watcher of watchers) watcher(next)
  }

  /** One go at it, from wherever the part file stands. */
  async function download(): Promise<void> {
    const part = partPath()
    let received = sizeOf(part)
    if (received < total) {
      const stop = new AbortController()
      let quiet = setTimeout(() => stop.abort(), STALLED)
      try {
        const response = await fetch(url, {
          headers: received > 0 ? { Range: `bytes=${String(received)}-` } : {},
          signal: stop.signal,
        })
        if (!response.ok || response.body === null) throw new Error(`Model server answered ${String(response.status)}`)
        // A server that ignores the range sends it all again, from the start.
        if (response.status !== 206) received = 0
        const body = Readable.fromWeb(response.body as ReadableStream<Uint8Array>)
        body.on('data', (chunk: Buffer) => {
          clearTimeout(quiet)
          quiet = setTimeout(() => stop.abort(), STALLED)
          received += chunk.length
          set({ state: 'downloading', received, total })
        })
        await pipeline(body, createWriteStream(part, { flags: received > 0 ? 'a' : 'w' }))
      } finally {
        clearTimeout(quiet)
      }
    }
    if (sizeOf(part) !== total || (await sha256(part)) !== digest) {
      unlinkSync(part)
      throw new Error('The downloaded model was damaged')
    }
    renameSync(part, path())
  }

  /** The model's path, downloaded first where it is not here yet. Asked again while it downloads, the same download is waited for. */
  function install(): Promise<string> {
    if (existsSync(path())) return Promise.resolve(path())
    fetching ??= (async () => {
      mkdirSync(dirname(path()), { recursive: true })
      let failed = ''
      for (let attempt = 1; attempt <= TRIES; attempt += 1) {
        set({ state: 'downloading', received: sizeOf(partPath()), total })
        try {
          await download()
          set({ state: 'ready', received: total, total })
          return path()
        } catch (error) {
          failed = error instanceof Error ? error.message : String(error)
          if (attempt < TRIES) await new Promise((done) => setTimeout(done, attempt * 3_000))
        }
      }
      throw new Error(`The speech model could not be downloaded: ${failed}`)
    })().catch((error: Error) => {
      set({ state: 'failed', received: sizeOf(partPath()), total, error: error.message })
      throw error
    }).finally(() => {
      fetching = undefined
    })
    return fetching
  }
  return { status, install, watch }
}
