import assert from 'node:assert/strict'
import { mock, test } from 'node:test'

const records = new Map()
const ref = (path) => ({
  path,
  async create(data) { if (records.has(path)) throw Object.assign(new Error('exists'), { code: 6 }); records.set(path, data) },
  async get() { return { data: () => records.get(path) } },
})
const db = {
  doc: ref,
  runTransaction: async (work) => work({
    get: (one) => one.get(),
    update: (one, data) => records.set(one.path, { ...records.get(one.path), ...data }),
    set: (one, data) => records.set(one.path, data),
  }),
}
class Timestamp {
  constructor(ms) { this.ms = ms }
  static fromMillis(ms) { return new Timestamp(ms) }
  toMillis() { return this.ms }
}
mock.module('firebase-admin/firestore', { namedExports: { getFirestore: () => db, Timestamp } })
mock.module('firebase-functions/v2/https', { namedExports: { onRequest: (_options, handler) => handler } })
mock.module('firebase-functions/v2/scheduler', { namedExports: { onSchedule: (_options, handler) => handler } })

const { secret } = await import('../secrets.js')
let next = 0
const id = () => `id${String(next++).padStart(20, '0')}`
const linkKey = 'k'.repeat(22)
const owner = 'o'.repeat(22)

async function post(body) {
  const response = { code: 200, body: undefined, set() {}, status(code) { this.code = code; return this }, json(value) { this.body = value } }
  await secret({ method: 'POST', body, get: () => '' }, response)
  return response
}

const signin = { kind: 'signin', name: 'sign-in', assistant: 'Claude Code', link: 'https://claude.ai/oauth/authorize?code=true', show: '', computer: 'twinsaibot-prod', brokerKey: 'AAAA', places: [], note: '', user: '', field: '', task: '' }
const website = { kind: 'website', name: 'github', places: ['https://github.com'], note: '', user: '', field: '', computer: 'mac', task: '', brokerKey: 'AAAA' }
const open = (card, at = id()) => post({ action: 'open', id: at, linkKey, owner, card })

test('a sign-in card is kept with its link and code, and the page gets it back', async () => {
  const at = id()
  assert.equal((await open({ ...signin, show: 'WXYZ-1234' }, at)).code, 200)
  const card = (await post({ action: 'card', id: at, linkKey })).body.card
  assert.deepEqual([card.kind, card.name, card.assistant, card.link, card.show], ['signin', 'sign-in', 'Claude Code', signin.link, 'WXYZ-1234'])
})

test('a sign-in card is refused when its link, assistant, code or name is wrong', async () => {
  for (const wrong of [{ link: 'http://claude.ai/x' }, { link: 'javascript:alert(1)' }, { link: `https://a.b/${'x'.repeat(600)}` }, { link: undefined }, { assistant: '' }, { assistant: 'x'.repeat(61) }, { show: 'x'.repeat(41) }, { show: 7 }, { name: 'github' }])
    assert.equal((await open({ ...signin, ...wrong })).code, 400, JSON.stringify(wrong))
})

test('the other kinds are unchanged and do not take sign-in fields', async () => {
  const at = id()
  assert.equal((await open(website, at)).code, 200)
  assert.deepEqual(Object.keys((await post({ action: 'card', id: at, linkKey })).body.card).sort(), Object.keys(website).sort())
  assert.equal((await open({ ...website, kind: 'other' })).code, 400)
  assert.equal((await open({ ...website, name: 'sign_in' })).code, 400)
})

test('a sign-in page saves once, and a used link says it is a sign-in', async () => {
  const at = id()
  await open(signin, at)
  const saved = await post({ action: 'save', id: at, linkKey, lifetime: 'once', ciphertext: { epk: 'AA', iv: 'AA', data: 'AA' } })
  assert.deepEqual([saved.code, saved.body.computer], [200, 'twinsaibot-prod'])
  assert.deepEqual((await post({ action: 'card', id: at, linkKey })).body, { error: 'already-used', kind: 'signin' })
  assert.equal((await post({ action: 'collect', id: at, owner })).body.lifetime, 'once')
})
