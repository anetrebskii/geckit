import { CacheStatus } from '../src/renderer/src/chat/IdleCompact'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, expect, it, vi } from 'vitest'
import { QuotaRows, QuotaStats } from '../src/renderer/src/chat/ProviderUsage'
import { quotaPart } from '../src/shared/provider-usage'

vi.hoisted(() => { vi.stubGlobal('window', {}) })
vi.stubGlobal('React', React)
afterAll(() => { vi.unstubAllGlobals() })

it('shows the provider explanation without a fabricated quota meter', () => {
  const usage = { quotas: [], unavailableReason: 'No active Token Plan subscription' }
  const rows = renderToStaticMarkup(<QuotaRows usage={usage} now={0} />)
  const stats = renderToStaticMarkup(<QuotaStats usage={usage} now={0} />)
  expect(rows).toContain(usage.unavailableReason)
  expect(stats).toContain(usage.unavailableReason)
  expect(rows).not.toContain('0%')
  expect(stats).not.toContain('0%')
  expect(renderToStaticMarkup(<QuotaRows usage={undefined} now={0} />)).toContain('Unavailable')
})

it('renders credit balances as remaining amounts, including zero, without a usage meter', () => {
  for (const remaining of [1250, 0]) {
    const quota = { id: 'credits', name: 'Credits', remaining, unit: 'credits' }
    const usage = { quotas: [quota], unavailableReason: 'No active Token Plan subscription' }
    const text = `${remaining.toLocaleString()} credits left`
    const rows = renderToStaticMarkup(<QuotaRows usage={usage} now={0} />)
    const stats = renderToStaticMarkup(<QuotaStats usage={usage} now={0} />)
    expect(rows).toContain(text)
    expect(stats).toContain(text)
    expect(rows).not.toContain(usage.unavailableReason)
    expect(rows).not.toContain('0%')
    expect(stats).not.toContain('0%')
    expect(quotaPart(quota)).toBeUndefined()
  }
})

it('uses one cache estimate for every provider even without a token count', () => {
  const session = { id: 'plugin:claude-tmux:example', at: 1000, state: 'working' } as const
  const after = (minutes: number, id = String(session.id)): string =>
    renderToStaticMarkup(<CacheStatus session={{ ...session, id }} now={session.at + minutes * 60_000} />)
  expect(after(12)).toContain('Cache ~48m left')
  expect(after(50, 'builtin')).toContain('Cache ~10m left')
  expect(after(60)).toContain('Cache likely expired')
  expect(after(12, 'codex:example')).toContain('Cache ~48m left')
  expect(after(12, 'plugin:other:example')).toContain('Cache ~48m left')
  const unsupported = renderToStaticMarkup(<CacheStatus session={{ ...session, idleCompactUnavailable: true }} now={session.at} />)
  expect(unsupported).toContain('Cache ~60m left')
  expect(unsupported).toContain('does not provide automatic compaction')
  const warning = renderToStaticMarkup(<CacheStatus session={{ ...session, idleCompactAt: Date.now() + 120_000 }} now={Date.now()} />)
  expect(warning).toContain('Auto-compact in')
  expect(warning).toContain('Skip')
  expect(warning).not.toContain('Cache ~')
})
