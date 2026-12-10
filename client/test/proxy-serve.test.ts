import { createServer, type Server } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { privateAddress, startProxyServer } from '../src/cli/proxy-serve'

const open: Server[] = []
afterEach(() => { for (const one of open.splice(0)) one.close() })
const port = (server: Server): number => (server.address() as AddressInfo).port
const auth = (user: string, password: string): string => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`

/** The proxy's first response line to a CONNECT. */
function tunnel(proxy: number, target: string, signIn?: string): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect(proxy, '127.0.0.1', () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${signIn === undefined ? '' : `Proxy-Authorization: ${signIn}\r\n`}\r\n`))
    socket.once('data', (data) => { resolve(data.toString().split('\r\n')[0] ?? ''); socket.destroy() })
  })
}

describe('geckit proxy serve', () => {
  it('refuses this computer and its networks', () => {
    for (const one of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', '::ffff:192.168.0.1', 'not-an-ip']) expect(privateAddress(one), one).toBe(true)
    for (const one of ['8.8.8.8', '104.16.1.1', '2606:4700::1111']) expect(privateAddress(one), one).toBe(false)
  })

  it('asks for the sign-in, refuses a wrong one, and tunnels with the right one', async () => {
    const target = createServer((_req, res) => res.end('ok'))
    open.push(target)
    await new Promise<void>((done) => target.listen(0, '127.0.0.1', done))
    const said: string[] = []
    const proxy = await startProxyServer({ user: 'geckit', password: 'right', port: 0, host: '127.0.0.1', refused: () => false, said: (line) => said.push(line) })
    open.push(proxy)
    const at = `127.0.0.1:${port(target)}`
    expect(await tunnel(port(proxy), at)).toContain('407')
    expect(await tunnel(port(proxy), at, auth('geckit', 'wrong'))).toContain('407')
    expect(await tunnel(port(proxy), at, auth('geckit', 'right'))).toContain('200')
    expect(said.some((line) => line.startsWith('Refused'))).toBe(true)
    expect(said.some((line) => line.startsWith('Signed in'))).toBe(true)
  })

  it('never reaches a private address, even signed in', async () => {
    const proxy = await startProxyServer({ user: 'geckit', password: 'right', port: 0, host: '127.0.0.1', said: () => undefined })
    open.push(proxy)
    expect(await tunnel(port(proxy), '127.0.0.1:22', auth('geckit', 'right'))).toContain('403')
    expect(await tunnel(port(proxy), 'localhost:22', auth('geckit', 'right'))).toContain('403')
  })
})
