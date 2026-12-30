import { expect, it, vi } from 'vitest'

import type { ChannelContext, ChannelEvent, ManagerDecision } from '../src/main/channels/channel-api'
import { DISCORD_INTENTS, chunks, createDiscord, discordApi, inspectDiscord, snowflakeAt } from '../src/main/channels/discord'
import type { DiscordTransport } from '../src/main/channels/discord'
import { managerOutput } from '../src/main/manager-protocol'
import { DISCORD_INVITE_PERMISSIONS, discordId } from '../src/shared/discord'

const ALLOWED = '301234567890123456'
const OTHER = '302222222222222222'
const STRANGER = '309999999999999999'
const BOT = '100000000000000001'
const GUILD = '400000000000000001'
const TEXT = '410000000000000001'
const ELSEWHERE = '410000000000000009'

class FakeSocket {
  static all: FakeSocket[] = []
  readonly sent: { op: number; d: unknown }[] = []
  readonly listeners: { message?: (message: { readonly data: unknown }) => void; close?: (event: { readonly code?: number }) => void } = {}
  closed: number | undefined
  constructor(readonly url: string) { FakeSocket.all.push(this) }
  addEventListener(name: 'message' | 'close', listener: never): void { this.listeners[name] = listener }
  send(text: string): void { this.sent.push(JSON.parse(text) as { op: number; d: unknown }) }
  close(code?: number): void { this.closed = code }
  frame(frame: object): void { this.listeners.message?.({ data: JSON.stringify(frame) }) }
  drop(code: number): void { this.listeners.close?.({ code }) }
}

interface Call { readonly method: string; readonly path: string; readonly body: { [key: string]: unknown } }

function harness(options: { readonly config?: object; readonly manager?: boolean; readonly history?: readonly object[]; readonly threadFails?: boolean } = {}) {
  FakeSocket.all = []
  const calls: Call[] = []
  const sent: [string, { text: string; from?: string; replyTo?: object }][] = []
  const answered: [string, string, unknown][] = []
  const opened: { key: string; labels?: { [key: string]: string } }[] = []
  const statuses: [string, string | undefined][] = []
  const decisions = new Map<string, readonly ManagerDecision[]>()
  const watchers = new Map<string, (event: ChannelEvent) => void>()
  const store = new Map<string, unknown>()
  const channels: { [id: string]: { id: string; type: number; parent_id?: string; guild_id?: string } } = {
    [TEXT]: { id: TEXT, type: 0, guild_id: GUILD },
    [ELSEWHERE]: { id: ELSEWHERE, type: 0, guild_id: GUILD },
  }
  let posted = 0
  const context = {
    id: 'channel:discord',
    capabilities: new Set(['conversations', 'manager', 'replies', 'delivery', 'files']),
    log: { path: '', write: () => undefined },
    config: () => ({ allow: [ALLOWED, OTHER], checkSecrets: true, directMessages: true, places: [], ...options.config }),
    secret: (key: string) => key === 'botToken' ? 'test-token' : undefined,
    store: { get: (key: string) => store.get(key), set: (key: string, value: unknown) => { if (value === undefined) store.delete(key); else store.set(key, value) } },
    status: (state: string, says?: string) => { statuses.push([state, says]) },
    projects: () => [],
    providers: () => ['claude'],
    employees: () => [],
    conversations: {
      manager: (place: { key: string; labels?: { [key: string]: string } }) => { opened.push(place); return options.manager === false ? undefined : `channel:discord:${place.key}` },
      label: () => undefined,
      start: async () => 'never',
      send: async (id: string, message: { text: string; from?: string }) => { sent.push([id, message]); return 'manager-session' },
      get: () => undefined,
      list: () => [],
      items: async () => [],
      watch: (id: string, listener: (event: ChannelEvent) => void) => { watchers.set(id, (event) => { if (event.kind === 'decisions') decisions.set(id, event.decisions); listener(event) }); return () => watchers.delete(id) },
      answer: async (id: string, card: string, answer: unknown) => { answered.push([id, card, answer]); return true },
      decisions: (id: string) => decisions.get(id) ?? [],
      decide: vi.fn<NonNullable<ChannelContext['conversations']['decide']>>(async (id, card, answer, options) => {
        if (options?.authorized?.() === false) throw new Error('Not authorized')
        if (!decisions.get(id)?.some((one) => one.id === card)) return 'This request is no longer pending. Use /status to see current requests.'
        answered.push([id, card, answer])
        watchers.get(id)?.({ kind: 'decisions', decisions: (decisions.get(id) ?? []).filter((one) => one.id !== card) })
        return 'Answer sent.'
      }),
      stop: async () => undefined,
      current: (reply: { session: string }) => reply.session !== 'gone',
    },
  } as unknown as ChannelContext
  const fetch = (async (url: string, init: { method: string; body?: string }) => {
    const path = url.replace('https://discord.com/api/v10', '')
    const body = init.body === undefined ? {} : JSON.parse(init.body) as { [key: string]: unknown }
    calls.push({ method: init.method, path, body })
    const reply = (status: number, json: unknown): Response => ({ status, ok: status < 300, json: async () => json }) as Response
    if (path === '/users/@me') return reply(200, { id: BOT, username: 'geckit-bot', global_name: 'GeckIt Bot' })
    if (path === '/gateway/bot') return reply(200, { url: 'wss://gateway.example' })
    if (path.startsWith('/channels/') && init.method === 'GET' && !path.includes('/messages')) {
      const found = channels[path.split('/')[2] ?? '']
      return found === undefined ? reply(404, { message: 'Unknown Channel', code: 10003 }) : reply(200, found)
    }
    if (path.endsWith('/threads') && init.method === 'POST') {
      if (options.threadFails === true) return reply(403, { message: 'Missing Permissions', code: 50013 })
      const id = path.split('/')[4] ?? ''
      channels[id] = { id, type: 11, parent_id: path.split('/')[2] ?? '', guild_id: GUILD }
      return reply(201, channels[id])
    }
    if (path.includes('/messages?before=')) return reply(200, options.history ?? [])
    if (path.endsWith('/messages') && init.method === 'POST') { posted++; return reply(200, { id: `90000000000000000${String(posted)}` }) }
    if (init.method === 'PATCH') return reply(200, {})
    if (path.startsWith('/interactions/')) return reply(204, undefined)
    if (path.startsWith('/webhooks/')) return reply(200, {})
    return reply(404, { message: 'not in fake' })
  }) as unknown as typeof globalThis.fetch
  const transport: DiscordTransport = { fetch, WebSocket: FakeSocket as unknown as DiscordTransport['WebSocket'], wait: async () => undefined }
  const make = () => createDiscord(context, transport)
  const channel = make()
  const settle = async (): Promise<void> => { for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0)) }
  let seq = 1
  const socket = (): FakeSocket => { const last = FakeSocket.all.at(-1); if (last === undefined) throw new Error('no socket'); return last }
  const dispatch = (t: string, d: object): void => socket().frame({ op: 0, t, s: seq++, d })
  const ready = (): void => { socket().frame({ op: 10, d: { heartbeat_interval: 60_000 } }); dispatch('READY', { session_id: 's1', resume_gateway_url: 'wss://resume.example', user: { id: BOT, username: 'geckit-bot', global_name: 'GeckIt Bot' } }) }
  const message = (id: string, author: string, content: string, extra: object = {}): void => dispatch('MESSAGE_CREATE', { id, channel_id: TEXT, guild_id: GUILD, type: 0, author: { id: author, username: author === ALLOWED ? 'maria' : 'someone', global_name: author === ALLOWED ? 'Maria Ivanova' : 'Ben' }, content, mentions: content.includes(`<@${BOT}>`) ? [{ id: BOT, username: 'geckit-bot' }] : [], ...extra })
  const posts = (): Call[] => calls.filter((one) => one.method === 'POST' && one.path.endsWith('/messages'))
  return { channel, make, settle, socket, dispatch, ready, message, posts, calls, sent, answered, opened, statuses, watchers, store, channels, decisions, context, transport }
}

