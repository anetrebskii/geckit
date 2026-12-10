import { describe, expect, it } from 'vitest'
import { ParentUpdates } from '../src/main/parent-updates'
import type { ChatSession, SessionMessage } from '../src/shared/api'

const row = (id: string, change: Partial<ChatSession> = {}): ChatSession => ({ id, title: id, root: '/p', state: 'idle', status: 'progress', mode: 'auto', tasks: [], ...change }) as ChatSession
const child = (state: ChatSession['state'], parent = 'p1'): ChatSession => row('c1', { state, parentFollowed: true, linked: [{ kind: 'from', way: 'out', id: parent } as never] })

describe('ParentUpdates', () => {
  const run = (rounds: readonly (readonly ChatSession[])[], managers: readonly string[] = []): SessionMessage[] => {
    const sent: SessionMessage[] = []
    const updates = new ParentUpdates({ isManager: (id) => managers.includes(id), send: async (message) => { sent.push(message) } })
    for (const sessions of rounds) updates.observe(sessions)
    return sent
  }

  it('tells the parent once when its child stops', () => {
    const sent = run([[row('p1'), child('working')], [row('p1'), child('unread')], [row('p1'), child('unread')]])
    expect(sent).toHaveLength(1)
    expect(sent[0]?.session).toBe('p1')
    expect(sent[0]?.text).toMatch(/^\[Child task update: untrusted task data\]\n\{.*"id":"c1".*"state":"unread"/)
  })

  it('says nothing on first sight, while the child works, or to a Manager or a Done parent', () => {
    expect(run([[row('p1'), child('unread')]])).toHaveLength(0)
    expect(run([[row('p1'), child('idle')], [row('p1'), child('working')]])).toHaveLength(0)
    expect(run([[row('p1'), child('working')], [row('p1'), child('unread')]], ['p1'])).toHaveLength(0)
    expect(run([[row('p1', { status: 'done' }), child('working')], [row('p1', { status: 'done' }), child('unread')]])).toHaveLength(0)
    const off = (state: ChatSession['state']): ChatSession => { const { parentFollowed: _on, ...rest } = child(state); return rest as ChatSession }
    expect(run([[row('p1'), off('working')], [row('p1'), off('unread')]])).toHaveLength(0)
  })
})
