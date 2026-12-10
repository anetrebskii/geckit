import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { connectRpc } from '../core/rpc'
import { defaultDataDirectory } from '../core/platform'
import type { ServiceEvents, ServiceMethods } from '../service/application'
import { saveProxy } from '../shared/proxy-setup'
import { requestingSession } from './start'
import { testName, validTestName } from './testing'

const USAGE = 'Use geckit browser profiles proxy <name>|--default <address>|direct|default [--user <username>], such as geckit browser profiles proxy indeed http://gate.example.com:7000 --user alex.'

/** The password typed without echo in a terminal, or read from standard input when piped. */
function askPassword(): Promise<string> {
  const input = process.stdin
  if (!input.isTTY) return new Promise((resolve) => { let said = ''; input.setEncoding('utf8'); input.on('data', (part: string) => { said += part }); input.on('end', () => resolve(said.replace(/\r?\n$/, ''))) })
  process.stderr.write('Proxy password: ')
  return new Promise((resolve, reject) => {
    let typed = ''
    input.setRawMode(true)
    input.setEncoding('utf8')
    input.resume()
    const done = (): void => { input.setRawMode(false); input.pause(); input.removeAllListeners('data'); process.stderr.write('\n') }
    input.on('data', (part: string) => {
      for (const key of part) {
        if (key === '\r' || key === '\n') { done(); resolve(typed); return }
        if (key === '\u0003') { done(); reject(new Error('Stopped.')); return }
        typed = key === '\u007f' || key === '\b' ? typed.slice(0, -1) : typed + key
      }
    })
  })
}

/** geckit browser profiles proxy: the person's one step to route a profile, or all of them, through a proxy. */
export async function proxyCommand(rest: readonly string[]): Promise<{ readonly ok: boolean; readonly said: string }> {
  if (requestingSession() !== undefined || process.env['GECKIT_MANAGER_SESSION'] || process.env['CLAUDECODE']) return { ok: false, said: 'Only the person sets a proxy: run this in your own terminal, or use Settings > Browsers.' }
  const words = rest.slice(1).filter((one, index, all) => !one.startsWith('--') && all[index - 1] !== '--user')
  const shared = rest.includes('--default')
  const named = shared ? undefined : words[0]
  const address = shared ? words[0] : words[1]
  const name = named === undefined ? null : testName(named) ?? named
  const user = rest.includes('--user') ? rest[rest.indexOf('--user') + 1] ?? '' : ''
  if (address === undefined || (name !== null && !validTestName(name)) || (rest.includes('--user') && user === '')) return { ok: false, said: USAGE }
  const password = user === '' ? '' : await askPassword()
  if (user !== '' && password === '') return { ok: false, said: 'Enter the proxy password.' }
  const directory = defaultDataDirectory()
  let token: string
  try { token = readFileSync(join(directory, 'operator-token'), 'utf8').trim() } catch { return { ok: false, said: 'GeckIt service is not running for this data directory.' } }
  const client = await connectRpc<ServiceMethods, ServiceEvents>(directory, token)
  try {
    await saveProxy({
      list: () => client.call('secrets:list'),
      prepare: (entry) => client.call('secrets:prepare', entry),
      save: (requestId, sealed, lifetime) => client.call('secrets:save', requestId, sealed, lifetime),
      update: (entry) => client.call('secrets:update', entry),
      revoke: (secret) => client.call('secrets:revoke', secret),
      proxy: (profile, proxy) => client.call('browser:proxySettings', profile, proxy),
    }, name, address === 'default' ? null : address, user, password)
  } catch (error) { return { ok: false, said: error instanceof Error ? error.message : String(error) } }
  finally { client.close() }
  const who = name === null ? 'Camoufox profiles without their own proxy' : `geckit:${name}`
  const said = address === 'default' ? `${who} uses the default proxy setting` : address === 'direct' ? `${who} connects directly` : `${who} goes through ${address.toLowerCase()}${user === '' ? '' : ` as ${user}; the password is kept by GeckIt's secrets`}`
  return { ok: true, said: `${said}. Changes apply the next time a profile starts.` }
}
