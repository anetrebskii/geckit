import { describe, expect, it } from 'vitest'
import type { BrowserProxy } from '../src/shared/api'
import { saveProxy, type ProxySetupApi } from '../src/shared/proxy-setup'
import type { SecretEntry } from '../src/shared/secrets'

function fake(saved: string[] = []): { api: ProxySetupApi; calls: string[]; proxies: (BrowserProxy | null)[] } {
  const calls: string[] = []
  const proxies: (BrowserProxy | null)[] = []
  const api: ProxySetupApi = {
    list: async () => saved.map((name) => ({ name, kind: 'website', places: [], lifetime: 'keep', cleaned: true, createdAt: 0 })) as never,
    prepare: async (entry: SecretEntry) => { calls.push(`prepare ${entry.name} ${entry.user} ${entry.places.join()}`); return { requestId: 'r', brokerKey: '' } },
    save: async () => { calls.push('save') },
    update: async (entry) => { calls.push(`update ${entry.name}`) },
    revoke: async (name) => { calls.push(`revoke ${name}`) },
    proxy: async (_name, proxy) => { proxies.push(proxy) },
  }
  return { api, calls, proxies }
}

describe('saveProxy', () => {
  it('needs a password for a new username', async () => {
    await expect(saveProxy(fake().api, 'indeed', 'http://gate.example.com:7000', 'alex', '')).rejects.toThrow('Enter the proxy password.')
  })
  it('keeps the saved password when only the username changes', async () => {
    const { api, calls, proxies } = fake(['proxy-indeed'])
    await saveProxy(api, 'indeed', 'HTTP://Gate.example.com:7000', 'bob')
    expect(calls).toEqual(['update proxy-indeed'])
    expect(proxies).toEqual([{ server: 'http://gate.example.com:7000', secret: 'proxy-indeed' }])
  })
  it('removes the sign-in when the proxy goes direct or signs in no more', async () => {
    const direct = fake(['proxy-defaults'])
    await saveProxy(direct.api, null, 'direct')
    expect(direct.proxies).toEqual([{ server: 'direct' }])
    expect(direct.calls).toEqual(['revoke proxy-defaults'])
    const open = fake(['proxy-indeed'])
    await saveProxy(open.api, 'indeed', 'socks5://127.0.0.1:18080')
    expect(open.proxies).toEqual([{ server: 'socks5://127.0.0.1:18080' }])
    expect(open.calls).toEqual(['revoke proxy-indeed'])
  })
  it('refuses a bad address and a SOCKS5 password before saving anything', async () => {
    const { api, calls, proxies } = fake()
    await expect(saveProxy(api, 'x', 'gate:7000', 'a', 'b')).rejects.toThrow('http://host:port')
    await expect(saveProxy(api, 'x', 'socks5://h:1', 'a', 'b')).rejects.toThrow('SOCKS5')
    expect([calls, proxies]).toEqual([[], []])
  })
})
