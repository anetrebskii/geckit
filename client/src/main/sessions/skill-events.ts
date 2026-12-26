import { resolve } from 'node:path'
import type { Json, JsonObject } from '../../shared/elicitation'
import type { CodexItem } from './codex-protocol'
import type { Signal } from './heard'

/** One successful invocation or observed instruction read. IDs are stable on replay. */
export interface SkillReport {
  readonly id: string
  readonly name: string
  readonly source?: string
  readonly version?: string | number
  readonly pluginVersion?: string
  readonly sha256?: string
  readonly inferred?: boolean
}

type Observation = Extract<Signal, { kind: 'skill' }>

export function declaredVersion(text: string): string | undefined {
  const header = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[1]
  const match = /^version:[ \t]*(["']?)([a-zA-Z0-9][\w.+-]{0,79})\1[ \t]*(?:#.*)?\r?$/m.exec(header ?? '')
  if (!match?.[1] && /^(?:null|true|false)$/i.test(match?.[2] ?? '')) return
  return match?.[2]
}

function readSkill(id: string, file: string, output: string): Observation[] {
  const path = file.replaceAll('\\', '/')
  const name = /(?:^|\/)([^/]+)\/SKILL\.md$/.exec(path)?.[1]
  if (!name) return []
  const version = declaredVersion(output)
  return [{ kind: 'skill', use: { id, name, source: file, inferred: true, ...(version ? { version } : {}) } }]
}

/** Only successful file readers. A mention in prose, grep pattern or directory listing isn't a read. */
function readCommand(id: string, command: string, output: string, cwd?: string, reads: readonly string[] = []): Observation[] {
  if ((!command.includes('SKILL.md') && !reads.length) || (!output.trim() && !reads.length)) return []
  const absolute = (file: string): string => cwd && !file.startsWith('~') ? resolve(cwd, file) : file
  const wrapped = /^(?:\S*\/)?(?:ba|z|da)?sh\s+-\w*c\s+(['"])([\s\S]*)\1$/.exec(command)
  const shell = wrapped ? wrapped[1] === '"' ? wrapped[2]!.replaceAll('\\"', '"') : wrapped[2]! : command
  const paths = new Set(reads.map(absolute))
  for (const part of shell.split(/\s*(?:&&|;|\||\n)\s*/)) {
    const args = /^(?:rtk read|(?:rtk (?:proxy )?)?(?:\S*\/)?(?:cat|head|less|more|sed|Get-Content))\s+(.+)$/i.exec(part.trim())?.[1]
    if (!args) continue
    for (const token of args.matchAll(/(?:^|\s)(?:"([^"]+)"|'([^']+)'|(\S+))/g)) {
      const path = token[1] ?? token[2] ?? token[3] ?? ''
      if (/[\\/]SKILL\.md$/.test(path)) paths.add(absolute(path))
    }
  }
  return [...paths].flatMap((file, i) => readSkill(id + ':' + String(i), file, paths.size === 1 ? output : ''))
}

function loaded(id: string, tool: string, name: string, result: string): Observation[] {
  if (!name) return []
  const label = /^Skill:\s+(\S+)\s+v([\w.+-]+)\s*$/m.exec(result)
  const version = declaredVersion(result) ?? (label?.[1] === name ? label[2] : undefined)
  return [{ kind: 'skill', use: { id, name, source: tool, ...(version ? { version } : {}) } }]
}

export function claudeSkills(id: string, tool: string, input: { readonly skill?: string; readonly name?: string; readonly file_path?: string; readonly command?: string }, result: string): Observation[] {
  if (tool === 'Skill') return loaded(id, tool, input.skill ?? '', result)
  if (tool === 'Read') return readSkill(id, input.file_path ?? '', result)
  if (tool === 'Bash' || tool === 'PowerShell') return readCommand(id, input.command ?? '', result)
  return tool.endsWith('__load_skill') ? loaded(id, tool, input.name ?? '', result) : []
}

function fields(value: Json): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

export function codexSkills(item: CodexItem): Observation[] {
  const id = 'codex:' + item.id
  if (item.type === 'commandExecution' && item.status === 'completed' && item.exitCode === 0) {
    const reads = item.commandActions?.flatMap(action => action.type === 'read' && action.path && /[\\/]SKILL\.md$/.test(action.path) ? [action.path] : [])
    return readCommand(id, item.command, item.aggregatedOutput ?? '', item.cwd, reads)
  }
  if (item.type === 'userMessage') return item.content.flatMap((part, i): Observation[] =>
    part.type === 'skill' ? [{ kind: 'skill', use: { id: id + ':' + String(i), name: part.name, source: part.path, inferred: true } }] : [])
  if (item.type !== 'mcpToolCall' || item.tool !== 'load_skill' || item.error || item.status !== 'completed' || fields(item.result)['isError'] === true) return []
  const content = fields(item.result)['content']
  const name = fields(item.arguments)['name']
  const text = Array.isArray(content) ? content.flatMap((block) => typeof fields(block)['text'] === 'string' ? [String(fields(block)['text'])] : []).join('\n') : ''
  return typeof name === 'string' ? loaded(id, 'mcp__' + item.server + '__load_skill', name, text) : []
}
