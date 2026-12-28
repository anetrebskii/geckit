import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'

import { modelDownload } from '../src/main/model-download'
import { speechEndpoint } from '../src/main/silero'

it('ignores silence, brief sounds and pauses within a phrase', () => {
  const ended = speechEndpoint()
  const frames = (probability: number, count: number) => {
    for (let i = 0; i < count; i++) expect(ended(probability)).not.toBe('ended')
  }
  frames(0, 100)
  frames(1, 4)
  frames(0, 50)
  frames(0.7, 5)
  frames(0, 24)
  frames(0.8, 1)
  frames(0, 24)
  expect(ended(0)).toBe('ended')
  frames(0, 60)
  frames(1, 5)
  frames(0, 24)
  expect(ended(0)).toBe('ended')
  expect(speechEndpoint()(0)).toBe('quiet')
})

it('shares an in-progress download, resumes its partial file and reuses verified bytes', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'geckit-model-'))
  try {
    const path = join(folder, 'model')
    const digest = createHash('sha256').update('abcdef').digest('hex')
    writeFileSync(path + '.part', 'ab')
    const model = modelDownload(() => path, 'https://example.org/test', 6, digest)
    expect(model.status()).toEqual({ state: 'absent', received: 2, total: 6 })
    const fetch = vi.fn(async () => new Response('cdef', { status: 206 }))
    vi.stubGlobal('fetch', fetch)
    const states: string[] = []
    model.watch((progress) => states.push(progress.state))
    const first = model.install()
    expect(model.install()).toBe(first)
    await first
    expect(fetch).toHaveBeenCalledWith('https://example.org/test', expect.objectContaining({ headers: { Range: 'bytes=2-' } }))
    expect(readFileSync(await model.install(), 'utf8')).toBe('abcdef')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(states[0]).toBe('downloading')
    expect(states.at(-1)).toBe('ready')
  } finally {
    vi.unstubAllGlobals()
    rmSync(folder, { recursive: true, force: true })
  }
})
