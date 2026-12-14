import { homedir } from 'node:os'
import { join } from 'node:path'
import type { TaskUsageItem } from '../../shared/task-usage'
import {
  inUsageRoots, taskUsageItem, tokenCount, usageDirectory, usageFileCache, usageObject, usagePage, usageRoots, usageText,
} from './task-usage'
import type { FileUsage, TaskUsageReader, UsageEvent, UsageRecord } from './task-usage'

async function claudeUsage(lines: AsyncIterable<UsageRecord>): Promise<FileUsage> {
  let root: string | undefined
  const events: UsageEvent[] = []
  const keyed = new Map<string, UsageEvent>()
  for await (const entry of lines) {
    root ??= usageText(entry['cwd'])
    if (entry['type'] !== 'assistant') continue
    const message = usageObject(entry['message'])
    if (message['model'] === '<synthetic>') continue
    const at = Date.parse(usageText(entry['timestamp']) ?? '')
    if (!Number.isFinite(at)) continue
    const usage = usageObject(message['usage'])
    const cachedInputTokens = tokenCount(usage['cache_read_input_tokens'])
    const cacheWriteInputTokens = tokenCount(usage['cache_creation_input_tokens'])
    const inputTokens = tokenCount(usage['input_tokens']) + cachedInputTokens + cacheWriteInputTokens
    const outputTokens = tokenCount(usage['output_tokens'])
    const totalTokens = inputTokens + outputTokens
    if (totalTokens === 0) continue
    const key = usageText(message['id']) ?? usageText(entry['requestId']) ?? usageText(entry['uuid'])
    const event = { at, key, inputTokens, cachedInputTokens, cacheWriteInputTokens, outputTokens, totalTokens }
    if (key === undefined) events.push(event)
    else keyed.set(key, event)
  }
  return { root, events: [...events, ...keyed.values()] }
}

const read = usageFileCache(claudeUsage)
const projects = () => join(process.env['CLAUDE_CONFIG_DIR'] ?? join(homedir(), '.claude'), 'projects')
const slug = (root: string) => root.replace(/[^A-Za-z0-9]/g, '-')
const sessionFile = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\.jsonl$/i

/** Claude Code and Claude tmux store the same native records. The caller supplies ownership. */
export function claudeTaskUsage(
  base: () => string = projects, identify: (native: string) => string = (native) => native,
): TaskUsageReader {
  return async (roots, query, include = () => true) => {
    const local = await usageRoots(roots)
    const folders = local.map(slug)
    const items: TaskUsageItem[] = []
    if (folders.length === 0) return usagePage(items, query)
    const usedIds = new Set<string>()
    const basePath = base()
    for (const dir of await usageDirectory(basePath)) {
      if (!dir.isDirectory() || !folders.some((folder) => dir.name === folder || dir.name.startsWith(folder + '-'))) continue
      const project = join(basePath, dir.name)
      for (const child of await usageDirectory(project)) {
        if (!child.isFile() || !sessionFile.test(child.name)) continue
        const native = child.name.slice(0, -'.jsonl'.length)
        const id = identify(native)
        if (!include(id) || usedIds.has(id)) continue
        const mainPath = join(project, child.name)
        const recent = await read(mainPath, query.from)
        const events: UsageEvent[] = []
        const helpers = join(project, native, 'subagents')
        for (const helper of await usageDirectory(helpers)) {
          if (!helper.isFile() || !helper.name.endsWith('.jsonl')) continue
          const run = await read(join(helpers, helper.name), query.from)
          if (run !== undefined) for (const event of run.events) events.push(event)
        }
        const main = recent ?? (events.length === 0 ? undefined : await read(mainPath, 0))
        if (main?.root === undefined || !inUsageRoots(main.root, local)) continue
        const item = taskUsageItem(id, main.root, [...main.events, ...events], query)
        if (item !== undefined) {
          usedIds.add(id)
          items.push(item)
        }
      }
    }
    return usagePage(items, query)
  }
}
