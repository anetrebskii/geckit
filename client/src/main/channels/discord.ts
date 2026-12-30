import { ApprovalQueue } from './approval-queue'
import type { ApprovalPrompt } from './approval-queue'
import { discordSettings } from './discord-settings'
import { channelDownload } from './channel-files'
import type { ChannelFileSender } from './channel-files'
import { createHash } from 'node:crypto'

import type { ChannelInfo } from '../../shared/channels'
import type { DiscordInspect, DiscordPerson, DiscordServer, DiscordSetupView } from '../../shared/discord'
import { DISCORD_INVITE_PERMISSIONS } from '../../shared/discord'
import type { Channel, ChannelContext, ChannelEvent, ChannelModule, ChannelSetupContext, Json, ManagerQuotedReply, ManagerReplyOrigin } from './channel-api'
import { StatusMessage } from '../manager-status'
import { linkLocal, namesLocal } from './share-links'
import { ChannelShortcutError } from './channel-api'
import { heard as speechOf, localeSpeech, say } from '../manager-voice'
import { containsSecret } from '../../shared/channel-safety'

export const DISCORD_INFO: ChannelInfo = {
  id: 'channel:discord',
  name: 'Discord',
  icon: 'discord',
  description: 'Each Discord thread or direct message with the bot is a Manager thread of its own.',
  capabilities: ['conversations', 'manager', 'replies', 'delivery', 'files', 'shares'],
  fields: [
    { key: 'botToken', label: 'Bot token', type: 'secret', required: true, help: 'From the Discord Developer Portal, Bot, Reset Token. Turn on Message Content Intent there too.' },
    { key: 'allow', label: 'People who may write', type: 'list', required: true, help: 'Discord user IDs. Nobody else is answered.' },
  ],
}

const API = 'https://discord.com/api/v10'
/** GUILDS, GUILD_MESSAGES, DIRECT_MESSAGES and the privileged MESSAGE_CONTENT. */
export const DISCORD_INTENTS = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15)
const MESSAGE_CONTENT_FLAGS = (1 << 18) | (1 << 19)
const LIMIT = 2_000
const CONTEXT_LIMIT = 30_000
const BUTTONS = 25
const EPOCH = 1_420_070_400_000n
const THREAD_TYPES = new Set([10, 11, 12])
const FATAL: { readonly [code: number]: string } = {
  4004: 'Discord did not accept the bot token. Reset it in the Developer Portal and replace it in Set up.',
  4010: 'Discord refused the connection (invalid shard).',
  4011: 'This bot is in too many servers for one connection.',
  4012: 'Discord refused this API version.',
  4013: 'Discord refused the requested intents.',
  4014: 'Message Content Intent is off for this bot. Turn it on in the Discord Developer Portal, Bot, then turn Discord on again.',
}

export const snowflakeAt = (id: string): number => Number((BigInt(id) >> 22n) + EPOCH)
export const newer = (a: string, b: string): boolean => BigInt(a) > BigInt(b)
const snowflakeOf = (at: number): string => String((BigInt(Math.max(0, Math.floor(at))) - EPOCH) << 22n)

/** Cuts text into Discord messages of at most 2000 characters, at a line break where one is near. */
export function chunks(text: string, limit = LIMIT): readonly string[] {
  const out: string[] = []
  let rest = text.trim()
  while (rest.length > limit) {
    const cut = rest.lastIndexOf('\n', limit)
    const at = cut > limit / 2 ? cut : (() => { const space = rest.lastIndexOf(' ', limit); return space > limit / 2 ? space : limit })()
    out.push(rest.slice(0, at).trimEnd())
    rest = rest.slice(at).trimStart()
  }
  if (rest !== '') out.push(rest)
  return out
}

const statusContent = (text: string): string => text.replace(/\n(?=• )/, '\n\n').replace(/^• /gm, '- ')

const buttonId = (decision: string, index: number): string => `gk:${createHash('sha256').update(decision).digest('hex').slice(0, 20)}:${String(index)}`

interface DiscordUser {
  readonly id: string
  readonly username?: string
  readonly global_name?: string | null
  readonly bot?: boolean
  readonly avatar?: string | null
}

interface DiscordAttachment {
  readonly id?: string
  readonly url?: string
  readonly filename?: string
  readonly size?: number
  readonly content_type?: string
}

export interface DiscordMessage {
  readonly id: string
  readonly channel_id: string
  readonly guild_id?: string
  readonly type?: number
  readonly author?: DiscordUser
  readonly member?: { readonly nick?: string | null }
  readonly content?: string
  readonly mentions?: readonly DiscordUser[]
  readonly attachments?: readonly DiscordAttachment[]
  readonly webhook_id?: string
  readonly message_reference?: { readonly message_id?: string }
}

export interface DiscordInteraction {
  readonly id: string
  readonly application_id: string
  readonly type: number
  readonly token: string
  readonly channel_id?: string
  readonly guild_id?: string
  readonly data?: { readonly custom_id?: string; readonly component_type?: number }
  readonly member?: { readonly user?: DiscordUser; readonly nick?: string | null }
  readonly user?: DiscordUser
  readonly message?: { readonly id: string }
  /** The person's Discord app language, such as `ru` or `en-US`. */
  readonly locale?: string
}

interface DiscordChannelInfo {
  readonly id: string
  readonly type: number
  readonly name?: string
  readonly guild_id?: string
  readonly parent_id?: string | null
}

export interface DiscordSocket {
  addEventListener(type: 'message', listener: (message: { readonly data: unknown }) => void): void
  addEventListener(type: 'close', listener: (event: { readonly code?: number; readonly reason?: string }) => void): void
  send(data: string): void
  close(code?: number): void
}

