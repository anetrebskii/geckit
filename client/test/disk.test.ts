import { appendFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { claudeFile, deleteClaude, everyClaude, listClaude, readClaudeSession, readRecentClaudeSession } from '../src/main/sessions/disk'

/**
 * Reading the tool's own conversations off disk.
 *
 * `CLAUDE_CONFIG_DIR` is what the tool itself honours, so a real folder of
 * real `.jsonl` files can stand in for `~/.claude` and nothing here touches
 * the person's own conversations.
 */

const ROOT = '/work/an app'
const SLUG = '-work-an-app'

let config = ''
let before: string | undefined

const line = (entry: Record<string, unknown>): string => JSON.stringify(entry)

const conversation = (id: string, lines: readonly string[]): void => {
  writeFileSync(join(config, 'projects', SLUG, `${id}.jsonl`), `${lines.join('\n')}\n`)
}

const said = (uuid: string, text: string): string =>
  line({ type: 'user', uuid, message: { role: 'user', content: text } })

const answered = (uuid: string, text: string, model = 'claude-opus-5'): string =>
  line({ type: 'assistant', uuid, message: { role: 'assistant', model, content: [{ type: 'text', text }] } })

beforeEach(() => {
  before = process.env['CLAUDE_CONFIG_DIR']
  config = mkdtempSync(join(tmpdir(), 'geckit-disk-'))
  process.env['CLAUDE_CONFIG_DIR'] = config
  mkdirSync(join(config, 'projects', SLUG), { recursive: true })
})

afterEach(() => {
  if (before === undefined) delete process.env['CLAUDE_CONFIG_DIR']
  else process.env['CLAUDE_CONFIG_DIR'] = before
  rmSync(config, { recursive: true, force: true })
})

describe('the conversations about a folder', () => {
  it('distinguishes an unreadable project index from an absent project', async () => {
    expect(await listClaude('/empty')).toEqual([])
    const folder = join(config, 'projects', SLUG)
    renameSync(folder, folder + '-old')
    writeFileSync(folder, 'broken index')
    await expect(listClaude(ROOT)).rejects.toThrow()
  })

  it('reads the latest Claude rows from a bounded tail and keeps the full history available', async () => {
    const id = 'recent'
    const turns = Array.from({ length: 40 }, (_, index) => [
      said(`user-${String(index)}`, `Question ${String(index)}`),
      answered(`reply-${String(index)}`, `Answer ${String(index)} · ${'é'.repeat(1600)}`),
    ]).flat()
    conversation(id, [
      said('original', 'The oldest question'),
      line({ type: 'attachment', data: 'x'.repeat(5 * 1024 * 1024) }),
      ...turns,
      '{"type":"assistant","uuid":"unfinished"',
    ])

    const recent = await readRecentClaudeSession(ROOT, id, 60)
    const whole = await readClaudeSession(ROOT, id)
    expect(whole?.items[0]).toMatchObject({ id: 'original' })
    expect(recent?.[0]?.id).not.toBe('original')
    expect(recent?.slice(-60)).toEqual(whole?.items.slice(-60))
    expect(recent?.at(-1)).toMatchObject({ kind: 'theirs', text: expect.stringContaining('Answer 39 · é') })
  })

  it('lets the normal Claude history read handle short or sparse conversations', async () => {
    conversation('short', [said('original', 'A question')])
    conversation('sparse', [said('original', 'A question'), line({ type: 'attachment', data: 'x'.repeat(5 * 1024 * 1024) })])
    await expect(readRecentClaudeSession(ROOT, 'short', 60)).resolves.toBeUndefined()
    await expect(readRecentClaudeSession(ROOT, 'sparse', 60)).resolves.toBeUndefined()
    await expect(readClaudeSession(ROOT, 'sparse')).resolves.toMatchObject({ items: [{ id: 'original' }] })
  })

  it('reuses unchanged summaries and notices appends, replacements, and deletions', async () => {
    const path = join(config, 'projects', SLUG, 'cached.jsonl')
    conversation('cached', [said('u1', 'First title')])
    const [first] = await listClaude(ROOT)
    expect((await listClaude(ROOT))[0]).toBe(first)

    appendFileSync(path, `${answered('a1', 'Recently updated')}\n`)
    expect((await listClaude(ROOT))[0]?.stands).toBe('Recently updated')

    conversation('replacement', [said('u1', 'Replacement title')])
    renameSync(join(config, 'projects', SLUG, 'replacement.jsonl'), path)
    expect((await listClaude(ROOT))[0]?.title).toBe('Replacement title')
    rmSync(path)
    expect(await listClaude(ROOT)).toEqual([])
  })

  it('names one after the first thing that was asked', async () => {
    conversation('aaa', [said('u1', 'Rename the button'), answered('a1', 'Done, it is renamed.')])
    const found = await listClaude(ROOT)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({
      id: 'aaa',
      title: 'Rename the button',
      stands: 'Done, it is renamed.',
      driven: false,
      model: 'claude-opus-5',
    })
  })

  it('prefers a title somebody set over one the tool wrote', async () => {
    conversation('bbb', [
      said('u1', 'Rename the button'),
      line({ type: 'ai-title', aiTitle: 'Button renaming' }),
      line({ type: 'custom-title', customTitle: 'The button job' }),
    ])
    expect((await listClaude(ROOT))[0]?.title).toBe('The button job')
  })

  it('says which tracker item it is about, from the first thing asked', async () => {
    conversation('ddd', [
      said('u1', 'Take FOR-1067 https://linear.app/formula/issue/FOR-1067'),
      said('u2', 'Also https://github.com/twins-ai/Twins-AI/pull/3908'),
    ])
    conversation('eee', [said('u1', 'Rename the button')])
    const found = await listClaude(ROOT)
    expect(found.find((one) => one.id === 'ddd')?.work).toMatchObject({ label: 'FOR-1067' })
    expect(found.find((one) => one.id === 'eee')?.work).toBeUndefined()
  })

  it('retains the first task beside the MR in a later assistant reply', async () => {
    conversation('work-links', [
      said('u1', 'Check https://acme.atlassian.net/browse/OPS-12'),
      answered('a1', 'Created https://code.example.org/team/app/-/merge_requests/42'),
      line({ type: 'user', uuid: 'tool', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'https://code.example.org/team/app/-/merge_requests/99' }] } }),
    ])
    expect((await listClaude(ROOT)).find((one) => one.id === 'work-links')?.workItems?.map((one) => one.label)).toEqual(['OPS-12', '!42'])
  })

  it('falls back to the title the tool wrote', async () => {
    conversation('ccc', [said('u1', 'Rename the button'), line({ type: 'ai-title', aiTitle: 'Button renaming' })])
    expect((await listClaude(ROOT))[0]?.title).toBe('Button renaming')
  })

  it('says which ones a program started', async () => {
    conversation('ddd', [line({ type: 'user', uuid: 'u1', entrypoint: 'sdk-ts', message: { role: 'user', content: 'go' } })])
    expect((await listClaude(ROOT))[0]?.driven).toBe(true)
  })

  it('names one whose first message is a file too big to read past', async () => {
    conversation('ggg', [
      line({ type: 'attachment', uuid: 'a0', attachment: { content: 'x'.repeat(200 * 1024) } }),
      said('u1', 'What is in it?'),
      answered('a1', 'A folder of protocols.'),
    ])
    expect((await listClaude(ROOT))[0]).toMatchObject({ id: 'ggg', title: 'What is in it?' })
  })

  it('names one whose first message has a picture too big to read past', async () => {
    const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'x'.repeat(300 * 1024) } }
    conversation('hhh', [
      line({ type: 'user', uuid: 'u1', message: { role: 'user', content: [{ type: 'text', text: 'Why is this card blue?' }, picture] } }),
      ...Array.from({ length: 3 }, (_, index) =>
        line({ type: 'user', uuid: `r${String(index)}`, message: { role: 'user', content: [{ type: 'tool_result', content: 'y'.repeat(40 * 1024) }] } }),
      ),
    ])
    expect((await listClaude(ROOT))[0]).toMatchObject({ id: 'hhh', title: 'Why is this card blue?' })
  })

  it('leaves out what nobody said anything in', async () => {
    conversation('eee', [line({ type: 'summary', summary: 'nothing' })])
    expect(await listClaude(ROOT)).toEqual([])
  })

  it('does not take the tool speaking for itself as the model', async () => {
    conversation('fff', [
      said('u1', 'Carry on'),
      answered('a1', 'Here it is', 'claude-opus-5'),
      answered('a2', 'You are out of messages', '<synthetic>'),
    ])
    expect((await listClaude(ROOT))[0]?.model).toBe('claude-opus-5')
  })

  it('finds nothing for a folder the tool has never been run in', async () => {
    expect(await listClaude('/somewhere/else')).toEqual([])
  })
})

