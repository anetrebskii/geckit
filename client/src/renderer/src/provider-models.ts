import { useEffect, useSyncExternalStore } from 'react'
import { modelName } from '../../shared/api'
import { resolvedModel } from '../../shared/model-details'
import type { ModelsSaid, SessionProvider } from '../../shared/api'
import { hostOf } from '../../shared/hosts'

type ModelSource = { readonly chat: Pick<Window['geckit']['chat'], 'models'> }

// Match the service's version check. Revalidate on use without clearing the last good list.
const FRESH_MS = 60_000

function catalog(source: ModelSource, provider: SessionProvider) {
  let said: ModelsSaid = 'unasked'
  let freshUntil = 0
  let pending: Promise<void> | undefined
  const listeners = new Set<() => void>()
  const publish = (next: ModelsSaid): void => {
    said = next
    for (const notify of listeners) notify()
  }
  return {
    read: () => said,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => { listeners.delete(notify) }
    },
    load(root?: string): Promise<void> {
      if (pending) return pending
      if (Date.now() < freshUntil) return Promise.resolve()
      pending = Promise.resolve()
        .then(() => source.chat.models(root, provider))
        .catch(() => undefined)
        .then((models) => {
          pending = undefined
          if (models !== undefined) {
            freshUntil = Date.now() + FRESH_MS
            publish(models)
          } else if (typeof said === 'string') publish('unsaid')
        })
      if (typeof said === 'string') publish('asking')
      return pending
    },
  }
}

// Each workspace has its own chat API. Local folders share a tool, SSH hosts have their own.
const workspaces = new WeakMap<ModelSource, Map<string, ReturnType<typeof catalog>>>()

export function providerModels(source: ModelSource, provider: SessionProvider, root?: string) {
  let entries = workspaces.get(source)
  if (!entries) {
    entries = new Map()
    workspaces.set(source, entries)
  }
  const key = JSON.stringify([provider, hostOf(root ?? '')])
  let entry = entries.get(key)
  if (!entry) {
    entry = catalog(source, provider)
    entries.set(key, entry)
  }
  return entry
}

export function useProviderModels(provider: SessionProvider, root?: string, automatic = true) {
  const entry = providerModels(window.geckit, provider, root)
  const said = useSyncExternalStore(entry.subscribe, entry.read, entry.read)
  useEffect(() => {
    if (automatic) void entry.load(root)
  }, [entry, root, automatic])
  return { said, catalog: typeof said === 'string' ? undefined : said, ask: () => { void entry.load(root) } }
}

export function modelLabel(models: ModelsSaid | undefined, value: string, fallback = 'Default'): string {
  if (!value) return fallback
  const match = resolvedModel(typeof models === 'string' ? undefined : models, value)
  if (match) return match.name
  return /^(opus|sonnet|haiku)$/.test(value) ? modelName(`claude-${value}`) : modelName(value)
}

// A display-only label follows catalog updates without starting a provider to draw a row.
export function useModelLabel(provider: SessionProvider, value: string, root?: string): string {
  const entry = providerModels(window.geckit, provider, root)
  const read = () => modelLabel(entry.read(), value)
  return useSyncExternalStore(entry.subscribe, read, read)
}
