import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { askedEndpoint } from '../src/cli/endpoint'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

import { expect, it } from 'vitest'
import { version as packagedVersion } from '../package.json'

import { connectDesktop } from '../src/main/service-client'
import type { DesktopServiceClient } from '../src/main/service-client'
import { connectRpc } from '../src/core/rpc'
import type { RpcEvent } from '../src/core/rpc'
import type { ServiceMethods, ServiceEvents } from '../src/service/application'

const exec = promisify(execFile)
const clientDirectory = resolve(import.meta.dirname, '..')
const version = packagedVersion === '1.0.0' ? `${(await readFile(resolve(clientDirectory, '..', '.version'), 'utf8')).trim()}.0` : packagedVersion

it('bootstraps persisted projects before listing, shares events across desktop clients, and keeps running when they detach', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'geckit-core-app-'))
  const directory = join(folder, 'data')
  const firstProject = join(folder, 'first')
  const secondProject = join(folder, 'second')
  const firstId = 'plugin:fixture:persisted-first'
  const secondId = 'plugin:fixture:persisted-second'
  const events: RpcEvent<ServiceEvents>[] = []
  let desktop: DesktopServiceClient | undefined
  let other: DesktopServiceClient | undefined
  let control: Awaited<ReturnType<typeof connectRpc<ServiceMethods, ServiceEvents>>> | undefined
  try {
    await exec(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'service.vite.config.ts', '--outDir', join(folder, 'service')], { cwd: clientDirectory, timeout: 30_000 })
    const plugin = join(directory, 'provider-plugins', 'plugin-fixture')
    await cp(join(import.meta.dirname, 'fixtures', 'headless'), plugin, { recursive: true })
    const providerPath = join(plugin, 'index.mjs')
    await writeFile(providerPath, (await readFile(providerPath, 'utf8')).replace('delete: async () => false', "delete: async (_root, id) => { const at = records.findIndex((one) => one.id === id); if (at < 0) return false; records.splice(at, 1); save(); return true }"))
    await mkdir(firstProject)
    await mkdir(secondProject)
    await writeFile(join(plugin, 'geckit-plugin.json'), JSON.stringify({ apiVersion: 1, entry: 'index.mjs', provider: { id: 'plugin:fixture', family: 'plugin:fixture', name: 'Fixture', shortName: 'Fixture', icon: 'terminal', browser: 'none', loginCommand: '', planName: '' } }))
    const dana = { name: 'Dana Example', email: 'dana@example.com' }
    await writeFile(join(directory, 'settings.json'), JSON.stringify({ people: [{ ...dana, seen: 1 }], projects: [firstProject, secondProject], profiles: [{ id: 'first-only', name: 'First', projects: [firstProject] }], profile: 'first-only', chatProviders: ['plugin:fixture'], chatProvider: 'plugin:fixture', vpnIpCheck: false, guideClaude: false, guideCodex: false, providerAutoUpdate: false }))
    await writeFile(join(directory, 'fixture-history.json'), JSON.stringify([
      { id: firstId, root: firstProject, title: 'First persisted conversation', at: 100, stands: '', driven: false, items: [] },
      { id: secondId, root: secondProject, title: 'Second persisted conversation', at: 101, stands: '', driven: false, items: [] },
    ]))
    const options = {
      directory, executable: process.execPath, script: join(folder, 'service', 'service.js'),
      env: { GECKIT_VAULT_KEY: Buffer.alloc(32, 19).toString('base64'), HOME: join(folder, 'home'), CODEX_HOME: join(folder, 'codex'), CLAUDE_CONFIG_DIR: join(folder, 'claude') },
      onEvent: (event: RpcEvent<ServiceEvents>) => { events.push(event) },
    }
    desktop = await connectDesktop(options)
    expect(await desktop.call('service:about')).toMatchObject({ version })
    expect(desktop.snapshot).toMatchObject({ version })
    expect(desktop.snapshot.sessions.map((one) => one.id)).toEqual(expect.arrayContaining([firstId, secondId]))
    expect((await desktop.call('chat:list', undefined)).map((one) => one.id)).toEqual([firstId])
    expect((await desktop.call('phone:list', undefined)).map((one) => one.id)).toEqual(expect.arrayContaining([firstId, secondId]))
    expect(await desktop.call('phone:settings')).toMatchObject({ profile: '', chatProjects: [], chatAll: true })
    const job = await desktop.call('shortcuts:save', { name: 'Summary', root: firstProject, prompt: 'Review', mode: 'auto', cron: '0 9 * * *', on: false })
    await desktop.call('shortcuts:save', { ...job, prompt: 'Review changes' })
    expect(await desktop.call('shortcuts:history', job.id)).toMatchObject([
      { version: 1, shortcut: { id: job.id, prompt: 'Review' } },
      { version: 2, shortcut: { id: job.id, prompt: 'Review changes' } },
    ])
    expect(await desktop.call('shortcuts:history', 'another-job')).toEqual([])
    const initialManager = await desktop.call('manager:configure', { enabled: true, provider: 'plugin:fixture' })
    const oldManager = initialManager.session?.id ?? ''
    expect(oldManager).toBeDefined()
    await desktop.call('manager:sendApp', { id: 'history-route-private', session: oldManager, text: 'Private isolated Manager request' })
    const resetManager = await desktop.call('manager:history', { id: 'main', session: oldManager, action: 'clear' })
    expect(resetManager.session?.id).not.toBe(oldManager)
    expect(await desktop.call('manager:inspect', resetManager.session?.id ?? '')).toMatchObject({ items: [] })
    expect((await readFile(join(directory, 'manager.json'), 'utf8'))).not.toContain('Private isolated Manager request')
    const history = await readFile(join(directory, 'fixture-history.json'), 'utf8')
    expect(history).not.toContain(oldManager)
    expect(history).toContain(firstId)
    expect(history).toContain(secondId)
    await expect(desktop.call('manager:history', { id: 'main', session: oldManager, action: 'delete' })).rejects.toThrow('changed')
    const emptiedManager = await desktop.call('manager:history', { id: 'main', session: resetManager.session?.id ?? '', historyRevision: resetManager.historyRevision, action: 'delete' })
    expect(emptiedManager.session?.id).not.toBe(resetManager.session?.id)
    expect(await desktop.call('manager:inspect', emptiedManager.session?.id ?? '')).toMatchObject({ items: [] })

    const forged: Parameters<ServiceMethods['chat:mark']> = [firstId, 'done']
    Object.assign(forged, { 2: { executor: 'manager', origin: 'telegram', message: 'spoof' } })
    await desktop.call('chat:mark', ...forged)
    const marked = (await desktop.call('chat:list', undefined)).find((one) => one.id === firstId)
    expect(marked?.moves?.at(-1)).toMatchObject({ before: 'progress', status: 'done', attribution: { executor: 'user', origin: 'desktop' } })
    expect(marked?.moves?.at(-1)?.attribution?.message).toBeUndefined()
    const persisted = JSON.parse(await readFile(join(directory, 'sessions.json'), 'utf8')) as { readonly [id: string]: Pick<NonNullable<typeof marked>, 'moves' | 'status'> }
    // The computer itself is kept on the move and named to nobody.
    const { computer } = JSON.parse(await readFile(join(directory, 'people.json'), 'utf8')) as { readonly computer: string }
    expect(persisted[firstId]?.moves).toEqual(marked?.moves?.map((move) => (move.attribution?.executor === 'user' ? { ...move, attribution: { ...move.attribution, by: { client: computer } } } : move)))
    await desktop.call('chat:markPhone', firstId, 'blocked')
    const phoneMarked = (await desktop.call('chat:list', undefined)).find((one) => one.id === firstId)
    expect(phoneMarked?.moves?.at(-1)).toMatchObject({ before: 'done', status: 'blocked', attribution: { executor: 'user', origin: 'phone' } })
    // A remote window says In progress as null, since its link carries no undefined there.
    await desktop.call('chat:mark', firstId, null)
    expect((await desktop.call('chat:list', undefined)).find((one) => one.id === firstId)?.moves?.at(-1)).toMatchObject({ before: 'blocked', status: 'progress' })
    // Only someone who signed in and connected can be given a task, and no client adds one by itself.
    await desktop.call('settings:set', { people: [{ name: 'Made up', email: 'made@up.example', seen: 1 }] })
    await expect(desktop.call('chat:assignPerson', [firstId], 'made@up.example')).rejects.toThrow('has not signed in')
    await desktop.call('chat:assignPerson', [firstId], dana.email)
    await desktop.call('people:remove', dana.email)
    expect((await desktop.call('settings:get')).people).toEqual([])
    expect((await desktop.call('chat:list', undefined)).find((one) => one.id === firstId)?.assignee).toMatchObject(dana)
    other = await connectDesktop(options)
    await other.call('settings:set', { nativeLanguage: 'French' })
    const deadline = Date.now() + 3_000
    while (!events.some((event) => event.name === 'settings:changed' && event.args[0].nativeLanguage === 'French')) {
      if (Date.now() > deadline) throw new Error('Service settings event was not delivered to desktop.')
      await new Promise<void>((done) => setTimeout(done, 20))
    }
    desktop.close()
    other.close()
    const token = (await readFile(join(directory, 'operator-token'), 'utf8')).trim()
    control = await connectRpc<ServiceMethods, ServiceEvents>(directory, token, () => undefined)
    expect((await control.call('service:bootstrap')).settings.nativeLanguage).toBe('French')
  } finally {
    desktop?.close()
    other?.close()
    if (control === undefined) {
      try { control = await connectRpc<ServiceMethods, ServiceEvents>(directory, (await readFile(join(directory, 'operator-token'), 'utf8')).trim(), () => undefined) } catch { /* Startup failures have no listener. */ }
    }
    if (control !== undefined) {
      const token = (await readFile(join(directory, 'operator-token'), 'utf8')).trim()
      await new Promise<void>((done, reject) => {
        const socket = connect(askedEndpoint(directory))
        socket.once('error', reject)
        socket.once('connect', () => socket.write(`${JSON.stringify({ action: 'operator', token, args: ['shutdown'] })}\n`))
        socket.once('data', () => { socket.destroy(); done() })
      })
      await control.closed
      const deadline = Date.now() + 3_000
      while (existsSync(join(directory, 'service-owner.json'))) {
        expect(Date.now(), 'Service must release its data directory before cleanup').toBeLessThan(deadline)
        await new Promise<void>((done) => setTimeout(done, 20))
      }
    }
    await rm(folder, { recursive: true, force: true })
  }
}, 40_000)
