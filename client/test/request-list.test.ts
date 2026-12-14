import { expect, it, vi } from 'vitest'

import { requestTasks } from '../src/core/requests'
import type { Sessions } from '../src/main/sessions'
import { getSettings } from '../src/main/store'
import { DEFAULT_SETTINGS } from '../src/shared/api'
import type { ChatSession } from '../src/shared/api'

vi.mock('../src/main/store', () => ({ getSettings: vi.fn() }))

/** `geckit start` answers from the list as held, and reads it again from disk only where the asking conversation is not in it. */
function held(kept: readonly string[], listed: readonly string[]): { sessions: Sessions; read: () => number } {
  let read = 0
  const rows = (ids: readonly string[]): ChatSession[] => ids.map((id) => ({ id, root: '/work/app', status: 'progress' }) as unknown as ChatSession)
  const sessions = {
    kept: async () => rows(kept),
    list: async () => { read++; return rows(listed) },
    requestOrigin: (id: string) => id,
    taskId: (id: string) => id,
    request: async () => ({ tasks: [{ answer: 'started', id: 'child' }] }),
  } as unknown as Sessions
  return { sessions, read: () => read }
}

const ask = { from: 'parent', tasks: [{ project: 'app', text: 'Do it' }] }

it('starts from the held list without reading every conversation again', async () => {
  vi.mocked(getSettings).mockReturnValue({ ...DEFAULT_SETTINGS, projects: ['/work/app'] })
  const { sessions, read } = held(['parent'], ['parent'])
  expect(await requestTasks(sessions, ask, new AbortController().signal, () => undefined)).toMatchObject({ ok: true })
  expect(read()).toBe(0)
})

it('reads the list again where the asking conversation is newer than the held list', async () => {
  vi.mocked(getSettings).mockReturnValue({ ...DEFAULT_SETTINGS, projects: ['/work/app'] })
  const { sessions, read } = held([], ['parent'])
  expect(await requestTasks(sessions, ask, new AbortController().signal, () => undefined)).toMatchObject({ ok: true })
  expect(read()).toBe(1)
})
