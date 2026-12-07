import { describe, expect, it, vi } from 'vitest'

const dispatched: (readonly string[])[] = []
vi.mock('../src/core/product-cli', () => ({ dispatchProduct: async (_runtime: unknown, args: readonly string[]) => { dispatched.push(args); return 'ok' } }))

const { childrenCommand } = await import('../src/core/product-children')

const notes: Record<string, { linked?: { kind: string; to: string }[] }> = { c1: { linked: [{ kind: 'from', to: 'p1' }] }, c2: { linked: [{ kind: 'from', to: 'other' }] } }
const runtime = { sessions: { taskId: (asked: string) => asked === 'T-1' ? 'c1' : asked }, notes: { all: () => notes } } as never
const ask = (args: readonly string[], session = 'p1') => childrenCommand(runtime, { action: 'children', args, session })

describe('geckit children', () => {
  it('runs the sessions command on a task started from the asking conversation', async () => {
    await expect(ask(['send', '--id', 'T-1', '--text', 'go on'])).resolves.toBe('ok')
    expect(dispatched.at(-1)).toEqual(['sessions', 'send', '--id', 'T-1', '--text', 'go on'])
  })

  it('refuses other tasks, permission answers and a value spelled --id', async () => {
    await expect(ask(['send', '--id', 'c2', '--text', 'x'])).rejects.toThrow(/not started from this conversation/)
    await expect(ask(['send', '--id', 'c1', '--text', 'x'], 'p2')).rejects.toThrow(/not started from this conversation/)
    await expect(ask(['answer', '--id', 'c1', '--card', 'k', '--text', 'yes'])).rejects.toThrow(/Use geckit children/)
    await expect(ask(['send', '--text', '--id', 'c2'])).rejects.toThrow(/Name the task/)
  })
})

describe('geckit children follow', () => {
  it('turns a child task\'s updates off and on, only for this parent', async () => {
    const calls: [string, boolean][] = []
    const owned = { sessions: { taskId: (asked: string) => asked, followParent: (id: string, on: boolean) => { calls.push([id, on]) } }, notes: { all: () => notes } } as never
    await expect(childrenCommand(owned, { action: 'children', args: ['unfollow', '--id', 'c1'], session: 'p1' })).resolves.toBe('{"id":"c1","reports":false}')
    await childrenCommand(owned, { action: 'children', args: ['follow', '--id', 'c1'], session: 'p1' })
    expect(calls).toEqual([['c1', false], ['c1', true]])
    await expect(childrenCommand(owned, { action: 'children', args: ['unfollow', '--id', 'c2'], session: 'p1' })).rejects.toThrow(/not started/)
  })
})
