import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, beforeEach, expect, it } from 'vitest'

import { claudeTaskUsage } from '../src/main/sessions/claude-task-usage'
import { codexTaskUsage } from '../src/main/sessions/codex-task-usage'

const first = '01800000-0000-7000-8000-000000000001'
const second = '01800000-0000-7000-8000-000000000002'
const helper = '01800000-0000-7000-8000-000000000003'
const query = { from: 2_000, to: 5_000, take: 1, skip: 0 }
const timestamp = (at: number) => new Date(at).toISOString()

let base: string
let root: string

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'geckit-task-usage-'))
  root = join(base, 'project')
})

afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

async function jsonl(path: string, ...rows: object[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, rows.map((row) => JSON.stringify(row)).join('\n') + '\n')
}

function claudeMessage(id: string, at: number, output: number) {
  return {
    type: 'assistant', timestamp: timestamp(at),
    message: { id, usage: { input_tokens: 4, cache_read_input_tokens: 6, cache_creation_input_tokens: 3, output_tokens: output } },
  }
}

it('pages Claude task totals after attributing and deduplicating helper usage in range', async () => {
  const projects = join(base, 'projects')
  const slug = root.replace(/[^A-Za-z0-9]/g, '-')
  const workspace = join(projects, slug)
  const duplicate = claudeMessage('first', 2_000, 7)
  await jsonl(join(workspace, `${first}.jsonl`),
    { type: 'user', cwd: root }, claudeMessage('before', 1_000, 100), claudeMessage('first', 2_000, 1), duplicate)
  await jsonl(join(workspace, first, 'subagents', 'agent.jsonl'),
    duplicate, claudeMessage('helper', 4_000, 2), claudeMessage('after', 5_000, 100))
  await jsonl(join(workspace, `${second}.jsonl`), { type: 'user', cwd: root }, claudeMessage('second', 3_000, 1))
  await jsonl(join(workspace, `${helper}.jsonl`), { type: 'user', cwd: root + '-other' }, claudeMessage('other', 3_000, 500))
  const usage = claudeTaskUsage(() => projects)

  expect(await usage([root], query)).toEqual({
    items: [{ id: first, root, inputTokens: 26, cachedInputTokens: 12, cacheWriteInputTokens: 6, outputTokens: 9, totalTokens: 35 }],
    hasMore: true,
  })
  expect(await usage([root], { ...query, skip: 1 })).toMatchObject({
    items: [{ id: second, totalTokens: 14 }], hasMore: false,
  })
  expect(await usage([root], query, (id) => id === second)).toMatchObject({ items: [{ id: second }], hasMore: false })
  expect(await usage([root], { ...query, skip: 2 })).toEqual({ items: [], hasMore: false })
})

function codexCount(at: number, input: number, cached: number, output: number) {
  return {
    type: 'event_msg', timestamp: timestamp(at),
    payload: { type: 'token_count', info: {
      total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output, total_tokens: input + output },
    } },
  }
}

it('counts Codex snapshot deltas within the range and rolls a child into an archived parent', async () => {
  const parent = { type: 'session_meta', payload: { cwd: root } }
  const child = { type: 'session_meta', payload: { cwd: join(root, 'child'), source: { subagent: { thread_spawn: { parent_thread_id: first } } } } }
  await jsonl(join(base, 'archived_sessions', `rollout-2000-01-01T00-00-00-${first}.jsonl`),
    parent, codexCount(1_000, 20, 10, 2), codexCount(2_000, 40, 20, 5), codexCount(3_000, 40, 20, 5), codexCount(5_000, 100, 30, 20))
  const active = join(base, 'sessions', '2000', '01', '01')
  await jsonl(join(active, `rollout-2000-01-01T00-00-00-${helper}.jsonl`), child, codexCount(4_000, 5, 1, 2))
  await jsonl(join(active, `rollout-2000-01-01T00-00-00-${second}.jsonl`), parent, codexCount(4_000, 12, 2, 3))
  const usage = codexTaskUsage(() => base)

  expect(await usage([root], query)).toEqual({
    items: [{ id: `codex:${first}`, root, inputTokens: 25, cachedInputTokens: 11, cacheWriteInputTokens: 0, outputTokens: 5, totalTokens: 30 }],
    hasMore: true,
  })
  expect(await usage([root], { ...query, skip: 1 })).toMatchObject({ items: [{ id: `codex:${second}`, totalTokens: 15 }], hasMore: false })
})
