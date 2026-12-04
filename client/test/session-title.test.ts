import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { sessionTitleInstructions } from '../src/main/session-title'

it('seeds the skill once and uses edits on the next read', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'geckit-title-'))
  try {
    const initial = await sessionTitleInstructions(folder)
    expect(initial).toContain('opening message')
    expect(initial).not.toContain('description:')
    const body = 'Keep the issue number.'
    await writeFile(join(folder, 'skills', 'session-title', 'SKILL.md'), '\uFEFF---\r\nname: session-title\r\n---\r\n' + body)
    expect(await sessionTitleInstructions(folder)).toBe(body)
  } finally { await rm(folder, { recursive: true, force: true }) }
})
