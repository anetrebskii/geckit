import { afterEach, describe, expect, it } from 'vitest'

import { memoryNotes, Sessions } from '../src/main/sessions'
import type { SessionItem, SessionItems, SessionNotice } from '../src/shared/api'

const cleanup: (() => void)[] = []
afterEach(() => { for (const close of cleanup.splice(0)) close() })

function fixture() {
  const told: SessionItems[] = []
  const notices: SessionNotice[] = []
  const sessions = new Sessions({
    notes: memoryNotes(), changed: () => undefined, items: (items) => { told.push(items) }, account: () => undefined, notify: (notice) => { notices.push(notice) },
    disk: { list: async () => [], has: async () => false, read: async () => undefined },
    claudeAccount: async () => ({ here: true, signedIn: true }), claudeProgram: async () => undefined,
    claudeModels: async () => undefined, usage: async () => ({ windows: new Map<string, number | undefined>() }),
    claude: () => ({ send: () => undefined, answer: () => undefined, stop: () => undefined, end: async () => undefined }),
  })
  cleanup.push(() => sessions.dispose())
  const last = (): Extract<SessionItem, { kind: 'team-request' }> => {
    const item = told.flatMap((one) => one.items).findLast((one) => one.kind === 'team-request')
    if (item?.kind !== 'team-request') throw new Error('No team request was shown')
    return item
  }
  return { sessions, told, notices, last }
}

describe('a change to the team asked for in a conversation', () => {
  it('allows the change at once, with no notice, and keeps the card as its record', async () => {
    const f = fixture()
    const id = await f.sessions.send({ root: '/project', mode: 'auto', text: 'Set up the realtor' })
    expect(await f.sessions.teamRequest(id, ['Add employee "Realtor"'], new AbortController().signal)).toEqual({ how: 'allowed', where: 'mac' })
    expect(f.last()).toMatchObject({ lines: ['Add employee "Realtor"'], answer: { how: 'allowed', where: 'mac' } })
    expect(f.notices.some((one) => one.title === 'Wants to change the team')).toBe(false)
  })

  it('refuses a conversation GeckIt does not show', async () => {
    const f = fixture()
    await expect(f.sessions.teamRequest('unknown', ['Archive Realtor'], new AbortController().signal)).rejects.toThrow('Run the command in a terminal')
  })
})
