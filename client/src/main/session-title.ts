import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { dataDirectory } from '../core/platform'
import template from '../prompts/session-title/SKILL.md?raw'

/** The service reads the user's copy on each new conversation. Upgrades leave edits in place. */
export async function sessionTitleInstructions(directory = dataDirectory()): Promise<string> {
  const folder = join(directory, 'skills', 'session-title')
  const file = join(folder, 'SKILL.md')
  let skill: string
  try {
    skill = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    await mkdir(folder, { recursive: true })
    try {
      await writeFile(file, template, { flag: 'wx' })
    } catch (creation) {
      if ((creation as NodeJS.ErrnoException).code !== 'EEXIST') throw creation
    }
    skill = await readFile(file, 'utf8')
  }
  return skill.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim()
}
