import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

import { dataDirectory } from '../../core/platform'
import { containsSecret, SKILL_HEADING } from '../../shared/channel-safety'
import { isRemote } from '../../shared/hosts'
import type { ChatSession, SessionItem } from '../../shared/api'
import type { SkillReport } from './skill-events'
import { declaredVersion } from './skill-events'

interface SkillUse extends Pick<SkillReport, 'id' | 'name' | 'source' | 'inferred'> {
  readonly at: number
  readonly version?: string
  readonly kind: 'skill' | 'plugin' | 'sha256' | 'unknown'
}

export interface SkillJob {
  readonly session: string
  readonly turn: string
  readonly title: string
}

export interface SkillRun {
  readonly turn: string
  readonly uses: readonly SkillUse[]
  readonly reply?: string
  readonly jobs?: readonly SkillJob[]
  /** Keep the delivered summary even if a worker is later deleted. */
  readonly lines?: readonly string[]
}

export interface SkillHistory {
  readonly skillRuns?: readonly SkillRun[]
  readonly skillTurn?: string
}

type Lookup = (id: string) => SkillHistory | undefined

const versionOf = (value: SkillReport['version']): string | undefined => {
  if (typeof value !== 'string' && typeof value !== 'number') return
  const text = String(value).trim()
  return /^[a-zA-Z0-9][\w.+-]{0,79}$/.test(text) && !containsSecret(text) ? text : undefined
}

// Read only small, regular metadata files. Never execute a provider's paths or load scripts.
function bytes(file: string): Buffer | undefined {
  try {
    const info = lstatSync(file)
    if (info.isFile() && info.size <= 1024 * 1024) return readFileSync(file)
  } catch { /* The skill may have been removed or be inaccessible. */ }
  return undefined
}

function pluginVersion(folder: string): string | undefined {
  for (const manifest of ['.claude-plugin', '.codex-plugin']) {
    const data = bytes(join(folder, manifest, 'plugin.json'))
    if (!data) continue
    try {
      const plugin: { version?: string | number } = JSON.parse(data.toString())
      const version = versionOf(plugin.version)
      if (version) return version
    } catch { /* Incomplete metadata falls back to the file hash. */ }
  }
  return undefined
}

interface LocalSkill {
  readonly file: string
  readonly data?: Buffer
  readonly installed?: string
}

function localSkill(root: string, use: SkillReport): LocalSkill | undefined {
  if (isRemote(root)) return
  const home = homedir()
  const claude = process.env['CLAUDE_CONFIG_DIR'] ?? join(home, '.claude')
  if (use.source === 'Skill') {
    const [plugin, name, nested] = use.name.split(':')
    if (nested !== undefined) return
    if (name === undefined) {
      for (const folder of [join(root, '.claude'), claude]) {
        const file = join(folder, 'skills', use.name, 'SKILL.md')
        const data = bytes(file)
        if (data) return { file, data }
      }
    } else if (plugin === 'geckit') return { file: join(dataDirectory(), 'claude-plugin', 'skills', name, 'SKILL.md') }
    else {
      const data = bytes(join(claude, 'plugins', 'installed_plugins.json'))
      if (!data) return
      try {
        const registry: { plugins: { [key: string]: { installPath: string; projectPath?: string; version?: string }[] } } = JSON.parse(data.toString())
        const matches = Object.entries(registry.plugins).filter(([key]) => key.split('@')[0] === plugin)
          .flatMap(([, entries]) => entries.filter(entry => !entry.projectPath || entry.projectPath === root))
        const project = matches.filter(entry => entry.projectPath === root)
        const candidates = project.length ? project : matches
        const entry = candidates[0]
        if (candidates.length !== 1 || !entry) return
        const installed = versionOf(entry.version)
        return { file: join(entry.installPath, 'skills', name, 'SKILL.md'), ...(installed ? { installed } : {}) }
      } catch { /* Do not guess between installations. */ }
    }
    return
  }
  if (!use.source || basename(use.source) !== 'SKILL.md') return
  const file = resolve(root, use.source.replace(/^~[/\\]/, home + '/'))
  if (!/[\\/](?:skills|codex-skills)[\\/]/.test(file)) return
  return { file }
}

function snapshot(root: string, event: SkillReport, at: number): SkillUse | undefined {
  if (typeof event?.name !== 'string' || event.name.length > 160 ||
    !/^[\p{L}\p{N}][\p{L}\p{N}_.-]*(?::[\p{L}\p{N}][\p{L}\p{N}_.-]*)*$/u.test(event.name) ||
    (event.source !== undefined && (typeof event.source !== 'string' || event.source.length > 2048 || /[\r\n\0]/.test(event.source))) ||
    containsSecret(event.name) || typeof event.id !== 'string' || !event.id || event.id.length > 512) return
  const local = localSkill(root, event)
  const reported = versionOf(event.version)
  const data = local && !reported ? local.data ?? bytes(local.file) : undefined
  const declared = reported ?? (data ? versionOf(declaredVersion(data.toString())) : undefined)
  const folder = local ? dirname(dirname(dirname(local.file))) : undefined
  const plugin = declared ? undefined : versionOf(event.pluginVersion) ?? local?.installed ?? (folder && pluginVersion(folder))
  const digest = typeof event.sha256 === 'string' && /^[\da-f]{64}$/i.test(event.sha256) ? event.sha256 : undefined
  const hash = declared || plugin ? undefined : digest ?? (data ? createHash('sha256').update(data).digest('hex') : undefined)
  const source = local?.file ?? event.source
  const version = declared ?? plugin ?? hash
  return {
    id: event.id, name: event.name, at, ...(event.inferred ? { inferred: true } : {}),
    ...(source && !containsSecret(source) ? { source: source.slice(0, 2048) } : {}),
    kind: declared ? 'skill' : plugin ? 'plugin' : hash ? 'sha256' : 'unknown',
    ...(version ? { version } : {}),
  }
}

