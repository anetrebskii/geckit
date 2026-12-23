import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { GONE_AFTER, whoIsHere } from '../src/core/here'
import { hereSaid, othersHere } from '../src/shared/here'
import type { Here } from '../src/shared/here'

const alex = { name: 'Alex', email: 'alex@example.com' }
const dana = { name: 'Dana', email: 'dana@example.com' }
const guest = { name: 'iPhone 3F2A9C', email: '' }
const who = (device: string, person: Here['person']) => ({ device, name: device, person: () => person })
const on = (task: string, away = false) => ({ at: { task }, away })

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('takes a task or a page from another device and nothing else', () => {
  expect(hereSaid({ at: { task: 'claude:1', page: 'tasks', x: 1 }, away: false, name: 'Mallory' })).toEqual(on('claude:1'))
  expect(hereSaid({ at: { page: 'scheduled' }, away: true })).toEqual({ at: { page: 'scheduled' }, away: true })
  for (const said of [undefined, null, 'x', {}, { at: {}, away: false }, { at: { task: 'x'.repeat(201) }, away: false }, { at: { task: 7 }, away: false }, { at: { task: 'a' } }]) expect(hereSaid(said)).toBeUndefined()
})

it('tells a move once, and nothing when nothing moved', () => {
  const changed = vi.fn<(here: readonly Here[]) => void>()
  const here = whoIsHere(changed)
  const { id } = here.say('a', who('mac', alex), on('claude:1'))
  here.say('a', who('mac', alex), on('claude:1'))
  expect(changed).toHaveBeenCalledTimes(1)
  expect(here.say('a', who('mac', alex), on('claude:2')).id).toBe(id)
  expect(changed).toHaveBeenLastCalledWith([expect.objectContaining({ id, person: alex, at: { task: 'claude:2' } })])
  expect(() => here.say('a', who('mac', alex), { at: 'x' })).toThrow('Unknown place.')
})

it('keeps a face through a short loss, and lets it go after ten seconds or when the window closes', () => {
  const changed = vi.fn<(here: readonly Here[]) => void>()
  const here = whoIsHere(changed)
  here.say('a', who('mac', alex), on('claude:1'))
  here.say('b', who('phone', dana), on('claude:2'))
  here.lost('b')
  vi.advanceTimersByTime(GONE_AFTER - 1)
  expect(changed).toHaveBeenCalledTimes(2)
  // Back on a new link before then: one entry, and the old timer does not take it away.
  expect(here.say('c', who('phone', dana), on('claude:3')).here).toHaveLength(2)
  vi.advanceTimersByTime(GONE_AFTER)
  expect(changed.mock.lastCall?.[0]).toHaveLength(2)
  here.lost('c')
  vi.advanceTimersByTime(GONE_AFTER)
  expect(changed.mock.lastCall?.[0].map((one) => one.person)).toEqual([alex])
  here.gone('a')
  expect(changed).toHaveBeenLastCalledWith([])
})

it('forgets every window of a desktop app whose connection closed', () => {
  const here = whoIsHere(() => undefined)
  here.say('desktop:1:5', who('desktop', alex), on('claude:1'))
  here.say('desktop:1:6', who('desktop', alex), on('claude:2'))
  here.say('phone', who('phone', dana), on('claude:2'))
  here.lostAll('desktop:1:')
  vi.advanceTimersByTime(GONE_AFTER)
  expect(here.say('phone', who('phone', dana), on('claude:2')).here.map((one) => one.person)).toEqual([dana])
})

it('renames a face when its person signs in', () => {
  const changed = vi.fn<(here: readonly Here[]) => void>()
  let person = guest
  const here = whoIsHere(changed)
  here.say('a', { device: 'phone', name: 'iPhone', person: () => person }, on('claude:1'))
  here.named()
  expect(changed).toHaveBeenCalledTimes(1)
  person = dana
  here.named()
  expect(changed).toHaveBeenLastCalledWith([expect.objectContaining({ person: dana })])
})

it('shows one face for each other person, at the device used last, and none of their own', () => {
  const at = (id: string, person: Here['person'], since: number, away = false): Here => ({ id, person, device: id, since, ...on(id, away) })
  const all = [at('alex-mac', alex, 1), at('alex-phone', alex, 9), at('dana-mac', dana, 8, true), at('dana-phone', dana, 3), at('guest', guest, 5)]
  expect(othersHere(all, 'alex-mac').map((one) => one.id)).toEqual(['guest', 'dana-phone'])
  expect(othersHere(all, 'guest').map((one) => one.id)).toEqual(['alex-phone', 'dana-phone'])
  expect(othersHere(all, undefined)).toEqual([])
  // Eight people have eight colours, and each keeps theirs in everyone's window.
  const crowd = Array.from({ length: 8 }, (_one, index) => at(`w${String(index)}`, { name: `P${String(index)}`, email: `p${String(index)}@example.com` }, index))
  expect(new Set(crowd.flatMap((one) => othersHere(crowd, one.id).map(({ id, color }) => `${id} ${String(color)}`))).size).toBe(8)
  expect(new Set(othersHere(crowd, 'w0').map((one) => one.color)).size).toBe(7)
})
