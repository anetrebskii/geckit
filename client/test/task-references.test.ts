import { afterEach, describe, expect, it } from 'vitest'

import { numberAsked, taskNumber } from '../src/shared/api'
import { memoryNotes, Sessions } from '../src/main/sessions'
import { linksOf, noteLinks, openSubtasks, parentOf, withNoteLinks } from '../src/shared/task-links'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const one of cleanup.splice(0)) one()
})

function fixture(limit = 0, held?: (() => void)[]) {
  const notes = memoryNotes()
  const sent: string[] = []
  const sessions = new Sessions({
    notes, changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined,
    limit: () => limit, later: (run) => { if (held === undefined) run(); else held.push(run); return () => undefined },
    disk: { list: async () => [], has: async () => false, read: async () => undefined },
    claudeAccount: async () => ({ here: true, signedIn: true }), claudeProgram: async () => undefined,
    claudeModels: async () => undefined, usage: async () => ({ windows: new Map<string, number | undefined>() }),
    claude: () => ({ send: (text: string) => { sent.push(text) }, answer: () => undefined, stop: () => undefined, end: async () => undefined }),
  })
  cleanup.push(() => sessions.dispose())
  return { sessions, notes, sent }
}

const row = async (sessions: Sessions, id: string) => (await sessions.list(['/project'])).find((one) => one.id === id)
const settle = () => new Promise((done) => setTimeout(done, 0))

describe('task numbers', () => {
  it('reads T-142, t142 and 142 as the same number and nothing else', () => {
    expect([numberAsked('T-142'), numberAsked('t142'), numberAsked(' 142 '), numberAsked('T142')]).toEqual([142, 142, 142, 142])
    expect([numberAsked('T-'), numberAsked('abc'), numberAsked('12a')]).toEqual([undefined, undefined, undefined])
    expect(taskNumber(7)).toBe('T-7')
  })

  it('numbers tasks oldest first and never gives a number again after a delete', async () => {
    const { sessions, notes } = fixture()
    const one = sessions.schedule({ root: '/project', mode: 'auto', text: 'One' })
    const two = sessions.schedule({ root: '/project', mode: 'auto', text: 'Two' })
    await sessions.list(['/project'])
    expect([notes.all()[one]?.number, notes.all()[two]?.number]).toEqual([1, 2])
    expect((await row(sessions, two))?.number).toBe(2)
    await sessions.remove([two])
    const three = sessions.schedule({ root: '/project', mode: 'auto', text: 'Three' })
    await sessions.list(['/project'])
    expect(notes.all()[three]?.number).toBe(3)
  })

  it('keeps a planned task\'s number once its first message goes', async () => {
    const { sessions } = fixture()
    const planned = sessions.schedule({ root: '/project', mode: 'auto', text: 'Planned' })
    await sessions.list(['/project'])
    const id = await sessions.send({ session: planned, root: '/project', mode: 'auto', text: 'Planned' })
    expect((await row(sessions, id))?.number).toBe(1)
    expect(sessions.taskId('T-1')).toBe(id)
  })

  it('finds a task by its number and says when there is none', async () => {
    const { sessions } = fixture()
    const id = sessions.schedule({ root: '/project', mode: 'auto', text: 'One' })
    await sessions.list(['/project'])
    expect(sessions.taskId('t1')).toBe(id)
    expect(sessions.taskId(id)).toBe(id)
    expect(() => sessions.taskId('T-9')).toThrow('No task T-9 on this computer.')
  })
})

