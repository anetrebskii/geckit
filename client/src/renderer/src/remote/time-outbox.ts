import type { TimeMarkInput } from '../../../shared/time'

const batchSize = 100
const keyOf = ({ kind, session }: TimeMarkInput): string => JSON.stringify([kind, session])
const at = (): string => new Date().toISOString()

interface SavedTime {
  readonly queued: TimeMarkInput[]
  readonly live: TimeMarkInput[]
  readonly seen: string
}

export function timeOutbox(server: string, send: (batch: readonly TimeMarkInput[], seen: string, live: readonly TimeMarkInput[]) => Promise<{ readonly accepted: number }>) {
  const storageKey = `time-outbox-v1:${server}`
  let saved: SavedTime | undefined
  try {
    const text = localStorage.getItem(storageKey)
    if (text !== null) saved = JSON.parse(text) as SavedTime
  } catch { /* Recording can still run in memory if storage is unavailable. */ }
  const queued = saved?.queued ?? []
  for (const one of saved?.live ?? []) {
    if (saved !== undefined) queued.push({ ...one, phase: 'end', at: saved.seen < one.at ? one.at : saved.seen, recovered: true, began: one.at })
  }
  const live = new Map<string, TimeMarkInput>()
  let watching: string | undefined
  let manager: string | undefined
  let open: string | undefined
  let foreground = window.parent.geckitPhoneForeground !== false
  let seen = at()
  let allowed = false
  let capability = 0
  let sending = false

  const keep = (): void => {
    try {
      if (queued.length === 0 && live.size === 0) localStorage.removeItem(storageKey)
      else localStorage.setItem(storageKey, JSON.stringify({ queued, live: [...live.values()], seen } satisfies SavedTime))
    } catch { /* Keep the current outbox and retry on the next checkpoint. */ }
  }

  const flush = async (): Promise<void> => {
    if (!allowed || sending || queued.length === 0 && live.size === 0) return
    sending = true
    const sendingWith = capability
    try {
      do {
        const batch = queued.slice(0, batchSize)
        const { accepted } = await send(batch, seen, [...live.values()])
        if (!Number.isInteger(accepted) || accepted < 0 || accepted > batch.length) break
        queued.splice(0, accepted)
        keep()
        if (accepted < batch.length) break
      } while (queued.length > 0 && allowed)
    } catch { /* Keep unacknowledged marks for the next connection or minute. */ }
    finally {
      sending = false
      if (allowed && capability !== sendingWith) void flush()
    }
  }
  const mark = (one: TimeMarkInput): void => {
    const key = keyOf(one)
    const began = live.get(key)?.at
    if (one.phase === 'start') live.set(key, one)
    else live.delete(key)
    queued.push(one.phase === 'end' && began !== undefined ? { ...one, began } : one)
    seen = at()
    keep()
    void flush()
  }
  const changed = (): void => {
    const session = foreground && document.visibilityState === 'visible' ? manager ?? watching : undefined
    if (session === open) return
    const when = at()
    if (open !== undefined) mark({ at: when, kind: 'open', phase: 'end', session: open })
    open = session
    if (session !== undefined) mark({ at: when, kind: 'open', phase: 'start', session })
  }
  const active = (): void => { foreground = window.parent.geckitPhoneForeground !== false; changed() }
  document.addEventListener('visibilitychange', changed)
  window.parent.addEventListener('geckit:foreground', active)
  const tick = setInterval(() => {
    if (live.size > 0 && foreground && document.visibilityState === 'visible') { seen = at(); keep() }
    void flush()
  }, 60_000)
  window.addEventListener('pagehide', () => {
    foreground = false
    changed()
    clearInterval(tick)
    window.parent.removeEventListener('geckit:foreground', active)
    document.removeEventListener('visibilitychange', changed)
  }, { once: true })
  keep()
  return {
    mark,
    watch: (session: string | undefined) => { watching = session; changed() },
    manager: (session: string | undefined) => { manager = session; changed() },
    canSend: (can: boolean) => { if (allowed !== can) capability++; allowed = can; if (can) void flush() },
  }
}

declare global {
  interface Window {
    geckitPhoneForeground?: boolean
    geckitTimeDevice?: 'iphone' | 'android'
  }
}
