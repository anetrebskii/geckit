import { afterEach, describe, expect, it } from 'vitest'

import { memoryNotes, Sessions } from '../src/main/sessions'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const one of cleanup.splice(0)) one()
})

function fixture() {
  const notes = memoryNotes()
  const sessions = new Sessions({
    notes, changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined,
    disk: { list: async () => [], has: async () => false, read: async () => undefined },
    claudeAccount: async () => ({ here: true, signedIn: true }), claudeProgram: async () => undefined,
    claudeModels: async () => undefined, usage: async () => ({ windows: new Map<string, number | undefined>() }),
    claude: () => ({ send: () => undefined, answer: () => undefined, stop: () => undefined, end: async () => undefined }),
  })
  cleanup.push(() => sessions.dispose())
  return { sessions, notes }
}

describe('tags on a task note', () => {
  it('keeps the tags a new task starts with and lists them on its row', async () => {
    const { sessions, notes } = fixture()
    const id = await sessions.send({ root: '/project', mode: 'auto', text: 'Fix the login', tags: ['a', 'b'] })
    expect(notes.all()[id]?.tags).toEqual(['a', 'b'])
    expect((await sessions.list(['/project'])).find((one) => one.id === id)?.tags).toEqual(['a', 'b'])
  })

  it('adds and removes, and leaves no tags field when the last one goes', async () => {
    const { sessions, notes } = fixture()
    const id = await sessions.send({ root: '/project', mode: 'auto', text: 'Work' })
    sessions.setTags([id], ['a', 'b'], [])
    expect(notes.all()[id]?.tags).toEqual(['a', 'b'])
    sessions.setTags([id], [], ['a', 'b'])
    expect(notes.all()[id]).not.toHaveProperty('tags')
    expect((await sessions.list(['/project'])).find((one) => one.id === id)).not.toHaveProperty('tags')
  })

  it('says whom a task is for, also once it is sent, and nobody again', async () => {
    const { sessions, notes } = fixture()
    const dana = { name: 'Dana Example', email: 'dana@example.com' }
    const prepared = sessions.prepare({ root: '/project', mode: 'auto', text: 'Plan' })
    sessions.assignPerson([prepared], dana)
    const id = await sessions.send({ session: prepared, root: '/project', mode: 'auto', text: 'Plan' })
    expect(id).not.toBe(prepared)
    expect((await sessions.list(['/project'])).find((one) => one.id === id)?.assignee).toEqual(dana)
    sessions.assignPerson([id], undefined)
    expect(notes.all()[id]).not.toHaveProperty('assignee')
    expect(() => sessions.assignPerson(['missing'], dana)).toThrow('no longer available')
  })

  it('takes an answer its owner read on another device as read here, and not one finished since or read by someone else', async () => {
    const { sessions, notes } = fixture()
    const id = await sessions.send({ root: '/project', mode: 'auto', text: 'Work' })
    notes.set(id, { ...notes.all()[id], answeredAt: 5, unread: true })
    sessions.setOwner('dana@example.com')
    sessions.readAs('sam@example.com', [[id, 5], ['missing', 5]])
    sessions.readAs('dana@example.com', [[id, 4]])
    expect(notes.all()[id]).toMatchObject({ unread: true, readBy: { 'sam@example.com': 5, 'dana@example.com': 4 } })
    sessions.readAs('dana@example.com', [[id, 9]])
    expect(notes.all()[id]?.unread).toBe(true)
    sessions.readAs('dana@example.com', [[id, 5]])
    expect(notes.all()[id]?.unread).toBe(false)
    notes.set(id, { ...notes.all()[id], answeredAt: 8, unread: true })
    const readBy = async () => (await sessions.list(['/project'])).find((one) => one.id === id)?.readBy
    expect(await readBy()).toEqual({ 'sam@example.com': 5, 'dana@example.com': 5 })
    sessions.read(id)
    expect(await readBy()).toEqual({ 'sam@example.com': 5, 'dana@example.com': 8 })
    // Read here before its owner signed in.
    notes.set(id, { ...notes.all()[id], readBy: undefined })
    expect(await readBy()).toEqual({ 'dana@example.com': 8 })
  })

  it('refuses a task that is gone', () => {
    const { sessions } = fixture()
    expect(() => sessions.setTags(['missing'], ['a'], [])).toThrow('This conversation is no longer available.')
  })

  it('takes a deleted tag off every task and counts them', async () => {
    const { sessions, notes } = fixture()
    const one = await sessions.send({ root: '/project', mode: 'auto', text: 'One', tags: ['a', 'b'] })
    const two = await sessions.send({ root: '/project', mode: 'auto', text: 'Two', tags: ['a'] })
    const three = await sessions.send({ root: '/project', mode: 'auto', text: 'Three', tags: ['b'] })
    expect(sessions.stripTag('a')).toBe(2)
    expect(notes.all()[one]?.tags).toEqual(['b'])
    expect(notes.all()[two]).not.toHaveProperty('tags')
    expect(notes.all()[three]?.tags).toEqual(['b'])
  })

  it('carries a prepared task\'s tags to the conversation it becomes', async () => {
    const { sessions } = fixture()
    const prepared = sessions.prepare({ root: '/project', mode: 'auto', text: 'Prepared', tags: ['a'] })
    const id = await sessions.send({ session: prepared, root: '/project', mode: 'auto', text: 'Prepared' })
    expect((await sessions.list(['/project'])).find((one) => one.id === id)?.tags).toEqual(['a'])
  })

  it('keeps a planned task\'s tags', () => {
    const { sessions, notes } = fixture()
    const id = sessions.schedule({ root: '/project', mode: 'auto', text: 'Later', tags: ['a'] })
    expect(notes.all()[id]).toMatchObject({ tags: ['a'], status: 'todo' })
  })
})