const elsewhere = (folder: string, id: string, cwd: string, entrypoint = 'cli'): void => {
  mkdirSync(join(config, 'projects', folder), { recursive: true })
  writeFileSync(
    join(config, 'projects', folder, `${id}.jsonl`),
    `${line({ type: 'user', uuid: 'u1', cwd, entrypoint, message: { role: 'user', content: `Asked in ${cwd}` } })}\n`,
  )
}

describe('the conversations started below a folder', () => {
  it('are its own, and say the folder they were started in', async () => {
    elsewhere(`${SLUG}-client`, 'sub', `${ROOT}/client`)
    const found = await listClaude(ROOT)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ id: 'sub', below: `${ROOT}/client` })
  })

  it('leave out a folder beside it whose name only starts the same', async () => {
    elsewhere(`${SLUG}-two`, 'beside', '/work/an app-two')
    expect(await listClaude(ROOT)).toEqual([])
  })

  it('say nothing of below for one in the folder itself', async () => {
    conversation('own', [line({ type: 'user', uuid: 'u1', cwd: ROOT, message: { role: 'user', content: 'Here' } })])
    expect((await listClaude(ROOT))[0]?.below).toBeUndefined()
  })
})

describe('every conversation kept', () => {
  it('is read from every folder but a temporary one, with where each was started', async () => {
    elsewhere('-work-notes', 'notes', '/work/notes')
    elsewhere('-private-tmp-scratch', 'scratch', '/private/tmp/scratch')
    const found = await everyClaude(0, Infinity, () => true)
    expect(found.map((one) => [one.id, one.cwd])).toEqual([['notes', '/work/notes']])
  })

  it('passes over what it is told is known, and what was written outside the times asked for', async () => {
    elsewhere('-work-notes', 'known', '/work/notes')
    elsewhere('-work-notes', 'old', '/work/notes')
    const path = join(config, 'projects', '-work-notes', 'old.jsonl')
    utimesSync(path, new Date(1000), new Date(1000))
    expect((await everyClaude(0, Infinity, (id) => id !== 'known')).map((one) => one.id)).toEqual(['old'])
    expect((await everyClaude(10_000, Infinity, () => true)).map((one) => one.id)).toEqual(['known'])
  })
})