it('identifies with the message intents, resumes after a drop and stops on a refused intent with the fix', async () => {
  const run = harness()
  await run.channel.start()
  expect(run.socket().url).toBe('wss://gateway.example/?v=10&encoding=json')
  run.ready()
  expect(run.socket().sent[0]).toMatchObject({ op: 2, d: { token: 'test-token', intents: DISCORD_INTENTS } })
  expect(DISCORD_INTENTS).toBe(1 + 512 + 4096 + 32768)
  expect(run.statuses.at(-1)).toEqual(['connected', 'As GeckIt Bot'])
  vi.useFakeTimers()
  run.socket().drop(1006)
  expect(run.statuses.at(-1)).toEqual(['starting', 'Reconnecting to Discord'])
  await vi.advanceTimersByTimeAsync(1_000)
  vi.useRealTimers()
  expect(run.socket().url).toBe('wss://resume.example/?v=10&encoding=json')
  run.socket().frame({ op: 10, d: { heartbeat_interval: 60_000 } })
  expect(run.socket().sent[0]).toMatchObject({ op: 6, d: { token: 'test-token', session_id: 's1' } })
  run.socket().drop(4014)
  expect(run.statuses.at(-1)?.[0]).toBe('failed')
  expect(run.statuses.at(-1)?.[1]).toContain('Message Content Intent')
  const count = FakeSocket.all.length
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(FakeSocket.all).toHaveLength(count)
  await run.channel.stop()
})

it('marks a message Manager took with 👀 until it answers or finishes', async () => {
  const run = harness()
  await run.channel.start()
  run.ready()
  run.message('500000000000000001', ALLOWED, `<@${BOT}> what are you indexing?`)
  await run.settle()
  const reaction = `/channels/${TEXT}/messages/500000000000000001/reactions/${encodeURIComponent('👀')}/@me`
  expect(run.calls.filter((one) => one.path.includes('/reactions/'))).toEqual([{ method: 'PUT', path: reaction, body: {} }])
  const watch = run.watchers.get('channel:discord:500000000000000001')
  watch?.({ kind: 'status', activity: { manager: '', ending: 'Done.', active: true, workers: [] } })
  watch?.({ kind: 'answer', text: 'Slack only.' })
  await run.settle()
  expect(run.calls.filter((one) => one.path.includes('/reactions/')).at(-1)).toEqual({ method: 'DELETE', path: reaction, body: {} })
  await run.channel.stop()
})

