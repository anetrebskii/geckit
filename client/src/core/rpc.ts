import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import type { Socket } from 'node:net'
import { join } from 'node:path'
import { deserialize, serialize } from 'node:v8'

import { askedEndpoint } from '../cli/endpoint'
import { LATEST } from '../shared/remote/coalesce'
import { RpcOutput, RpcOutputLimitError } from './rpc-output'
import type { RpcOutputPressure } from './rpc-output'

const VERSION = 1
const MAX_FRAME = 64 * 1024 * 1024
const HANDSHAKE_TIMEOUT = 5_000
const outputs = new WeakMap<Socket, RpcOutput>()
const closeReasons = new WeakMap<Socket, string>()

type MethodsOf<T> = { [K in keyof T]: (...args: never[]) => void }
type Value = object | string | number | boolean | bigint | null | undefined
type EventName<T> = Extract<keyof T, string>

export type RpcEvent<Events extends MethodsOf<Events>> = {
  [K in EventName<Events>]: { readonly name: K; readonly args: Parameters<Events[K]> }
}[EventName<Events>]

interface RequestFrame { readonly kind: 'request'; readonly id: number; readonly name: string; readonly args: Value[] }
type ReplyFrame = Pick<RequestFrame, 'id'> & ({ readonly kind: 'result'; readonly value: Value } | { readonly kind: 'failure'; readonly error: string })
type EventFrame = Pick<RequestFrame, 'name' | 'args'> & { readonly kind: 'event' }
type EventMode = 'legacy' | 'session-deltas' | 'none'
type Frame = RequestFrame | ReplyFrame | EventFrame | { readonly kind: 'hello'; readonly version: number; readonly token: string; readonly events?: EventMode } | { readonly kind: 'accepted' } | { readonly kind: 'rejected'; readonly error: string }

export interface RpcClient<Methods extends MethodsOf<Methods>> {
  call<K extends EventName<Methods>>(method: K, ...args: Parameters<Methods[K]>): Promise<Awaited<ReturnType<Methods[K]>>>
  close(): void
  readonly closed: Promise<RpcSocketClosure>
}

export interface RpcSocketClosure {
  readonly reason: string
  readonly code?: string
  readonly pressure?: RpcOutputPressure
}

export class RpcDisconnectedError extends Error {
  constructor(cause: Error) { super('GeckIt service disconnected.', { cause }); this.name = 'RpcDisconnectedError' }
}

export interface RpcServer<Events extends MethodsOf<Events>> {
  readonly ready: Promise<void>
  readonly connections: number
  hasSubscribers(mode: Exclude<EventMode, 'none'>): boolean
  broadcast<K extends EventName<Events>>(event: K, ...args: Parameters<Events[K]>): void
  broadcastTo<K extends EventName<Events>>(mode: Exclude<EventMode, 'none'>, event: K, ...args: Parameters<Events[K]>): void
  close(): Promise<void>
}

export function rpcEndpoint(directory: string): string {
  return process.platform === 'win32' ? `${askedEndpoint(directory)}-control` : join(directory, 'control.sock')
}

export function rpcErrorCode(error: unknown): string | undefined {
  const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined
  return typeof code === 'string' && /^E[A-Z0-9_]+$/.test(code) ? code : undefined
}

function closure(socket: Socket): RpcSocketClosure {
  const reason = closeReasons.get(socket) ?? (socket.errored === null ? 'peer-closed' : 'socket-error')
  const code = rpcErrorCode(socket.errored)
  const pressure = socket.errored instanceof RpcOutputLimitError ? socket.errored.pressure : undefined
  return { reason, ...(code === undefined ? {} : { code }), ...(pressure === undefined ? {} : { pressure }) }
}

function destroy(socket: Socket, reason: string, error?: Error): void {
  if (socket.destroyed) return
  closeReasons.set(socket, reason)
  socket.destroy(error)
}

