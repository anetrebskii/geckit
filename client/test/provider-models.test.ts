import { afterEach, expect, it, vi } from 'vitest'
import { modelLabel, providerModels } from '../src/renderer/src/provider-models'

const list = [{ name: 'Flash', value: 'flash', reasoning: [{ value: 'high' as const, says: 'High' }] }]

afterEach(() => { vi.useRealTimers() })

it('shares pending and ready models across local folders and isolates providers, hosts and workspaces', async () => {
  const source = { chat: { models: vi.fn(async () => list) } }
  const first = providerModels(source, 'claude', '/first')
  const notify = vi.fn()
  const off = first.subscribe(notify)
  const loading = first.load('/first')
  await providerModels(source, 'claude', '/second').load('/second')
  await loading
  off()
  expect(notify).toHaveBeenCalledTimes(2)
  expect(providerModels(source, 'codex').read()).toBe('unasked')
  expect(providerModels({ ...source }, 'claude').read()).toBe('unasked')
  const host = providerModels(source, 'claude', 'ssh://one/a')
  expect(host.read()).toBe('unasked')
  expect(providerModels(source, 'claude', 'ssh://one/b')).toBe(host)
  expect(providerModels(source, 'claude', 'ssh://two/a')).not.toBe(host)
  const again = providerModels(source, 'claude')
  expect(again.read()).toBe(list)
  await again.load()
  expect(source.chat.models).toHaveBeenCalledTimes(1)
})

it('retries missing catalogs and keeps reasoning visible during refresh and after failure', async () => {
  vi.useFakeTimers()
  const models = vi.fn<Window['geckit']['chat']['models']>()
    .mockResolvedValueOnce(undefined).mockResolvedValueOnce(list)
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([])
  const entry = providerModels({ chat: { models } }, 'codex')
  await entry.load()
  expect(entry.read()).toBe('unsaid')
  await entry.load()
  vi.advanceTimersByTime(3_599_999)
  await entry.load()
  expect(models).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(1)
  const refresh = entry.load()
  expect(entry.read()).toBe(list)
  await refresh
  expect(models).toHaveBeenCalledTimes(3)
  expect(entry.read()).toBe(list)
  await entry.load()
  expect(entry.read()).toEqual([])
})

it('joins an unfinished request when switching back and keeps out-of-order replies separate', async () => {
  let finish: (models: typeof list) => void = () => undefined
  const slow = new Promise<typeof list>((resolve) => { finish = resolve })
  const models = vi.fn<Window['geckit']['chat']['models']>()
    .mockReturnValueOnce(slow).mockResolvedValueOnce([])
  const source = { chat: { models } }
  const first = providerModels(source, 'claude').load()
  const other = providerModels(source, 'codex')
  await other.load()
  const back = providerModels(source, 'claude')
  expect(back.read()).toBe('asking')
  expect(back.load()).toBe(first)
  finish(list)
  await first
  expect(back.read()).toBe(list)
  expect(other.read()).toEqual([])
  expect(models).toHaveBeenCalledTimes(2)
})

it('uses catalog names for saved aliases and IDs without inferring versions on a cold cache', () => {
  const models = [{ value: 'opus', id: 'claude-opus-5', name: 'Opus 5 (extended)', isDefault: true }]
  expect(modelLabel('unasked', 'opus')).toBe('Opus')
  expect(modelLabel('asking', 'claude-opus-5')).toBe('Opus 5')
  expect(modelLabel(models, 'opus')).toBe('Opus 5 (extended)')
  expect(modelLabel(models, 'claude-opus-5')).toBe('Opus 5 (extended)')
  expect(modelLabel(models, '')).toBe('Default')
  expect(modelLabel(models, 'custom-v2')).toBe('custom-v2')
  expect(modelLabel('unsaid', 'gpt-6.2-sol')).toBe('GPT-6.2 Sol')
})

it('refreshes immediately on a version change and drops late replies from previous versions', async () => {
  let finish: (models: typeof list) => void = () => undefined
  const slow = new Promise<typeof list>((resolve) => { finish = resolve })
  const latest = [{ value: 'next', name: 'Next' }]
  const models = vi.fn<Window['geckit']['chat']['models']>()
    .mockResolvedValueOnce(list).mockReturnValueOnce(slow).mockResolvedValueOnce(latest)
  const entry = providerModels({ chat: { models } }, 'plugin:other')
  entry.observeVersion('1')
  expect(entry.read()).toBe('unasked')
  await entry.load('/project')
  entry.observeVersion('1')
  await entry.load()
  expect(models).toHaveBeenCalledTimes(1)
  entry.observeVersion('2')
  const second = entry.load()
  expect(entry.read()).toBe(list)
  entry.observeVersion('3')
  await entry.load()
  expect(entry.read()).toBe(latest)
  finish(list)
  await second
  expect(entry.read()).toBe(latest)
  expect(models).toHaveBeenCalledTimes(3)
  expect(models).toHaveBeenLastCalledWith('/project', 'plugin:other')
})
