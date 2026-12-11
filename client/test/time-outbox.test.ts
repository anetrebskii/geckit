import { afterEach, expect, it, vi } from 'vitest'
import { timeOutbox } from '../src/renderer/src/remote/time-outbox'
import type { TimeMarkInput } from '../src/shared/time'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function phone() {
  const data = new Map<string, string>()
  const parent = Object.assign(new EventTarget(), { geckitPhoneForeground: true })
  const surface = Object.assign(new EventTarget(), { parent })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  })
  vi.stubGlobal('window', surface)
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
  const foreground = (visible: boolean): void => {
    parent.geckitPhoneForeground = visible
    parent.dispatchEvent(new Event('geckit:foreground'))
  }
  return { data, end: () => surface.dispatchEvent(new Event('pagehide')), foreground }
}

it('preserves offline marks and acknowledges ordered batches without losing a queued end', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-10T10:00:00Z'))
  const device = phone()
  const send = vi.fn(async (batch: readonly TimeMarkInput[]) => ({ accepted: batch.length }))
  send.mockResolvedValueOnce({ accepted: 1 })
  const outbox = timeOutbox('computer', send)
  outbox.watch('task')
  await vi.advanceTimersByTimeAsync(120_000)
  device.foreground(false)
  expect(send).not.toHaveBeenCalled()

  outbox.canSend(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(send.mock.lastCall?.[0]).toEqual([
    { kind: 'open', phase: 'start', session: 'task', at: '2026-12-10T10:00:00.000Z' },
    { kind: 'open', phase: 'end', session: 'task', at: '2026-12-10T10:02:00.000Z', began: '2026-12-10T10:00:00.000Z' },
  ])
  outbox.canSend(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(send.mock.lastCall?.[0]).toMatchObject([{ kind: 'open', phase: 'end', at: '2026-12-10T10:02:00.000Z' }])
  expect(device.data.size).toBe(0)
  device.end()
})

it('recovers previously open phone marks at the last local checkpoint', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-10T10:00:00Z'))
  const device = phone()
  const send = vi.fn(async (batch: readonly TimeMarkInput[]) => ({ accepted: batch.length }))
  const first = timeOutbox('computer', send)
  first.watch('task')
  await vi.advanceTimersByTimeAsync(60_000)
  const reopened = timeOutbox('computer', send)
  reopened.canSend(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(send.mock.lastCall?.[0]).toMatchObject([
    { kind: 'open', phase: 'start', at: '2026-12-10T10:00:00.000Z' },
    { kind: 'open', phase: 'end', at: '2026-12-10T10:01:00.000Z', recovered: true },
  ])
  device.end()
})

it('retries after renegotiation and keeps pending marks with their paired computer', async () => {
  vi.useFakeTimers()
  const device = phone()
  let disconnected = (): void => undefined
  const pending = new Promise<void>((resolve) => { disconnected = resolve })
  const send = vi.fn(async (batch: readonly TimeMarkInput[]) => ({ accepted: batch.length }))
  send.mockImplementationOnce(async () => { await pending; throw new Error('Disconnected') })
  const first = timeOutbox('first', send)
  first.watch('task')
  first.canSend(true)
  first.canSend(false)
  first.canSend(true)
  disconnected()
  await vi.advanceTimersByTimeAsync(0)
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0])

  const otherSend = vi.fn(async (batch: readonly TimeMarkInput[]) => ({ accepted: batch.length }))
  timeOutbox('second', otherSend).canSend(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(otherSend).not.toHaveBeenCalled()
  device.end()
})