function frame(bytes: Buffer): Frame {
  const value: unknown = deserialize(bytes)
  if (value === null || typeof value !== 'object' || !('kind' in value)) throw new Error('Invalid GeckIt service frame.')
  if (value.kind === 'accepted') return { kind: value.kind }
  if (value.kind === 'hello' && 'version' in value && typeof value.version === 'number' && 'token' in value && typeof value.token === 'string') {
    const events = 'events' in value && (value.events === 'session-deltas' || value.events === 'none') ? value.events : 'legacy'
    return { kind: value.kind, version: value.version, token: value.token, events }
  }
  if (value.kind === 'rejected' && 'error' in value && typeof value.error === 'string') return { kind: value.kind, error: value.error }
  if ((value.kind === 'request' || value.kind === 'event') && 'name' in value && typeof value.name === 'string' && 'args' in value && Array.isArray(value.args)) {
    if (value.kind === 'event') return { kind: value.kind, name: value.name, args: value.args as Value[] }
    if ('id' in value && typeof value.id === 'number' && Number.isSafeInteger(value.id) && value.id > 0) return { kind: value.kind, id: value.id, name: value.name, args: value.args as Value[] }
  }
  if ('id' in value && typeof value.id === 'number' && Number.isSafeInteger(value.id) && value.id > 0) {
    if (value.kind === 'result' && 'value' in value) return { kind: value.kind, id: value.id, value: value.value as Value }
    if (value.kind === 'failure' && 'error' in value && typeof value.error === 'string') return { kind: value.kind, id: value.id, error: value.error }
  }
  throw new Error('Invalid GeckIt service frame.')
}