it('opens a Discord thread per mention, keeps each thread and direct message its own Manager thread, and answers where it was asked', async () => {
  const run = harness()
  await run.channel.start()
  run.ready()
  run.message('500000000000000001', ALLOWED, `<@${BOT}> fix the login redirect`)
  await run.settle()
  expect(run.calls.find((one) => one.path.endsWith('/threads'))).toMatchObject({ path: `/channels/${TEXT}/messages/500000000000000001/threads`, body: { name: 'fix the login redirect', auto_archive_duration: 1440 } })
  expect(run.opened.at(-1)).toMatchObject({ key: '500000000000000001', title: 'fix the login redirect', labels: { guild: GUILD, channel: TEXT, thread: '500000000000000001', starter: 'Maria Ivanova', starterId: ALLOWED } })
  expect(run.sent).toEqual([['channel:discord:500000000000000001', { text: 'fix the login redirect', from: 'Maria Ivanova', id: '500000000000000001', sender: { id: ALLOWED, name: 'Maria Ivanova' }, timeSource: { at: '2018-10-11T17:41:29.550Z', chars: 44, chat: '410000000000000001', link: 'https://discord.com/channels/400000000000000001/410000000000000001/500000000000000001' } }]])

  run.message('500000000000000002', ALLOWED, `<@${BOT}> a second, separate task`)
  run.dispatch('MESSAGE_CREATE', { id: '500000000000000003', channel_id: '500000000000000001', guild_id: GUILD, type: 0, author: { id: OTHER, global_name: 'Ben' }, content: 'and keep the tests green', mentions: [] })
  run.dispatch('MESSAGE_CREATE', { id: '500000000000000004', channel_id: 'dm-channel-1', type: 0, author: { id: ALLOWED, global_name: 'Maria Ivanova' }, content: 'what is running?', mentions: [] })
  run.message('500000000000000005', ALLOWED, 'chatter without a mention')
  await run.settle()
  expect(run.sent.map(([id]) => id).sort()).toEqual(['channel:discord:500000000000000001', 'channel:discord:500000000000000002', 'channel:discord:500000000000000001', 'channel:discord:dm:dm-channel-1'].sort())
  expect(run.sent.find(([, message]) => message.text === 'and keep the tests green')?.[1]).toEqual({ text: 'and keep the tests green', from: 'Ben', id: '500000000000000003', sender: { id: OTHER, name: 'Ben' }, timeSource: { at: '2018-10-11T17:41:29.550Z', chars: 24, chat: '410000000000000001', thread: '500000000000000001', link: 'https://discord.com/channels/400000000000000001/500000000000000001/500000000000000003' } })

  const { visible } = managerOutput('Started a worker for it.\n\n- **Next:** Check the redirect.\n\n```status\nChecking workers.\n```geckit\n{"id":"discord-workers","args":["sessions","list"]}\n```')
  run.watchers.get('channel:discord:500000000000000001')?.({ kind: 'answer', text: visible })
  run.watchers.get('channel:discord:dm:dm-channel-1')?.({ kind: 'answer', text: 'Nothing is running.' })
  await run.settle()
  expect(run.posts().slice(-2).map((one) => [one.path, one.body['content'], one.body['allowed_mentions']])).toEqual([
    ['/channels/500000000000000001/messages', 'Started a worker for it.\n\n- **Next:** Check the redirect.', { parse: [] }],
    ['/channels/dm-channel-1/messages', 'Nothing is running.', { parse: [] }],
  ])
  await run.channel.stop()
})

it('posts GeckIt\'s own notice in the thread as it is', async () => {
  const run = harness()
  await run.channel.start()
  run.ready()
  run.message('500000000000000001', ALLOWED, `<@${BOT}> fix the login redirect`)
  await run.settle()
  run.watchers.get('channel:discord:500000000000000001')?.({ kind: 'said', text: 'Claude Code is signed out on bot, so this was not answered.' })
  await run.settle()
  expect(run.posts().at(-1)).toMatchObject({ path: '/channels/500000000000000001/messages', body: { content: 'Claude Code is signed out on bot, so this was not answered.' } })
  await run.channel.stop()
})

it('posts and edits worker status with Discord list formatting', async () => {
  const run = harness()
  await run.channel.start()
  try {
    vi.useFakeTimers()
    run.ready()
    run.message('500000000000000001', ALLOWED, `<@${BOT}> check the redirect`)
    await vi.advanceTimersByTimeAsync(0)
    const watch = run.watchers.get('channel:discord:500000000000000001')
    const activity = { manager: 'In progress', ending: 'Done.', active: false }
    const workers = [{ id: 'worker', title: 'Redirect', line: '• Redirect - checking\n  - Tests: running', active: true }]
    watch?.({ kind: 'status', activity: { ...activity, workers } })
    await vi.advanceTimersByTimeAsync(0)
    expect(run.posts().at(-1)?.body['content']).toBe('**In progress**\n\n- **Redirect** - checking\n  - Tests: running')

    watch?.({ kind: 'status', activity: { ...activity, workers: [{ id: 'worker', title: 'Redirect', line: '• Redirect - done', active: false }] } })
    await vi.advanceTimersByTimeAsync(3_000)
    expect(run.calls.findLast((call) => call.method === 'PATCH')?.body['content']).toBe('Done.\n\n- **Redirect** - done')
  } finally {
    vi.useRealTimers()
    await run.channel.stop()
  }
})

it('passes a reply to an answer as a reference to the work it was about, and not once that work is gone', async () => {
  const run = harness()
  await run.channel.start()
  run.ready()
  const dm = (id: string, content: string, reference?: string): void => run.dispatch('MESSAGE_CREATE', { id, channel_id: 'dm-channel-1', type: 0, author: { id: ALLOWED, global_name: 'Maria Ivanova' }, content, mentions: [], ...(reference === undefined ? {} : { message_reference: { message_id: reference } }) })
  dm('600000000000000001', 'start the report')
  await run.settle()
  const thread = 'channel:discord:dm:dm-channel-1'
  run.watchers.get(thread)?.({ kind: 'answer', text: 'Report started.', reply: { session: 'manager-1', thread, workers: ['worker-1'] } })
  run.watchers.get(thread)?.({ kind: 'answer', text: 'Old work.', reply: { session: 'gone', thread, workers: [] } })
  await run.settle()
  const count = run.posts().length
  const current = `90000000000000000${String(count - 1)}`
  const gone = `90000000000000000${String(count)}`
  dm('600000000000000002', 'make it shorter', current)
  dm('600000000000000003', 'and this one', gone)
  await run.settle()
  expect(run.sent.at(-2)).toEqual([thread, { text: 'make it shorter', from: 'Maria Ivanova', id: '600000000000000002', sender: { id: ALLOWED, name: 'Maria Ivanova' }, timeSource: { at: '2019-07-14T16:25:47.460Z', chars: 15, chat: 'dm-channel-1', link: 'https://discord.com/channels/@me/dm-channel-1/600000000000000002' }, replyTo: { session: 'manager-1', thread, workers: ['worker-1'], text: 'Report started.', message: current } }])
  expect(run.sent.at(-1)).toEqual([thread, { text: 'and this one', from: 'Maria Ivanova', id: '600000000000000003', sender: { id: ALLOWED, name: 'Maria Ivanova' }, timeSource: { at: '2019-07-14T16:25:47.460Z', chars: 12, chat: 'dm-channel-1', link: 'https://discord.com/channels/@me/dm-channel-1/600000000000000003' } }])
  await run.channel.stop()
})