describe('tasks that start after others', () => {
  it('shows After on the waiting task and Then on the one it waits for', async () => {
    const { sessions } = fixture()
    const first = sessions.schedule({ root: '/project', mode: 'auto', text: 'Fix login' })
    const second = sessions.schedule({ root: '/project', mode: 'auto', text: 'Write tests' })
    await sessions.list(['/project'])
    sessions.link(second, 'after', [first])
    expect(linksOf((await row(sessions, second)) ?? {}, 'after', 'out')).toEqual([{ id: first, number: 1, title: 'Fix login', kind: 'after', way: 'out' }])
    expect(linksOf((await row(sessions, first)) ?? {}, 'after', 'in')).toEqual([{ id: second, number: 2, title: 'Write tests', kind: 'after', way: 'in' }])
  })

  it('refuses itself and a loop', async () => {
    const { sessions } = fixture()
    const first = sessions.schedule({ root: '/project', mode: 'auto', text: 'One' })
    const second = sessions.schedule({ root: '/project', mode: 'auto', text: 'Two' })
    await sessions.list(['/project'])
    expect(() => sessions.link(first, 'after', [first])).toThrow('A task cannot be linked to itself.')
    sessions.link(second, 'after', [first])
    expect(() => sessions.link(first, 'after', [second])).toThrow('T-2 already waits for T-1.')
  })

  it('sends a planned task\'s message once every task it waits for is Done or Archived, and no sooner', async () => {
    const { sessions, notes, sent } = fixture()
    const one = sessions.schedule({ root: '/project', mode: 'auto', text: 'One' })
    const two = sessions.schedule({ root: '/project', mode: 'auto', text: 'Two' })
    const waiting = sessions.schedule({ root: '/project', mode: 'auto', text: 'After both' })
    await sessions.list(['/project'])
    sessions.link(waiting, 'after', [one, two])
    sessions.mark(one, 'done')
    await settle()
    expect(noteLinks(notes.all()[waiting])).toEqual([{ kind: 'after', to: two }])
    expect(sent).not.toContain('After both')
    sessions.mark(two, 'archived')
    await settle()
    expect(noteLinks(notes.all()[waiting])).toEqual([])
    expect(sent).toContain('After both')
  })

  it('keeps a message sent to a waiting planned task and moves it to In progress', async () => {
    const { sessions, notes, sent } = fixture()
    const one = sessions.schedule({ root: '/project', mode: 'auto', text: 'One' })
    const waiting = sessions.schedule({ root: '/project', mode: 'auto', text: 'Draft' })
    await sessions.list(['/project'])
    sessions.link(waiting, 'after', [one])
    expect(await sessions.send({ session: waiting, root: '/project', mode: 'auto', text: 'Go now' })).toBe(waiting)
    expect(notes.all()[waiting]?.status).toBeUndefined()
    expect((await row(sessions, waiting))?.waitsForTask).toBe(true)
    expect(sent).toEqual([])
  })

  it('holds a task whose task was deleted, and lets it go when the links are taken off', async () => {
    const { sessions, notes, sent } = fixture()
    const one = sessions.schedule({ root: '/project', mode: 'auto', text: 'One' })
    const waiting = sessions.schedule({ root: '/project', mode: 'auto', text: 'After one' })
    await sessions.list(['/project'])
    sessions.link(waiting, 'after', [one])
    await sessions.remove([one])
    await settle()
    expect(linksOf((await row(sessions, waiting)) ?? {}, 'after', 'out')).toEqual([{ id: one, number: 1, title: 'One', deleted: true, kind: 'after', way: 'out' }])
    expect(sent).toEqual([])
    sessions.link(waiting, 'after', [])
    await settle()
    expect(noteLinks(notes.all()[waiting])).toEqual([])
    expect(sent).toContain('After one')
  })

  it('does not hold again when a Done task is put back in progress', async () => {
    const { sessions, notes } = fixture()
    const one = sessions.schedule({ root: '/project', mode: 'auto', text: 'One' })
    const waiting = sessions.schedule({ root: '/project', mode: 'auto', text: '' })
    await sessions.list(['/project'])
    sessions.link(waiting, 'after', [one])
    sessions.mark(one, 'done')
    sessions.mark(one, undefined)
    expect(noteLinks(notes.all()[waiting])).toEqual([])
  })

  it('sends nothing when Don\'t wait is undone within its window, and sends once it ends', async () => {
    const held: (() => void)[] = []
    const { sessions, sent } = fixture(0, held)
    const one = sessions.schedule({ root: '/project', mode: 'auto', text: 'One' })
    const waiting = sessions.schedule({ root: '/project', mode: 'auto', text: 'After one' })
    await sessions.list(['/project'])
    sessions.link(waiting, 'after', [one])
    sessions.link(waiting, 'after', [])
    sessions.link(waiting, 'after', [one])
    for (const run of held.splice(0)) run()
    await settle()
    expect(sent).toEqual([])
    sessions.link(waiting, 'after', [])
    expect(sent).toEqual([])
    for (const run of held.splice(0)) run()
    await settle()
    expect(sent).toContain('After one')
  })
})

