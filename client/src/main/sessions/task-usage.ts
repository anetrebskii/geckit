import { createReadStream } from 'node:fs'
import { readdir, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'
import { createInterface } from 'node:readline'
import type { TaskUsageItem, TaskUsagePage, TaskUsageQuery, TaskUsageTokens } from '../../shared/task-usage'

export type UsageRecord = Readonly<{ [field: string]: unknown }>
export type TaskUsageReader = (
  roots: readonly string[], query: TaskUsageQuery, include?: (id: string) => boolean,
) => Promise<TaskUsagePage>

export const usageObject = (value: unknown): UsageRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as UsageRecord : {}

export const usageText = (value: unknown): string | undefined => typeof value === 'string' && value !== '' ? value : undefined

export const tokenCount = (value: unknown): number => (
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0
)

export interface UsageEvent extends TaskUsageTokens {
  readonly at: number
  readonly key?: string | undefined
}

export interface FileUsage {
  readonly root?: string | undefined
  readonly parent?: string | undefined
  readonly events: readonly UsageEvent[]
}

type ParseUsage = (lines: AsyncIterable<UsageRecord>) => Promise<FileUsage>

/** Cache only counters and attribution, never transcript content. */
export function usageFileCache(parse: ParseUsage) {
  const files = new Map<string, { signature: string; result: Promise<FileUsage> }>()
  return async (path: string, from: number): Promise<FileUsage | undefined> => {
    const info = await stat(path).catch(() => undefined)
    if (info?.isFile() !== true || info.mtimeMs < from || info.size === 0) return undefined
    const signature = [info.dev, info.ino, info.size, info.ctimeMs, info.mtimeMs].join(':')
    const existing = files.get(path)
    if (existing?.signature === signature) return existing.result
    const result = parse(usageLines(path, info.size)).catch(() => {
      if (files.get(path)?.result === result) files.delete(path)
      return { events: [] }
    })
    files.set(path, { signature, result })
    if (files.size > 4096) {
      const oldest = files.keys().next().value
      if (oldest !== undefined) files.delete(oldest)
    }
    return result
  }
}

async function* usageLines(path: string, size: number): AsyncIterable<UsageRecord> {
  const stream = createReadStream(path, { encoding: 'utf8', end: size - 1 })
  const lines = createInterface({ input: stream, crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      // Usage readers only need native session metadata and usage events.
      if (!line.includes('"usage"') && !line.includes('"token_count"') &&
        !line.includes('"session_meta"') && !line.includes('"turn_started"') && !line.includes('"cwd"')) continue
      try { yield usageObject(JSON.parse(line)) } catch { /* Partial or damaged native record. */ }
    }
  } finally {
    lines.close()
    stream.destroy()
  }
}

export const usageDirectory = (path: string) => readdir(path, { withFileTypes: true }).catch(() => [])

export async function usageRoots(roots: readonly string[]): Promise<readonly string[]> {
  const local = roots.filter((root) => isAbsolute(root))
  const resolved = await Promise.all(local.map((root) => realpath(root).catch(() => root)))
  return [...new Set([...local, ...resolved])]
}

export function inUsageRoots(root: string, roots: readonly string[]): boolean {
  return roots.some((project) => {
    const below = relative(project, root)
    return below !== '..' && !below.startsWith('..' + sep) && !isAbsolute(below)
  })
}

export function taskUsageItem(
  id: string, root: string, events: Iterable<UsageEvent>, { from, to }: TaskUsageQuery,
): TaskUsageItem | undefined {
  let inputTokens = 0, cachedInputTokens = 0, cacheWriteInputTokens = 0, outputTokens = 0, totalTokens = 0
  const seen = new Set<string>()
  for (const event of events) {
    if (event.at < from || event.at >= to) continue
    if (event.key !== undefined) {
      if (seen.has(event.key)) continue
      seen.add(event.key)
    }
    inputTokens += event.inputTokens
    cachedInputTokens += event.cachedInputTokens
    cacheWriteInputTokens += event.cacheWriteInputTokens
    outputTokens += event.outputTokens
    totalTokens += event.totalTokens
  }
  return totalTokens === 0 ? undefined : { id, root, inputTokens, cachedInputTokens, cacheWriteInputTokens, outputTokens, totalTokens }
}

export function usagePage(items: TaskUsageItem[], { skip, take }: TaskUsageQuery): TaskUsagePage {
  items.sort((a, b) => b.totalTokens - a.totalTokens || a.id.localeCompare(b.id))
  return { items: items.slice(skip, skip + take), hasMore: items.length - skip > take }
}