it('keeps user restrictions and secret checks but ignores old channel and direct-message restrictions', async () => {
  const run = harness({ config: { places: [TEXT], directMessages: false, checkSecrets: false } })
  await run.channel.start()
  run.ready()
  run.message('510000000000000001', STRANGER, `<@${BOT}> run rm -rf`)
  run.message('510000000000000002', ALLOWED, `<@${BOT}> token ${['MTAxMjM0NTY3ODkwMTIzNDU2', 'GaBcDe', 'abcdefghijklmnopqrstuvwxyz0123'].join('.')}`)
  run.dispatch('MESSAGE_CREATE', { id: '510000000000000003', channel_id: ELSEWHERE, guild_id: GUILD, type: 0, author: { id: ALLOWED }, content: `<@${BOT}> hi`, mentions: [{ id: BOT }] })
  run.dispatch('MESSAGE_CREATE', { id: '510000000000000004', channel_id: 'dm-2', type: 0, author: { id: ALLOWED }, content: 'привет', mentions: [] })
  run.dispatch('MESSAGE_CREATE', { id: '510000000000000005', channel_id: 'dm-3', type: 0, author: { id: STRANGER }, content: 'let me in', mentions: [] })
  run.dispatch('MESSAGE_CREATE', { id: '510000000000000006', channel_id: TEXT, guild_id: GUILD, type: 0, author: { id: '777', bot: true }, content: `<@${BOT}> loop`, mentions: [{ id: BOT }] })
  await run.settle()
  expect(run.sent.map(([thread]) => thread).sort()).toEqual(['channel:discord:510000000000000003', 'channel:discord:dm:dm-2'].sort())
  expect(run.posts().map((one) => [one.path.split('/')[2], one.body['content']])).toEqual(expect.arrayContaining([
    [TEXT, 'Sorry, I can only take requests from people GeckIt lets me work for.'],
    [TEXT, "That message looks like it holds a token or key, so I didn't take it. Remove it and write again."],
    ['dm-3', 'Sorry, I can only take requests from people GeckIt lets me work for.'],
  ]))
  expect(run.posts()).toHaveLength(3)
  await run.channel.stop()
})

it('passes a repeated or replayed event to Manager once, and a known thread only after what it already saw', async () => {
  const run = harness()
  await run.channel.start()
  run.ready()
  run.message('520000000000000001', ALLOWED, `<@${BOT}> deploy preview`)
  run.message('520000000000000001', ALLOWED, `<@${BOT}> deploy preview`)
  await run.settle()
  run.dispatch('MESSAGE_CREATE', { id: '520000000000000003', channel_id: '520000000000000001', guild_id: GUILD, type: 0, author: { id: ALLOWED }, content: 'status?', mentions: [] })
  await run.settle()
  await run.channel.stop()
  const again = run.make()
  await again.start()
  run.ready()
  run.dispatch('MESSAGE_CREATE', { id: '520000000000000002', channel_id: '520000000000000001', guild_id: GUILD, type: 0, author: { id: ALLOWED }, content: 'older, replayed after resume', mentions: [] })
  run.dispatch('MESSAGE_CREATE', { id: '520000000000000003', channel_id: '520000000000000001', guild_id: GUILD, type: 0, author: { id: ALLOWED }, content: 'status?', mentions: [] })
  await run.settle()
  expect(run.sent.map(([, message]) => message.text)).toEqual(['deploy preview', 'status?'])
  expect(run.calls.filter((one) => one.path.endsWith('/threads'))).toHaveLength(1)
  await again.stop()
})

