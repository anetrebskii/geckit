import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { dictationPhrases } from '../src/shared/dictation-phrases'

beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(100_000) })
afterEach(() => { vi.restoreAllMocks() })

const clip = (text: string) => new Blob([text])

it('replaces the preview once at a pause and appends only the new phrase on stop', async () => {
  const split = vi.fn(async () => clip('Первая.'))
  const show = vi.fn()
  const phrases = dictationPhrases({ split, soFar: () => clip('Пер…') }, audio => audio.text(), show, () => true)
  const start = Date.now()
  phrases.tick(start + 3000, start + 3000)
  phrases.tick(start + 3999, start + 3000)
  expect(split).not.toHaveBeenCalled()
  phrases.tick(start + 4000, start + 3000)
  phrases.tick(start + 7000, start + 3000)
  expect(split).toHaveBeenCalledTimes(1)
  expect(await phrases.finish(clip('Second.'), start + 7100)).toBe('Первая. Second.')
  expect(show.mock.calls.flat()).toEqual(['Пер…', 'Первая.', 'Первая. Second.'])
})

it('waits for the final in flight and skips the silence after it', async () => {
  const read = vi.fn((audio: Blob) => audio.text())
  const phrases = dictationPhrases({ split: async () => clip('Done'), soFar: vi.fn() }, read, vi.fn(), () => true)
  const last = Date.now() + 1000
  phrases.tick(last + 1000, last)
  expect(await phrases.finish(clip('silence'), last)).toBe('Done.')
  expect(read).toHaveBeenCalledTimes(1)
})

it('ignores a click after a pause without losing spoken words or blocking the final', async () => {
  const show = vi.fn()
  const phrases = dictationPhrases({ split: async () => clip('Thank you'), soFar: vi.fn() },
    async audio => audio.size === 1 ? null : audio.text(), show, () => true)
  const last = Date.now() + 1000
  phrases.tick(last + 1000, last)
  expect(await phrases.finish(clip('!'), last + 1200)).toBe('Thank you.')
  expect(show).toHaveBeenCalledTimes(1)
})

it('does not send a preview when the final detector disagrees', async () => {
  const phrases = dictationPhrases({ split: vi.fn(), soFar: () => clip('preview') },
    vi.fn(async (): Promise<string | null> => null).mockResolvedValueOnce('preview'), vi.fn(), () => true)
  const last = Date.now() + 3000
  phrases.tick(last, last)
  await expect(phrases.finish(clip('noise'), last)).rejects.toThrow('Nothing was heard')
})

it.each([
  ['Закончено', 'Закончено.'],
  ['Мы готовы,', 'Мы готовы.'],
  ['Вопрос?', 'Вопрос?'],
  ['«Готово!»', '«Готово!»'],
  ['Думаю…', 'Думаю…'],
])('punctuates a one-second pause before the next timer tick for %s', async (text, expected) => {
  const phrases = dictationPhrases({ split: vi.fn(), soFar: vi.fn() }, audio => audio.text(), vi.fn(), () => true)
  const last = Date.now() + 100
  vi.mocked(Date.now).mockReturnValue(last + 1000)
  expect(await phrases.finish(clip(text), last)).toBe(expected)
})

it('limits uninterrupted dictation to 24 seconds per clip and serializes recognition', async () => {
  const start = Date.now()
  let now = start
  let boundary = start
  const sizes: number[] = []
  let busy = false
  const phrases = dictationPhrases({
    split: async () => {
      sizes.push(now - boundary)
      boundary = now
      return clip('segment')
    },
    soFar: () => clip('preview'),
  }, async audio => {
    expect(busy).toBe(false)
    busy = true
    const text = await audio.text()
    busy = false
    return text
  }, vi.fn(), () => true)
  const end = start + 600_000
  for (now += 200; now <= end; now += 200) phrases.tick(now, now)
  expect(await phrases.finish(clip('end'), end)).toBe('segment '.repeat(25) + 'end')
  expect(Math.max(...sizes)).toBe(24_000)
})

it('ignores late replies and queued clips after sending or switching sessions', async () => {
  let current = true
  const show = vi.fn()
  const read = vi.fn(async () => { current = false; return 'late' })
  const phrases = dictationPhrases({ split: async () => clip('first'), soFar: vi.fn() }, read, show, () => current)
  const last = Date.now() + 1000
  phrases.tick(last + 1000, last)
  await phrases.finish(clip('second'), last + 1200)
  expect(read).toHaveBeenCalledTimes(1)
  expect(show).not.toHaveBeenCalled()
})

it('does not authorize sending when an earlier final failed', async () => {
  const phrases = dictationPhrases({ split: async () => clip('first'), soFar: vi.fn() },
    vi.fn(async (audio: Blob) => audio.text()).mockRejectedValueOnce(new Error('offline')), vi.fn(), () => true)
  const last = Date.now() + 1000
  phrases.tick(last + 1000, last)
  await expect(phrases.finish(clip('second'), last + 1200)).rejects.toThrow('offline')
})

it('keeps the preview for review if the final is blank and later speech succeeds', async () => {
  const show = vi.fn()
  const phrases = dictationPhrases({ split: async () => clip(''), soFar: () => clip('First') },
    audio => audio.text(), show, () => true)
  const last = Date.now() + 3000
  phrases.tick(last, last)
  phrases.tick(last + 1000, last)
  await expect(phrases.finish(clip('second'), last + 1200)).rejects.toThrow('Nothing was heard')
  expect(show).toHaveBeenLastCalledWith('First second')
})
