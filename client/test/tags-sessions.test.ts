import { afterEach, describe, expect, it } from 'vitest'

import { identityMap } from '../src/core/identities'
import { memoryNotes, Sessions } from '../src/main/sessions'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const one of cleanup.splice(0)) one()
})

const dana = { name: 'Dana Example', email: 'dana@example.com', id: 'danaUid' }
const sam = { name: 'Sam Example', email: 'sam@example.com', id: 'samUid' }
const byDana = { client: 'phone-1', user: dana.id }
const bySam = { client: 'phone-2', user: sam.id }

function fixture() {
  const notes = memoryNotes()
  const people = identityMap()
  people.met(dana)
  people.met(sam)
  const sessions = new Sessions({
    notes, people, changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined,
    disk: { list: async () => [], has: async () => false, read: async () => undefined },
    claudeAccount: async () => ({ here: true, signedIn: true }), claudeProgram: async () => undefined,
    claudeModels: async () => undefined, usage: async () => ({ windows: new Map<string, number | undefined>() }),
    claude: () => ({ send: () => undefined, answer: () => undefined, stop: () => undefined, end: async () => undefined }),
  })
  cleanup.push(() => sessions.dispose())
  return { sessions, notes, people }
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
    const prepared = sessions.prepare({ root: '/project', mode: 'auto', text: 'Plan' })
    sessions.assignPerson([prepared], dana.id)
    const id = await sessions.send({ session: prepared, root: '/project', mode: 'auto', text: 'Plan' })
    expect(id).not.toBe(prepared)
    expect((await sessions.list(['/project'])).find((one) => one.id === id)?.assignee).toEqual(dana)
    sessions.assignPerson([id], undefined)
    expect(notes.all()[id]).not.toHaveProperty('assignee')
    expect(() => sessions.assignPerson(['missing'], dana.id)).toThrow('no longer available')
  })

  it('takes an answer its owner read on another device as read here, and not one finished since or read by someone else', async () => {
    const { sessions, notes } = fixture()
    const id = await sessions.send({ root: '/project', mode: 'auto', text: 'Work' })
    notes.set(id, { ...notes.all()[id], answeredAt: 5, unread: true })
    sessions.setOwner(dana.id)
    sessions.readAs(bySam, [[id, 5], ['missing', 5]])
    sessions.readAs(byDana, [[id, 4]])
    expect(notes.all()[id]).toMatchObject({ unread: true, reads: [{ by: bySam, at: 5 }, { by: byDana, at: 4 }] })
    sessions.readAs(byDana, [[id, 9]])
    expect(notes.all()[id]?.unread).toBe(true)
    sessions.readAs(byDana, [[id, 5]])
    expect(notes.all()[id]?.unread).toBe(false)
    notes.set(id, { ...notes.all()[id], answeredAt: 8, unread: true })
    const readBy = async () => (await sessions.list(['/project'])).find((one) => one.id === id)?.readBy
    expect(await readBy()).toEqual({ 'sam@example.com': 5, 'dana@example.com': 5 })
    sessions.read(id)
    expect(await readBy()).toEqual({ 'sam@example.com': 5, 'dana@example.com': 8 })
    // Read here before its owner signed in.
    const { reads: _reads, ...unread } = notes.all()[id] ?? {}
    notes.set(id, unread)
    expect(await readBy()).toEqual({ 'dana@example.com': 8 })
  })

  it('keeps the device an answer was read on with nobody signed in, once, and tells it as nobody', async () => {
    const { sessions, notes } = fixture()
    const id = await sessions.send({ root: '/project', mode: 'auto', text: 'Work' })
    const answered = (at: number) => { notes.set(id, { ...notes.all()[id], answeredAt: at, unread: true }) }
    answered(5)
    sessions.read(id, { client: 'studio' })
    answered(8)
    sessions.watching(id, { client: 'studio' })
    expect(notes.all()[id]).toMatchObject({ unread: false, reads: [{ by: { client: 'studio' }, at: 8 }] })
    expect((await sessions.list(['/project'])).find((one) => one.id === id)).not.toHaveProperty('readBy')
    // An assistant that marks it read is no one.
    answered(9)
    sessions.read(id)
    expect(notes.all()[id]).toMatchObject({ unread: false, reads: [{ at: 8 }] })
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
  it('keeps who started it, who wrote each message and who moved it', async () => {
    const { sessions, notes } = fixture()
    const id = await sessions.send({ root: '/project', mode: 'auto', text: 'Fix the login', by: byDana })
    expect((await sessions.items(id))[0]).toMatchObject({ kind: 'mine', text: 'Fix the login', by: dana })
    sessions.mark(id, 'done', { executor: 'user', origin: 'phone', by: byDana })
    const row = (await sessions.list(['/project'])).find((one) => one.id === id)
    expect(row?.by).toEqual(dana)
    expect(row?.moves?.at(-1)?.attribution?.person).toEqual(dana)
    expect(notes.all()[id]?.said).toHaveLength(1)
  })

  it('keeps the computer itself on what is done at it, and names nobody', async () => {
    const { sessions, notes, people } = fixture()
    const by = { client: people.computer('Studio') }
    const id = await sessions.send({ root: '/project', mode: 'auto', text: 'Fix the login', by })
    expect(notes.all()[id]).toMatchObject({ by, said: [{ by }], moves: [{ attribution: { executor: 'user', by } }] })
    const row = (await sessions.list(['/project'])).find((one) => one.id === id)
    expect(row).not.toHaveProperty('by')
    expect(row?.moves?.[0]?.attribution).toEqual({ executor: 'user', origin: 'geckit' })
    expect((await sessions.items(id))[0]).not.toHaveProperty('by')
  })

  it('shows a new name, email and ID on everything already kept', async () => {
    const { sessions, notes, people } = fixture()
    const id = await sessions.send({ root: '/project', mode: 'auto', text: 'Fix the login', by: byDana })
    sessions.assignPerson([id], dana.id)
    notes.set(id, { ...notes.all()[id], answeredAt: 5, reads: [{ by: byDana, at: 5 }] })
    people.met({ ...dana, name: 'Dana Whitfield' })
    const now = { name: 'Dana Whitfield', email: 'dana@example.com', id: 'danaAgain' }
    people.met(now)
    const row = (await sessions.list(['/project'])).find((one) => one.id === id)
    expect(row).toMatchObject({ by: now, assignee: now, moves: [{ attribution: { person: now } }], readBy: { [dana.email]: 5 } })
    expect((await sessions.items(id))[0]).toMatchObject({ by: now })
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
    const id = await sessions.send({ root: '/project', mode: 'auto', text: 'Fix the login', by: byDana, employeeId: 'e1', timeSource: { source: 'phone', via: 'geckit' } })
    expect(notes.all()[id]?.moves).toMatchObject([{ status: 'progress', attribution: { executor: 'user', origin: 'phone', by: byDana } }])
    sessions.mark(id, 'done')
    await sessions.send({ session: id, root: '/project', mode: 'auto', text: 'One more thing', by: bySam })
    expect(notes.all()[id]?.moves?.at(-1)).toMatchObject({ before: 'done', status: 'progress', attribution: { executor: 'user', by: bySam } })
    expect(notes.all()[id]?.by).toEqual(byDana)
  })

  it('names who finished a checklist by hand', async () => {
    const { sessions, notes } = fixture()
    const id = await sessions.send({ root: '/project', mode: 'auto', text: 'Fix the login' })
    sessions.setChecklist(id, { items: [{ id: 'one', title: 'Works', check: 'none', state: 'passed' }] }, false, { executor: 'user', origin: 'geckit', by: bySam })
    expect(notes.all()[id]?.moves?.at(-1)).toMatchObject({ status: 'done', attribution: { by: bySam } })
  })

  it('keeps the creator of a planned task when someone else sends it', async () => {
    const { sessions, notes } = fixture()
    const planned = sessions.schedule({ root: '/project', mode: 'auto', text: 'Later', by: byDana })
    expect(notes.all()[planned]?.moves?.at(-1)).toMatchObject({ status: 'todo', attribution: { by: byDana } })
    const id = await sessions.send({ session: planned, root: '/project', mode: 'auto', text: 'Later', by: bySam })
    expect(notes.all()[id]?.by).toEqual(byDana)
    expect(notes.all()[id]?.moves?.[0]?.attribution?.by).toEqual(bySam)
    const unnamed = sessions.schedule({ root: '/project', mode: 'auto', text: 'Whose' })
    expect(notes.all()[await sessions.send({ session: unnamed, root: '/project', mode: 'auto', text: 'Whose', by: bySam })]).not.toHaveProperty('by')
  })

  it('keeps who planned a task', () => {
    const { sessions, notes } = fixture()
    expect(notes.all()[sessions.schedule({ root: '/project', mode: 'auto', text: 'Later', by: byDana })]?.by).toEqual(byDana)
  })
})