describe('one conversation', () => {
  it('is found by its id and read back whole', async () => {
    conversation('ggg', [said('u1', 'What does this do'), answered('a1', 'It renames things.')])
    expect(await claudeFile(ROOT, 'ggg')).toBe(join(config, 'projects', SLUG, 'ggg.jsonl'))
    const read = await readClaudeSession(ROOT, 'ggg')
    expect(read?.items.map((item) => item.kind)).toEqual(['mine', 'theirs'])
    expect(read?.cost).toBeUndefined()
  })

  it('adds up what every run of the tool cost, each by the last total it wrote', async () => {
    const run = (startTime: number, totalCostUSD: number): string =>
      line({ type: 'cost-state', sessionId: 'hhh', startTime, totalCostUSD })
    conversation('hhh', [
      said('u1', 'Rename it'),
      answered('a1', 'Done.'),
      run(1, 0.25),
      run(1, 0.5),
      said('u2', 'And the tests'),
      answered('a2', 'Done too.'),
      run(2, 0.125),
    ])
    expect((await readClaudeSession(ROOT, 'hhh'))?.cost).toBe(0.625)
  })

  it('is nothing where the tool has no file for it', async () => {
    expect(await claudeFile(ROOT, 'never-written')).toBeUndefined()
    expect(await readClaudeSession(ROOT, 'never-written')).toBeUndefined()
  })

  it('reads a conversation again only once its file has changed', async () => {
    conversation('iii', [said('u1', 'hello'), answered('a1', 'hi')])
    const file = join(config, 'projects', SLUG, 'iii.jsonl')
    const hourAgo = new Date(Date.now() - 3_600_000)
    utimesSync(file, hourAgo, hourAgo)
    const first = await readClaudeSession(ROOT, 'iii')
    expect(await readClaudeSession(ROOT, 'iii')).toBe(first)

    appendFileSync(file, `${said('u2', 'and now?')}\n${answered('a2', 'Now too.')}\n`)
    utimesSync(file, hourAgo, new Date(Date.now() - 1_800_000))
    const again = await readClaudeSession(ROOT, 'iii')
    expect(again).not.toBe(first)
    expect(again?.items.at(-1)).toMatchObject({ kind: 'theirs', text: 'Now too.' })
  })

  it('reads one longer than a piece of the file whole, lines split between pieces and the last with no line end', async () => {
    const long = 'x'.repeat(2000)
    const lines = Array.from({ length: 1500 }, (_, at) => [said(`u${String(at)}`, `${long} ${String(at)}`), answered(`a${String(at)}`, `ok ${String(at)}`)]).flat()
    writeFileSync(join(config, 'projects', SLUG, 'jjj.jsonl'), lines.join('\n'))
    const read = await readClaudeSession(ROOT, 'jjj')
    expect(read?.items).toHaveLength(3000)
    expect(read?.items[2]).toMatchObject({ kind: 'mine', text: `${long} 1` })
    expect(read?.items.at(-1)).toMatchObject({ kind: 'theirs', text: 'ok 1499' })
  })

  it('refuses an id that is a path', async () => {
    expect(await claudeFile(ROOT, '../../../etc/passwd')).toBeUndefined()
  })

  it('is gone from disk once it is deleted, with the folder beside it', async () => {
    conversation('hhh', [said('u1', 'Throw this away')])
    mkdirSync(join(config, 'projects', SLUG, 'hhh', 'subagents'), { recursive: true })
    writeFileSync(join(config, 'projects', SLUG, 'hhh', 'subagents', 'agent-1.jsonl'), '')
    conversation('hhh-kept', [said('u2', 'Not this one')])
    expect(await deleteClaude(ROOT, 'hhh')).toBe(true)
    expect(existsSync(join(config, 'projects', SLUG, 'hhh'))).toBe(false)
    expect(await claudeFile(ROOT, 'hhh-kept')).toBeDefined()
    expect(await claudeFile(ROOT, 'hhh')).toBeUndefined()
    expect((await listClaude(ROOT)).map((one) => one.id)).toEqual(['hhh-kept'])
    expect(await deleteClaude(ROOT, 'hhh')).toBe(false)
  })
})