describe('one way of keeping every kind of link', () => {
  it('reads the parent and after fields of an earlier build as links, and writes them back as one list', () => {
    const old = { title: 'Old', parent: 'p', after: ['a', 'b'] }
    expect(noteLinks(old)).toEqual([{ kind: 'from', to: 'p' }, { kind: 'after', to: 'a' }, { kind: 'after', to: 'b' }])
    expect(withNoteLinks(old)).toEqual({ title: 'Old', linked: [{ kind: 'from', to: 'p' }, { kind: 'after', to: 'a' }, { kind: 'after', to: 'b' }] })
    const now = { title: 'Now', linked: [{ kind: 'after' as const, to: 'a' }] }
    expect(withNoteLinks(now)).toBe(now)
  })

  it('shows who started a task both ways, with numbers, and keeps the parent for older clients', async () => {
    const { sessions } = fixture()
    const asker = sessions.schedule({ root: '/project', mode: 'auto', text: 'Asker' })
    const child = sessions.schedule({ root: '/project', mode: 'auto', text: 'Child', follows: asker })
    await sessions.list(['/project'])
    const started = await row(sessions, child)
    expect(linksOf(started ?? {}, 'from', 'out')).toEqual([{ id: asker, number: 1, title: 'Asker', kind: 'from', way: 'out' }])
    expect(started?.parent).toBe(asker)
    expect(parentOf(started ?? {})).toBe(asker)
    expect(linksOf((await row(sessions, asker)) ?? {}, 'from', 'in').map((one) => one.id)).toEqual([child])
  })

  it('keeps one From link, refuses a loop in it, and From never holds a task', async () => {
    const { sessions, sent } = fixture()
    const one = sessions.schedule({ root: '/project', mode: 'auto', text: 'One' })
    const two = sessions.schedule({ root: '/project', mode: 'auto', text: 'Two' })
    const three = sessions.schedule({ root: '/project', mode: 'auto', text: 'Three' })
    await sessions.list(['/project'])
    expect(() => sessions.link(three, 'from', [one, two])).toThrow('A conversation has one Parent link.')
    sessions.link(two, 'from', [one])
    expect(() => sessions.link(one, 'from', [two])).toThrow('T-2 was started from T-1.')
    expect(await sessions.send({ session: two, root: '/project', mode: 'auto', text: 'Two' })).not.toBe(two)
    expect(sent).toContain('Two')
  })

  it('carries a planned task\'s links to it once its first message goes', async () => {
    const { sessions } = fixture()
    const asker = sessions.schedule({ root: '/project', mode: 'auto', text: 'Asker' })
    const planned = sessions.schedule({ root: '/project', mode: 'auto', text: 'Planned', follows: asker })
    await sessions.list(['/project'])
    const id = await sessions.send({ session: planned, root: '/project', mode: 'auto', text: 'Planned' })
    expect(id).not.toBe(planned)
    expect(parentOf((await row(sessions, id)) ?? {})).toBe(asker)
  })
})

describe('closing a task with subtasks', () => {
  async function family() {
    const built = fixture()
    const parent = built.sessions.schedule({ root: '/project', mode: 'auto', text: 'Parent' })
    const child = built.sessions.schedule({ root: '/project', mode: 'auto', text: 'Child' })
    const grandchild = built.sessions.schedule({ root: '/project', mode: 'auto', text: 'Grandchild' })
    await built.sessions.list(['/project'])
    built.sessions.link(child, 'from', [parent])
    built.sessions.link(grandchild, 'from', [child])
    return { ...built, parent, child, grandchild }
  }

  it.each(['done', 'archived'] as const)('refuses %s while any subtask at any depth is open, naming them', async (status) => {
    const { sessions, notes, parent, child } = await family()
    expect(() => sessions.mark(parent, status)).toThrow('Close its subtasks first: T-2, T-3.')
    sessions.mark(child, 'done', undefined, { subtasks: true })
    expect(notes.all()[child]?.status).toBe('done')
    sessions.mark(parent, status)
    expect(notes.all()[parent]?.status).toBe(status)
  })

  it('closes every open subtask with it when asked to', async () => {
    const { sessions, notes, parent, child, grandchild } = await family()
    sessions.mark(grandchild, 'blocked')
    sessions.mark(parent, 'done', undefined, { subtasks: true })
    expect([parent, child, grandchild].map((id) => notes.all()[id]?.status)).toEqual(['done', 'done', 'done'])
  })

  it('opens every closed task above a subtask opened again, to where the subtask went', async () => {
    const { sessions, notes, parent, child, grandchild } = await family()
    sessions.mark(parent, 'done', undefined, { subtasks: true })
    sessions.mark(grandchild, 'todo')
    expect([parent, child, grandchild].map((id) => notes.all()[id]?.status)).toEqual(['todo', 'todo', 'todo'])
    sessions.mark(parent, 'done', undefined, { subtasks: true })
    sessions.mark(child, undefined)
    expect([parent, child, grandchild].map((id) => notes.all()[id]?.status)).toEqual([undefined, undefined, 'done'])
  })

  it('leaves an open parent as it is when a subtask opens again', async () => {
    const { sessions, notes, parent, child } = await family()
    sessions.mark(parent, 'blocked')
    sessions.mark(child, 'done', undefined, { subtasks: true })
    sessions.mark(child, 'todo')
    expect(notes.all()[parent]?.status).toBe('blocked')
  })

  it('reads a loop of parents once', () => {
    const children: Record<string, { id: string; status?: string }[]> = { a: [{ id: 'b' }], b: [{ id: 'a', status: 'done' }, { id: 'c', status: 'done' }], c: [{ id: 'd' }] }
    expect(openSubtasks('a', (id) => children[id] ?? []).map((one) => one.id)).toEqual(['b', 'd'])
  })
})