export interface DiscordTransport {
  readonly fetch: typeof fetch
  readonly WebSocket: new (url: string) => DiscordSocket
  readonly wait?: (ms: number) => Promise<void>
}

const realTransport = (): DiscordTransport => ({ fetch, WebSocket: WebSocket as unknown as DiscordTransport['WebSocket'] })
const said = (error: unknown): string => error instanceof Error ? error.message : String(error)
const nameOf = (user: DiscordUser | undefined, nick?: string | null): string => nick || user?.global_name || user?.username || user?.id || 'Someone'

export class DiscordError extends Error {
  constructor(readonly status: number, readonly code: number | undefined, text: string) { super(text) }
}

/** One Discord REST call with the bot token: waits out a 429 as Discord asks, retries a 5xx twice, and says plainly what refused. */
export async function discordApi<T>(transport: DiscordTransport, token: string, method: string, path: string, body?: object): Promise<T> {
  const wait = transport.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  for (let attempt = 0; ; attempt++) {
    let response: Response
    try {
      response = await transport.fetch(`${API}${path}`, { method, headers: { authorization: `Bot ${token}`, 'content-type': 'application/json', 'user-agent': 'DiscordBot (https://github.com/anetrebskii/geckit, 1)' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    } catch (error) {
      if (attempt < 2) { await wait(1_000 * (attempt + 1)); continue }
      throw new Error(`Could not reach Discord: ${said(error)}`, { cause: error })
    }
    if (response.status === 204) return undefined as T
    const json = await response.json().catch(() => ({})) as { readonly message?: string; readonly code?: number; readonly retry_after?: number }
    if (response.status === 429 && attempt < 3) { await wait(Math.min(60, json.retry_after ?? 1) * 1_000); continue }
    if (response.status >= 500 && attempt < 2) { await wait(1_000 * (attempt + 1)); continue }
    if (response.ok) return json as T
    if (response.status === 401) throw new DiscordError(401, json.code, 'Discord did not accept the bot token.')
    throw new DiscordError(response.status, json.code, `Discord ${method} ${(path.split('?')[0] ?? path).replace(/(interactions\/\d+|webhooks\/\d+)\/[^/]+/, '$1/***')}: ${json.message ?? String(response.status)}${response.status === 403 ? ' (the bot lacks a permission here)' : ''}`)
  }
}

export const inviteLink = (application: string): string => `https://discord.com/oauth2/authorize?client_id=${application}&scope=bot&permissions=${DISCORD_INVITE_PERMISSIONS}`

/** What Settings shows while Discord is set up: the bot, whether it may read messages, the servers and text channels it is in, and who the allowed IDs are. */
export async function inspectDiscord(setup: Pick<ChannelSetupContext, 'secret' | 'config'>, request: DiscordInspect, transport: DiscordTransport = realTransport()): Promise<DiscordSetupView> {
  const token = request?.token?.trim() || setup.secret('botToken')
  if (token === undefined || token === '') return { token: 'missing' }
  const call = <T>(path: string): Promise<T> => discordApi<T>(transport, token, 'GET', path)
  let bot: DiscordUser
  try { bot = await call<DiscordUser>('/users/@me') } catch (error) {
    if (error instanceof DiscordError && error.status === 401) return { token: 'refused' }
    throw error
  }
  const application = await call<{ readonly id: string; readonly flags?: number }>('/oauth2/applications/@me')
  const guilds = await call<readonly { readonly id: string; readonly name: string; readonly icon?: string | null }[]>('/users/@me/guilds?limit=200')
  const servers: DiscordServer[] = []
  for (const guild of guilds.slice(0, 25)) {
    const channels = await call<readonly DiscordChannelInfo[]>(`/guilds/${guild.id}/channels`).catch(() => undefined)
    servers.push({ id: guild.id, name: guild.name, ...(guild.icon ? { icon: `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=64` } : {}), ...(channels === undefined ? { unreadable: true as const } : {}), channels: (channels ?? []).filter((one) => one.type === 0 || one.type === 5 || one.type === 15).map((one) => ({ id: one.id, name: one.name ?? one.id, kind: one.type === 15 ? 'forum' as const : one.type === 5 ? 'announcement' as const : 'text' as const })) })
  }
  const asked = [...new Set([...(request?.people ?? []), ...((): readonly string[] => { const allow = setup.config()['allow']; return Array.isArray(allow) ? allow : [] })()])].filter((one) => /^\d{15,22}$/.test(one)).slice(0, 50)
  const people: DiscordPerson[] = []
  for (const id of asked) {
    const user = await call<DiscordUser>(`/users/${id}`).catch(() => undefined)
    people.push(user === undefined ? { id, found: false } : { id, found: true, name: nameOf(user), ...(user.username === undefined ? {} : { handle: user.username }), ...(user.bot === true ? { bot: true } : {}), ...(user.avatar ? { avatar: `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64` } : {}) })
  }
  return {
    token: 'ok',
    bot: { id: bot.id, name: nameOf(bot), ...(bot.avatar ? { avatar: `https://cdn.discordapp.com/avatars/${bot.id}/${bot.avatar}.png?size=64` } : {}) },
    application: application.id,
    invite: inviteLink(application.id),
    messageContent: ((application.flags ?? 0) & MESSAGE_CONTENT_FLAGS) !== 0,
    servers,
    people,
  }
}

type Prompt = { readonly decision: string; readonly message: string; readonly title: string }
type Place = { readonly key: string; readonly channel: string }

/** Discord built into GeckIt: each Discord thread and each direct message with the bot is its own Manager thread. */
export function createDiscord(context: ChannelContext, transport: DiscordTransport = realTransport()): Channel {
  let socket: DiscordSocket | undefined
  let stopped = false
  let retry: ReturnType<typeof setTimeout> | undefined
  let beat: ReturnType<typeof setTimeout> | undefined
  let acked = true
  let seq: number | null = null
  let session: { id: string; url: string } | undefined
  let gatewayUrl = ''
  let failures = 0
  let me: string | undefined
  let who = ''
  const incoming = new Map<string, Promise<void>>()
  const approvals = new Map<string, ApprovalQueue>()
  const watching = new Map<string, () => void>()
  const channels = new Map<string, DiscordChannelInfo>()
  const handled: string[] = []
  const token = (): string => context.secret('botToken') ?? ''
  const api = <T>(method: string, path: string, body?: object): Promise<T> => discordApi<T>(transport, token(), method, path, body)
  const warn = (event: string) => (error: unknown): void => context.log.write('warn', event, { reason: said(error) })

  const once = (id: string): boolean => {
    if (handled.includes(id)) return false
    handled.push(id)
    if (handled.length > 500) handled.splice(0, handled.length - 500)
    return true
  }

  const queues = new Map<string, Promise<unknown>>()
  /** Posts in order per channel, and answers the id of the last part, the one that carries any buttons. */
  const post = (channel: string, text: string, extra: object = {}, nonce?: string): Promise<string | undefined> => {
    const run = async (): Promise<string | undefined> => {
      let id: string | undefined
      const parts = chunks(text)
      for (const [index, part] of parts.entries()) {
        const last = index === parts.length - 1
        id = (await api<{ readonly id: string }>('POST', `/channels/${channel}/messages`, { content: part, allowed_mentions: { parse: [] }, ...(nonce === undefined ? {} : { nonce: `${nonce}:${String(index)}`, enforce_nonce: true }), ...(last ? extra : {}) })).id
      }
      return id
    }
    const next = (queues.get(channel) ?? Promise.resolve()).catch(() => undefined).then(run)
    queues.set(channel, next)
    void next.finally(() => { if (queues.get(channel) === next) queues.delete(channel) }).catch(() => undefined)
    return next
  }
  const posted = (channel: string, text: string): Promise<string | undefined> => { const sent = post(channel, text); sent.catch(warn('discord.post.failed')); return sent }
  // Each answer Manager posted keeps its reply reference, so a person replying to it reaches the work it was about.
  type Answered = { readonly message: string; readonly reply: ManagerReplyOrigin; readonly text: string }
  const answered = (): readonly Answered[] => { const value = context.store.get('answers'); return Array.isArray(value) ? value as unknown as readonly Answered[] : [] }
  const remember = (message: string | undefined, reply: ManagerReplyOrigin | undefined, text: string): void => {
    if (message === undefined || reply === undefined || context.capabilities?.has('replies') !== true) return
    context.store.set('answers', [...answered().filter((one) => one.message !== message), { message, reply, text: text.slice(0, 4_000) }].slice(-500) as unknown as Json)
  }
  const repliedTo = (message: DiscordMessage): ManagerQuotedReply | undefined => {
    const id = message.message_reference?.message_id
    const found = id === undefined || context.capabilities?.has('replies') !== true ? undefined : answered().find((one) => one.message === id)
    return found === undefined || context.conversations.current?.(found.reply) === false ? undefined : { ...found.reply, text: found.text, message: found.message }
  }
  // A 👀 reaction on each message Manager took, until it answers or finishes, so the conversation shows the bot is on it.
  const marked = new Map<string, { readonly channel: string; readonly id: string }[]>()
  const react = (method: 'PUT' | 'DELETE', channel: string, id: string): void => { api(method, `/channels/${channel}/messages/${id}/reactions/${encodeURIComponent('👀')}/@me`).catch(warn('discord.reaction.failed')) }
  const mark = (thread: string, channel: string, id: string): void => { marked.set(thread, [...(marked.get(thread) ?? []), { channel, id }]); react('PUT', channel, id) }
  const unmark = (thread: string): void => { for (const one of marked.get(thread) ?? []) react('DELETE', one.channel, one.id); marked.delete(thread) }

  const channelInfo = async (id: string): Promise<DiscordChannelInfo | undefined> => {
    const known = channels.get(id)
    if (known !== undefined) return known
    const found = await api<DiscordChannelInfo>('GET', `/channels/${id}`).catch(() => undefined)
    if (found !== undefined) channels.set(id, found)
    return found
  }

  const list = <T>(key: string, read: (one: { readonly [key: string]: Json }) => T | undefined): readonly T[] => {
    const value = context.store.get(key)
    return Array.isArray(value) ? value.flatMap((one) => one !== null && typeof one === 'object' && !Array.isArray(one) ? read(one as { readonly [key: string]: Json }) ?? [] : []) : []
  }
  const prompts = (key: string): readonly Prompt[] => list(`prompts:${key}`, (one) => typeof one['decision'] === 'string' && typeof one['message'] === 'string' ? { decision: one['decision'], message: one['message'], title: typeof one['title'] === 'string' ? one['title'] : 'Question' } : undefined)
  const places = (): readonly Place[] => [...new Map(['threads', 'shortcut-threads'].flatMap((storage) => list(storage, (one) => typeof one['key'] === 'string' && typeof one['channel'] === 'string' ? { key: one['key'], channel: one['channel'] } : undefined)).map((one) => [one.key, one] as const)).values()]
  const boundary = (key: string): string | undefined => context.conversations.historyBoundary?.(key)?.revision
  const cutoff = (key: string): string | undefined => { const at = context.conversations.historyBoundary?.(key)?.at; return at === undefined ? undefined : snowflakeOf(at) }

  const allowed = (user: string): boolean => { const allow = context.config()['allow']; return Array.isArray(allow) && allow.includes(user) }

  /** The text with the bot's own mention taken out and everyone else's shown by name. */
  const named = (message: DiscordMessage): string => {
    let out = message.content ?? ''
    for (const user of message.mentions ?? []) out = out.replace(new RegExp(`<@!?${user.id}>`, 'g'), user.id === me ? '' : `@${nameOf(user)}`)
    return out.replace(/[ \t]{2,}/g, ' ').trim()
  }

  const files = (message: DiscordMessage): string => (message.attachments ?? []).map((one) => ` [file: ${one.filename ?? 'unnamed'}${one.content_type === undefined ? '' : `, ${one.content_type}`}${one.size === undefined ? '' : `, ${String(Math.ceil(one.size / 1024))} KB`}]`).join('')

  /** What was written in a Discord thread after `seen` and before `before`, for Manager to read first; the bot's own messages are left out. */
  const earlier = async (channel: string, seen: string | undefined, before: string): Promise<string> => {
    let found: readonly DiscordMessage[]
    try { found = await api<readonly DiscordMessage[]>('GET', `/channels/${channel}/messages?before=${before}&limit=100`) } catch (error) {
      warn('discord.history.failed')(error)
      return `(Could not read the earlier messages of this Discord thread: ${said(error)})`
    }
    const lines = [...found].filter((one) => (seen === undefined || newer(one.id, seen)) && one.author?.id !== me && (one.type === 0 || one.type === 19)).sort((a, b) => newer(a.id, b.id) ? 1 : -1).map((one) => {
      const text = named(one)
      return `${nameOf(one.author, one.member?.nick)} (${new Date(snowflakeAt(one.id)).toISOString().slice(0, 16).replace('T', ' ')} UTC): ${containsSecret(text) ? '(left out: looks like it contains a token or key)' : text}${files(one)}`
    })
    let size = 0
    let kept = lines.length
    while (kept > 0 && size + (lines[kept - 1]?.length ?? 0) + 1 <= CONTEXT_LIMIT) { size += (lines[kept - 1]?.length ?? 0) + 1; kept-- }
    if (lines.length === 0) return ''
    return `Earlier in this Discord thread:\n${kept === 0 ? '' : `(${String(kept)} earlier message${kept === 1 ? '' : 's'} left out)\n`}${lines.slice(kept).join('\n')}`
  }

  const closePrompt = (channel: string, prompt: Prompt, note: string): void => {
    void api('PATCH', `/channels/${channel}/messages/${prompt.message}`, { components: [], content: note, allowed_mentions: { parse: [] } }).catch(warn('discord.prompt.close.failed'))
  }

  const follow = (thread: string, channel: string, key: string): void => {
    if (watching.has(thread)) return
    const revision = boundary(key)
    const current = (): boolean => !stopped && revision === boundary(key)
    let busy = false
    const upload: ChannelFileSender = async (bytes, name, media, caption, _format, _origin, beforeSend) => {
      const validate = async (): Promise<void> => {
        const recheck = (): void => {
          const writer = context.store.get(`writer:${key}`)
          if (!current() || typeof writer !== 'string' || !allowed(writer)) throw new Error('The originating Discord conversation is no longer authorized.')
          if (containsSecret(caption) || containsSecret(bytes.toString('utf8'))) throw new Error('The selected file or caption appears to contain a token or key.')
        }
        recheck()
        await beforeSend?.()
        recheck()
      }
      await validate()
      const form = new FormData()
      form.set('payload_json', JSON.stringify({ content: caption, allowed_mentions: { parse: [] }, attachments: [{ id: 0, filename: name }] }))
      form.set('files[0]', new Blob([new Uint8Array(bytes)], { type: media }), name)
      let response: Response
      try { response = await transport.fetch(`${API}/channels/${channel}/messages`, { method: 'POST', headers: { authorization: `Bot ${token()}` }, body: form, redirect: 'error', signal: AbortSignal.timeout(30_000) }) } catch { throw new Error('Discord file delivery is uncertain. Check this conversation before requesting another send; the upload was not retried.') }
      if (response.status >= 500) throw new Error('Discord file delivery is uncertain. Check this conversation before requesting another send; the upload was not retried.')
      if (!response.ok) throw new Error(response.status === 403 ? 'Discord file delivery failed: the bot needs Attach Files and Send Messages in Threads here. Grant them to the existing bot in Server Settings, Roles or channel Permissions.' : `Discord file delivery failed: native upload refused (${String(response.status)}).`)
      let receipt: DiscordMessage
      try { receipt = await response.json() as DiscordMessage } catch { throw new Error('Discord file delivery is uncertain: no native message receipt. The upload was not retried.') }
      const file = receipt.attachments?.[0]
      if (typeof receipt.id !== 'string' || receipt.id === '' || receipt.channel_id !== channel || typeof file?.id !== 'string' || file.id === '') throw new Error('Discord file delivery is uncertain: no matching native file receipt. The upload was not retried.')
      return { channel: 'channel:discord', destination: channel, messageId: receipt.id, fileId: file.id }
    }
    context.files?.bind(thread, upload)
    // Answers go in the order they came, though linking the files one names takes a moment.
    let answers: Promise<unknown> = Promise.resolve()
    const status = new StatusMessage({
      format: (text, bold) => bold === true ? `**${text.replace(/[\\*_`~|[\]]/g, '\\$&')}**` : text,
      post: async (text) => {
        if (!current()) throw new Error('Manager conversation changed.')
        const id = await post(channel, statusContent(text))
        if (id === undefined) throw new Error('Discord did not return the message.')
        return id
      },
      edit: async (id, text) => { if (!current()) return; await api('PATCH', `/channels/${channel}/messages/${id}`, { content: statusContent(text).slice(0, LIMIT), allowed_mentions: { parse: [] } }) },
      remove: async (id) => { if (!current()) return; await api('DELETE', `/channels/${channel}/messages/${id}`) },
    }, { failed: warn('discord.status.failed') })
    const legacyClosed = Promise.all(prompts(key).map(async (prompt) => { await api('PATCH', `/channels/${channel}/messages/${prompt.message}`, { components: [], content: '-# This request was replaced by the current approval below.', allowed_mentions: { parse: [] } }) })).then(() => { context.store.set(`prompts:${key}`, []) }).catch(warn('discord.prompt.close.failed'))
    const queue = new ApprovalQueue({
      context, thread, key, current,
      post: async (decision) => {
        await legacyClosed
        const choices = decision.choices.slice(0, BUTTONS)
        const buttons = decision.choices.length > 0 && decision.choices.length <= BUTTONS
        const linked = await linkLocal(decision.title.length > 1_500 ? `${decision.title.slice(0, 1_499)}…` : decision.title, context.shares, (words, url) => `[${words.replace(/[[\]]/g, '')}](${url})`, context.projects().map((one) => one.root))
        const title = `**${linked}**`
        const text = decision.choices.length === 0 ? title : `${title}\n${buttons ? 'Press a button or reply' : 'Reply'} with one of: ${decision.choices.map((one) => `\`${one.value}\``).join(', ')}`
        const rows = buttons ? Array.from({ length: Math.ceil(choices.length / 5) }, (_, row) => ({ type: 1, components: choices.slice(row * 5, row * 5 + 5).map((choice, index) => ({ type: 2, style: row * 5 + index === 0 ? 1 : 2, label: (choice.label || choice.value).slice(0, 80), custom_id: buttonId(decision.id, row * 5 + index) })) })) : []
        const nonce = createHash('sha256').update(`${channel}:${decision.id}`).digest('hex').slice(0, 20)
        const message = await post(channel, text, { components: rows }, nonce)
        if (message === undefined) throw new Error('Discord approval has no message receipt.')
        return message
      },
      close: async (prompt, note) => { await api('PATCH', `/channels/${channel}/messages/${prompt.message}`, { content: `**${prompt.title.slice(0, 1_500)}**\n-# ${note}`, components: [], allowed_mentions: { parse: [] } }) },
      notify: async (text) => { await post(channel, text) },
      failed: warn('discord.decision.failed'),
    })
    approvals.set(key, queue)
    watching.set(thread, context.conversations.watch(thread, (event: ChannelEvent) => {
      if (event.kind === 'history') {
        for (const prompt of prompts(key)) closePrompt(channel, prompt, '-# This question was cleared in GeckIt.')
        context.store.set(`reset:${key}`, event.change.revision)
        const seen = context.store.get(`seen:${key}`)
        const at = snowflakeOf(event.change.at)
        context.store.set(`seen:${key}`, typeof seen === 'string' && newer(seen, at) ? seen : at)
        context.store.set(`decisions:${key}`, [])
        context.store.set(`prompts:${key}`, [])
        queue.clear()
        approvals.delete(key)
        watching.get(thread)?.(); watching.delete(thread)
        if (event.change.action === 'delete') {
          context.store.set('threads', places().filter((one) => one.key !== key))
          context.store.set('shortcut-threads', places().filter((one) => one.key !== key))
          context.store.set(`thread:${key}`, undefined)
        } else follow(thread, channel, key)
        return
      }
      if (!current()) return
      if (event.kind === 'status') {
        if (event.activity?.active === true) busy = true
        else if (busy) { busy = false; unmark(thread) }
        status.update(event.activity)
      }
      if (event.kind === 'answer') { unmark(thread); const sent = !namesLocal(event.text, context.shares) ? posted(channel, event.text) : answers.then(() => linkLocal(event.text, context.shares, (words, url) => `[${words.replace(/[[\]]/g, '')}](${url})`, context.projects().map((one) => one.root))).then((text) => posted(channel, text)); answers = sent.catch(() => undefined); void sent.then((id) => remember(id, event.reply, event.text), () => undefined); status.after(sent) }
      if (event.kind === 'decisions') queue.update(event.decisions)
      if (event.kind === 'said') { unmark(thread); posted(channel, event.text).catch(() => undefined) }
    }))
    queue.refresh()
  }

  const heard = async (message: DiscordMessage, received: ApprovalPrompt | undefined): Promise<void> => {
    if (message.author === undefined || message.author.bot === true || message.webhook_id !== undefined || message.author.id === me) return
    if (message.type !== undefined && message.type !== 0 && message.type !== 19) return
    const user = message.author.id
    const direct = message.guild_id === undefined
    const mention = (message.mentions ?? []).some((one) => one.id === me)
    const info = direct ? undefined : await channelInfo(message.channel_id)
    const inThread = info !== undefined && THREAD_TYPES.has(info.type)
    const key = direct ? `dm:${message.channel_id}` : inThread ? message.channel_id : message.id
    const known = context.store.get(`thread:${key}`) === true
    if (!direct && !mention && !known) return
    const cutoffAt = cutoff(key)
    if (cutoffAt !== undefined && !newer(message.id, cutoffAt)) return
    const seen = context.store.get(`seen:${key}`)
    const seenAt = typeof seen === 'string' ? seen : undefined
    if (seenAt !== undefined && !newer(message.id, seenAt)) return
    const reply = message.channel_id
    if (!allowed(user)) {
      if (mention || direct) await post(reply, say(speechOf(message.content ?? '')).notAllowed, { message_reference: { message_id: message.id, fail_if_not_exists: false } })
      return
    }
    const text = named(message)
    const attached = files(message)
    if (text === '' && attached === '' && !mention) return
    if (containsSecret(text)) { await post(reply, say(speechOf(text)).secret, { message_reference: { message_id: message.id, fail_if_not_exists: false } }); return }
    const from = nameOf(message.author, message.member?.nick)
    const revision = boundary(key)
    const current = (): boolean => revision === boundary(key) && !stopped && allowed(user)
    let channel = reply
    if (!direct && !inThread) {
      const title = (text.split('\n')[0] ?? '').slice(0, 90) || `Request from ${from}`
      try {
        const opened = await api<DiscordChannelInfo>('POST', `/channels/${message.channel_id}/messages/${message.id}/threads`, { name: title, auto_archive_duration: 1440 })
        channels.set(opened.id, opened)
        channel = opened.id
      } catch (error) {
        await post(reply, say(speechOf(text)).noThread(said(error)), { message_reference: { message_id: message.id, fail_if_not_exists: false } }).catch(warn('discord.post.failed'))
        return
      }
    }
    if (!current()) return
    const parent = direct ? undefined : inThread ? info?.parent_id ?? undefined : message.channel_id
    const thread = context.conversations.manager({ key, from, ...(known ? {} : { title: text.split('\n')[0]?.slice(0, 80) || 'Discord thread' }), link: `https://discord.com/channels/${message.guild_id ?? '@me'}/${channel}`, labels: { ...(message.guild_id === undefined ? { place: 'direct message' } : { guild: message.guild_id }), ...(parent === undefined ? {} : { channel: parent }), thread: channel, ...(known ? {} : { starter: from, starterId: user }) } })
    if (thread === undefined) { await post(channel, say(speechOf(text)).unavailable('Discord', 'Settings, Channels, Discord')); return }
    if (!known) {
      context.store.set(`thread:${key}`, true)
      context.store.set('threads', [...places().filter((one) => one.key !== key), { key, channel }].slice(-500))
    }
    context.store.set(`writer:${key}`, user)
    follow(thread, channel, key)
    const queue = approvals.get(key)
    const answering = received?.choices.some((one) => one.value.toLowerCase() === text.toLowerCase()) === true || queue?.matches(text) === true
    if (answering && (message.attachments?.length ?? 0) > 0) { await post(channel, 'A file cannot answer an approval or question. Use its buttons or a text reply, then send the file as a new message.'); return }
    if (answering) context.store.set(`seen:${key}`, message.id)
    if (await queue?.reply(text, received, { id: user, name: from }, current)) return
    const before = inThread ? await earlier(channel, seenAt ?? cutoffAt, message.id) : ''
    if (!current()) return
    const attachments: string[] = []
    try {
      if ((message.attachments?.length ?? 0) > 10) throw new Error('Send at most 10 attachments in one message.')
      for (const file of message.attachments ?? []) {
        if (file.url === undefined || file.id === undefined || !/^\d+$/.test(file.id)) throw new Error('Discord did not provide downloadable attachment bytes. Resend the file.')
        if (!current() || !allowed(user)) throw new Error('The originating Discord conversation changed.')
        const bytes = await channelDownload(transport.fetch, file.url, (location) => location.hostname === 'cdn.discordapp.com' && location.pathname.startsWith(`/attachments/${message.channel_id}/${file.id}/`), file.size)
        if (!current() || !allowed(user)) throw new Error('The originating Discord conversation changed.')
        if (containsSecret(bytes.toString('utf8'))) throw new Error('This attachment appears to contain a token or key. Remove the secret before resending.')
        if (context.files === undefined) throw new Error('Attachment storage is unavailable.')
        attachments.push(context.files.keep(thread, bytes, file.filename ?? 'attachment', file.content_type ?? 'application/octet-stream'))
      }
    } catch (error) { await post(channel, `Could not receive this attachment: ${said(error)}. Correct the issue and resend.`); return }
    const request = `${text === '' ? attached === '' ? 'They mentioned you without a message. Read the thread above and help with it.' : 'They sent only files.' : text}${attached}`
    mark(thread, message.channel_id, message.id)
    const replyTo = repliedTo(message)
    await context.conversations.send(thread, { text: before === '' ? request : `${before}\n\nMessage to you:\n${request}`, from, id: message.id, sender: { id: user, name: from }, timeSource: { chat: parent ?? message.channel_id, thread: inThread ? message.channel_id : undefined, at: /^\d{17,20}$/.test(message.id) ? new Date(snowflakeAt(message.id)).toISOString() : undefined, chars: (message.content ?? '').length, link: `https://discord.com/channels/${message.guild_id ?? '@me'}/${message.channel_id}/${message.id}` }, ...(replyTo === undefined ? {} : { replyTo }), ...(attachments.length === 0 ? {} : { attachments, authorized: current }) })
    context.store.set(`seen:${key}`, message.id)

  }

  const respond = (interaction: DiscordInteraction, body: object): Promise<unknown> => api('POST', `/interactions/${interaction.id}/${interaction.token}/callback`, body)
  const ephemeral = (interaction: DiscordInteraction, content: string): Promise<unknown> => respond(interaction, { type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } })

  /** A button on a question: answered only by someone allowed, only in the thread it was asked in, only on the message that asked it, only while it is open. */
  const pressed = async (interaction: DiscordInteraction): Promise<void> => {
    const custom = interaction.data?.custom_id ?? ''
    if (interaction.type !== 3 || !custom.startsWith('gk:') || !once(`i:${interaction.id}`)) return
    const user = interaction.member?.user ?? interaction.user
    const words = say(localeSpeech(interaction.locale))
    if (user === undefined || !allowed(user.id)) { await ephemeral(interaction, words.notAllowed); return }
    const channel = interaction.channel_id ?? ''
    const direct = interaction.guild_id === undefined
    const key = direct ? `dm:${channel}` : channel
    const queue = approvals.get(key)
    const prompt = queue?.prompt
    const index = Number(custom.split(':').at(-1))
    const value = prompt?.choices[index]?.value
    if (prompt === undefined || value === undefined || prompt.message !== interaction.message?.id || custom !== buttonId(prompt.id, index)) {
      await ephemeral(interaction, words.questionClosed)
      return
    }
    await respond(interaction, { type: 6 })
    const revision = boundary(key)
    await queue?.reply(value, prompt, { id: user.id, name: nameOf(user, interaction.member?.nick) }, () => !stopped && revision === boundary(key) && allowed(user.id))
  }

  const send = (payload: object): void => { try { socket?.send(JSON.stringify(payload)) } catch (error) { warn('discord.gateway.send.failed')(error) } }

  const heartbeat = (interval: number): void => {
    clearTimeout(beat)
    acked = true
    const tick = (): void => {
      if (!acked) {
        const stale = socket
        socket = undefined
        try { stale?.close(4000) } catch (error) { warn('discord.gateway.close.failed')(error) }
        reconnect(true)
        return
      }
      acked = false
      send({ op: 1, d: seq })
      beat = setTimeout(tick, interval)
    }
    beat = setTimeout(tick, Math.floor(interval * Math.random()))
  }

  const reconnect = (resume: boolean): void => {
    if (stopped) return
    if (!resume) { session = undefined; seq = null }
    failures++
    const delay = Math.min(30_000, 1_000 * 2 ** Math.min(failures - 1, 5))
    context.status('starting', 'Reconnecting to Discord')
    clearTimeout(retry)
    retry = setTimeout(() => { connect() }, delay)
  }

  const dispatch = (type: string, data: Json): void => {
    if (type === 'READY') {
      const ready = data as unknown as { readonly session_id: string; readonly resume_gateway_url: string; readonly user: DiscordUser }
      session = { id: ready.session_id, url: ready.resume_gateway_url }
      me = ready.user.id
      who = nameOf(ready.user)
      failures = 0
      context.status('connected', `As ${who}`)
      for (const queue of approvals.values()) queue.refresh()
    }
    if (type === 'RESUMED') { failures = 0; context.status('connected', who === '' ? undefined : `As ${who}`); for (const queue of approvals.values()) queue.refresh() }
    if (type === 'THREAD_CREATE' || type === 'THREAD_UPDATE' || type === 'CHANNEL_UPDATE') { const one = data as unknown as DiscordChannelInfo; if (typeof one.id === 'string') channels.set(one.id, one) }
    if (type === 'MESSAGE_CREATE') {
      const message = data as unknown as DiscordMessage
      if (!once(`m:${message.id}`)) return
      const received = approvals.get(message.guild_id === undefined ? `dm:${message.channel_id}` : message.channel_id)?.prompt
      const route = message.channel_id
      const next = (incoming.get(route) ?? Promise.resolve()).then(() => heard(message, received)).catch((error: Error) => context.log.write('error', 'discord.event.failed', { reason: said(error) }))
      incoming.set(route, next)
      void next.then(() => { if (incoming.get(route) === next) incoming.delete(route) })
    }
    if (type === 'INTERACTION_CREATE') void pressed(data as unknown as DiscordInteraction).catch((error: unknown) => context.log.write('error', 'discord.interaction.failed', { reason: said(error) }))
  }

  function connect(): void {
    if (stopped) return
    const resuming = session !== undefined
    const opened = new transport.WebSocket(`${resuming ? session?.url ?? gatewayUrl : gatewayUrl}/?v=10&encoding=json`)
    socket = opened
    opened.addEventListener('message', (message) => {
      if (socket !== opened) return
      let frame: { readonly op?: number; readonly d?: Json; readonly s?: number | null; readonly t?: string | null }
      try { frame = JSON.parse(String(message.data)) as typeof frame } catch { return }
      if (typeof frame.s === 'number') seq = frame.s
      if (frame.op === 10) {
        const interval = (frame.d as { readonly heartbeat_interval?: number } | null)?.heartbeat_interval ?? 41_250
        heartbeat(interval)
        if (session !== undefined) send({ op: 6, d: { token: token(), session_id: session.id, seq } })
        else send({ op: 2, d: { token: token(), intents: DISCORD_INTENTS, properties: { os: process.platform, browser: 'GeckIt', device: 'GeckIt' } } })
      }
      if (frame.op === 11) acked = true
      if (frame.op === 1) send({ op: 1, d: seq })
      if (frame.op === 7) opened.close(4000)
      if (frame.op === 9) {
        if (frame.d !== true) { session = undefined; seq = null }
        opened.close(4000)
      }
      if (frame.op === 0 && typeof frame.t === 'string') dispatch(frame.t, frame.d ?? null)
    })
    opened.addEventListener('close', (event) => {
      if (socket !== opened) return
      clearTimeout(beat)
      if (stopped) return
      const fatal = event.code === undefined ? undefined : FATAL[event.code]
      if (fatal !== undefined) { context.status('failed', fatal); return }
      if (event.code === 4007 || event.code === 4009) { reconnect(false); return }
      reconnect(session !== undefined)
    })
  }

  const native = async <T>(path: string, body: object, beforeSend?: () => void): Promise<T> => {
    beforeSend?.()
    if (stopped) throw new ChannelShortcutError(false, 'Discord is stopped.')
    let response: Response
    try { response = await transport.fetch(`${API}${path}`, { method: 'POST', headers: { authorization: `Bot ${token()}`, 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(30_000) }) } catch { throw new ChannelShortcutError(true, 'Discord result delivery is uncertain: connection failed after submitting a write.') }
    if (response.status >= 500) throw new ChannelShortcutError(true, 'Discord result delivery is uncertain: server failed after submitting a write.')
    if (!response.ok) throw new ChannelShortcutError(false, `Discord refused result delivery (${String(response.status)}).`)
    try { return await response.json() as T } catch { throw new ChannelShortcutError(true, 'Discord result delivery is uncertain: no native receipt.') }
  }

  return {
    destinations: async () => {
      const guilds: Pick<DiscordServer, 'id' | 'name'>[] = []
      let after: string | undefined
      do {
        const page = await api<readonly Pick<DiscordServer, 'id' | 'name'>[]>('GET', `/users/@me/guilds?limit=200${after === undefined ? '' : `&after=${after}`}`)
        guilds.push(...page)
        const next = page.length === 200 ? page.at(-1)?.id : undefined
        if (next !== undefined && next === after) throw new Error('Discord destination discovery did not advance.')
        after = next
      } while (after !== undefined)
      const choices = await Promise.all(guilds.map(async (guild) => {
        const available = await api<readonly DiscordChannelInfo[]>('GET', `/guilds/${guild.id}/channels`)
        return available.filter((one) => one.type === 0).map((one) => ({ id: one.id, name: `${guild.name} / #${one.name ?? one.id} (${one.id})`, model: 'thread' as const }))
      }))
      return choices.flat()
    },
    publishShortcut: async (input) => {
      const parent = await api<DiscordChannelInfo>('GET', `/channels/${input.destination}`).catch((error: Error) => { throw new ChannelShortcutError(false, said(error)) })
      if (parent.id !== input.destination || parent.type !== 0 || parent.guild_id === undefined) throw new ChannelShortcutError(false, 'Discord destination must be an accessible server text channel.')
      const opened = await native<DiscordChannelInfo>(`/channels/${parent.id}/threads`, { name: (input.title?.trim() || 'Scheduled result').slice(0, 100), type: 11, auto_archive_duration: 1440 }, input.beforeSend)
      if (typeof opened.id !== 'string' || !/^\d+$/.test(opened.id) || opened.parent_id !== parent.id || opened.type !== 11) throw new ChannelShortcutError(true, 'Discord result delivery is uncertain: thread receipt does not match destination.')
      channels.set(opened.id, opened)
      const link = `https://discord.com/channels/${parent.guild_id}/${opened.id}`
      const thread = input.bind({ key: opened.id, ...(input.title === undefined ? {} : { title: input.title }), link, labels: { guild: parent.guild_id, channel: parent.id, thread: opened.id } })
      context.store.set(`thread:${opened.id}`, true)
      context.store.set('shortcut-threads', [...places().filter((one) => one.key !== opened.id), { key: opened.id, channel: opened.id }])
      follow(thread, opened.id, opened.id)
      let message: string | undefined
      for (const content of chunks(input.text)) {
        const receipt = await native<DiscordMessage>(`/channels/${opened.id}/messages`, { content, allowed_mentions: { parse: [] } }, input.beforeSend)
        if (typeof receipt.id !== 'string' || receipt.id === '' || receipt.channel_id !== opened.id) throw new ChannelShortcutError(true, 'Discord result delivery is uncertain: message receipt does not match thread.')
        message = receipt.id
        context.store.set(`seen:${opened.id}`, receipt.id)
      }
      if (message === undefined) throw new ChannelShortcutError(true, 'Discord result delivery is uncertain: result was empty.')
      return { destination: parent.id, thread: opened.id, message, link }
    },
    start: async () => {
      context.status('starting', 'Connecting to Discord')
      const bot = await api<DiscordUser>('GET', '/users/@me')
      me = bot.id
      gatewayUrl = (await api<{ readonly url: string }>('GET', '/gateway/bot')).url
      for (const place of places()) {
        const reset = context.conversations.historyBoundary?.(place.key)
        if (reset?.action === 'delete') {
          context.store.set(`thread:${place.key}`, undefined)
          const prompt = context.store.get(`approval:${place.key}`)
          if (prompt !== null && typeof prompt === 'object' && 'message' in prompt && typeof prompt.message === 'string') await api('PATCH', `/channels/${place.channel}/messages/${prompt.message}`, { components: [], content: 'This request is no longer pending.', allowed_mentions: { parse: [] } }).catch(warn('discord.prompt.close.failed'))
          for (const legacy of prompts(place.key)) closePrompt(place.channel, legacy, 'This request is no longer pending.')
          context.store.set(`approval:${place.key}`, undefined)
          context.store.set(`prompts:${place.key}`, [])
          continue
        }
        if (reset !== undefined && context.store.get(`reset:${place.key}`) !== reset.revision) {
          const seen = context.store.get(`seen:${place.key}`)
          const at = snowflakeOf(reset.at)
          context.store.set(`seen:${place.key}`, typeof seen === 'string' && newer(seen, at) ? seen : at)
          context.store.set(`decisions:${place.key}`, [])
          context.store.set(`prompts:${place.key}`, [])
          context.store.set(`reset:${place.key}`, reset.revision)
        }
        const thread = context.conversations.manager({ key: place.key })
        if (thread !== undefined) follow(thread, place.channel, place.key)
      }
      connect()
    },
    stop: async () => {
      stopped = true
      clearTimeout(retry)
      clearTimeout(beat)
      for (const unwatch of watching.values()) unwatch()
      watching.clear()
      approvals.clear()
      socket?.close(1000)
    },
  }
}

export const DISCORD_MODULE: ChannelModule = {
  settings: discordSettings,
  create: (context) => createDiscord(context),
  inspect: (setup, request) => inspectDiscord(setup, request as DiscordInspect) as unknown as Promise<Json>,
}