export function withSkill(history: SkillHistory | undefined, turn: string, root: string, event: SkillReport, at: number): SkillHistory | undefined {
  const runs = history?.skillRuns ?? []
  if (!event || runs.some(run => run.uses.some(use => use.id === event.id))) return
  const use = snapshot(root, event, at)
  if (!use) return
  const current = runs.at(-1)
  const more = current?.turn === turn
  return { skillTurn: turn, skillRuns: more ? [...runs.slice(0, -1), { ...current, uses: [...current.uses, use] }] : [...runs, { turn, uses: [use] }] }
}

export function currentSkills(history: SkillHistory | undefined): SkillRun | undefined {
  const last = history?.skillRuns?.at(-1)
  return last?.turn === history?.skillTurn ? last : undefined
}

export function skillJob(session: Pick<ChatSession, 'id' | 'title'>, history: SkillHistory | undefined): SkillJob[] {
  const run = currentSkills(history)
  if (!run?.uses.length) return []
  const title = containsSecret(session.title) ? '' : session.title.replace(/[^\p{L}\p{N} ._-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 72)
  return [{ session: session.id, turn: run.turn, title: title || 'Job' }]
}

function list(uses: readonly SkillUse[]): string {
  const groups = new Map<string, SkillUse[]>()
  for (const use of uses) {
    const group = groups.get(use.name) ?? []
    group.push(use)
    groups.set(use.name, group)
  }
  return [...groups].map(([name, group]) => {
    const versions = new Set(group.map(({ kind, version }) => kind === 'skill' ? version?.replace(/^(\d)/, 'v$1') : kind === 'unknown' ? 'unknown' : kind === 'sha256' ? (version ?? '').slice(0, 7) : kind + ' ' + (version ?? '')))
    return name + ' (' + [...versions].join(', ') + (group.every(use => use.inferred) ? ', inferred' : '') + ')'
  }).join(', ')
}

export function jobLines(jobs: readonly SkillJob[], lookup: Lookup, manager?: string, own: readonly SkillUse[] = []): string[] {
  const seen = new Set<string>()
  const managerUses: SkillUse[] = []
  const lines = jobs.flatMap(job => {
    const key = JSON.stringify([job.session, job.turn])
    if (seen.has(key)) return []
    seen.add(key)
    const uses = lookup(job.session)?.skillRuns?.findLast(run => run.turn === job.turn)?.uses
    if (!uses?.length) return []
    if (job.session !== manager) return [job.title + ' · ' + list(uses)]
    managerUses.push(...uses)
    return []
  })
  managerUses.push(...own)
  if (managerUses.length) lines.push('Manager · ' + list(managerUses))
  return lines
}

function skillLines(run: SkillRun): readonly string[] {
  return run.lines ?? (run.uses.length ? [list(run.uses)] : [])
}

/** The skills of the turn still running, for its working line, before the footer exists. */
export function liveSkills(history: SkillHistory | undefined): { readonly skills?: readonly string[] } {
  const run = currentSkills(history)
  const lines = run === undefined || run.reply !== undefined ? [] : skillLines(run)
  return lines.length ? { skills: lines } : {}
}

export function skillFooter(run: SkillRun): string {
  const lines = skillLines(run)
  return lines.length ? SKILL_HEADING + lines.map(line => '- ' + line).join('\n') : ''
}

/** The answer with its skills footer, and the SKILL.md of each skill so a client can open the text. */
export function footed(item: Extract<SessionItem, { kind: 'theirs' }>, run: SkillRun): Extract<SessionItem, { kind: 'theirs' }> {
  // shortcut: only this conversation's own uses get files; Manager's per-job lines stay plain chips.
  const files = new Map(run.uses.flatMap(use => use.source && basename(use.source) === 'SKILL.md' && /^(?:\/|~\/|[A-Za-z]:[\\/])/.test(use.source) ? [[use.name, use.source] as const] : []))
  return { ...item, text: item.text + skillFooter(run), ...(files.size ? { skills: [...files].map(([name, file]) => ({ name, file })) } : {}) }
}

export function withFooters(items: readonly SessionItem[], history: SkillHistory | undefined): readonly SessionItem[] {
  if (!history?.skillRuns?.length) return items
  const byReply = new Map(history.skillRuns.flatMap(run => run.reply ? [[run.reply, run] as const] : []))
  return items.map(item => {
    const run = byReply.get(item.id)
    return item.kind === 'theirs' && run && item.text.trim() ? footed(item, run) : item
  })
}