function updateKey(value: Frame): string | undefined {
  // A slow reader gets only the newest whole-state event, not every copy queued behind it.
  // chat:accountChanged is per provider, so a later one does not replace an earlier one.
  if (value.kind === 'event' && value.name !== 'chat:accountChanged' && (LATEST as ReadonlySet<string>).has(value.name)) return value.name
  if (value.kind !== 'event' || (value.name !== 'chat:items' && value.name !== 'manager:items') || value.args.length !== 1) return undefined
  const update = value.args[0]
  if (update === null || typeof update !== 'object' || !('id' in update) || typeof update.id !== 'string' || !('items' in update) || !Array.isArray(update.items) || update.items.length !== 1) return undefined
  if ('gone' in update && update.gone !== undefined && (!Array.isArray(update.gone) || update.gone.length > 0)) return undefined
  const item: unknown = update.items[0]
  if (item === null || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string' || !('kind' in item) || typeof item.kind !== 'string' || !['theirs', 'thought', 'did'].includes(item.kind)) return undefined
  return JSON.stringify([value.name, update.id, item.id])
}

function send(socket: Socket, value: Frame, flushed?: () => void, method?: string): boolean {
  if (socket.destroyed || !socket.writable) return false
  try {
    let body = serialize(value)
    const oversized = body.length > MAX_FRAME
    if (oversized) {
      const error = 'GeckIt service frame is too large.'
      if (value.kind !== 'result') { destroy(socket, 'oversized-frame', new Error(error)); return false }
      body = serialize({ kind: 'failure', id: value.id, error } satisfies ReplyFrame)
    }
    const size = Buffer.allocUnsafe(4)
    size.writeUInt32BE(body.length)
    let output = outputs.get(socket)
    if (output === undefined) {
      output = new RpcOutput(socket, (error) => {
        destroy(socket, 'write-frame', error instanceof Error ? error : new Error(String(error)))
      })
      outputs.set(socket, output)
    }
    const label = 'name' in value ? value.name : method ?? value.kind
    output.send(Buffer.concat([size, body]), updateKey(value), oversized ? undefined : flushed, label)
    return true
  } catch (error) {
    destroy(socket, error instanceof RpcOutputLimitError ? 'output-queue-full' : 'write-frame', error instanceof Error ? error : new Error(String(error)))
    return false
  }
}

function receive(socket: Socket, accept: (message: Frame) => void): void {
  const header = Buffer.alloc(4)
  let headerBytes = 0
  let length = 0
  let received = 0
  let parts: Buffer[] = []
  socket.on('data', (part: Buffer) => {
    let reason = 'invalid-frame'
    try {
      let at = 0
      while (at < part.length && !socket.destroyed) {
        if (length === 0) {
          const count = Math.min(header.length - headerBytes, part.length - at)
          part.copy(header, headerBytes, at, at + count)
          headerBytes += count
          at += count
          if (headerBytes < header.length) break
          length = header.readUInt32BE()
          headerBytes = 0
          if (length === 0 || length > MAX_FRAME) throw new Error('Invalid GeckIt service frame size.')
          if (at === part.length) break
        }
        const count = Math.min(length - received, part.length - at)
        parts.push(part.subarray(at, at + count))
        received += count
        at += count
        if (received < length) continue
        const body = parts.length === 1 ? parts[0]! : Buffer.concat(parts, length)
        parts = []
        length = 0
        received = 0
        const message = frame(body)
        reason = 'message-handler-error'
        accept(message)
        reason = 'invalid-frame'
      }
    } catch (error) {
      destroy(socket, reason, error instanceof Error ? error : new Error(String(error)))
    }
  })
}

function matches(actual: string, expected: string): boolean {
  const left = Buffer.from(actual)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

const caller = new AsyncLocalStorage<string>()
export const rpcCaller = (): string | undefined => caller.getStore()

interface RpcServerOptions<Methods> {
  readonly drainOnClose?: boolean
  readonly scoped?: readonly EventName<Methods>[]
  readonly onConnect?: () => void
  readonly onAnswered?: (name: EventName<Methods>) => void
  readonly observeCloseAfter?: EventName<Methods>
  readonly onSocketClose?: (details: RpcSocketClosure) => void
  readonly onScopeClose?: (owner: string) => void
}

export function listenRpc<Methods extends MethodsOf<Methods>, Events extends MethodsOf<Events>>(directory: string, token: string, methods: Methods, options: RpcServerOptions<Methods> = {}): RpcServer<Events> {
  const sockets = new Set<Socket>()
  // An accepted mutation can outlive the client that submitted it.
  const active = new Set<Promise<void>>()
  const authenticated = new Map<Socket, EventMode>()
  let closing: Promise<void> | undefined
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const server = createServer((socket) => {
    let owner: string | undefined
    sockets.add(socket)
    const timer = setTimeout(() => destroy(socket, 'handshake-timeout', new Error('GeckIt service authentication timed out.')), HANDSHAKE_TIMEOUT)
    const pending = new Set<number>()
    let observeClose = false
    socket.on('error', () => undefined)
    socket.on('close', (hadError) => {
      clearTimeout(timer)
      sockets.delete(socket)
      const wasAuthenticated = authenticated.delete(socket)
      if (owner !== undefined) options.onScopeClose?.(owner)
      if (observeClose || (wasAuthenticated && hadError)) options.onSocketClose?.(closure(socket))
    })
    receive(socket, (message) => {
      if (closing) return
      if (!authenticated.has(socket)) {
        if (message.kind !== 'hello' || message.version !== VERSION || !matches(message.token, token)) {
          send(socket, { kind: 'rejected', error: 'GeckIt service authentication failed.' })
          socket.end()
          return
        }
        clearTimeout(timer)
        authenticated.set(socket, message.events ?? 'legacy')
        send(socket, { kind: 'accepted' })
        options.onConnect?.()
        return
      }
      if (message.kind !== 'request' || pending.has(message.id)) { destroy(socket, 'invalid-request', new Error('Invalid GeckIt service request.')); return }
      if (!Object.hasOwn(methods, message.name) || Object.hasOwn(Object.prototype, message.name)) { send(socket, { kind: 'failure', id: message.id, error: 'Unknown GeckIt service method.' }); return }
      const method = methods[message.name as keyof Methods]
      if (typeof method !== 'function') { send(socket, { kind: 'failure', id: message.id, error: 'Unknown GeckIt service method.' }); return }
      if (message.name === options.observeCloseAfter) observeClose = true
      pending.add(message.id)
      const invoke = () => method(...message.args as never[]) as Value | Promise<Value>
      const work = Promise.resolve().then(() => options.scoped?.some((one) => one === message.name) === true ? caller.run(owner ??= randomUUID(), invoke) : invoke()).then(
        (value) => { send(socket, { kind: 'result', id: message.id, value }, () => options.onAnswered?.(message.name as EventName<Methods>), message.name) },
        (error: Error) => { send(socket, { kind: 'failure', id: message.id, error: error instanceof Error ? error.message : String(error) }, undefined, message.name) },
      ).finally(() => { pending.delete(message.id); active.delete(work) })
      if (options.drainOnClose) active.add(work)
    })
  })
  const ready = new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(rpcEndpoint(directory), () => {
      try {
        if (process.platform !== 'win32') chmodSync(rpcEndpoint(directory), 0o600)
        resolve()
      } catch (error) { reject(error) }
    })
  })
  return {
    ready,
    get connections() { return authenticated.size },
    hasSubscribers: (mode) => {
      for (const subscribed of authenticated.values()) if (subscribed === mode) return true
      return false
    },
    broadcast: (name, ...args) => {
      for (const [socket, mode] of authenticated) if (mode !== 'none') send(socket, { kind: 'event', name, args: args as Value[] })
    },
    broadcastTo: (mode, name, ...args) => {
      for (const [socket, subscribed] of authenticated) if (subscribed === mode) send(socket, { kind: 'event', name, args: args as Value[] })
    },
    close: () => {
      if (closing) return closing
      closing = ready.catch(() => undefined).then(() => new Promise<void>((resolve, reject) => {
        if (!server.listening) { resolve(); return }
        server.close((error) => error ? reject(error) : resolve())
        for (const socket of sockets) destroy(socket, 'service-shutdown')
      })).finally(async () => { await Promise.allSettled(active) })
      return closing
    },
  }
}

