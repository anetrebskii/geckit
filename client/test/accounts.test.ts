import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClaudeAccount, SessionProvider } from '../src/shared/api'

const account = vi.fn<(provider: SessionProvider) => Promise<ClaudeAccount | undefined>>()
beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  vi.stubGlobal('window', { geckit: { chat: { account } }, setTimeout })
  account.mockReset()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('shared account requests', () => {
  it('shares a pending measurement for one assistant and keeps other assistants independent', async () => {
    let finish: (result: ClaudeAccount) => void = () => undefined
    account.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    const { readAccount } = await import('../src/renderer/src/chat/accounts')
    const first = readAccount('claude')
    await vi.advanceTimersByTimeAsync(5000)
    expect(readAccount('claude')).toBe(first)
    expect(readAccount('codex')).not.toBe(first)
    expect(account.mock.calls).toEqual([['claude'], ['codex']])
    finish({ provider: 'codex', here: true, signedIn: true })
  })

  it('always requests a fresh measurement after completion', async () => {
    account.mockResolvedValue({ provider: 'claude', here: true, signedIn: true })
    const { readAccount } = await import('../src/renderer/src/chat/accounts')
    const first = readAccount('claude')
    await first
    await readAccount('claude')
    expect(account).toHaveBeenCalledTimes(2)
  })

  it('allows recovery from a failed measurement', async () => {
    account.mockRejectedValueOnce(new Error('Link unavailable')).mockResolvedValue({ provider: 'codex', here: true, signedIn: true })
    const { readAccount } = await import('../src/renderer/src/chat/accounts')
    await expect(readAccount('codex')).rejects.toThrow('Link unavailable')
    expect((await readAccount('codex'))?.provider).toBe('codex')
    expect(account).toHaveBeenCalledTimes(2)
  })
})

it('refreshes only the local catalog on account reads and version notifications', async () => {
  const { readAccount, accountChanged } = await import('../src/renderer/src/chat/accounts')
  const { providerModels } = await import('../src/renderer/src/provider-models')
  const models = vi.fn(async () => [{ name: 'Flash', value: 'flash' }])
  const source = { chat: { account, models } }
  vi.stubGlobal('window', { geckit: source })
  const local = providerModels(source, 'codex')
  const remote = providerModels(source, 'codex', 'ssh://other/project')
  const info = (version: string): ClaudeAccount => ({
    provider: 'codex', here: true, signedIn: true, program: { version, path: '/bin/codex', from: 'npm' },
  })
  account.mockResolvedValueOnce(info('1')).mockResolvedValueOnce(info('2'))
  await readAccount('codex')
  await local.load()
  await remote.load('ssh://other/project')
  await readAccount('codex')
  await vi.advanceTimersByTimeAsync(0)
  expect(models).toHaveBeenCalledTimes(3)
  accountChanged(info('2'))
  accountChanged({ provider: 'codex', here: false, signedIn: undefined })
  accountChanged(info('3'))
  await vi.advanceTimersByTimeAsync(0)
  expect(models).toHaveBeenCalledTimes(4)
  expect(models).toHaveBeenLastCalledWith(undefined, 'codex')
})

it('honours the first version event for an open picker and ignores an older account reply', async () => {
  const { readAccount, accountChanged } = await import('../src/renderer/src/chat/accounts')
  const { providerModels } = await import('../src/renderer/src/provider-models')
  const models = vi.fn(async () => [{ name: 'Opus', value: 'opus' }])
  const source = { chat: { account, models } }
  vi.stubGlobal('window', { geckit: source })
  const entry = providerModels(source, 'claude')
  await entry.load()
  const current = { here: true, signedIn: true, program: { version: '2', path: '/bin/claude', from: 'npm' } }
  account.mockResolvedValueOnce({ ...current, program: { ...current.program, version: '1' } })
  const older = readAccount('claude')
  accountChanged(current)
  await older
  await vi.advanceTimersByTimeAsync(0)
  expect(models).toHaveBeenCalledTimes(2)
  accountChanged(current)
  await vi.advanceTimersByTimeAsync(0)
  expect(models).toHaveBeenCalledTimes(2)
})
