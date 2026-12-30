import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { webPicture } from '../src/main/web-picture'

const PNG = Buffer.from('89504e470d0a1a0a', 'hex')
const server = createServer((request, answer) => {
  if (request.url === '/a.png') answer.writeHead(200, { 'content-type': 'image/png; charset=binary' }).end(PNG)
  else if (request.url === '/page') answer.writeHead(200, { 'content-type': 'text/html' }).end('<p>no</p>')
  else answer.writeHead(404).end()
})
let base = ''

beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
})
afterAll(() => server.close())

describe('webPicture', () => {
  it('reads a picture a pasted page points at', async () => {
    expect(await webPicture(`${base}/a.png`)).toEqual({ media: 'image/png', data: PNG.toString('base64') })
  })

  it('refuses what is not a picture, is missing, or is not on the web', async () => {
    expect(await webPicture(`${base}/page`)).toBeUndefined()
    expect(await webPicture(`${base}/gone.png`)).toBeUndefined()
    expect(await webPicture('file:///etc/hosts')).toBeUndefined()
    expect(await webPicture(42)).toBeUndefined()
  })
})