export function connectRpc<Methods extends MethodsOf<Methods>, Events extends MethodsOf<Events>>(directory: string, token: string, onEvent?: (event: RpcEvent<Events>) => void, events: EventMode = onEvent === undefined ? 'none' : 'legacy'): Promise<RpcClient<Methods>> {
  return new Promise((resolve, reject) => {
    const socket = connect(rpcEndpoint(directory))
    let accepted = false
    let nextId = 0
    let failure = new Error('GeckIt service disconnected.')
    const pending = new Map<number, { resolve: (value: Value) => void; reject: (error: Error) => void }>()
    let finish: (details: RpcSocketClosure) => void = () => undefined
    const closed = new Promise<RpcSocketClosure>((done) => { finish = done })
    const timer = setTimeout(() => destroy(socket, 'handshake-timeout', new Error('GeckIt service authentication timed out.')), HANDSHAKE_TIMEOUT)
    socket.once('connect', () => { send(socket, { kind: 'hello', version: VERSION, token, events }) })
    socket.on('error', (error: NodeJS.ErrnoException) => { failure = accepted && error.code !== undefined ? new Error('GeckIt service disconnected.', { cause: error }) : error })
    socket.on('close', () => {
      clearTimeout(timer)
      if (!accepted) reject(failure)
      for (const request of pending.values()) request.reject(new RpcDisconnectedError(failure))
      pending.clear()
      finish(closure(socket))
    })
    receive(socket, (message) => {
      if (!accepted) {
        if (message.kind === 'rejected') { destroy(socket, 'authentication-failed', new Error(message.error)); return }
        if (message.kind !== 'accepted') { destroy(socket, 'invalid-handshake', new Error('Invalid GeckIt service handshake.')); return }
        accepted = true
        clearTimeout(timer)
        resolve({
          closed,
          close: () => { destroy(socket, 'local-close') },
          call: (name, ...args) => new Promise((done, failed) => {
            if (socket.destroyed) { failed(new RpcDisconnectedError(failure)); return }
            const id = ++nextId
            pending.set(id, { resolve: (value) => done(value as Awaited<ReturnType<Methods[typeof name]>>), reject: failed })
            send(socket, { kind: 'request', id, name, args: args as Value[] })
          }),
        })
        return
      }
      if (message.kind === 'event') { onEvent?.({ name: message.name, args: message.args } as never); return }
      if (message.kind !== 'result' && message.kind !== 'failure') { destroy(socket, 'invalid-response', new Error('Invalid GeckIt service response.')); return }
      const request = pending.get(message.id)
      if (!request) { destroy(socket, 'unexpected-response', new Error('Unexpected GeckIt service response.')); return }
      pending.delete(message.id)
      if (message.kind === 'failure') request.reject(new Error(message.error))
      else request.resolve(message.value)
    })
  })
}
