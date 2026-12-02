import { randomBytes, timingSafeEqual } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer, request, type IncomingMessage, type Server } from 'node:http'
import { BlockList, connect, isIP } from 'node:net'
import { homedir, networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { requestingSession } from './start'

/** Addresses a proxy open to the internet never reaches: this computer, its network and the provider's. */
const PRIVATE = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]] as const) PRIVATE.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) PRIVATE.addSubnet(net, bits, 'ipv6')

export function privateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1]
  const ip = mapped ?? address
  const family = isIP(ip)
  return family === 0 || PRIVATE.check(ip, family === 4 ? 'ipv4' : 'ipv6')
}

export interface ProxyServerOptions {
  readonly user: string
  readonly password: string
  readonly port: number
  readonly host?: string
  /** Where a name may be reached; tests let loopback through. */
  readonly refused?: (address: string) => boolean
  readonly said?: (line: string) => void
}

const signIn = (user: string, password: string): Buffer => Buffer.from(`Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`)

/** The checked address for a host, so a name cannot resolve one way when checked and another when dialled. */
async function reachable(host: string, refused: (address: string) => boolean): Promise<string | undefined> {
  const name = host.replace(/^\[(.*)\]$/, '$1')
  const found = isIP(name) !== 0 ? [{ address: name }] : await lookup(name, { all: true }).catch(() => [])
  return found.length === 0 || found.some((one) => refused(one.address)) ? undefined : found[0]?.address
}

/** An HTTP proxy that signs in with Basic auth and reaches only the public internet. */
export function startProxyServer(options: ProxyServerOptions): Promise<Server> {
  const expected = signIn(options.user, options.password)
  const refused = options.refused ?? privateAddress
  const said = options.said ?? ((line: string) => process.stdout.write(`${line}\n`))
  let greeted = false
  const allowed = (req: IncomingMessage): boolean => {
    const given = Buffer.from(req.headers['proxy-authorization'] ?? '')
    const ok = given.length === expected.length && timingSafeEqual(given, expected)
    if (ok && !greeted) { greeted = true; said(`Signed in from ${req.socket.remoteAddress ?? 'an unknown address'}.`) }
    if (!ok && given.length > 0) said(`Refused a wrong username or password from ${req.socket.remoteAddress ?? 'an unknown address'}.`)
    return ok
  }
  const server = createServer((req, res) => {
    if (!allowed(req)) { res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="GeckIt proxy"', Connection: 'close' }).end(); return }
    let target: URL
    try { target = new URL(req.url ?? '') } catch { res.writeHead(400).end(); return }
    if (target.protocol !== 'http:') { res.writeHead(400).end(); return }
    void reachable(target.hostname, refused).then((address) => {
      if (address === undefined) { res.writeHead(403).end('This proxy reaches only public addresses.'); return }
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !name.startsWith('proxy-')))
      headers['host'] = target.host
      const upstream = request({ host: address, port: target.port === '' ? 80 : Number(target.port), path: `${target.pathname}${target.search}`, method: req.method, headers }, (answer) => { res.writeHead(answer.statusCode ?? 502, answer.headers); answer.pipe(res) })
      upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end() })
      req.pipe(upstream)
    })
  })
  server.on('connect', (req: IncomingMessage, socket, head: Buffer) => {
    socket.on('error', () => socket.destroy())
    if (!allowed(req)) { socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="GeckIt proxy"\r\nConnection: close\r\n\r\n'); return }
    const at = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(req.url ?? '')
    const port = Number(at?.[2])
    if (at === null || port < 1 || port > 65535) { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return }
    void reachable(at[1] ?? '', refused).then((address) => {
      if (address === undefined) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return }
      const upstream = connect(port, address, () => { socket.write('HTTP/1.1 200 Connection Established\r\n\r\n'); upstream.write(head); upstream.pipe(socket); socket.pipe(upstream) })
      upstream.on('error', () => { if (upstream.connecting) socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); else socket.destroy() })
      socket.on('close', () => upstream.destroy())
    })
  })
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(options.port, options.host ?? '0.0.0.0', () => resolve(server)) })
}

interface Saved { readonly user: string; readonly password: string; readonly port: number }
const savedIn = (): string => join(homedir(), '.geckit', 'proxy-server.json')

/** The same sign-in each start, so the remote GeckIt keeps working; --new-password replaces it. */
function credentials(port: number | undefined, fresh: boolean): Saved {
  let saved: Saved | undefined
  try { saved = JSON.parse(readFileSync(savedIn(), 'utf8')) as Saved } catch { saved = undefined }
  const next = { user: saved?.user ?? 'geckit', password: fresh || saved?.password === undefined ? randomBytes(18).toString('base64url') : saved.password, port: port ?? saved?.port ?? 8899 }
  if (JSON.stringify(next) !== JSON.stringify(saved)) {
    mkdirSync(join(homedir(), '.geckit'), { recursive: true })
    writeFileSync(`${savedIn()}.part`, JSON.stringify(next), { mode: 0o600 })
    renameSync(`${savedIn()}.part`, savedIn())
  }
  return next
}

const lanAddress = (): string => Object.values(networkInterfaces()).flat().find((one) => one?.family === 'IPv4' && !one.internal)?.address ?? 'this computer'

async function publicAddress(): Promise<string> {
  try {
    const answer = await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(5000) })
    const ip = (await answer.text()).trim()
    return isIP(ip) === 4 ? ip : '<this network\'s public IP>'
  } catch { return '<this network\'s public IP>' }
}

/** geckit proxy serve: the person's computer as a signed-in proxy for a GeckIt on another computer. Runs until stopped. */
export async function proxyServe(rest: readonly string[]): Promise<{ readonly ok: boolean; readonly said: string }> {
  if (requestingSession() !== undefined || process.env['GECKIT_MANAGER_SESSION'] || process.env['CLAUDECODE']) return { ok: false, said: 'Only the person runs a proxy on their computer: run this in your own terminal.' }
  if (rest[0] !== 'serve') return { ok: false, said: 'Use geckit proxy serve [--port <port>] [--new-password].' }
  const at = rest.indexOf('--port')
  const port = at === -1 ? undefined : Number(rest[at + 1])
  if (port !== undefined && !(Number.isInteger(port) && port >= 1024 && port <= 65535)) return { ok: false, said: 'Choose a port from 1024 to 65535.' }
  const sign = credentials(port, rest.includes('--new-password'))
  try { await startProxyServer({ user: sign.user, password: sign.password, port: sign.port }) } catch (error) {
    return { ok: false, said: `The proxy could not listen on port ${sign.port}: ${error instanceof Error ? error.message : String(error)}. Choose another with --port.` }
  }
  const address = `http://${await publicAddress()}:${sign.port}`
  process.stdout.write([
    `GeckIt proxy is running on port ${sign.port}. Keep this window open; Control-C stops it.`,
    '',
    'On the remote GeckIt, Settings > Browsers > the profile > Location, language and proxy > Proxy:',
    `  Proxy address  ${address}`,
    `  Username       ${sign.user}`,
    `  Password       ${sign.password}`,
    `Or in a terminal there: geckit browser profiles proxy <profile> ${address} --user ${sign.user}`,
    '',
    `On this network's router, forward TCP port ${sign.port} to ${lanAddress()}. Allow incoming connections if the firewall asks.`,
    'Sites see this network\'s IP. The password crosses the internet unencrypted: use it for nothing else. It stays the same at the next start; --new-password replaces it.',
    '',
  ].join('\n'))
  return new Promise(() => undefined)
}
