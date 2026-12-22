import { createHash } from 'node:crypto'

import { getAuth } from 'firebase-admin/auth'
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'
import { onRequest } from 'firebase-functions/v2/https'

const DEVICE = /^[0-9a-f-]{36}$/
const TOKEN = /^[0-9a-f]{64,200}$/
const KINDS = ['mac', 'windows', 'linux', 'iphone', 'android']
// A computer says it is in use every four minutes; one that crashed stops holding pushes back a minute after it would have said so again.
const HERE_FOR = 5 * 60_000

const text = (value, most) => (typeof value === 'string' && value.length > 0 && value.length <= most ? value : undefined)
const accountOf = (uid) => getFirestore().doc(`accounts/${uid}`)
const ownerOf = (token) => getFirestore().doc(`pushOwners/${createHash('sha256').update(token).digest('hex')}`)

/** Whether the person a phone belongs to is using one of their computers. Anything unknown is no, so the push is sent. */
export async function atComputer(token) {
  try {
    const uid = (await ownerOf(token).get()).get('uid')
    if (uid === undefined) return false
    const devices = (await accountOf(uid).get()).get('devices') ?? {}
    return Object.values(devices).some((one) => (one.here?.toMillis() ?? 0) > Date.now())
  } catch (error) {
    console.warn(`Presence was not read: ${String(error)}`)
    return false
  }
}

// Who uses GeckIt, for those who sign in: their name and email from Google, their devices, and when and with which version each was last used.
export const account = onRequest({ region: 'europe-west1', cors: ['capacitor://localhost', 'https://localhost', 'http://localhost'], maxInstances: 5 }, async (request, response) => {
  response.set('Cache-Control', 'no-store')
  const { action, idToken, device, name, kind, version, here, token } = request.body ?? {}
  if (request.method !== 'POST' || typeof idToken !== 'string' || !DEVICE.test(device ?? '') || (token !== undefined && !TOKEN.test(token))) {
    response.status(400).json({ error: 'bad ask' })
    return
  }
  let user
  try {
    // Asked of Firebase too, so a deleted account is not written again by a device that has not heard of it.
    user = await getAuth().verifyIdToken(idToken, true)
  } catch {
    response.status(401).json({ error: 'sign-in' })
    return
  }
  try {
    const held = accountOf(user.uid)
    if (action === 'seen') {
      const said = { name: text(name, 80), kind: KINDS.includes(kind) ? kind : undefined, version: text(version, 40) }
      if (Object.values(said).includes(undefined)) {
        response.status(400).json({ error: 'bad device' })
        return
      }
      const now = Date.now()
      const used = { ...said, seen: Timestamp.fromMillis(now), here: Timestamp.fromMillis(here === true ? now + HERE_FOR : 0) }
      await held.set({ name: user.name ?? '', email: user.email ?? '', seen: Timestamp.fromMillis(now), devices: { [device]: used } }, { merge: true })
      if (token !== undefined) await ownerOf(token).set({ uid: user.uid })
    } else if (action === 'leave') {
      await held.set({ devices: { [device]: FieldValue.delete() } }, { merge: true })
      if (token !== undefined && (await ownerOf(token).get()).get('uid') === user.uid) await ownerOf(token).delete()
    } else if (action === 'delete') {
      const phones = await getFirestore().collection('pushOwners').where('uid', '==', user.uid).get()
      await Promise.all(phones.docs.map((one) => one.ref.delete()))
      await held.delete()
      await getAuth().deleteUser(user.uid)
    } else {
      response.status(400).json({ error: 'bad ask' })
      return
    }
    response.json({ done: true })
  } catch (error) {
    console.error(error)
    response.status(503).json({ error: 'failed' })
  }
})