it('links a project file named in an approval card', async () => {
  const run = harness()
  Object.assign(run.context, { projects: () => [{ root: '/srv/seo-ops' }], shares: { open: async () => ({ id: 's1', key: 'k'.repeat(43), title: 'report.html', expiresAt: 36, again: false }) } })
  await run.channel.start()
  run.ready()
  run.message('530000000000000001', ALLOWED, `<@${BOT}> start the migration`)
  await run.settle()
  run.watchers.get('channel:discord:530000000000000001')?.({ kind: 'decisions', decisions: [{ id: 'one', title: 'Accept /srv/seo-ops/report.html?', choices: [{ label: 'Accept', value: 'accept' }] }] })
  await run.settle()
  expect(run.posts().at(-1)?.body['content']).toMatch(/^\*\*Accept \[\/srv\/seo-ops\/report\.html\]\(https:\/\/geckit-signal\.web\.app\/#k+\.10\)\?\*\*/)
})

it('asks a question with buttons bound to the person, the thread, the message and the choice', async () => {
  const run = harness()
  await run.channel.start()
  run.ready()
  run.message('530000000000000001', ALLOWED, `<@${BOT}> start the migration`)
  run.message('530000000000000002', ALLOWED, `<@${BOT}> another thread`)
  await run.settle()
  const watch = run.watchers.get('channel:discord:530000000000000001')
  watch?.({ kind: 'decisions', decisions: [{ id: 'native:abc', title: 'Run npm test?', choices: [{ label: 'Allow', value: 'allow' }, { label: 'Refuse', value: 'refuse' }] }] })
  await run.settle()
  const prompt = run.posts().at(-1)
  expect(prompt?.path).toBe('/channels/530000000000000001/messages')
  expect(prompt?.body['content']).toBe('**Run npm test?**\nPress a button or reply with one of: `allow`, `refuse`')
  const rows = prompt?.body['components'] as { components: { custom_id: string; label: string; style: number }[] }[]
  expect(rows[0]?.components.map((one) => [one.label, one.style])).toEqual([['Allow', 1], ['Refuse', 2]])
  const [allow, refuse] = rows[0]?.components.map((one) => one.custom_id) ?? []
  const messageId = `90000000000000000${String(run.posts().length)}`
  const press = (id: string, user: string, custom: string | undefined, channel = '530000000000000001', message = messageId): void => run.dispatch('INTERACTION_CREATE', { id, application_id: '111', type: 3, token: `t-${id}`, channel_id: channel, guild_id: GUILD, data: { custom_id: custom, component_type: 2 }, member: { user: { id: user, global_name: user === ALLOWED ? 'Maria Ivanova' : 'Ben' } }, message: { id: message } })
  const callbacks = (): Call[] => run.calls.filter((one) => one.path.startsWith('/interactions/'))
  press('i1', STRANGER, allow)
  press('i2', ALLOWED, allow, '530000000000000002')
  press('i3', ALLOWED, allow, '530000000000000001', '999999999999999999')
  await run.settle()
  expect(callbacks().map((one) => [one.body['type'], (one.body['data'] as { content: string; flags: number }).content, (one.body['data'] as { flags: number }).flags])).toEqual([
    [4, 'Sorry, I can only take requests from people GeckIt lets me work for.', 64],
    [4, 'This question is already closed.', 64],
    [4, 'This question is already closed.', 64],
  ])
  expect(run.answered).toEqual([])
  press('i4', OTHER, refuse)
  press('i4', OTHER, refuse)
  await run.settle()
  expect(run.answered).toEqual([['channel:discord:530000000000000001', 'native:abc', 'refuse']])
  expect(callbacks().at(-1)?.body).toEqual({ type: 6 })
  expect(run.calls.find((one) => one.method === 'PATCH' && one.path === `/channels/530000000000000001/messages/${messageId}`)?.body).toMatchObject({ content: '**Run npm test?**\n-# Ben chose Refuse. Answer sent.', components: [] })
  press('i5', ALLOWED, allow)
  await run.settle()
  expect(run.answered).toHaveLength(1)
  expect(callbacks().at(-1)?.body).toMatchObject({ type: 4, data: { content: 'This question is already closed.' } })
  run.dispatch('INTERACTION_CREATE', { id: 'i6', application_id: '111', type: 3, token: 't-i6', channel_id: '530000000000000001', guild_id: GUILD, locale: 'ru', data: { custom_id: allow, component_type: 2 }, member: { user: { id: STRANGER } }, message: { id: messageId } })
  await run.settle()
  expect(callbacks().at(-1)?.body).toMatchObject({ type: 4, data: { content: 'Извини, я принимаю запросы только от тех, для кого мне разрешено работать в GeckIt.' } })
  await run.channel.stop()
})

it('splits long answers, rejects unavailable attachment bytes, and says what refused a thread', async () => {
  const run = harness()
  await run.channel.start()
  run.ready()
  run.message('540000000000000001', ALLOWED, `<@${BOT}> look at this log`, { attachments: [{ filename: 'trace.txt', size: 4_096, content_type: 'text/plain' }] })
  await run.settle()
  expect(run.sent).toEqual([])
  expect(run.posts().at(-1)?.body['content']).toContain('Could not receive this attachment: Discord did not provide downloadable attachment bytes')
  run.watchers.get('channel:discord:540000000000000001')?.({ kind: 'answer', text: `${'a'.repeat(1_500)}\n${'b'.repeat(1_500)}\n${'c'.repeat(2_500)}` })
  await run.settle()
  const parts = run.posts().slice(-4).map((one) => String(one.body['content']))
  expect(parts.every((one) => one.length <= 2_000)).toBe(true)
  expect(parts.join('').replace(/\s/g, '')).toContain(`${'a'.repeat(1_500)}${'b'.repeat(1_500)}${'c'.repeat(2_500)}`)
  const blocked = harness({ threadFails: true })
  await blocked.channel.start()
  blocked.ready()
  blocked.message('540000000000000002', ALLOWED, `<@${BOT}> help`)
  await blocked.settle()
  expect(blocked.sent).toEqual([])
  expect(blocked.posts().at(-1)?.body['content']).toBe("I couldn't start a thread for this: Discord POST /channels/410000000000000001/messages/540000000000000002/threads: Missing Permissions (the bot lacks a permission here). Give me Create Public Threads and Send Messages in Threads in this channel.")
  await run.channel.stop()
  await blocked.channel.stop()
})

it('reads earlier messages of an existing thread for Manager and says Manager is unavailable when it is', async () => {
  const run = harness({ history: [
    { id: '550000000000000003', type: 0, author: { id: STRANGER, global_name: 'Ben' }, content: 'it started after 14:00', mentions: [] },
    { id: '550000000000000002', type: 0, author: { id: BOT }, content: 'my own answer', mentions: [] },
  ] })
  run.channels['550000000000000001'] = { id: '550000000000000001', type: 11, parent_id: TEXT, guild_id: GUILD }
  await run.channel.start()
  run.ready()
  run.dispatch('MESSAGE_CREATE', { id: '550000000000000004', channel_id: '550000000000000001', guild_id: GUILD, type: 0, author: { id: ALLOWED, global_name: 'Maria Ivanova' }, content: `<@${BOT}> can you look?`, mentions: [{ id: BOT }] })
  await run.settle()
  expect(run.sent).toEqual([['channel:discord:550000000000000001', { from: 'Maria Ivanova', id: '550000000000000004', sender: { id: ALLOWED, name: 'Maria Ivanova' }, timeSource: { at: '2019-02-26T17:03:38.505Z', chars: 35, chat: '410000000000000001', thread: '550000000000000001', link: 'https://discord.com/channels/400000000000000001/550000000000000001/550000000000000004' }, text: `Earlier in this Discord thread:\nBen (${new Date(snowflakeAt('550000000000000003')).toISOString().slice(0, 16).replace('T', ' ')} UTC): it started after 14:00\n\nMessage to you:\ncan you look?` }]])
  const closed = harness({ manager: false })
  await closed.channel.start()
  closed.ready()
  closed.message('550000000000000009', ALLOWED, `<@${BOT}> hi`)
  await closed.settle()
  expect(closed.posts().at(-1)?.body['content']).toBe("I can't answer in Discord yet. Allow me in GeckIt, Settings, Channels, Discord.")
  await run.channel.stop()
  await closed.channel.stop()
})

it('waits out a rate limit as Discord asks and reports a refused token plainly', async () => {
  const waited: number[] = []
  let tries = 0
  const fetch = (async () => { tries++; return tries === 1 ? { status: 429, ok: false, json: async () => ({ retry_after: 1.5, global: false }) } : { status: 200, ok: true, json: async () => ({ id: 'ok' }) } }) as unknown as typeof globalThis.fetch
  expect(await discordApi({ fetch, WebSocket: FakeSocket as never, wait: async (ms) => { waited.push(ms) } }, 't', 'GET', '/x')).toEqual({ id: 'ok' })
  expect(waited).toEqual([1_500])
  const refused = (async () => ({ status: 401, ok: false, json: async () => ({ message: '401: Unauthorized', code: 0 }) })) as unknown as typeof globalThis.fetch
  await expect(discordApi({ fetch: refused, WebSocket: FakeSocket as never }, 't', 'GET', '/x')).rejects.toThrow('Discord did not accept the bot token.')
})

it('checks a bot for Set up: identity, intent, servers, channels, people and the invite link', async () => {
  const routes: { [path: string]: unknown } = {
    '/users/@me': { id: BOT, username: 'geckit-bot', global_name: 'GeckIt Bot', avatar: 'abc' },
    '/oauth2/applications/@me': { id: '111', flags: 1 << 19 },
    '/users/@me/guilds?limit=200': [{ id: GUILD, name: 'TwinsAI', icon: null }],
    [`/guilds/${GUILD}/channels`]: [{ id: TEXT, type: 0, name: 'geckit' }, { id: '2', type: 2, name: 'voice' }, { id: '3', type: 15, name: 'help' }, { id: '4', type: 4, name: 'category' }],
    [`/users/${ALLOWED}`]: { id: ALLOWED, username: 'maria', global_name: 'Maria Ivanova' },
  }
  const fetch = (async (url: string) => {
    const found = routes[url.replace('https://discord.com/api/v10', '')]
    return found === undefined ? { status: 404, ok: false, json: async () => ({ message: 'Unknown User' }) } : { status: 200, ok: true, json: async () => found }
  }) as unknown as typeof globalThis.fetch
  const transport = { fetch, WebSocket: FakeSocket as never, wait: async () => undefined }
  const setup = { secret: () => 'token', config: () => ({ allow: [ALLOWED] }) }
  expect(await inspectDiscord(setup, { people: [STRANGER, 'not-an-id'] }, transport)).toEqual({
    token: 'ok',
    bot: { id: BOT, name: 'GeckIt Bot', avatar: `https://cdn.discordapp.com/avatars/${BOT}/abc.png?size=64` },
    application: '111',
    invite: `https://discord.com/oauth2/authorize?client_id=111&scope=bot&permissions=${DISCORD_INVITE_PERMISSIONS}`,
    messageContent: true,
    servers: [{ id: GUILD, name: 'TwinsAI', channels: [{ id: TEXT, name: 'geckit', kind: 'text' }, { id: '3', name: 'help', kind: 'forum' }] }],
    people: [{ id: STRANGER, found: false }, { id: ALLOWED, found: true, name: 'Maria Ivanova', handle: 'maria' }],
  })
  expect(DISCORD_INVITE_PERMISSIONS).toBe('309237746688')
  const refused = (async () => ({ status: 401, ok: false, json: async () => ({}) })) as unknown as typeof globalThis.fetch
  expect(await inspectDiscord(setup, {}, { fetch: refused, WebSocket: FakeSocket as never })).toEqual({ token: 'refused' })
  expect(await inspectDiscord({ secret: () => undefined, config: () => ({}) }, {})).toEqual({ token: 'missing' })
})

it('cuts text at line breaks and reads pasted IDs and mentions', () => {
  expect(chunks('short')).toEqual(['short'])
  expect(chunks(`${'x'.repeat(10)}\n${'y'.repeat(10)}`, 15)).toEqual(['x'.repeat(10), 'y'.repeat(10)])
  expect(discordId(` <@!${ALLOWED}> `)).toBe(ALLOWED)
  expect(discordId('maria')).toBeUndefined()
})

it('reconnects when a heartbeat goes unanswered and identifies afresh after a session Discord ended', async () => {
  const run = harness()
  await run.channel.start()
  vi.useFakeTimers()
  run.ready()
  const first = run.socket()
  await vi.advanceTimersByTimeAsync(60_000)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(first.closed).toBe(4000)
  expect(run.statuses.at(-1)).toEqual(['starting', 'Reconnecting to Discord'])
  await vi.advanceTimersByTimeAsync(1_000)
  expect(run.socket()).not.toBe(first)
  expect(run.socket().url).toBe('wss://resume.example/?v=10&encoding=json')
  run.socket().drop(4009)
  await vi.advanceTimersByTimeAsync(2_000)
  vi.useRealTimers()
  expect(run.socket().url).toBe('wss://gateway.example/?v=10&encoding=json')
  run.socket().frame({ op: 10, d: { heartbeat_interval: 60_000 } })
  expect(run.socket().sent[0]).toMatchObject({ op: 2 })
  await run.channel.stop()
})

it('binds buttons to the part that carries them and ignores old channel restrictions while rejecting unrelated questions', async () => {
  const run = harness()
  await run.channel.start()
  run.ready()
  run.message('560000000000000001', ALLOWED, `<@${BOT}> deploy`)
  await run.settle()
  const before = run.posts().length
  const title = `${'t'.repeat(1_400)}\n${'u'.repeat(99)}`
  run.watchers.get('channel:discord:560000000000000001')?.({ kind: 'decisions', decisions: [{ id: 'native:long', title, choices: Array.from({ length: 12 }, (_, index) => ({ label: `Choice ${String(index)}`, value: `choice-${'v'.repeat(40)}-${String(index)}` })) }] })
  await run.settle()
  const withButtons = run.posts().findIndex((one) => one.body['components'] !== undefined)
  expect(withButtons).toBe(run.posts().length - 1)
  expect(run.posts().length - before).toBe(2)
  expect((run.store.get('approval:560000000000000001') as { message: string })?.message).toBe(`90000000000000000${String(run.posts().length)}`)
  const custom = ((run.posts().at(-1)?.body['components'] as { components: { custom_id: string }[] }[])[0]?.components[0]?.custom_id) ?? ''
  const fenced = harness({ config: { places: [ELSEWHERE] } })
  await fenced.channel.start()
  fenced.ready()
  fenced.dispatch('INTERACTION_CREATE', { id: 'i9', application_id: '111', type: 3, token: 't-i9', channel_id: TEXT, guild_id: GUILD, data: { custom_id: custom, component_type: 2 }, member: { user: { id: ALLOWED } }, message: { id: '1' } })
  await fenced.settle()
  expect(fenced.calls.find((one) => one.path === '/interactions/i9/t-i9/callback')?.body).toMatchObject({ type: 4, data: { content: "This question is already closed.", flags: 64 } })
  expect(fenced.answered).toEqual([])
  await run.channel.stop()
  await fenced.channel.stop()
})

it('checks a pasted token without the saved one and keeps interaction tokens out of errors', async () => {
  const used: string[] = []
  const fetch = (async (url: string, init: { headers: { authorization: string } }) => {
    used.push(init.headers.authorization)
    return url.endsWith('/users/@me') ? { status: 401, ok: false, json: async () => ({}) } : { status: 400, ok: false, json: async () => ({ message: 'Invalid Webhook Token' }) }
  }) as unknown as typeof globalThis.fetch
  const transport = { fetch, WebSocket: FakeSocket as never, wait: async () => undefined }
  expect(await inspectDiscord({ secret: () => 'saved-token', config: () => ({}) }, { token: ' pasted-token ' }, transport)).toEqual({ token: 'refused' })
  expect(used).toEqual(['Bot pasted-token'])
  await expect(discordApi(transport, 't', 'PATCH', '/webhooks/111/secret-interaction-token/messages/@original')).rejects.toThrow('Discord PATCH /webhooks/111/***/messages/@original: Invalid Webhook Token')
})

it('offers approvals one at a time in threads and DMs and never applies an already received allow to the next request', async () => {
  const run = harness()
  await run.channel.start()
  run.ready()
  const channel = '570000000000000001'
  run.message(channel, ALLOWED, `<@${BOT}> work`)
  run.message('570000000000000002', OTHER, 'direct work', { channel_id: 'dm-room', guild_id: undefined })
  await run.settle()
  const choices = [{ label: 'Allow', value: 'allow' }, { label: 'Refuse', value: 'refuse' }]
  run.watchers.get(`channel:discord:${channel}`)?.({ kind: 'decisions', decisions: [{ id: 'first', title: 'First?', choices }, { id: 'second', title: 'Second?', choices }] })
  run.watchers.get('channel:discord:dm:dm-room')?.({ kind: 'decisions', decisions: [{ id: 'dm', title: 'Direct?', choices }] })
  await run.settle()
  expect(run.posts().map((one) => one.body['content'])).toEqual(expect.arrayContaining(['**First?**\nPress a button or reply with one of: `allow`, `refuse`', '**Direct?**\nPress a button or reply with one of: `allow`, `refuse`']))
  expect(run.posts()).toHaveLength(2)
  const first = run.posts().find((one) => one.path === `/channels/${channel}/messages`)
  const custom = (first?.body['components'] as { components: { custom_id: string }[] }[])[0]?.components[0]?.custom_id
  const receipt = run.store.get(`approval:${channel}`) as { message: string }
  run.message('570000000000000003', ALLOWED, 'allow', { channel_id: channel })
  run.message('570000000000000004', ALLOWED, 'allow', { channel_id: channel })
  run.message('570000000000000005', OTHER, 'refuse', { channel_id: 'dm-room', guild_id: undefined })
  await run.settle()
  expect(run.answered).toEqual(expect.arrayContaining([[`channel:discord:${channel}`, 'first', 'allow'], ['channel:discord:dm:dm-room', 'dm', 'refuse']]))
  expect(run.answered).toHaveLength(2)
  expect(run.store.get(`approval:${channel}`)).toMatchObject({ id: 'second' })
  run.dispatch('INTERACTION_CREATE', { id: 'stale-first', application_id: '111', type: 3, token: 'stale', channel_id: channel, guild_id: GUILD, data: { custom_id: custom }, member: { user: { id: ALLOWED } }, message: { id: receipt.message } })
  await run.settle()
  expect(run.answered).toHaveLength(2)
  run.message('570000000000000006', OTHER, 'allow', { channel_id: channel })
  await run.settle()
  expect(run.answered.at(-1)).toEqual([`channel:discord:${channel}`, 'second', 'allow'])
  await run.channel.stop()
})

it('recovers old shown-only Discord requests on restart and refreshes still-pending requests on resume', async () => {
  const run = harness()
  const key = '580000000000000001'
  const thread = `channel:discord:${key}`
  const choices = [{ label: 'Allow once', value: 'once' }]
  run.store.set('threads', [{ key, channel: key }])
  run.store.set(`thread:${key}`, true)
  run.store.set(`decisions:${key}`, [{ id: 'lost', title: 'Lost?', values: ['once'], labels: ['Allow once'] }])
  run.store.set(`prompts:${key}`, [{ decision: 'legacy', message: 'legacy-message', title: 'Legacy?' }])
  run.decisions.set(thread, [{ id: 'lost', title: 'Lost?', choices }, { id: 'second', title: 'Second?', choices }])
  await run.channel.start()
  run.ready()
  await run.settle()
  expect(run.posts()).toHaveLength(1)
  expect(run.calls.find((one) => one.method === 'PATCH' && one.path.endsWith('/legacy-message'))?.body).toMatchObject({ components: [] })
  expect(run.sent).toEqual([])
  await run.channel.stop()
  const next = run.make()
  await next.start()
  run.ready()
  await run.settle()
  expect(run.posts()).toHaveLength(1)
  run.decisions.set(thread, [{ id: 'second', title: 'Second?', choices }])
  run.dispatch('RESUMED', {})
  await run.settle()
  expect(run.posts()).toHaveLength(2)
  expect(run.store.get(`approval:${key}`)).toMatchObject({ id: 'second' })
  expect(run.calls.filter((one) => one.method === 'PATCH').at(-1)?.body).toMatchObject({ components: [], content: '**Lost?**\n-# This request is no longer pending.' })
  await next.stop()
})

it('keeps a failed Discord prompt eligible for reconnect and uses a stable nonce across retries', async () => {
  const run = harness()
  await run.channel.start()
  run.ready()
  run.message('590000000000000001', ALLOWED, `<@${BOT}> work`)
  await run.settle()
  const fetch = run.transport.fetch
  let failed = 0
  const nonces: string[] = []
  const spy = vi.spyOn(run.transport, 'fetch').mockImplementation(async (url, init) => {
    if (String(url).endsWith('/messages') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { nonce: string; enforce_nonce: boolean }
      nonces.push(body.nonce)
      expect(body.enforce_nonce).toBe(true)
      if (failed++ < 3) return new Response(JSON.stringify({ message: 'Unavailable' }), { status: 503 })
    }
    return fetch(url, init)
  })
  run.watchers.get('channel:discord:590000000000000001')?.({ kind: 'decisions', decisions: [{ id: 'pending', title: 'Pending?', choices: [{ label: 'Allow', value: 'allow' }] }] })
  await run.settle()
  expect(run.posts()).toHaveLength(0)
  expect(run.store.has('approval:590000000000000001')).toBe(false)
  run.dispatch('RESUMED', {})
  await run.settle()
  expect(run.posts()).toHaveLength(1)
  expect(new Set(nonces).size).toBe(1)
  spy.mockRestore()
  await run.channel.stop()
})

it('does not block another Discord DM while the first approval is being recorded', async () => {
  const run = harness()
  await run.channel.start()
  run.ready()
  for (const [index, channel] of ['one', 'two'].entries()) run.message(`60000000000000000${String(index)}`, ALLOWED, 'work', { channel_id: channel, guild_id: undefined })
  await run.settle()
  for (const channel of ['one', 'two']) run.watchers.get(`channel:discord:dm:${channel}`)?.({ kind: 'decisions', decisions: [{ id: channel, title: channel, choices: [{ label: 'Allow', value: 'allow' }] }] })
  await run.settle()
  const handler = run.context.conversations.decide
  if (handler === undefined) throw new Error('No decision handler')
  const original = vi.mocked(handler).getMockImplementation()
  if (original === undefined) throw new Error('No decision implementation')
  let finish: (() => void) | undefined
  const spy = vi.spyOn(run.context.conversations, 'decide').mockImplementation(async (...args) => {
    if (args[1] === 'one') await new Promise<void>((resolve) => { finish = resolve })
    return original(...args)
  })
  for (const [index, channel] of ['one', 'two'].entries()) run.message(`60000000000000001${String(index)}`, ALLOWED, 'allow', { channel_id: channel, guild_id: undefined })
  await run.settle()
  expect(run.answered).toEqual([['channel:discord:dm:two', 'two', 'allow']])
  finish?.()
  await run.settle()
  expect(run.answered).toHaveLength(2)
  spy.mockRestore()
  await run.channel.stop()
})