describe('who had a hand in a task', () => {
  const dana = { name: 'Dana Example', email: 'dana@example.com' }
  const sam = { name: 'Sam Example', email: 'sam@example.com' }

  it('keeps who started it, who wrote each message and who moved it', async () => {
    const { sessions, notes } = fixture()
    const id = await sessions.send({ root: '/project', mode: 'auto', text: 'Fix the login', by: dana })
    expect((await sessions.items(id))[0]).toMatchObject({ kind: 'mine', text: 'Fix the login', by: dana })
    sessions.mark(id, 'done', { executor: 'user', origin: 'phone', person: dana })
    const row = (await sessions.list(['/project'])).find((one) => one.id === id)
    expect(row?.by).toEqual(dana)
    expect(row?.moves?.at(-1)?.attribution?.person).toEqual(dana)
    expect(notes.all()[id]?.said).toHaveLength(1)
  })

  it('names nobody where nobody is signed in', async () => {
    const { sessions, notes } = fixture()
    const id = await sessions.send({ root: '/project', mode: 'auto', text: 'Fix the login' })
    expect((await sessions.items(id))[0]).not.toHaveProperty('by')
    expect(notes.all()[id]).not.toHaveProperty('said')
    expect((await sessions.list(['/project'])).find((one) => one.id === id)).not.toHaveProperty('by')
  })

  it('names who created a card and who moved it by writing to it', async () => {
    const { sessions, notes } = fixture()
    const id = await sessions.send({ root: '/project', mode: 'auto', text: 'Fix the login', by: dana, employeeId: 'e1', timeSource: { source: 'phone', via: 'geckit' } })
    expect(notes.all()[id]?.moves).toMatchObject([{ status: 'progress', attribution: { executor: 'user', origin: 'phone', person: dana } }])
    sessions.mark(id, 'done')
    await sessions.send({ session: id, root: '/project', mode: 'auto', text: 'One more thing', by: sam })
    expect(notes.all()[id]?.moves?.at(-1)).toMatchObject({ before: 'done', status: 'progress', attribution: { executor: 'user', person: sam } })
    expect(notes.all()[id]?.by).toEqual(dana)
  })

  it('names who finished a checklist by hand', async () => {
    const { sessions, notes } = fixture()
    const id = await sessions.send({ root: '/project', mode: 'auto', text: 'Fix the login' })
    sessions.setChecklist(id, { items: [{ id: 'one', title: 'Works', check: 'none', state: 'passed' }] }, false, { executor: 'user', origin: 'geckit', person: sam })
    expect(notes.all()[id]?.moves?.at(-1)).toMatchObject({ status: 'done', attribution: { person: sam } })
  })

  it('keeps the creator of a planned task when someone else sends it', async () => {
    const { sessions, notes } = fixture()
    const planned = sessions.schedule({ root: '/project', mode: 'auto', text: 'Later', by: dana })
    expect(notes.all()[planned]?.moves?.at(-1)).toMatchObject({ status: 'todo', attribution: { person: dana } })
    const id = await sessions.send({ session: planned, root: '/project', mode: 'auto', text: 'Later', by: sam })
    expect(notes.all()[id]?.by).toEqual(dana)
    expect(notes.all()[id]?.moves?.[0]?.attribution?.person).toEqual(sam)
    const unnamed = sessions.schedule({ root: '/project', mode: 'auto', text: 'Whose' })
    expect(notes.all()[await sessions.send({ session: unnamed, root: '/project', mode: 'auto', text: 'Whose', by: sam })]).not.toHaveProperty('by')
  })

  it('keeps who planned a task', () => {
    const { sessions, notes } = fixture()
    expect(notes.all()[sessions.schedule({ root: '/project', mode: 'auto', text: 'Later', by: dana })]?.by).toEqual(dana)
  })
})
