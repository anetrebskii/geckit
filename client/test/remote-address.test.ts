import { expect, it } from 'vitest'
import { guestOf, samePerson } from '../src/shared/account'
import { addressOf } from '../src/service/remote/transport'

const offer = 'a=candidate:1 1 UDP 2122 192.168.1.5 5000 typ host\r\na=candidate:2 1 UDP 1686 203.0.113.7 5000 typ srflx raddr 0.0.0.0 rport 0\r\n'

it('tells the address a device is reached at, and never the relay', () => {
  expect(addressOf({ type: 'prflx', address: '198.51.100.4' }, offer)).toBe('198.51.100.4')
  expect(addressOf({ type: 'host', address: '2001:db8::1' }, offer)).toBe('2001:db8::1')
  expect(addressOf({ type: 'relay', address: '192.0.2.9' }, offer)).toBe('203.0.113.7')
  expect(addressOf({ type: 'relay', address: '192.0.2.9' }, '')).toBeUndefined()
  expect(addressOf({ type: 'host', address: 'a1b2.local' }, offer)).toBeUndefined()
  expect(addressOf(undefined, offer)).toBeUndefined()
})

it('keeps two devices nobody is signed in on apart', () => {
  const [one, other] = [guestOf({ id: '3f2a9c11-0000', name: 'iPhone' }), guestOf({ id: '77b0de11-0000', name: 'iPhone' })]
  expect(one).toEqual({ name: 'iPhone 3F2A9C', email: '' })
  expect(samePerson(one, one)).toBe(true)
  expect(samePerson(one, other)).toBe(false)
  expect(samePerson(one, undefined)).toBe(false)
})
