import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'

import { superviseBroker } from '../src/service/broker-process'

vi.mock('node:child_process', () => ({
  spawn: () => {
    const child = new EventEmitter()
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    queueMicrotask(() => {
      stdout.write('ready test\n')
      child.emit('exit', 1)
    })
    return Object.assign(child, { stdin, stdout, stderr, kill: () => undefined })
  },
}))

it('backs off and stops retrying when the broker crashes after reporting ready', async () => {
  vi.useFakeTimers()
  const folder = mkdtempSync(join(tmpdir(), 'geckit-broker-supervisor-'))
  vi.stubEnv('GECKIT_BROKER_DIR', folder)
  const log = vi.fn()
  const broker = superviseBroker({ source: true, path: join(folder, 'broker'), log })
  try {
    await vi.advanceTimersByTimeAsync(999)
    expect(log).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(log).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(35_000)
    expect(log.mock.calls.flat().filter((line) => line === 'Secrets broker ready.')).toHaveLength(4)
    expect(broker.state().reason).toContain('after 3 tries')
    expect(() => broker.endpoint()).toThrow(/after 3 tries/)
  } finally {
    broker.stop()
    vi.unstubAllEnvs()
    vi.useRealTimers()
    rmSync(folder, { recursive: true, force: true })
  }
})
