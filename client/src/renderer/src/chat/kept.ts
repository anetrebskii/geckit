import { useEffect, useRef } from 'react'

type Kept<T> = Record<string, T>

/** What `useKeep` wrote, by conversation. */
export function readKept<T>(name: string): Kept<T> {
  try {
    return JSON.parse(localStorage.getItem(name) ?? '{}') as Kept<T>
  } catch {
    return {}
  }
}

/**
 * Keeps state by conversation across a restart. Only what this window changed
 * is written, so a conversation's own window and Chat keep each other's.
 */
export function useKeep<T>(name: string, all: Kept<T>, empty: (value: T) => boolean): void {
  const written = useRef(all)
  useEffect(() => {
    const was = written.current
    written.current = all
    if (was === all) return
    const stored = readKept<T>(name)
    for (const key of new Set([...Object.keys(was), ...Object.keys(all)])) {
      const value = all[key]
      if (was[key] === value) continue
      if (value !== undefined && !empty(value)) stored[key] = value
      else Reflect.deleteProperty(stored, key)
    }
    localStorage.setItem(name, JSON.stringify(stored))
  }, [all, name, empty])
}
