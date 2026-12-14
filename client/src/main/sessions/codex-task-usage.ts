import { homedir } from 'node:os'
import { join } from 'node:path'
import type { TaskUsageItem, TaskUsageTokens } from '../../shared/task-usage'
import {
  inUsageRoots, taskUsageItem, tokenCount, usageDirectory, usageFileCache, usageObject, usagePage, usageRoots, usageText,
} from './task-usage'
import type { FileUsage, TaskUsageReader, UsageEvent, UsageRecord } from './task-usage'

function cumulative(usage: UsageRecord): TaskUsageTokens {
  const inputTokens = tokenCount(usage['input_tokens'])
  const outputTokens = tokenCount(usage['output_tokens'])
  return {
    inputTokens,
    outputTokens,
    cachedInputTokens: tokenCount(usage['cached_input_tokens']),
    cacheWriteInputTokens: tokenCount(usage['cache_write_input_tokens']),
    totalTokens: tokenCount(usage['total_tokens']) || inputTokens + outputTokens,
  }
}

async function codexUsage(lines: AsyncIterable<UsageRecord>): Promise<FileUsage> {
  let root: string | undefined
  let parent: string | undefined
  let previous = cumulative({})
  const events: UsageEvent[] = []
  for await (const line of lines) {
    const data = usageObject(line['payload'])
    if (line['type'] === 'session_meta') {
      root ??= usageText(data['cwd'])
      const spawned = usageObject(usageObject(usageObject(data['source'])['subagent'])['thread_spawn'])
      parent ??= usageText(spawned['parent_thread_id']) ?? usageText(data['parent_thread_id'])
    }
    if (line['type'] !== 'event_msg' || data['type'] !== 'token_count') continue
    const total = usageObject(usageObject(data['info'])['total_token_usage'])
    if (Object.keys(total).length === 0) continue
    const next = cumulative(total)
    // The same total can be reported again when only account limits or context change.
    const at = Date.parse(usageText(line['timestamp']) ?? '')
    if (next.totalTokens > previous.totalTokens && Number.isFinite(at)) events.push({
      at,
      inputTokens: Math.max(0, next.inputTokens - previous.inputTokens),
      cachedInputTokens: Math.max(0, next.cachedInputTokens - previous.cachedInputTokens),
      cacheWriteInputTokens: Math.max(0, next.cacheWriteInputTokens - previous.cacheWriteInputTokens),
      outputTokens: Math.max(0, next.outputTokens - previous.outputTokens),
      totalTokens: next.totalTokens - previous.totalTokens,
    })
    previous = next
  }
  return { root, parent, events }
}

const read = usageFileCache(codexUsage)
const home = () => process.env['CODEX_HOME'] ?? join(homedir(), '.codex')
const rollout = /^rollout-.+-([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\.jsonl$/i

async function rolloutPaths(path: string, outputs: Map<string, string>): Promise<void> {
  for (const item of await usageDirectory(path)) {
    if (item.isDirectory()) await rolloutPaths(join(path, item.name), outputs)
    else if (item.isFile()) {
      const id = rollout.exec(item.name)?.[1]
      if (id !== undefined) outputs.set(id, join(path, item.name))
    }
  }
}

export function codexTaskUsage(base: () => string = home): TaskUsageReader {
  return async (roots, query, include = () => true) => {
    const local = await usageRoots(roots)
    const items: TaskUsageItem[] = []
    if (local.length === 0) return usagePage(items, query)
    const paths = new Map<string, string>()
    const directory = base()
    await rolloutPaths(join(directory, 'archived_sessions'), paths)
    await rolloutPaths(join(directory, 'sessions'), paths)
    const groups = new Map<string, { root: string; events: UsageEvent[] }>()
    for (const [id, path] of paths) {
      const run = await read(path, query.from)
      if (run === undefined || run.events.length === 0) continue
      let ownerId = id
      let owner = run
      const ancestors = new Set([id])
      while (owner.parent !== undefined && !ancestors.has(owner.parent)) {
        const parentPath = paths.get(owner.parent)
        const parent = parentPath === undefined ? undefined : await read(parentPath, 0)
        if (parent === undefined || parent.root === undefined) break
        ownerId = owner.parent
        owner = parent
        ancestors.add(ownerId)
      }
      const key = 'codex:' + ownerId
      if (owner.root === undefined || !inUsageRoots(owner.root, local) || !include(key)) continue
      const group = groups.get(key)
      if (group === undefined) groups.set(key, { root: owner.root, events: [...run.events] })
      else for (const event of run.events) group.events.push(event)
    }
    for (const [id, group] of groups) {
      const item = taskUsageItem(id, group.root, group.events, query)
      if (item !== undefined) items.push(item)
    }
    return usagePage(items, query)
  }
}
