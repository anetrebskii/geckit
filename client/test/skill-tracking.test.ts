import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { channelReply, skillsOf } from '../src/shared/channel-safety'
import { skillBlocks } from '../src/main/channels/slack'
import { claudeState, readClaude } from '../src/main/sessions/claude-read'
import { codexSkills, declaredVersion } from '../src/main/sessions/skill-events'
import type { SkillReport } from '../src/main/sessions/skill-events'
import { currentSkills, footed, jobLines, withFooters, withSkill } from '../src/main/sessions/skill-history'
import type { SkillHistory } from '../src/main/sessions/skill-history'

const folders: string[] = []
afterEach(() => { vi.unstubAllEnvs(); for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

function installed() {
  const root = mkdtempSync(join(tmpdir(), 'skill-report-'))
  folders.push(root)
  const folder = join(root, 'skills', 'check')
  mkdirSync(folder, { recursive: true })
  const source = join(folder, 'SKILL.md')
  const event = { id: 'call', name: 'check', source }
  return { root, source, event }
}

describe('skill evidence', () => {
  it('reads only top-level version metadata and preserves the declared value', () => {
    expect(declaredVersion('---\r\nname: prepare\r\nversion: 1\r\n---\r\n')).toBe('1')
    expect(declaredVersion('---\nversion: "1.0.0-rc.2" # release\n---')).toBe('1.0.0-rc.2')
    expect(declaredVersion('---\nversion: null\n---')).toBeUndefined()
    expect(declaredVersion('---\nmetadata:\n  version: 4\n---\nversion: 7')).toBeUndefined()
  })

  it('uses the file before the manifest, then the hash of the exact file, with no lookup on replay', () => {
    const { root, source, event } = installed()
    const folder = join(root, '.codex-plugin')
    mkdirSync(folder)
    writeFileSync(join(folder, 'plugin.json'), '{"version":"2.3.1"}')
    writeFileSync(source, '---\nversion: 5\n---\n')
    const use = () => currentSkills(withSkill(undefined, 't', root, event, 123))?.uses[0]
    const original = use()
    expect(original).toMatchObject({ version: '5', kind: 'skill' })
    const content = '---\nname: check\n---\r\nbody\n'
    writeFileSync(source, content)
    expect(use()).toMatchObject({ version: '2.3.1', kind: 'plugin' })
    rmSync(folder, { recursive: true })
    expect(use()).toMatchObject({ version: createHash('sha256').update(content).digest('hex'), kind: 'sha256' })
    expect(jobLines([], () => undefined, 'm', [use()].flatMap(one => one ?? []))).toEqual(['Manager · check (' + createHash('sha256').update(content).digest('hex').slice(0, 7) + ')'])
    rmSync(source)
    expect(use()).toMatchObject({ kind: 'unknown' })
    expect(original?.version).toBe('5')
  })

  it('records Claude native skills only on success and resolves the project skill', () => {
    const { root } = installed()
    const path = join(root, '.claude', 'skills', 'check')
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'SKILL.md'), '---\nversion: 3\n---\n')
    for (const failed of [true, false]) {
      const state = claudeState(root)
      const start = readClaude(state, { type: 'assistant', uuid: 'abc', message: { content: [{ type: 'tool_use', id: 'call', name: 'Skill', input: { skill: 'check' } }] } })
      expect(start.signals.some(signal => signal.kind === 'skill')).toBe(false)
      const end = readClaude(state, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'call', content: 'done', is_error: failed }] } })
      const report = end.signals.find(signal => signal.kind === 'skill')
      if (failed) expect(report).toBeUndefined()
      else {
        if (!report) throw new Error('Missing Claude skill report')
        expect(currentSkills(withSkill(undefined, 't', root, report.use, 1))?.uses[0]).toMatchObject({ kind: 'skill', version: '3', name: 'check' })
      }
    }
  })

  it('uses the installed Claude plugin version only when no skill version was declared', () => {
    const { root, source } = installed()
    vi.stubEnv('CLAUDE_CONFIG_DIR', root)
    const registry = join(root, 'plugins')
    mkdirSync(registry)
    writeFileSync(join(registry, 'installed_plugins.json'), JSON.stringify({ plugins: { 'tools@market': [{ installPath: root, version: '1.8' }] } }))
    const event = { id: 'call', source: 'Skill', name: 'tools:check' }
    const use = () => currentSkills(withSkill(undefined, 't', root, event, 1))?.uses[0]
    writeFileSync(source, 'No declared version')
    expect(use()).toMatchObject({ kind: 'plugin', version: '1.8', source })
    writeFileSync(source, '---\nversion: 9\n---')
    expect(use()).toMatchObject({ kind: 'skill', version: '9' })
    expect(withSkill(undefined, 't', root, { ...event, name: 'tools:..' }, 1)).toBeUndefined()
  })

  it('recognises a successful Codex instruction read as inferred and a Formula load as confirmed', () => {
    const command = { type: 'commandExecution' as const, id: 'r', status: 'completed', command: 'cat "/path with space/skills/check/SKILL.md"', cwd: '/', aggregatedOutput: '---\nversion: 1\n---\n', exitCode: 0 }
    expect(codexSkills(command)[0]?.use).toMatchObject({ name: 'check', version: '1', inferred: true })
    const structured = { ...command, cwd: '/work', command: 'reader', aggregatedOutput: null, commandActions: [{ type: 'read', path: '.agents/skills/check/SKILL.md' }] }
    expect(codexSkills(structured)[0]?.use).toMatchObject({ name: 'check', source: '/work/.agents/skills/check/SKILL.md', inferred: true })
    expect(codexSkills({ ...command, cwd: '/w', command: "/bin/zsh -lc 'rtk ls -a; rtk read skills/check/SKILL.md'" })[0]?.use).toMatchObject({ name: 'check', source: '/w/skills/check/SKILL.md' })
    expect(codexSkills({ ...command, command: '/bin/zsh -lc "cat \\"/App Support/skills/check/SKILL.md\\" | sed -n \'1,5p\'"' })[0]?.use).toMatchObject({ name: 'check', source: '/App Support/skills/check/SKILL.md' })
    expect(codexSkills({ ...command, exitCode: 1 })).toEqual([])
    expect(codexSkills({ ...command, command: 'echo /skills/check/SKILL.md' })).toEqual([])
    const mcp = { type: 'mcpToolCall' as const, id: 's', server: 'formula_skills', tool: 'load_skill', arguments: { name: 'check' }, result: { content: [{ type: 'text', text: 'Skill: check v7\nBody' }] }, status: 'completed', error: null }
    expect(codexSkills(mcp)[0]?.use).toEqual({ name: 'check', id: 'codex:s', source: 'mcp__formula_skills__load_skill', version: '7' })
    expect(codexSkills({ ...mcp, result: { isError: true } })).toEqual([])
  })

  it('keeps the skill list inside a capped Slack reply without posting a second message', () => {
    const body = 'x'.repeat(40_000)
    const footer = '\n\nSkills used\n- Review · check (v2)'
    const reply = channelReply(body + footer, 39_000)
    expect(reply).toHaveLength(39_000)
    expect(reply.endsWith('…' + footer)).toBe(true)
    expect(channelReply(body, 39_000)).toBe(body.slice(0, 39_000))
  })

  it('keeps invocation counts, refuses replay, and shows only saved revisions on the selected reply', () => {
    const event: SkillReport = { id: 'first', name: 'check', pluginVersion: '1.4' }
    const history = withSkill(undefined, 'turn', '/', event, 1)
    expect(withSkill(history, 'turn', '/', event, 2)).toBeUndefined()
    const run = currentSkills(withSkill(history, 'turn', '/', { ...event, id: 'second' }, 3))
    if (!run) throw new Error('Missing run')
    expect(run.uses).toHaveLength(2)
    const saved: SkillHistory = JSON.parse(JSON.stringify({ skillRuns: [{ ...run, reply: 'final' }] }))
    const replies = withFooters([{ kind: 'theirs', id: 'other', text: 'Before' }, { kind: 'theirs', id: 'final', text: 'Done' }], saved)
    expect(replies[0]).toMatchObject({ text: 'Before' })
    expect(replies[1]).toMatchObject({ text: 'Done\n\nSkills used\n- check (plugin 1.4)' })
    const jobs = ['one', 'two'].map(session => ({ session, title: session, turn: 'turn' }))
    expect(jobLines(jobs, () => saved)).toEqual(['one · check (plugin 1.4)', 'two · check (plugin 1.4)'])
    expect(jobLines(jobs, () => saved, 'two', run.uses)).toEqual(['one · check (plugin 1.4)', 'Manager · check (plugin 1.4)'])
    expect(jobLines(jobs, () => undefined)).toEqual([])
  })

  it('splits the footer off an answer for the transcript and leaves other text alone', () => {
    expect(skillsOf('Done.\n\nSkills used\n- a (v1, inferred), b (v2)\n- Manager · c (v1)')).toEqual({ text: 'Done.', lines: ['a (v1, inferred), b (v2)', 'Manager · c (v1)'] })
    expect(skillsOf('Skills used\n- not a footer\nmore')).toEqual({ text: 'Skills used\n- not a footer\nmore', lines: [] })
    expect(skillsOf('Done.\n\nSkills used\n- a\nprose after')).toEqual({ text: 'Done.\n\nSkills used\n- a\nprose after', lines: [] })
  })

  it('puts the skills footer in a Slack context block and leaves long or bare replies as text', () => {
    expect(skillBlocks('Done.\n\nSkills used\n- a (v1, inferred), b (v2)\n- Fix <login> · c (plugin 1.4)')).toEqual({ blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: 'Done.' } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: ':zap: `a` v1, inferred  ·  `b` v2\nFix &lt;login&gt;: `c` plugin 1.4' }] },
    ] })
    expect(skillBlocks('Done.')).toEqual({})
    expect(skillBlocks('x'.repeat(3001) + '\n\nSkills used\n- a (v1)')).toEqual({})
  })

  it('gives the answer the SKILL.md of each skill with a local file, and none for a tool name', () => {
    const item = { kind: 'theirs' as const, id: 'r', text: 'Done.' }
    const uses = [
      { id: '1', name: 'links', at: 1, kind: 'skill' as const, version: '1', source: '/data/codex-skills/links/SKILL.md' },
      { id: '2', name: 'remote', at: 2, kind: 'unknown' as const, source: 'mcp__x__load_skill' },
    ]
    expect(footed(item, { turn: 't', uses })).toEqual({ ...item, text: 'Done.\n\nSkills used\n- links (v1), remote (unknown)', skills: [{ name: 'links', file: '/data/codex-skills/links/SKILL.md' }] })
    expect(footed(item, { turn: 't', uses: [uses[1]!] })).not.toHaveProperty('skills')
  })
})
