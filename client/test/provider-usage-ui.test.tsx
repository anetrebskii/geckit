import { CacheStatus } from '../src/renderer/src/chat/IdleCompact'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, expect, it, vi } from 'vitest'
import { ProviderIcon } from '../src/renderer/src/chat/ProviderIcon'
import { QuotaRows, QuotaStats } from '../src/renderer/src/chat/ProviderUsage'
import { Icon, hasIcon } from '../src/renderer/src/ui/Icon'
import { quotaPart } from '../src/shared/provider-usage'
import { llmProviderInfo, registerProviderInfo } from '../src/shared/providers'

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
  const session = { id: 'plugin:claude-tmux:example', lastMessageAt: 1000, at: 3_600_000 } as const
  const after = (minutes: number, id = String(session.id)): string =>
    renderToStaticMarkup(<CacheStatus session={{ ...session, id }} now={session.lastMessageAt + minutes * 60_000} />)
  expect(after(12)).toContain('Cache ~48m left')
  expect(after(50, 'builtin')).toContain('Cache ~10m left')
  expect(after(60)).toContain('Cache likely expired')
  expect(after(12, 'codex:example')).toContain('Cache ~48m left')
  expect(after(12, 'plugin:other:example')).toContain('Cache ~48m left')
  expect(renderToStaticMarkup(<CacheStatus session={{ id: session.id }} now={session.at} />)).toBe('')
  const unsupported = renderToStaticMarkup(<CacheStatus session={{ ...session, idleCompactUnavailable: true }} now={session.lastMessageAt} />)
  expect(unsupported).toContain('Cache ~60m left')
  expect(unsupported).toContain('does not provide automatic compaction')
  const warning = renderToStaticMarkup(<CacheStatus session={{ ...session, idleCompactAt: Date.now() + 120_000 }} now={Date.now()} />)
  expect(warning).toContain('Auto-compact in')
  expect(warning).toContain('Skip')
  expect(warning).not.toContain('Cache ~')
})

it('uses monochrome provider marks and reuses the Claude mark inside the tmux frame', () => {
  const marks = ['claude', 'codex', 'antigravity', 'minimax', 'ollama', 'zcode'].map((name) => {
    expect(hasIcon(name)).toBe(true)
    const glyph = renderToStaticMarkup(<Icon name={name} size={12} />)
    expect(glyph).toMatch(/<path d="[^"]+" fill="currentColor" stroke="none"/)
    return glyph.match(/<path d="([^"]+)"/)?.[1]
  })
  expect(new Set(marks).size).toBe(6)

  const tmux = renderToStaticMarkup(<Icon name="tmux" size={12} />)
  expect(tmux.match(/<path /g)).toHaveLength(2)
  expect(tmux).toContain(`d="${marks[0]}" fill="currentColor" stroke="none"`)
})

it('selects the branded icons for the existing MiniMax and Ollama libraries', () => {
  const defaults = { browser: 'none', loginCommand: '', planName: '' } as const
  const minimax = { ...defaults, id: 'plugin:minimax-tmux', family: 'plugin:minimax-tmux', name: 'MiniMax Code (tmux)', shortName: 'MCode', icon: 'terminal' } as const
  const ollama = { ...defaults, id: 'plugin:opencode-llama', family: 'plugin:opencode-llama', name: 'OpenCode + Ollama', shortName: 'Ollama', icon: 'opencode-llama', iconPath: 'M3 2h10v12H3z M6 5h4v6H6z' } as const
  expect(llmProviderInfo(minimax.family, undefined, [minimax, ollama]).icon).toBe('minimax')
  const info = llmProviderInfo(ollama.family, undefined, [minimax, ollama])
  expect(info.icon).toBe('ollama')
  expect(info.iconPath).toBeUndefined()
})

it('uses the ZCode mark even when the installed library supplies its old path', () => {
  const oldPath = 'M3 2h7a5 5 0 0 1 0 10H6v2H3Zm3 3v4h4a2 2 0 0 0 0-4Z M8 12h2l4 2-4 2H8Z'
  registerProviderInfo([{ id: 'plugin:zcode', family: 'plugin:zcode', name: 'ZCode', shortName: 'ZCode', icon: 'zcode', iconPath: oldPath, browser: 'none', loginCommand: 'zcode login', planName: 'Z.ai Coding Plan' }])
  try {
    const glyph = renderToStaticMarkup(<ProviderIcon id="plugin:zcode:example" />)
    expect(glyph).toContain(renderToStaticMarkup(<Icon name="zcode" size={12} />))
    expect(glyph).not.toContain(oldPath)
  } finally {
    registerProviderInfo([])
  }
})
