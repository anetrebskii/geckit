import { afterEach, expect, it, vi } from 'vitest'
import { computerChoices, showElsewhere } from '../src/renderer/src/remote/Computer'

// The menu's own code needs a page; only what it offers is checked here.
vi.mock('../src/renderer/src/ui/Menu', () => ({ Menu: () => null }))

const computers = [{ server: { id: 'one', name: 'Studio-Mac.local', publicKey: '' } }]
const values = (windows?: 'chat' | 'own'): string[] => computerChoices(computers, true, windows).map((one) => one.value)
const asides = (windows?: 'chat' | 'own', shown?: string) => computerChoices(computers, true, windows, shown).flatMap((one) => one.aside?.value ?? [])

afterEach(() => { vi.unstubAllGlobals() })

it('gives each computer an icon for its own window, and leaves connecting and managing to Chat', () => {
  expect(values('chat')).toEqual([':local', 'one', ':add', ':manage'])
  expect(asides('chat', 'one')).toEqual(['window:one'])
  expect(asides('own', 'one')).toEqual([])
  expect(asides('own', 'two')).toEqual(['window:one'])
  expect(asides()).toEqual([])
  expect(values('own')).toEqual([':local', 'one'])
  expect(values()).toEqual([':local', 'one', ':add', ':manage'])
  expect(computerChoices([], true, 'chat').map((one) => one.value)).toEqual([':local', ':add'])
})

it('brings a computer already in its own window forward, and opens a new window only when asked', async () => {
  const own = new Set<string>()
  const showComputer = vi.fn((id: string, open: boolean) => { if (open) own.add(id); return Promise.resolve(own.has(id)) })
  vi.stubGlobal('window', { geckit: { showComputer } })
  expect(await showElsewhere('one')).toBe('here')
  expect(await showElsewhere('window:one')).toBe('moved')
  expect(showComputer).toHaveBeenLastCalledWith('one', true)
  expect(await showElsewhere('one')).toBe('shown')
  expect(await showElsewhere(':manage')).toBe('here')
})

it('keeps switching in the window where there are no other windows, as on the phone', async () => {
  vi.stubGlobal('window', {})
  expect(await showElsewhere('one')).toBe('here')
})
