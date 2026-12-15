import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { WebSocketServer } from 'ws'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { clientView, TURNS } from '../src/core/client-view'
import { Manager } from '../src/main/manager'
import { memoryNotes, Sessions } from '../src/main/sessions'
import { managerContext, MANAGER_INSTRUCTIONS } from '../src/main/manager-protocol'
import type { Held } from '../src/main/sessions/claude'
import { CodexSessions } from '../src/main/sessions/codex'
import { codexOptions } from '../src/main/sessions/codex-protocol'
import type { CodexEvent, CodexGoal, CodexInput, CodexTurn, Json, RpcId, RpcParams, ThreadOptions } from '../src/main/sessions/codex-protocol'
import { codexEnvironment } from '../src/main/sessions/codex-rpc'
import type { Heard } from '../src/main/sessions/heard'
import type { runShell } from '../src/main/sessions/shell'
import { assistantFor, DEFAULT_SETTINGS, planLine, programLine, providerOf, resumeCommand } from '../src/shared/api'
import type { ChatSession, ReasoningEffort, SessionItems } from '../src/shared/api'

interface Request {
  id?: RpcId
  method?: string
  params?: Partial<ThreadOptions> & Pick<RpcParams['thread/list'], 'useStateDbOnly'> & Partial<Pick<RpcParams['thread/turns/list'], 'sortDirection' | 'limit'>> & { threadId?: string; turnId?: string; expectedTurnId?: CodexTurn['id']; input?: CodexInput[]; cursor?: string | null; cwd?: string | string[]; effort?: ReasoningEffort | null; objective?: string; status?: CodexGoal['status'] }
  result?: Json
  error?: { code: number; message: string }
}

const ROOT = '/work/app'
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

class Server extends EventEmitter implements Held {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly requests: Request[] = []
  readonly stdin = new Writable({ write: (chunk: Buffer, _encoding, done) => {
    const request = JSON.parse(chunk.toString()) as Request
    this.requests.push(request)
    if (request.id !== undefined && request.method !== undefined) this.respond(request)
    done()
  } })
  account: 'chatgpt' | 'apiKey' | null = 'chatgpt'
  history: CodexTurn[] = []
  readonly goals = new Map<string, CodexGoal>()
  pauseResume = false
  turnErrors: string[] = []
  resumeErrors: string[] = []
  steerError: string | undefined
  effort: ReasoningEffort = 'high'
  model = 'first'
  developerInstructions: string | null = null
  preview = 'From the terminal'
  name: string | null = null
  legacyList = false
  unindexedThread = false
  resolvedModel: string | undefined
  correctionEfforts: readonly ReasoningEffort[] = ['medium', 'low', 'high']
  next = 0

  reply(id: RpcId, result: object): void {
    this.stdout.write(`${JSON.stringify({ id, result })}\n`)
  }

  event(event: CodexEvent): void {
    this.stdout.write(`${JSON.stringify(event)}\n`)
  }

  respond(request: Request): void {
    const id = request.id ?? 0
    switch (request.method) {
      case 'initialize': this.reply(id, { userAgent: 'geckit/0.159.3' }); return
      case 'config/read': this.reply(id, { config: { developer_instructions: this.developerInstructions } }); return
      case 'account/read': this.reply(id, { account: this.account === 'chatgpt' ? { type: 'chatgpt', planType: 'plus' } : this.account === null ? null : { type: this.account } }); return
      case 'account/rateLimits/read': this.reply(id, { rateLimits: { limitId: 'codex', limitName: null, primary: { usedPercent: 32, windowDurationMins: 10080, resetsAt: 2000000000 }, secondary: null } }); return
      case 'model/list': this.reply(id, request.params?.cursor === 'next' ? { data: [{ model: 'second', displayName: 'Second', description: 'Another model', hidden: false, supportedReasoningEfforts: this.correctionEfforts.map((reasoningEffort) => ({ reasoningEffort, description: reasoningEffort })) }], nextCursor: null } : { data: [{ model: 'first', displayName: 'First', description: 'First model', hidden: false, defaultReasoningEffort: 'low' }, { model: 'hidden', hidden: true }], nextCursor: 'next' }); return
      case 'thread/start':
      case 'thread/fork': this.model = this.resolvedModel ?? request.params?.model ?? this.model; this.reply(id, { thread: { id: `thread-${String(++this.next)}` }, model: this.model, reasoningEffort: this.effort }); return
      case 'thread/resume': {
        const error = this.resumeErrors.shift()
        if (error !== undefined) { this.stdout.write(`${JSON.stringify({ id, error: { code: -32600, message: error } })}\n`); return }
      }
      if (!this.pauseResume) { this.model = this.resolvedModel ?? request.params?.model ?? this.model; this.reply(id, { thread: { id: request.params?.threadId }, model: this.model, reasoningEffort: this.effort }) } return
      case 'thread/list': {
        if (this.legacyList && request.params?.useStateDbOnly === true) {
          this.stdout.write(`${JSON.stringify({ id, error: { code: -32602, message: 'Unsupported listing parameter' } })}\n`)
          return
        }
        if (request.params?.useStateDbOnly !== true) this.unindexedThread = false
        this.reply(id, { data: this.unindexedThread ? [] : [{ id: 'terminal', cwd: ROOT, preview: this.preview, name: this.name, model: 'first', reasoningEffort: this.effort, updatedAt: 100 }], nextCursor: null })
        return
      }
      case 'thread/read': this.reply(id, { thread: { id: request.params?.threadId, model: this.model, reasoningEffort: this.effort } }); return
      case 'thread/goal/get': this.reply(id, { goal: this.goals.get(request.params?.threadId ?? '') ?? null }); return
      case 'thread/goal/set': {
        const threadId = request.params?.threadId ?? ''
        const before = this.goals.get(threadId)
        const goal: CodexGoal = { threadId, objective: request.params?.objective ?? before?.objective ?? '', status: request.params?.status ?? 'active', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 100, updatedAt: 100 }
        this.goals.set(threadId, goal)
        this.reply(id, { goal })
        this.event({ method: 'thread/goal/updated', params: { threadId, turnId: null, goal } })
        return
      }
      case 'thread/goal/clear': {
        const threadId = request.params?.threadId ?? ''
        this.goals.delete(threadId)
        this.reply(id, { cleared: true })
        this.event({ method: 'thread/goal/cleared', params: { threadId } })
        return
      }
      case 'thread/turns/list': this.reply(id, { data: this.history, nextCursor: null }); return
      case 'turn/start': {
        const error = this.turnErrors.shift()
        if (error !== undefined) {
          this.stdout.write(`${JSON.stringify({ id, error: { code: -32600, message: error } })}\n`)
          return
        }
        if (request.params?.effort !== undefined) this.effort = request.params.effort ?? 'low'
        const threadId = request.params?.threadId ?? ''
        const turn: CodexTurn = { id: `turn-${threadId}`, status: 'inProgress', error: null, startedAt: 100, items: [] }
        this.event({ method: 'turn/started', params: { threadId, turn } })
        this.reply(id, { turn })
        return
      }
      case 'turn/interrupt': this.reply(id, {}); this.complete(request.params?.threadId ?? '', 'interrupted'); return
      case 'turn/steer':
        if (this.steerError !== undefined) this.stdout.write(`${JSON.stringify({ id, error: { code: -32600, message: this.steerError } })}\n`)
        else this.reply(id, { turnId: request.params?.expectedTurnId })
        return
      default: this.reply(id, {})
    }
  }

  complete(threadId: string, status: CodexTurn['status'] = 'completed'): void {
    this.event({ method: 'turn/completed', params: { threadId, turn: { id: `turn-${threadId}`, status, error: status === 'failed' ? { message: 'Model failed' } : null, startedAt: 100, items: [] } } })
  }

  kill(): boolean {
    this.stdout.end()
    this.stderr.end()
    this.emit('close')
    return true
  }
}

const providers: CodexSessions[] = []
function setup(): { server: Server; codex: CodexSessions; heard: Heard[] } {
  const server = new Server()
  const codex = new CodexSessions(() => server)
  providers.push(codex)
  return { server, codex, heard: [] }
}

afterEach(() => {
  for (const provider of providers.splice(0)) provider.dispose()
})

type ElicitationParams = Extract<CodexEvent, { method: 'mcpServer/elicitation/request' }>['params']
const accessParams = (threadId = 'terminal'): Extract<ElicitationParams, { requestedSchema: Json }> => ({ threadId, turnId: null, serverName: 'cua_repl', mode: 'form', message: 'Allow Computer Use to use "Mail"?', requestedSchema: { type: 'object', properties: {} }, _meta: null })
const rememberAccess = '{"action":"accept","content":{},"remember":true}'
const acceptAccess = '{"action":"accept","content":{}}'
const accessSetup = async () => {
  const setupResult = setup()
  const driver = setupResult.codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'auto' }, (one) => setupResult.heard.push(one), () => undefined)
  driver.send('Review Mail')
  await tick()
  return { ...setupResult, driver }
}

it('lists and finds nothing, without failing, where Codex is not installed', async () => {
  const codex = new CodexSessions(() => spawn('geckit-test-no-such-codex', [], { stdio: 'pipe' }))
  await expect(codex.list(['/tmp/project'])).resolves.toEqual([])
  await expect(codex.list(['/tmp/project'], true)).rejects.toThrow()
  await expect(codex.search(['/tmp/project'], 'login')).resolves.toEqual([])
  codex.dispose()
})

it('opens the latest 60 Codex messages before the older page arrives and reuses those pages for history', async () => {
  const { codex, server } = setup()
  const id = 'codex:terminal'
  const notes = memoryNotes()
  notes.set(id, { here: true })
  const sessions = new Sessions({ codex, notes, changed: () => undefined, items: () => undefined, notify: () => undefined, account: () => undefined, enabled: () => ['codex'] })
  const view = clientView({ items: (session) => sessions.items(session), queuedPicture: async () => undefined }, ['steps'], () => undefined)
  const turns = Array.from({ length: 70 }, (_value, index): CodexTurn => ({
    id: `turn-${String(index)}`,
    startedAt: null,
    status: 'completed',
    error: null,
    items: [{ type: 'agentMessage', id: `message-${String(index)}`, text: `Message ${String(index)}` }],
  }))
  const respond = server.respond.bind(server)
  let sendOlder: (() => void) | undefined
  vi.spyOn(server, 'respond').mockImplementation((request) => {
    if (request.method !== 'thread/turns/list') { respond(request); return }
    if (request.id === undefined) return
    const reply = (data: CodexTurn[], nextCursor: string | null): void => server.reply(request.id ?? 0, { data: data.reverse(), nextCursor })
    switch (request.params?.cursor) {
      case null: reply(turns.slice(40), 'next'); return
      case 'next': reply(turns.slice(10, 40), 'older'); return
      case 'older': sendOlder = () => reply(turns.slice(0, 10), null); return
    }
  })
  try {
    await sessions.list([ROOT])
    view.methods['link:can'](['steps'])
    const recent = sessions.recentItems(id, TURNS)
    let wholeFinished = false
    const whole = view.methods['chat:turns'](id).then((piece) => { wholeFinished = true; return piece })
    const items = await recent
    expect(items?.map((item) => item.id)).toEqual(turns.slice(10).flatMap((turn) => turn.items.map((item) => `codex:${item.id}`)))
    expect(wholeFinished).toBe(false)
    await vi.waitFor(() => expect(sendOlder).toBeTypeOf('function'))
    sendOlder?.()
    await expect(whole).resolves.toEqual({ items, left: 10 })
    await expect(view.methods['chat:turnsBefore'](id, 'codex:message-10')).resolves.toMatchObject({
      items: turns.slice(0, 10).map((turn) => expect.objectContaining({ id: `codex:${turn.items[0]?.id ?? ''}` })), left: 0,
    })
    expect(server.requests.filter((request) => request.method === 'thread/turns/list').map((request) => request.params)).toMatchObject([
      { cursor: null, sortDirection: 'desc', limit: 30 },
      { cursor: 'next', sortDirection: 'desc', limit: 30 },
      { cursor: 'older', sortDirection: 'desc', limit: 100 },
    ])
  } finally {
    view.dispose()
    sessions.dispose()
  }
})

it('falls back to the ordinary transcript read if Codex rejects newest-first history', async () => {
  const { codex, server } = setup()
  server.history = [{ id: 'turn', startedAt: null, status: 'completed', error: null, items: [{ type: 'agentMessage', id: 'answer', text: 'Answer' }] }]
  const respond = server.respond.bind(server)
  vi.spyOn(server, 'respond').mockImplementation((request) => {
    if (request.params?.sortDirection === 'desc') {
      server.stdout.write(`${JSON.stringify({ id: request.id, error: { code: -32602, message: 'Unsupported direction' } })}\n`)
    } else respond(request)
  })
  const recent = codex.recent(ROOT, 'codex:terminal', TURNS)
  const whole = codex.read(ROOT, 'codex:terminal')

  await expect(recent).resolves.toBeUndefined()
  await expect(whole).resolves.toMatchObject({ items: [{ id: 'codex:answer', text: 'Answer' }] })
  expect(server.requests.filter((request) => request.method === 'thread/turns/list').map((request) => request.params?.sortDirection)).toEqual(['desc', 'asc'])
})

it('discovers unindexed Codex sessions in a background repair and throttles repeated repair', async () => {
  const { codex, server } = setup()
  server.unindexedThread = true
  const notes = memoryNotes()
  notes.set('codex:terminal', { here: true })
  const changed = vi.fn<(rows: readonly ChatSession[]) => void>()
  const sessions = new Sessions({ codex, notes, changed, items: () => undefined, notify: () => undefined, account: () => undefined, enabled: () => ['codex'] })
  try {
    expect(await sessions.list([ROOT])).toEqual([])
    await vi.waitFor(() => expect(changed).toHaveBeenCalledWith([expect.objectContaining({ id: 'codex:terminal' })]))
    await sessions.list([ROOT])
    await tick()
    expect(server.requests.filter((request) => request.method === 'thread/list').map((request) => request.params?.useStateDbOnly)).toEqual([true, undefined, true, true])
  } finally {
    sessions.dispose()
  }
})

it('keeps using the full list on a Codex server that rejects indexed listing', async () => {
  const { codex, server } = setup()
  server.legacyList = true
  const indexed = await codex.list([ROOT], true)
  expect(indexed).toMatchObject([{ id: 'codex:terminal' }])
  expect(await codex.repairList([ROOT], indexed)).toBe(false)
  expect(await codex.list([ROOT], true)).toMatchObject([{ id: 'codex:terminal' }])
  expect(server.requests.filter((request) => request.method === 'thread/list').map((request) => request.params?.useStateDbOnly)).toEqual([true, undefined, undefined])
})

it('keeps an unchanged Codex repair from triggering another board refresh', async () => {
  const { codex, server } = setup()
  const repair = vi.spyOn(codex, 'repairList')
  const sessions = new Sessions({ codex, notes: memoryNotes(), changed: () => undefined, items: () => undefined, notify: () => undefined, account: () => undefined, enabled: () => ['codex'] })
  try {
    await sessions.list([ROOT])
    await vi.waitFor(() => expect(server.requests.filter((request) => request.method === 'thread/list')).toHaveLength(2))
    expect(await repair.mock.results[0]?.value).toBe(false)
    await tick()
    expect(server.requests.filter((request) => request.method === 'thread/list')).toHaveLength(2)
  } finally {
    sessions.dispose()
  }
})

describe('conversation Computer Use access', () => {
  it.each(['accept', 'decline', 'cancel'] as const)('keeps ordinary %s one-time in Auto mode', async (action) => {
    const { server, heard, driver } = await accessSetup()
    server.event({ method: 'mcpServer/elicitation/request', id: 'first', params: accessParams() })
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'asks', ask: 'first', wanted: { kind: 'elicitation', serverName: 'cua_repl', message: accessParams().message, fields: [], rememberAllowed: true } })
    driver.answer('first', JSON.stringify({ action, content: {} }))
    server.event({ method: 'mcpServer/elicitation/request', id: 'repeat', params: accessParams() })
    expect(server.requests.some((one) => one.id === 'repeat' && one.result !== undefined)).toBe(false)
    expect(heard.flatMap((one) => one.signals).filter((one) => one.kind === 'asks').map((one) => one.ask)).toEqual(['first', 'repeat'])
    await driver.end()
  })

  it('silently answers remembered repeats without leaking the choice or retaining pending state', async () => {
    const { server, heard, driver } = await accessSetup()
    server.event({ method: 'mcpServer/elicitation/request', id: 'first', params: accessParams() })
    driver.answer('first', rememberAccess)
    driver.answer('first', '{"action":"decline"}')
    const before = heard.length
    server.event({ method: 'mcpServer/elicitation/request', id: 'repeat', params: { ...accessParams(), turnId: 'next-turn' } })
    server.event({ method: 'serverRequest/resolved', params: { threadId: 'terminal', requestId: 'repeat' } })
    driver.answer('repeat', '{"action":"cancel"}')
    expect(heard).toHaveLength(before)
    expect(server.requests.filter((one) => (one.id === 'first' || one.id === 'repeat') && one.result !== undefined).map((one) => one.result)).toEqual([{ action: 'accept', content: {}, _meta: null }, { action: 'accept', content: {}, _meta: null }])
    await expect(driver.inject?.('Continue checking')).resolves.toBeUndefined()
    await driver.end()
  })

  it('asks for changed apps, servers, modes, schemas and metadata', async () => {
    const { server, heard, driver } = await accessSetup()
    const params = accessParams()
    server.event({ method: 'mcpServer/elicitation/request', id: 'first', params })
    driver.answer('first', rememberAccess)
    const changes: ElicitationParams[] = [
      { ...params, message: 'Allow Computer Use to use "Safari"?' }, { ...params, serverName: 'other' },
      { ...params, mode: 'openai/form', requestedSchema: { type: 'object', properties: {} } },
      { ...params, mode: 'openaiForm', requestedSchema: { type: 'object', properties: {} } },
      { ...params, mode: 'form', requestedSchema: { type: 'object', properties: {}, title: 'Changed confirmation' } },
      { ...params, _meta: { app: 'Mail', scope: { write: false } } },
      { ...params, mode: 'url', url: 'https://example.com/authorize', elicitationId: 'authorization' },
    ]
    for (const [index, changed] of changes.entries()) {
      const id = `changed-${String(index)}`
      server.event({ method: 'mcpServer/elicitation/request', id, params: changed })
      expect(server.requests.some((one) => one.id === id && one.result !== undefined)).toBe(false)
      expect(heard.flatMap((one) => one.signals).some((one) => one.kind === 'asks' && one.ask === id)).toBe(true)
      driver.answer(id, '{"action":"cancel"}')
    }
    await driver.end()
  })

  it('remembers real Computer Use app metadata across calls and turns while asking for changed scopes', async () => {
    const { server, heard, driver } = await accessSetup()
    const meta = {
      callId: 'call_first', codex_approval_kind: 'mcp_tool_call', connector_id: 'computer-use', connector_name: 'Computer Use', persist: ['session', 'always'], riskLevel: 'low',
      'x-codex-turn-metadata': { auto_review_enabled: true, model: 'gpt-6.1-sol', thread_id: 'terminal', turn_id: 'turn-first', workspaces: { '/repo': { has_changes: true } } },
      tool_name: 'get_app_state', tool_params: { app: 'com.geckit.local.e38' }, tool_params_display: [{ display_name: 'App', name: 'app', value: 'GeckIt Local' }],
    }
    const params: ReturnType<typeof accessParams> = { ...accessParams(), message: 'Allow Computer Use to use "GeckIt Local"?', _meta: meta }
    server.event({ method: 'mcpServer/elicitation/request', id: 'first', params })
    driver.answer('first', rememberAccess)
    server.complete('terminal')
    driver.send('Continue')
    await tick()
    const before = heard.length
    const next = { ...meta, callId: 'call_next', tool_name: 'click', 'x-codex-turn-metadata': { ...meta['x-codex-turn-metadata'], turn_id: 'turn-next' } }
    server.event({ method: 'mcpServer/elicitation/request', id: 'repeat', params: { ...params, turnId: 'turn-next', _meta: next } })
    expect(heard).toHaveLength(before)
    expect(server.requests.find((one) => one.id === 'repeat' && one.result !== undefined)?.result).toEqual({ action: 'accept', content: {}, _meta: null })
    const changes: ElicitationParams[] = [
      { ...params, _meta: { ...next, tool_params: { app: 'com.geckit.other' } } },
      { ...params, _meta: { ...next, riskLevel: 'high' } },
      { ...params, _meta: { ...next, scope: { write: true } } },
      { ...params, _meta: { ...next, tool_params: { app: 'com.geckit.local.e38', write: true } } },
      { ...params, _meta: { ...next, connector_id: 'other' } },
      { ...params, serverName: 'other', _meta: next },
      { ...params, requestedSchema: { type: 'object', properties: { approved: { type: 'boolean' } } }, _meta: next },
    ]
    for (const [index, changed] of changes.entries()) {
      const id = `scope-${String(index)}`
      server.event({ method: 'mcpServer/elicitation/request', id, params: changed })
      expect(server.requests.some((one) => one.id === id && one.result !== undefined)).toBe(false)
      expect(heard.flatMap((one) => one.signals).some((one) => one.kind === 'asks' && one.ask === id)).toBe(true)
      driver.answer(id, '{"action":"cancel"}')
    }
    await driver.end()
  })

  it('keeps visible simultaneous requests independent', async () => {
    const { server, heard, driver } = await accessSetup()
    for (const id of ['first', 'simultaneous']) server.event({ method: 'mcpServer/elicitation/request', id, params: accessParams() })
    driver.answer('first', rememberAccess)
    const before = heard.length
    server.event({ method: 'mcpServer/elicitation/request', id: 'subsequent', params: accessParams() })
    expect(heard).toHaveLength(before)
    expect(server.requests.some((one) => one.id === 'simultaneous' && one.result !== undefined)).toBe(false)
    await expect(driver.inject?.('Still waiting')).rejects.toThrow('Answer the assistant')
    driver.answer('simultaneous', '{"action":"decline"}')
    expect(server.requests.find((one) => one.id === 'simultaneous' && one.result !== undefined)?.result).toEqual({ action: 'decline', content: null, _meta: null })
    await expect(driver.inject?.('Proceed')).resolves.toBeUndefined()
    await driver.end()
  })

  it('persists across completed turns and isolates other conversations', async () => {
    const { server, codex, heard, driver } = await accessSetup()
    server.event({ method: 'mcpServer/elicitation/request', id: 'first', params: accessParams() })
    driver.answer('first', rememberAccess)
    server.complete('terminal')
    driver.send('Continue')
    await tick()
    const before = heard.length
    server.event({ method: 'mcpServer/elicitation/request', id: 'next-turn', params: accessParams() })
    expect(heard).toHaveLength(before)
    expect(server.requests.find((one) => one.id === 'next-turn' && one.result !== undefined)?.result).toEqual({ action: 'accept', content: {}, _meta: null })
    const otherHeard: Heard[] = []
    const other = codex.hold({ id: 'codex:other', root: ROOT, resume: true, mode: 'auto' }, (one) => otherHeard.push(one), () => undefined)
    other.send('Review Mail')
    await tick()
    server.event({ method: 'mcpServer/elicitation/request', id: 'other', params: accessParams('other') })
    expect(server.requests.some((one) => one.id === 'other' && one.result !== undefined)).toBe(false)
    expect(otherHeard.flatMap((one) => one.signals).some((one) => one.kind === 'asks' && one.ask === 'other')).toBe(true)
    await other.end()
    await driver.end()
  })

  it('clears on Stop and ignores stale answers', async () => {
    const { server, heard, driver } = await accessSetup()
    server.event({ method: 'mcpServer/elicitation/request', id: 'first', params: accessParams() })
    driver.answer('first', rememberAccess)
    server.event({ method: 'mcpServer/elicitation/request', id: 'different', params: { ...accessParams(), message: 'Allow Computer Use to use "Safari"?' } })
    driver.stop()
    driver.answer('different', rememberAccess)
    await tick()
    driver.send('Continue')
    await tick()
    server.event({ method: 'mcpServer/elicitation/request', id: 'after-stop', params: accessParams() })
    expect(server.requests.some((one) => one.id === 'after-stop' && one.result !== undefined)).toBe(false)
    expect(heard.flatMap((one) => one.signals).some((one) => one.kind === 'asks' && one.ask === 'after-stop')).toBe(true)
    expect(server.requests.filter((one) => one.id === 'different' && one.result !== undefined).map((one) => one.result)).toEqual([{ action: 'cancel', content: null, _meta: null }])
    await driver.end()
  })

  it('clears on driver end when the same conversation reopens', async () => {
    const { server, codex, driver } = await accessSetup()
    server.event({ method: 'mcpServer/elicitation/request', id: 'first', params: accessParams() })
    driver.answer('first', rememberAccess)
    await driver.end()
    const heard: Heard[] = []
    const reopened = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'auto' }, (one) => heard.push(one), () => undefined)
    reopened.send('Continue')
    await tick()
    server.event({ method: 'mcpServer/elicitation/request', id: 'reopened', params: accessParams() })
    expect(server.requests.some((one) => one.id === 'reopened' && one.result !== undefined)).toBe(false)
    expect(heard.flatMap((one) => one.signals).some((one) => one.kind === 'asks' && one.ask === 'reopened')).toBe(true)
    await reopened.end()
  })

  it('clears on disconnect before the same conversation reconnects', async () => {
    const firstServer = new Server()
    const secondServer = new Server()
    let connected = false
    const codex = new CodexSessions(() => { const server = connected ? secondServer : firstServer; connected = true; return server })
    providers.push(codex)
    const first = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'auto' }, () => undefined, () => undefined)
    first.send('Review Mail')
    await tick()
    firstServer.event({ method: 'mcpServer/elicitation/request', id: 'first', params: accessParams() })
    first.answer('first', rememberAccess)
    firstServer.kill()
    const heard: Heard[] = []
    const reopened = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'auto' }, (one) => heard.push(one), () => undefined)
    reopened.send('Continue')
    await tick()
    secondServer.event({ method: 'mcpServer/elicitation/request', id: 'reconnected', params: accessParams() })
    expect(secondServer.requests.some((one) => one.id === 'reconnected' && one.result !== undefined)).toBe(false)
    expect(heard.flatMap((one) => one.signals).some((one) => one.kind === 'asks' && one.ask === 'reconnected')).toBe(true)
    await reopened.end()
  })

  it('rejects invalid or ineligible remembering without a grant', async () => {
    const { server, driver } = await accessSetup()
    server.event({ method: 'mcpServer/elicitation/request', id: 'first', params: accessParams() })
    for (const invalid of ['{"action":"decline","remember":true}', '{"action":"cancel","remember":true}', '{"action":"accept","content":{"scope":"all"},"remember":true}', '{"action":"accept","content":{},"remember":"true"}']) driver.answer('first', invalid)
    expect(server.requests.some((one) => one.id === 'first' && one.result !== undefined)).toBe(false)
    driver.answer('first', acceptAccess)
    server.event({ method: 'mcpServer/elicitation/request', id: 'repeat', params: accessParams() })
    expect(server.requests.some((one) => one.id === 'repeat' && one.result !== undefined)).toBe(false)
    server.event({ method: 'mcpServer/elicitation/request', id: 'ineligible', params: { ...accessParams(), serverName: 'other' } })
    driver.answer('ineligible', rememberAccess)
    expect(server.requests.some((one) => one.id === 'ineligible' && one.result !== undefined)).toBe(false)
    await driver.end()
  })
})

describe('Codex app-server', () => {
  it.each(['\u2028', '\u2029'])('reopens history containing a Unicode separator %j', async (separator) => {
    const { server, codex } = setup()
    const text = `Before${separator}После 🦎`
    server.history = [{ id: 'old', startedAt: 100, status: 'completed', error: null, items: [{ type: 'agentMessage', id: 'answer', text }] }]
    expect((await codex.read(ROOT, 'codex:terminal'))?.items).toContainEqual({ kind: 'theirs', id: 'codex:answer', text })
  })

  it('preserves Unicode in fragmented replies and batched streaming events', async () => {
    const { server, codex, heard } = setup()
    server.reply = (id, result) => {
      const bytes = Buffer.from(`${JSON.stringify({ id, result })}\r\n`)
      for (let at = 0; at < bytes.length; at++) server.stdout.write(bytes.subarray(at, at + 1))
    }
    const text = 'Before\u2028После\u2029🦎'
    server.history = [{ id: 'old', startedAt: 100, status: 'completed', error: null, items: [{ type: 'agentMessage', id: 'answer', text }] }]
    expect((await codex.read(ROOT, 'codex:terminal'))?.items).toContainEqual({ kind: 'theirs', id: 'codex:answer', text })
    const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Continue')
    await tick()
    const events: CodexEvent[] = [
      { method: 'item/agentMessage/delta', params: { threadId: 'terminal', itemId: 'reply', delta: text } },
      { method: 'item/agentMessage/delta', params: { threadId: 'terminal', itemId: 'reply', delta: ' Done' } },
    ]
    server.stdout.write(events.map((event) => JSON.stringify(event)).join('\n') + '\n')
    expect(heard.flatMap((one) => one.items)).toContainEqual({ kind: 'theirs', id: 'codex:reply', text: `${text} Done` })
    await driver.end()
  })

  it('delivers MCP screenshots during a live turn and again when history is reopened', async () => {
    const { server, heard, driver, codex } = await accessSetup()
    const item = { type: 'mcpToolCall' as const, id: 'screenshot', server: 'playwright', tool: 'screenshot', arguments: {}, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' }] }, status: 'completed', error: null }
    server.event({ method: 'item/completed', params: { threadId: 'terminal', item } })
    const expected = { id: 'codex:screenshot', images: [{ media: 'image/png', data: 'aGVsbG8=' }] }
    expect(heard.flatMap((one) => one.items)).toContainEqual(expect.objectContaining(expected))
    server.history = [{ id: 'old', startedAt: 100, status: 'completed', error: null, items: [item] }]
    expect((await codex.read(ROOT, 'codex:terminal'))?.items).toContainEqual(expect.objectContaining(expected))
    await driver.end()
  })

  it('passes only a common source guide pointer to new, cloned and resumed threads while preserving user input', async () => {
    vi.stubEnv('GECKIT_SOURCE_CODEX_GUIDE', '/isolated/source data/GECKIT-CODEX.md')
    const { server, codex, heard } = setup()
    try {
      const original = await codex.create(ROOT, 'auto', 'first')
      await codex.create(ROOT, 'manual', 'second', { from: original, at: 'last-turn' })
      const driver = codex.hold({ id: 'codex:existing', root: ROOT, resume: true, mode: 'auto' }, (one) => heard.push(one), () => undefined)
      await tick()
      const threads = server.requests.filter((one) => one.method === 'thread/start' || one.method === 'thread/fork' || one.method === 'thread/resume')
      expect(threads.map((one) => one.method)).toEqual(['thread/start', 'thread/fork', 'thread/resume'])
      for (const request of threads) expect(request.params?.developerInstructions).toBe('Read "/isolated/source data/GECKIT-CODEX.md" for this copy\'s current GeckIt instructions and employee lookup rules.')
      expect(server.requests.some((one) => one.method === 'turn/start')).toBe(false)
      driver.send('Create an Instagram reel')
      await tick()
      expect(server.requests.find((one) => one.method === 'turn/start')?.params?.input).toEqual([{ type: 'text', text: 'Create an Instagram reel', text_elements: [] }])
      await driver.end()
    } finally { vi.unstubAllEnvs() }
  })

  it('explicitly clears the stored source guide when resuming or cloning after instructions are disabled', async () => {
    vi.stubEnv('GECKIT_SOURCE_CODEX_GUIDE', '/isolated/source/GECKIT-CODEX.md')
    const { server, codex, heard } = setup()
    try {
      const original = await codex.create(ROOT, 'auto')
      expect(server.requests.find((one) => one.method === 'thread/start')?.params?.developerInstructions).toContain('GECKIT-CODEX.md')
      vi.stubEnv('GECKIT_SOURCE_CODEX_GUIDE', '')
      const driver = codex.hold({ id: 'codex:existing', root: ROOT, resume: true, mode: 'auto' }, (one) => heard.push(one), () => undefined)
      await tick()
      await codex.create(ROOT, 'auto', undefined, { from: original })
      await codex.create(ROOT, 'auto')
      for (const method of ['thread/resume', 'thread/fork', 'thread/start']) expect(server.requests.findLast((one) => one.method === method)?.params?.developerInstructions).toBe('')
      expect(server.requests.some((one) => one.method === 'turn/start')).toBe(false)
      expect(codexOptions(ROOT, 'plan', undefined, false).developerInstructions).toBeUndefined()
      await driver.end()
      vi.stubEnv('GECKIT_SOURCE_CODEX_GUIDE', undefined)
      expect(codexOptions(ROOT, 'auto').developerInstructions).toBeUndefined()
    } finally { vi.unstubAllEnvs() }
  })

  it('preserves effective project developer instructions while enabling and disabling the source guide', async () => {
    vi.stubEnv('GECKIT_SOURCE_CODEX_GUIDE', '/isolated/source/GECKIT-CODEX.md')
    const { server, codex, heard } = setup()
    server.developerInstructions = 'Keep the configured project developer instructions.'
    try {
      const original = await codex.create(ROOT, 'auto')
      const started = server.requests.find((one) => one.method === 'thread/start')?.params?.developerInstructions
      expect(started).toBe(`${server.developerInstructions}\n\nRead "/isolated/source/GECKIT-CODEX.md" for this copy's current GeckIt instructions and employee lookup rules.`)
      vi.stubEnv('GECKIT_SOURCE_CODEX_GUIDE', '')
      const driver = codex.hold({ id: 'codex:existing', root: ROOT, resume: true, mode: 'auto' }, (one) => heard.push(one), () => undefined)
      await tick()
      await codex.create(ROOT, 'auto', undefined, { from: original })
      for (const method of ['thread/resume', 'thread/fork']) expect(server.requests.findLast((one) => one.method === method)?.params?.developerInstructions).toBe(server.developerInstructions)
      const reads = server.requests.filter((one) => one.method === 'config/read')
      expect(reads).toHaveLength(3)
      for (const request of reads) expect(request.params).toEqual({ cwd: ROOT, includeLayers: false })
      expect(server.requests.some((one) => one.method === 'turn/start')).toBe(false)
      await driver.end()
      vi.stubEnv('GECKIT_SOURCE_CODEX_GUIDE', undefined)
      const before = reads.length
      await codex.create(ROOT, 'auto')
      expect(server.requests.filter((one) => one.method === 'config/read')).toHaveLength(before)
      expect(server.requests.findLast((one) => one.method === 'thread/start')?.params?.developerInstructions).toBeUndefined()
    } finally { vi.unstubAllEnvs() }
  })

  it('excludes the source guide from the tool-disabled ephemeral text editor', async () => {
    vi.stubEnv('GECKIT_SOURCE_CODEX_GUIDE', '/isolated/source/GECKIT-CODEX.md')
    const { server, codex } = setup()
    try {
      const answer = codex.correct('teh cat', 'Fix spelling.', 'first')
      await tick()
      expect(server.requests.find((one) => one.method === 'thread/start')?.params?.developerInstructions).toBeUndefined()
      expect(server.requests.find((one) => one.method === 'turn/start')?.params?.input).toEqual([{ type: 'text', text: 'Fix spelling.\n\nteh cat', text_elements: [] }])
      server.event({ method: 'item/completed', params: { threadId: 'thread-1', item: { type: 'agentMessage', id: 'answer', text: 'the cat', phase: 'final_answer' } } })
      server.complete('thread-1')
      expect(await answer).toEqual({ ok: true, text: 'the cat' })
    } finally { vi.unstubAllEnvs() }
  })

  it('shows first-prompt work links for existing renamed sessions without reading history', async () => {
    const { server, codex } = setup()
    server.preview = 'Check https://acme.atlassian.net/browse/OPS-12 and https://code.example.org/team/app/-/merge_requests/42'
    server.name = 'A renamed conversation'
    const notes = memoryNotes()
    notes.set('codex:terminal', { shown: true })
    const sessions = new Sessions({ codex, notes, changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    try {
      const row = (await sessions.list([ROOT])).find((one) => one.id === 'codex:terminal')
      expect(row?.title).toBe('A renamed conversation')
      expect(row?.workItems?.map((one) => one.label)).toEqual(['OPS-12', '!42'])
      expect(row?.work?.label).toBe('OPS-12')
      expect(server.requests.some((one) => one.method === 'thread/turns/list')).toBe(false)
    } finally { sessions.dispose() }
  })
  it('pauses a native goal as control without starting or resuming a model turn', async () => {
    const { server, codex } = setup()
    await codex.setGoal('codex:terminal', 'Tests pass')
    server.requests.splice(0)
    await codex.pauseGoal('codex:terminal')
    expect(server.goals.get('terminal')).toMatchObject({ objective: 'Tests pass', status: 'paused' })
    expect(server.requests.map((one) => one.method)).toEqual(['thread/goal/set'])
    expect(server.requests[0]?.params).toEqual({ threadId: 'terminal', status: 'paused' })
    server.requests.splice(0)
    await codex.resumeGoal('codex:terminal')
    expect(server.goals.get('terminal')).toMatchObject({ objective: 'Tests pass', status: 'active' })
    expect(server.requests.map((one) => one.method)).toEqual(['thread/goal/set'])
    expect(server.requests[0]?.params).toEqual({ threadId: 'terminal', status: 'active' })
  })

  it('steers the exact active turn with images and shell context without starting or interrupting', async () => {
    const { server, codex, heard } = setup()
    const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'auto', model: 'second', reasoning: 'high' }, (one) => heard.push(one), () => undefined)
    driver.send('Original')
    await tick()
    await driver.inject?.('Guidance', [{ media: 'image/png', data: 'AAAA' }], ['Shell context'])
    expect(server.requests.find((one) => one.method === 'turn/steer')?.params).toEqual({ threadId: 'terminal', expectedTurnId: 'turn-terminal', input: [{ type: 'text', text: 'Shell context\n\nGuidance', text_elements: [] }, { type: 'image', url: 'data:image/png;base64,AAAA' }] })
    expect(server.requests.filter((one) => one.method === 'turn/start')).toHaveLength(1)
    expect(server.requests.some((one) => one.method === 'turn/interrupt')).toBe(false)
    expect(heard.flatMap((one) => one.signals).filter((one) => one.kind === 'ended')).toHaveLength(0)
    server.complete('terminal')
    await expect(driver.inject?.('Too late')).rejects.toThrow('no longer working')
    await driver.end()
  })

  it('ignores a completed previous native turn while the current retry remains steerable', async () => {
    const { server, codex, heard } = setup()
    const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Retry current work')
    await tick()
    const fresh: CodexTurn = { id: 'fresh-turn', status: 'inProgress', error: null, startedAt: 200, items: [] }
    server.event({ method: 'turn/started', params: { threadId: 'terminal', turn: fresh } })
    server.event({ method: 'turn/completed', params: { threadId: 'terminal', turn: { ...fresh, id: 'old-turn', status: 'failed', error: { message: 'Old failure' } } } })
    expect(heard.flatMap((one) => one.signals).filter((one) => one.kind === 'ended')).toEqual([])
    await expect(driver.inject?.('Correct current turn')).resolves.toBeUndefined()
    expect(server.requests.findLast((one) => one.method === 'turn/steer')?.params?.expectedTurnId).toBe('fresh-turn')
    await driver.end()
  })

  it('rejects steering while native approval awaits and after stopping or disconnecting', async () => {
    const { server, codex, heard } = setup()
    const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Original')
    await tick()
    server.event({ method: 'item/commandExecution/requestApproval', id: 'approval', params: { threadId: 'terminal', itemId: 'command', command: 'ls' } })
    await expect(driver.inject?.('Guidance')).rejects.toThrow('Answer the assistant')
    driver.stop()
    await expect(driver.inject?.('Guidance')).rejects.toThrow('no longer working')
    server.kill()
    await expect(driver.inject?.('Guidance')).rejects.toThrow('no longer working')
    expect(server.requests.some((one) => one.method === 'turn/steer')).toBe(false)
  })

  it('propagates a steer rejection without restarting or interrupting the turn', async () => {
    const { server, codex, heard } = setup()
    const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Original')
    await tick()
    server.steerError = 'Expected turn is no longer active'
    await expect(driver.inject?.('Guidance')).rejects.toThrow(server.steerError)
    expect(server.requests.filter((one) => one.method === 'turn/start')).toHaveLength(1)
    expect(server.requests.some((one) => one.method === 'turn/interrupt')).toBe(false)
    expect(heard.flatMap((one) => one.signals).some((one) => one.kind === 'ended')).toBe(false)
    await driver.end()
  })

  it('resumes an unloaded thread and retries the same message once', async () => {
    const { server, codex, heard } = setup()
    const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'auto', model: 'second', reasoning: 'high' }, (one) => heard.push(one), () => undefined)
    driver.send('First')
    await tick()
    server.complete('terminal')
    server.turnErrors.push('thread not found: terminal')
    driver.send('Continue', [{ media: 'image/png', data: 'AAAA' }], ['Earlier shell output'])
    await tick()
    const turns = server.requests.filter((one) => one.method === 'turn/start')
    expect(turns).toHaveLength(3)
    expect(turns[2]?.params).toEqual(turns[1]?.params)
    expect(turns[2]?.params).toMatchObject({ threadId: 'terminal', model: 'second', effort: 'high', approvalsReviewer: 'auto_review', input: [{ type: 'text', text: 'Earlier shell output\n\nContinue', text_elements: [] }, { type: 'image', url: 'data:image/png;base64,AAAA' }] })
    expect(server.requests.filter((one) => one.method === 'thread/resume')).toHaveLength(2)
    expect(server.requests.some((one) => one.method === 'thread/start')).toBe(false)
    server.complete('terminal')
    expect(heard.flatMap((one) => one.signals).filter((one) => one.kind === 'ended')).toEqual([{ kind: 'ended', how: 'done' }, { kind: 'ended', how: 'done' }])
    await driver.end()
  })

  it('waits while another Codex still holds the thread, then sends the message', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      const { server, codex, heard } = setup()
      server.resumeErrors.push('thread terminal already has an active writer', 'thread terminal already has an active writer')
      const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
      driver.send('Continue')
      for (let round = 0; round < 3; round += 1) {
        for (let wait = 0; wait < 10; wait += 1) await tick()
        await vi.advanceTimersByTimeAsync(2_000)
      }
      for (let wait = 0; wait < 10; wait += 1) await tick()
      expect(server.requests.filter((one) => one.method === 'thread/resume')).toHaveLength(3)
      expect(server.requests.filter((one) => one.method === 'turn/start')).toHaveLength(1)
      const signals = heard.flatMap((one) => one.signals)
      expect(signals).toContainEqual({ kind: 'retry', text: 'Another Codex still has this conversation open. Waiting for it to let go.' })
      expect(signals).toContainEqual({ kind: 'retry', text: undefined })
      expect(signals.some((one) => one.kind === 'ended')).toBe(false)
      await driver.end()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['thread not found: another-thread', 'Model failed'])('does not retry a turn rejected with "%s"', async (error) => {
    const { server, codex, heard } = setup()
    server.turnErrors.push(error)
    const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Continue')
    await tick()
    expect(server.requests.filter((one) => one.method === 'turn/start')).toHaveLength(1)
    expect(server.requests.filter((one) => one.method === 'thread/resume')).toHaveLength(1)
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'ended', how: 'failed', text: error })
    await driver.end()
  })

  it('reports failure when the resumed thread still rejects the message', async () => {
    const { server, codex, heard } = setup()
    server.turnErrors.push('thread not found: terminal', 'thread not found: terminal')
    const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Continue')
    await tick()
    expect(server.requests.filter((one) => one.method === 'turn/start')).toHaveLength(2)
    expect(server.requests.filter((one) => one.method === 'thread/resume')).toHaveLength(2)
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'ended', how: 'failed', text: 'thread not found: terminal' })
    await driver.end()
  })

  it('does not resend a stopped message after resuming an unloaded thread', async () => {
    const { server, codex, heard } = setup()
    const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    await tick()
    server.pauseResume = true
    server.turnErrors.push('thread not found: terminal')
    driver.send('Continue')
    await tick()
    driver.stop()
    const resumed = server.requests.filter((one) => one.method === 'thread/resume').at(-1)
    expect(resumed?.id).toBeDefined()
    server.reply(resumed?.id ?? 0, { thread: { id: 'terminal' }, model: 'first' })
    await tick()
    expect(server.requests.filter((one) => one.method === 'turn/start')).toHaveLength(1)
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'ended', how: 'stopped' })
    await driver.end()
  })

  it('corrects text in an ephemeral thread and returns only the final answer', async () => {
    const { server, codex } = setup()
    const answer = codex.correct('teh cat', 'Fix grammar. Output only the text.', 'second')
    await tick()
    expect(server.requests.find((one) => one.method === 'thread/start')?.params).toMatchObject({ ephemeral: true, model: 'second', sandbox: 'read-only', config: { web_search: 'disabled', features: { shell_tool: false, unified_exec: false } } })
    expect(server.requests.find((one) => one.method === 'turn/start')?.params?.input?.[0]).toMatchObject({ type: 'text', text: 'Fix grammar. Output only the text.\n\nteh cat' })
    expect(server.requests.find((one) => one.method === 'turn/start')?.params?.effort).toBe('low')
    server.event({ method: 'item/completed', params: { threadId: 'thread-1', item: { type: 'agentMessage', id: 'commentary', text: 'Correcting the spelling.', phase: 'commentary' } } })
    server.event({ method: 'item/agentMessage/delta', params: { threadId: 'thread-1', itemId: 'answer', delta: 'the cat' } })
    server.complete('thread-1')
    expect(await answer).toEqual({ ok: true, text: 'the cat' })
    expect(server.requests.find((one) => one.method === 'thread/unsubscribe')?.params?.threadId).toBe('thread-1')
    expect(server.requests.some((one) => one.method === 'thread/delete')).toBe(false)
  })

  it.each([
    { model: 'second', levels: ['high', 'minimal', 'medium'], expected: 'minimal' },
    { model: '', levels: ['high', 'low', 'medium'], expected: 'low' },
    { model: 'alias', levels: ['low', 'none', 'high'], expected: 'none' },
  ] satisfies readonly { model: string; levels: readonly ReasoningEffort[]; expected: ReasoningEffort }[])('uses $expected reasoning for corrections with model "$model"', async ({ model, levels, expected }) => {
    const { server, codex } = setup()
    server.resolvedModel = 'second'
    server.correctionEfforts = levels
    const answer = codex.correct('teh cat', 'Fix it.', model)
    await tick()
    expect(server.requests.find((one) => one.method === 'turn/start')?.params?.effort).toBe(expected)
    server.event({ method: 'item/completed', params: { threadId: 'thread-1', item: { type: 'agentMessage', id: 'answer', text: 'the cat' } } })
    server.complete('thread-1')
    expect(await answer).toEqual({ ok: true, text: 'the cat' })
  })

  it('queues corrections and gives each a fresh temporary conversation', async () => {
    const { server, codex } = setup()
    const first = codex.correct('one', 'Fix it.', '')
    const second = codex.correct('two', 'Fix it.', '')
    await tick()
    expect(server.requests.filter((one) => one.method === 'thread/start')).toHaveLength(1)
    server.event({ method: 'item/completed', params: { threadId: 'thread-1', item: { type: 'agentMessage', id: 'first', text: 'First' } } })
    server.complete('thread-1')
    expect(await first).toEqual({ ok: true, text: 'First' })
    await tick()
    expect(server.requests.filter((one) => one.method === 'thread/start')).toHaveLength(2)
    server.event({ method: 'item/completed', params: { threadId: 'thread-2', item: { type: 'agentMessage', id: 'second', text: 'Second' } } })
    server.complete('thread-2')
    expect(await second).toEqual({ ok: true, text: 'Second' })
  })

  it('refuses API-key corrections and recovers after a timed-out correction', async () => {
    const { server, codex } = setup()
    server.account = 'apiKey'
    expect(await codex.correct('text', 'Fix it.', '')).toMatchObject({ ok: false })
    expect(server.requests.some((one) => one.method === 'thread/start')).toBe(false)
    server.account = 'chatgpt'
    const failed = codex.correct('one', 'Fix it.', '', 5)
    expect(await failed).toEqual({ ok: false, error: 'Codex did not answer in time' })
    expect(server.requests.some((one) => one.method === 'turn/interrupt')).toBe(true)
    const recovered = codex.correct('two', 'Fix it.', '')
    await tick()
    server.event({ method: 'item/completed', params: { threadId: 'thread-2', item: { type: 'agentMessage', id: 'answer', text: 'Recovered' } } })
    server.complete('thread-2')
    expect(await recovered).toEqual({ ok: true, text: 'Recovered' })
  })

  it('reports the resolved model instead of the requested alias', async () => {
    const { server, codex, heard } = setup()
    server.resolvedModel = 'second'
    const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'manual', model: 'alias' }, (one) => heard.push(one), () => undefined)
    driver.send('Continue')
    await tick()
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'started', session: 'codex:terminal', model: 'second', key: false, mode: 'manual', reasoning: 'high' })
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'model', model: 'second' })
    await driver.end()
  })

  it('refreshes the displayed model from the native configuration after sending', async () => {
    const { server, codex } = setup()
    const notes = memoryNotes()
    notes.set('codex:terminal', { shown: true })
    const sessions = new Sessions({ codex, notes, changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    expect((await sessions.list([ROOT]))[0]?.model).toBe('first')
    await sessions.send({ session: 'codex:terminal', root: ROOT, mode: 'manual', text: 'Continue' })
    await tick()
    expect((await sessions.list([ROOT]))[0]?.model).toBe('first')
    server.complete('terminal')
    await tick()
    server.model = 'second'
    await sessions.send({ session: 'codex:terminal', root: ROOT, mode: 'manual', text: 'Continue again' })
    await tick()
    expect((await sessions.list([ROOT]))[0]?.model).toBe('second')
    sessions.dispose()
  })

  it('keeps the resumed reasoning level when no new choice was made', async () => {
    const { server, codex, heard } = setup()
    const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Continue')
    await tick()
    expect(server.requests.find((one) => one.method === 'turn/start')?.params).not.toHaveProperty('effort')
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'reasoning', effort: 'high' })
    await driver.end()
  })

  it('selects the saved reasoning level and persists an explicit switch to Default', async () => {
    const { server, codex } = setup()
    const notes = memoryNotes()
    notes.set('codex:terminal', { shown: true })
    const sessions = new Sessions({ codex, notes, changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    expect((await sessions.list([ROOT]))[0]).toMatchObject({ reasoning: 'high', actualReasoning: 'high' })
    await sessions.send({ session: 'codex:terminal', root: ROOT, mode: 'manual', text: 'Use Default', reasoning: '' })
    await tick()
    expect(server.requests.find((one) => one.method === 'turn/start')?.params?.effort).toBe('low')
    expect(notes.all()['codex:terminal']?.reasoning).toBe('')
    expect((await sessions.list([ROOT]))[0]).toMatchObject({ reasoning: '', actualReasoning: 'low' })
    sessions.dispose()
  })

  it('reports saved reasoning and reads the effective level after starting a turn', async () => {
    const { codex, heard } = setup()
    expect((await codex.list([ROOT]))[0]?.actualReasoning).toBe('high')
    const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'manual', reasoning: 'low' }, (one) => heard.push(one), () => undefined)
    driver.send('Continue')
    await tick()
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'started', session: 'codex:terminal', model: 'first', key: false, mode: 'manual', reasoning: 'high' })
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'reasoning', effort: 'low' })
    await driver.end()
  })

  it('connects to a running daemon and disconnects without stopping it', async () => {
    if (process.platform === 'win32') return
    const home = await mkdtemp(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'geckit-codex-'))
    await mkdir(join(home, 'app-server-control'))
    const http = createServer()
    const sockets = new WebSocketServer({ server: http })
    const connections: Server[] = []
    sockets.on('connection', (socket) => {
      const server = new Server()
      connections.push(server)
      server.stdout.on('data', (data: Buffer) => socket.send(data.toString().trim()))
      socket.on('message', (data) => server.stdin.write(data.toString()))
    })
    await new Promise<void>((resolve) => http.listen(join(home, 'app-server-control', 'app-server-control.sock'), resolve))
    vi.stubEnv('CODEX_HOME', home)
    const first = new CodexSessions()
    const second = new CodexSessions()
    try {
      expect(await first.account()).toMatchObject({ here: true, signedIn: true, provider: 'codex' })
      first.dispose()
      expect(await second.account()).toMatchObject({ here: true, signedIn: true, provider: 'codex' })
      expect(connections).toHaveLength(2)
      expect(connections.every((server) => server.requests[0]?.method === 'initialize')).toBe(true)
    } finally {
      first.dispose()
      second.dispose()
      vi.unstubAllEnvs()
      for (const socket of sockets.clients) socket.terminate()
      await new Promise<void>((resolve) => sockets.close(() => resolve()))
      await new Promise<void>((resolve) => http.close(() => resolve()))
      await rm(home, { recursive: true })
    }
  })

  it('ends a turn stopped by the plan usage limit as a limit, with when the spent window resets', async () => {
    const { server, codex, heard } = setup()
    const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Work')
    await tick()
    server.event({ method: 'account/rateLimits/updated', params: { rateLimits: { limitId: 'codex', limitName: null, primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 2000000000 }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 2100000000 } } } })
    server.event({ method: 'turn/completed', params: { threadId: 'terminal', turn: { id: 'turn-terminal', status: 'failed', error: { message: "You've hit your usage limit.", codexErrorInfo: 'usageLimitExceeded' }, startedAt: 100, items: [] } } })
    expect(heard.flatMap((one) => one.signals).filter((one) => one.kind === 'ended')).toEqual([{ kind: 'ended', how: 'limit', text: "You've hit your usage limit.", resetsAt: 2000000000 * 1000 }])
    await driver.end()
  })

  it('keeps other failed turns as failures', async () => {
    const { server, codex, heard } = setup()
    const driver = codex.hold({ id: 'codex:terminal', root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Work')
    await tick()
    server.event({ method: 'turn/completed', params: { threadId: 'terminal', turn: { id: 'turn-terminal', status: 'failed', error: { message: 'Too fast', codexErrorInfo: 'rateLimitExceeded' }, startedAt: 100, items: [] } } })
    expect(heard.flatMap((one) => one.signals).filter((one) => one.kind === 'ended')).toEqual([{ kind: 'ended', how: 'failed', text: 'Too fast' }])
    await driver.end()
  })

  it('reports quota windows and applies live quota updates without a thread ID', async () => {
    const server = new Server()
    const updates: object[] = []
    const codex = new CodexSessions(() => server, (account) => updates.push(account))
    providers.push(codex)
    const account = await codex.account()
    expect(account.limits?.[0]?.primary).toEqual({ usedPercent: 32, windowDurationMins: 10080, resetsAt: 2000000000 })
    server.event({ method: 'account/rateLimits/updated', params: { rateLimits: { limitId: 'codex', limitName: null, primary: null, secondary: { usedPercent: 80, windowDurationMins: 300, resetsAt: null } } } })
    expect(updates.at(-1)).toMatchObject({ provider: 'codex', limits: [{ primary: null, secondary: { usedPercent: 80, resetsAt: null } }] })
  })
  it('initializes once, reads the ChatGPT account and paginates the model catalog', async () => {
    const { server, codex } = setup()
    const account = await codex.account()
    expect(account).toMatchObject({ here: true, signedIn: true, provider: 'codex', plan: 'plus', program: { version: '0.159.3' } })
    expect(planLine(account)).toBe('Your ChatGPT plus plan')
    expect(programLine(account)).toBe('Codex 0.159.3')
    expect((await codex.models())?.map((model) => model.value)).toEqual(['first', 'second'])
    expect(server.requests.filter((one) => one.method === 'initialize')).toHaveLength(1)
    expect(server.requests[1]?.method).toBe('initialized')
  })

  it('refuses to create a conversation with a key or without a sign-in', async () => {
    const { server, codex } = setup()
    for (const account of ['apiKey', null] as const) {
      server.account = account
      await expect(codex.create(ROOT, 'auto')).rejects.toThrow('ChatGPT plan')
    }
    expect(server.requests.some((one) => one.method === 'thread/start')).toBe(false)
  })

  it('refuses to resume a conversation when the shared daemon uses an API key', async () => {
    const { server, codex, heard } = setup()
    server.account = 'apiKey'
    const driver = codex.hold({ id: 'codex:existing', root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Continue')
    await tick()
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'ended', how: 'failed', text: 'Sign in with your ChatGPT plan: run codex login in a terminal.' })
    expect(server.requests.some((one) => one.method === 'thread/resume' || one.method === 'turn/start')).toBe(false)
    await driver.end()
  })

  it('deletes a queued thread before Codex has written its first turn', async () => {
    const { server, codex } = setup()
    const id = await codex.create(ROOT, 'manual')
    expect(await codex.delete(id)).toBe(true)
    expect(server.requests.some((one) => one.method === 'thread/delete')).toBe(false)
    expect(server.requests.find((one) => one.method === 'thread/unsubscribe')?.params?.threadId).toBe(id.slice(6))
  })

  it('clears Manager native context with deletion and a fresh thread instead of resuming old history', async () => {
    const { server, codex } = setup()
    const directory = await mkdtemp(join(tmpdir(), 'geckit-manager-native-history-'))
    const notes = memoryNotes()
    const current: { manager?: Manager } = {}
    const settings = { ...DEFAULT_SETTINGS, chatProviders: ['codex'] as const, chatProvider: 'codex' as const, projects: [ROOT], vpnIpCheck: false }
    const sessions = new Sessions({ codex, notes, changed: (rows) => current.manager?.observeSessions(rows), items: () => undefined, account: () => undefined, notify: () => undefined, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    const manager = new Manager({ directory, sessions, notes, settings: () => settings, saveSettings: () => settings, cli: async () => '{}' })
    current.manager = manager
    try {
      await manager.configure({ enabled: true, provider: 'codex' })
      const old = await manager.send('Private old context')
      await tick()
      const next = await manager.history({ id: 'main', session: old, action: 'clear' })
      const fresh = next.session?.id ?? ''
      expect(fresh).not.toBe(old)
      expect(server.requests.some((one) => one.method === 'thread/delete' && one.params?.threadId === old.slice(6))).toBe(true)
      const at = server.requests.length
      await manager.sendApp({ id: 'fresh-native-input', session: fresh, text: 'Fresh independent instruction' })
      await tick()
      const dispatched = server.requests.slice(at)
      expect(dispatched.some((one) => one.method === 'thread/resume' && one.params?.threadId === old.slice(6))).toBe(false)
      expect(dispatched.filter((one) => one.method === 'turn/start').map((one) => one.params?.threadId)).toEqual([fresh.slice(6)])
      expect(JSON.stringify(dispatched)).not.toContain('Private old context')
    } finally { manager.dispose(); sessions.dispose(); await rm(directory, { recursive: true, force: true }) }
  })

  it('unsubscribes a queued native thread through Sessions removal while prepared copies stay host-only', async () => {
    const { server, codex } = setup()
    const notes = memoryNotes()
    const sessions = new Sessions({ codex, notes, limit: () => 1, changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    try {
      const working = await sessions.send({ root: ROOT, provider: 'codex', mode: 'manual', text: 'Working sentinel' })
      const queued = await sessions.startManaged({ root: ROOT, provider: 'codex', mode: 'manual', text: 'Queued first turn' }, 'manager', 'native-queued')
      expect(notes.all()[queued]?.unborn).toBe(ROOT)
      expect(notes.all()[queued]?.queued).toHaveLength(1)
      expect(await sessions.remove([queued])).toEqual([queued])
      expect(server.requests.filter((one) => one.method === 'thread/unsubscribe').map((one) => one.params?.threadId)).toEqual([queued.slice(6)])
      expect(server.requests.some((one) => one.method === 'thread/delete')).toBe(false)
      expect(server.requests.some((one) => one.method === 'turn/start' && one.params?.threadId === queued.slice(6))).toBe(false)
      const prepared = sessions.prepare({ root: ROOT, provider: 'codex', mode: 'manual', text: 'Unsent copy' })
      expect(await sessions.remove([prepared])).toEqual([prepared])
      expect(server.requests.filter((one) => one.method === 'thread/unsubscribe')).toHaveLength(1)
      expect((await sessions.list([ROOT])).some((one) => one.id === working)).toBe(true)
      expect(notes.all()[queued]?.queued).toBeUndefined()
    } finally { sessions.dispose() }
  })

  it('ends an interrupted turn and starts Continue as a new active turn', async () => {
    const { server, codex, heard } = setup()
    const id = await codex.create(ROOT, 'manual')
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Check models')
    await tick()
    const threadId = id.slice(6)
    server.event({ method: 'item/started', params: { threadId, item: { type: 'commandExecution', id: 'interrupted', command: 'check-models', cwd: ROOT, status: 'inProgress', aggregatedOutput: null, exitCode: null } } })
    driver.stop()
    await tick()
    expect(heard.flatMap((one) => one.signals).filter((one) => one.kind === 'ended')).toEqual([{ kind: 'ended', how: 'stopped' }])
    const before = heard.length
    driver.send('Continue')
    await tick()
    expect(heard.slice(before).flatMap((one) => one.signals).some((one) => one.kind === 'ended')).toBe(false)
    server.complete(threadId)
    expect(heard.slice(before).flatMap((one) => one.signals)).toContainEqual({ kind: 'ended', how: 'done' })
    expect(server.requests.filter((one) => one.method === 'turn/start')).toHaveLength(2)
    await driver.end()
  })

  it('streams answers and command output, sends pictures and finishes the turn', async () => {
    const { server, codex, heard } = setup()
    const id = await codex.create(ROOT, 'manual', 'first')
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Look at this', [{ media: 'image/png', data: 'AAAA' }], ['Command output'])
    await tick()
    expect(server.requests.some((one) => one.method === 'thread/resume')).toBe(false)
    expect(server.requests.find((one) => one.method === 'turn/start')?.params?.input).toEqual([{ type: 'text', text: 'Command output\n\nLook at this', text_elements: [] }, { type: 'image', url: 'data:image/png;base64,AAAA' }])
    const threadId = id.slice(6)
    server.event({ method: 'item/agentMessage/delta', params: { threadId, itemId: 'answer', delta: 'Hello' } })
    server.event({ method: 'item/agentMessage/delta', params: { threadId, itemId: 'answer', delta: ' there' } })
    server.event({ method: 'item/started', params: { threadId, item: { type: 'commandExecution', id: 'command', command: 'npm test', cwd: ROOT, status: 'inProgress', aggregatedOutput: null, exitCode: null } } })
    server.event({ method: 'item/commandExecution/outputDelta', params: { threadId, itemId: 'command', delta: 'Passed' } })
    server.event({ method: 'item/completed', params: { threadId, item: { type: 'agentMessage', id: 'answer', text: 'Hello there' } } })
    server.complete(threadId)
    expect(heard.flatMap((one) => one.items)).toContainEqual({ kind: 'theirs', id: 'codex:answer', text: 'Hello there' })
    expect(heard.flatMap((one) => one.items).findLast((one) => one.kind === 'did')).toMatchObject({ live: true, detail: 'npm test\n\nPassed' })
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'ended', how: 'done' })
    await driver.end()
  })

  it('keeps progress and final phases while streaming and only finishes on turn completion', async () => {
    const { server, codex, heard } = setup()
    const id = await codex.create(ROOT, 'manual')
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Fix it')
    await tick()
    const threadId = id.slice(6)
    server.event({ method: 'item/started', params: { threadId, item: { type: 'agentMessage', id: 'progress', text: '', phase: 'commentary' } } })
    server.event({ method: 'item/agentMessage/delta', params: { threadId, itemId: 'progress', delta: 'Checking the code.' } })
    expect(heard.at(-1)?.items).toEqual([{ kind: 'theirs', id: 'codex:progress', text: 'Checking the code.', phase: 'commentary' }])
    server.event({ method: 'item/completed', params: { threadId, item: { type: 'agentMessage', id: 'progress', text: 'Checking the code.', phase: 'commentary' } } })
    expect(heard.flatMap((one) => one.signals).some((one) => one.kind === 'ended')).toBe(false)
    server.event({ method: 'item/started', params: { threadId, item: { type: 'agentMessage', id: 'answer', text: '', phase: 'final_answer' } } })
    server.event({ method: 'item/agentMessage/delta', params: { threadId, itemId: 'answer', delta: 'Fixed.' } })
    expect(heard.at(-1)?.items).toEqual([{ kind: 'theirs', id: 'codex:answer', text: 'Fixed.', phase: 'final_answer' }])
    server.complete(threadId)
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'ended', how: 'done' })
    await driver.end()
  })

  it('keeps progress and final phases when reopening native history', async () => {
    const { server, codex } = setup()
    server.history = [{ id: 'turn', startedAt: null, status: 'completed', error: null, items: [
      { type: 'agentMessage', id: 'progress', text: 'Checking.', phase: 'commentary' },
      { type: 'agentMessage', id: 'answer', text: 'Fixed.', phase: 'final_answer' },
    ] }]
    expect((await codex.read(ROOT, 'codex:existing'))?.items).toEqual([
      { kind: 'theirs', id: 'codex:progress', text: 'Checking.', phase: 'commentary' },
      { kind: 'theirs', id: 'codex:answer', text: 'Fixed.', phase: 'final_answer' },
    ])
  })

  it('uses native goal commands without starting a model turn', async () => {
    const { server, codex, heard } = setup()
    const id = await codex.create(ROOT, 'manual')
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('/goal Tests pass')
    await tick()
    expect(server.goals.get(id.slice(6))).toMatchObject({ objective: 'Tests pass', status: 'active' })
    expect(server.requests.some((one) => one.method === 'turn/start')).toBe(false)
    driver.send('/goal pause')
    await tick()
    expect(server.goals.get(id.slice(6))?.status).toBe('paused')
    await expect(codex.read(ROOT, id)).resolves.toMatchObject({ goal: { condition: 'Tests pass', checks: 0, state: 'paused' } })
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'goal', goal: { condition: 'Tests pass', checks: 0, state: 'paused' }, status: 'paused' })
    driver.send('/goal resume')
    await tick()
    expect(server.goals.get(id.slice(6))?.status).toBe('active')
    driver.send('/goal clear')
    await tick()
    expect(server.goals.has(id.slice(6))).toBe(false)
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'goal', goal: undefined })
    await driver.end()
  })

  it('returns each approval decision to the matching server request', async () => {
    const { server, codex, heard } = setup()
    const id = await codex.create(ROOT, 'manual')
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Run the tests')
    await tick()
    for (const [requestId, answer, decision] of [[12, 'once', 'accept'], [13, 'session', 'acceptForSession'], [14, 'no', 'decline']] as const) {
      server.event({ method: 'item/commandExecution/requestApproval', id: requestId, params: { threadId: id.slice(6), itemId: 'cmd', command: 'npm test' } })
      driver.answer(String(requestId), answer)
      expect(server.requests.find((one) => one.id === requestId && one.result !== undefined)?.result).toEqual({ decision })
      server.event({ method: 'serverRequest/resolved', params: { threadId: id.slice(6), requestId } })
    }
    expect(heard.flatMap((one) => one.gone)).toEqual([])
    await driver.end()
  })

  it.each(['form', 'openai/form', 'openaiForm'] as const)('forwards explicit MCP %s choices to their native requests', async (mode) => {
    const { server, codex, heard } = setup()
    const id = await codex.create(ROOT, 'auto')
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'auto' }, (one) => heard.push(one), () => undefined)
    driver.send('Review the app')
    await tick()
    for (const [requestId, action] of [['mcp-accept', 'accept'], ['mcp-decline', 'decline'], ['mcp-cancel', 'cancel']] as const) {
      server.event({ method: 'mcpServer/elicitation/request', id: requestId, params: { threadId: id.slice(6), turnId: null, serverName: 'computer', mode, _meta: null, message: 'Allow GeckIt Local?', requestedSchema: { type: 'object', properties: { approved: { type: 'boolean', title: 'Allow access' } }, required: ['approved'] } } })
      expect(server.requests.some((one) => one.id === requestId && (one.result !== undefined || one.error !== undefined))).toBe(false)
      expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'asks', ask: requestId, wanted: { kind: 'elicitation', serverName: 'computer', message: 'Allow GeckIt Local?', fields: [{ name: 'approved', label: 'Allow access', type: 'boolean', required: true }] } })
      driver.answer(requestId, JSON.stringify({ action, content: { approved: true } }))
      driver.answer(requestId, JSON.stringify({ action: 'accept', content: { approved: false } }))
      expect(server.requests.filter((one) => one.id === requestId && one.result !== undefined).map((one) => one.result)).toEqual([{ action, content: action === 'accept' ? { approved: true } : null, _meta: null }])
    }
    await driver.end()
  })

  it('keeps invalid MCP input pending, honors resolution elsewhere and cancels pending requests on Stop', async () => {
    const { server, codex, heard } = setup()
    const id = await codex.create(ROOT, 'manual')
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Review the app')
    await tick()
    const params: Extract<CodexEvent, { method: 'mcpServer/elicitation/request' }>['params'] = { threadId: id.slice(6), turnId: null, serverName: 'computer', mode: 'form', _meta: null, message: 'Allow access?', requestedSchema: { type: 'object', properties: { approved: { type: 'boolean' } }, required: ['approved'] } }
    server.event({ method: 'mcpServer/elicitation/request', id: 'resolved', params })
    driver.answer('resolved', 'once')
    expect(server.requests.some((one) => one.id === 'resolved' && one.result !== undefined)).toBe(false)
    await expect(driver.inject?.('Still working')).rejects.toThrow('Answer the assistant')
    server.event({ method: 'serverRequest/resolved', params: { threadId: id.slice(6), requestId: 'resolved' } })
    expect(heard.at(-1)).toEqual({ items: [], gone: ['card:resolved'], signals: [{ kind: 'resolved', ask: 'resolved' }] })
    driver.answer('resolved', JSON.stringify({ action: 'accept', content: { approved: true } }))
    expect(server.requests.some((one) => one.id === 'resolved' && one.result !== undefined)).toBe(false)
    server.event({ method: 'mcpServer/elicitation/request', id: 'stopped', params })
    driver.stop()
    driver.answer('stopped', JSON.stringify({ action: 'accept', content: { approved: true } }))
    expect(server.requests.filter((one) => one.id === 'stopped' && one.result !== undefined).map((one) => one.result)).toEqual([{ action: 'cancel', content: null, _meta: null }])
    expect(heard.flatMap((one) => one.gone)).toContain('card:stopped')
    await driver.end()
  })

  it('clears standalone MCP requests on disconnect before a model turn begins', async () => {
    const { server, codex, heard } = setup()
    const id = await codex.create(ROOT, 'manual')
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    await tick()
    server.event({ method: 'mcpServer/elicitation/request', id: 'standalone', params: { threadId: id.slice(6), turnId: null, serverName: 'computer', mode: 'form', _meta: null, message: 'Allow access?', requestedSchema: { type: 'object', properties: {} } } })
    server.kill()
    expect(heard.flatMap((one) => one.gone)).toContain('card:standalone')
    driver.answer('standalone', '{"action":"accept","content":{}}')
    expect(server.requests.some((one) => one.id === 'standalone' && one.result !== undefined)).toBe(false)
    await driver.end()
  })

  it('supports URL elicitation and removes stale MCP cards when Codex disconnects', async () => {
    const { server, codex, heard } = setup()
    const id = await codex.create(ROOT, 'manual')
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Authorize the app')
    await tick()
    const params = { threadId: id.slice(6), turnId: null, serverName: 'account', mode: 'url', _meta: null, message: 'Complete authorization', url: 'https://example.com/approve', elicitationId: 'native-id' } as const
    server.event({ method: 'mcpServer/elicitation/request', id: 777, params })
    driver.answer('777', '{"action":"accept","content":null}')
    expect(server.requests.find((one) => one.id === 777 && one.result !== undefined)?.result).toEqual({ action: 'accept', content: null, _meta: null })
    server.event({ method: 'mcpServer/elicitation/request', id: 'disconnect', params })
    server.kill()
    driver.answer('disconnect', '{"action":"accept","content":null}')
    expect(heard.flatMap((one) => one.gone)).toContain('card:disconnect')
    expect(server.requests.some((one) => one.id === 'disconnect' && one.result !== undefined)).toBe(false)
    await driver.end()
  })

  it('answers multiple questions with separate cards and one complete response', async () => {
    const { server, codex, heard } = setup()
    const id = await codex.create(ROOT, 'manual')
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Ask me')
    await tick()
    server.event({ method: 'item/tool/requestUserInput', id: 'question', params: { threadId: id.slice(6), itemId: 'ask', questions: [{ id: 'a', question: 'First?', options: [{ label: 'Yes', description: '' }] }, { id: 'b', question: 'Second?', options: null }] } })
    driver.answer('question', 'Yes')
    expect(heard.flatMap((one) => one.signals).filter((one) => one.kind === 'asks').map((one) => one.ask)).toEqual(['question', 'question#1'])
    expect(server.requests.some((one) => one.id === 'question' && one.result !== undefined)).toBe(false)
    driver.answer('question#1', 'Text')
    expect(server.requests.find((one) => one.id === 'question' && one.result !== undefined)?.result).toEqual({ answers: { a: { answers: ['Yes'] }, b: { answers: ['Text'] } } })
    await driver.end()
  })

  it('interrupts the matching turn and keeps other threads connected', async () => {
    const { server, codex, heard } = setup()
    const first = await codex.create(ROOT, 'auto')
    const second = await codex.create(ROOT, 'auto')
    const one = codex.hold({ id: first, root: ROOT, resume: true, mode: 'auto' }, (one) => heard.push(one), () => undefined)
    const two = codex.hold({ id: second, root: ROOT, resume: true, mode: 'auto' }, () => undefined, () => undefined)
    one.send('First')
    two.send('Second')
    await tick()
    one.stop()
    await tick()
    expect(server.requests.find((one) => one.method === 'turn/interrupt')?.params).toEqual({ threadId: first.slice(6), turnId: `turn-${first.slice(6)}` })
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'ended', how: 'stopped' })
    await one.end()
    expect(server.stdout.readableEnded).toBe(false)
    await two.end()
  })

  it('honors Stop while the thread is still being resumed', async () => {
    const { server, codex, heard } = setup()
    const id = 'codex:terminal'
    server.pauseResume = true
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Do not start')
    driver.stop()
    await tick()
    const resume = server.requests.find((one) => one.method === 'thread/resume')
    server.reply(resume?.id ?? 0, { thread: { id: id.slice(6) }, model: 'first' })
    await tick()
    expect(server.requests.some((one) => one.method === 'turn/start')).toBe(false)
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'ended', how: 'stopped' })
    await driver.end()
  })

  it('exposes native retry reasons without ending or redispatching the Manager turn', async () => {
    const { server, codex } = setup()
    const sessions = new Sessions({ codex, notes: memoryNotes(), changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    try {
      const id = await sessions.managerSession({ root: ROOT, provider: 'codex', mode: 'auto' }, MANAGER_INSTRUCTIONS)
      const output = vi.fn()
      sessions.managerOutput(output)
      await sessions.sendManager({ session: id, root: ROOT, provider: 'codex', mode: 'auto', text: 'Coordinate work' })
      await tick()
      const params = { threadId: id.slice(6), turnId: `turn-${id.slice(6)}`, error: { message: 'Reconnecting... 1/5', additionalDetails: '429 Too Many Requests' }, willRetry: true }
      server.event({ method: 'error', params })
      expect((await sessions.allForManager([ROOT])).find((one) => one.id === id)).toMatchObject({ state: 'working', retryNotice: 'Codex is retrying automatically.\nReconnecting... 1/5\n429 Too Many Requests' })
      expect(sessions.busy(id)).toBe(true)
      expect(output).not.toHaveBeenCalled()
      expect(server.requests.filter((one) => one.method === 'turn/start')).toHaveLength(1)
      server.event({ method: 'error', params: { ...params, error: { message: 'Reconnecting... 2/5' } } })
      expect((await sessions.allForManager([ROOT])).find((one) => one.id === id)?.retryNotice).toContain('2/5')
      server.event({ method: 'item/agentMessage/delta', params: { threadId: id.slice(6), itemId: 'answer', delta: 'Resumed' } })
      expect((await sessions.allForManager([ROOT])).find((one) => one.id === id)?.retryNotice).toBeUndefined()
      server.event({ method: 'error', params: { ...params, turnId: 'old-turn' } })
      expect((await sessions.allForManager([ROOT])).find((one) => one.id === id)?.retryNotice).toBeUndefined()
      server.complete(id.slice(6))
      await tick()
      expect(output).toHaveBeenCalledOnce()
    } finally { sessions.dispose() }
  })

  it.each(['done', 'failed', 'stop', 'disconnect', 'approval', 'reasoning', 'tool'] as const)('clears the retry notice on %s', async (next) => {
    const { server, codex, heard } = setup()
    const id = await codex.create(ROOT, 'auto')
    const threadId = id.slice(6)
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'auto' }, (one) => heard.push(one), () => undefined)
    driver.send('Work')
    await tick()
    const params = { threadId, turnId: `turn-${threadId}`, error: { message: '429 Too Many Requests' }, willRetry: true }
    server.event({ method: 'error', params })
    if (next === 'done') server.complete(threadId)
    else if (next === 'failed') server.event({ method: 'error', params: { ...params, willRetry: false } })
    else if (next === 'stop') driver.stop()
    else if (next === 'disconnect') server.kill()
    else if (next === 'approval') server.event({ method: 'item/commandExecution/requestApproval', id: 77, params: { threadId, itemId: 'cmd', command: 'npm test' } })
    else if (next === 'reasoning') server.event({ method: 'item/reasoning/summaryTextDelta', params: { threadId, itemId: 'thought', delta: 'Thinking' } })
    else server.event({ method: 'item/started', params: { threadId, item: { type: 'commandExecution', id: 'cmd', command: 'npm test', cwd: ROOT, status: 'inProgress', aggregatedOutput: null, exitCode: null } } })
    await tick()
    expect(heard.flatMap((one) => one.signals).filter((one) => one.kind === 'retry').at(-1)).toEqual({ kind: 'retry', text: undefined })
    if (next === 'approval') expect(heard.flatMap((one) => one.signals)).toContainEqual(expect.objectContaining({ kind: 'asks', ask: '77' }))
    await driver.end()
  })

  it('clears approval cards resolved by the native reviewer', async () => {
    const { server, codex, heard } = setup()
    const id = await codex.create(ROOT, 'auto')
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'auto' }, (one) => heard.push(one), () => undefined)
    driver.send('Work')
    await tick()
    server.event({ method: 'item/commandExecution/requestApproval', id: 77, params: { threadId: id.slice(6), itemId: 'cmd', command: 'npm test' } })
    server.event({ method: 'serverRequest/resolved', params: { threadId: id.slice(6), requestId: 77 } })
    expect(heard.at(-1)).toEqual({ items: [], gone: ['card:77'], signals: [{ kind: 'resolved', ask: '77' }] })
    await driver.end()
  })

  it('omits absent permission profiles when granting additional access', async () => {
    const { server, codex } = setup()
    const id = await codex.create(ROOT, 'manual')
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'manual' }, () => undefined, () => undefined)
    driver.send('Work')
    await tick()
    server.event({ method: 'item/permissions/requestApproval', id: 99, params: { threadId: id.slice(6), itemId: 'access', reason: null, permissions: { network: { enabled: true }, fileSystem: null } } })
    driver.answer('99', 'once')
    expect(server.requests.find((one) => one.id === 99 && one.result !== undefined)?.result).toEqual({ permissions: { network: { enabled: true } }, scope: 'turn' })
    await driver.end()
  })

  it('opens imported history as completed tool steps and read-only questions', async () => {
    const { server, codex } = setup()
    server.history = [{ id: 'imported', startedAt: 100, status: 'completed', error: null, items: [
      { type: 'agentMessage', id: 'call', text: '[external_agent_tool_call: Bash]\ncommand: npm test\n[/external_agent_tool_call]' },
      { type: 'agentMessage', id: 'result', text: '[external_agent_tool_result]\nTests passed\n[/external_agent_tool_result]' },
      { type: 'agentMessage', id: 'question', text: '[external_agent_tool_call: AskUserQuestion]\ninput: {"questions":[{"question":"Which file?","options":[]}]}\n[/external_agent_tool_call]' },
    ] }]
    const read = await codex.read(ROOT, 'codex:terminal')
    expect(read?.items).toEqual([
      { kind: 'did', id: 'codex:call:imported:0:call', what: 'Ran npm test', detail: 'command: npm test\n\nTests passed' },
      { kind: 'did', id: 'codex:question:imported:0:call', what: 'Asked: Which file?', detail: 'Which file?' },
    ])
    expect(server.requests.some((request) => request.method === 'turn/start')).toBe(false)
  })

  it('replays native history and preserves its item IDs and images', async () => {
    const { server, codex } = setup()
    server.history = [{ id: 'turn', startedAt: 100, status: 'completed', error: null, items: [{ type: 'userMessage', id: 'mine', content: [{ type: 'text', text: 'Question', text_elements: [] }, { type: 'image', url: 'data:image/png;base64,AAAA' }] }, { type: 'agentMessage', id: 'answer', text: 'Answer' }, { type: 'fileChange', id: 'edit', changes: [{ path: `${ROOT}/file.ts`, diff: '+hello' }], status: 'completed' }] }]
    const read = await codex.read(ROOT, 'codex:terminal')
    expect(read?.items[0]).toEqual({ kind: 'mine', id: 'codex:mine', text: 'Question', images: [{ media: 'image/png', data: 'AAAA' }], at: 100_000 })
    expect(read?.items).toContainEqual({ kind: 'wrote', id: 'codex:edit:wrote', paths: ['file.ts'] })
    expect((await codex.list([ROOT]))[0]).toMatchObject({ id: 'codex:terminal', root: ROOT, title: 'From the terminal' })
  })

  it('reports a process failure to every active conversation', async () => {
    const { server, codex, heard } = setup()
    const id = await codex.create(ROOT, 'manual')
    const driver = codex.hold({ id, root: ROOT, resume: true, mode: 'manual' }, (one) => heard.push(one), () => undefined)
    driver.send('Work')
    await tick()
    server.stderr.write('Process failed')
    server.kill()
    expect(heard.flatMap((one) => one.signals)).toContainEqual({ kind: 'ended', how: 'failed', text: 'Process failed' })
  })
})

describe('provider routing', () => {
  it('creates and resumes a real Codex manager thread with selected models, role text and normal runtime permissions', async () => {
    const { server, codex } = setup()
    const notes = memoryNotes()
    const sessions = new Sessions({ codex, notes, changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined, claude: () => { throw new Error('Wrong provider') }, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    try {
      const id = await sessions.managerSession({ root: ROOT, provider: 'codex', mode: 'auto', model: 'first' }, MANAGER_INSTRUCTIONS)
      expect(id).toBe('codex:thread-1')
      expect(server.requests.find((one) => one.method === 'thread/start')?.params).toEqual(codexOptions(ROOT, 'auto', 'first'))
      await sessions.sendManager({ session: id, provider: 'codex', root: ROOT, mode: 'auto', model: 'first', text: 'Coordinate my projects' })
      await tick()
      const first = server.requests.find((one) => one.method === 'turn/start')
      expect(first?.params).toMatchObject({ threadId: 'thread-1', approvalPolicy: 'on-request', approvalsReviewer: 'auto_review', sandboxPolicy: { type: 'workspaceWrite' } })
      expect(first?.params?.input).toEqual([{ type: 'text', text: managerContext(MANAGER_INSTRUCTIONS, 'Coordinate my projects'), text_elements: [] }])
      server.complete('thread-1')
      await tick()
      server.history = [{ id: 'old', startedAt: 100, status: 'completed', error: null, items: [{ type: 'userMessage', id: 'original', content: [{ type: 'text', text: managerContext(MANAGER_INSTRUCTIONS, 'Coordinate my projects'), text_elements: [] }] }] }]
      await sessions.sendManager({ session: id, provider: 'codex', root: ROOT, mode: 'auto', model: 'second', text: 'Continue coordination' })
      await tick()
      expect(server.requests.filter((one) => one.method === 'thread/start')).toHaveLength(1)
      expect(server.requests.findLast((one) => one.method === 'thread/resume')?.params).toMatchObject({ ...codexOptions(ROOT, 'auto', 'second'), threadId: 'thread-1' })
      expect(server.requests.findLast((one) => one.method === 'turn/start')?.params?.input).toEqual([{ type: 'text', text: 'Continue coordination', text_elements: [] }])
      await expect(sessions.items(id)).rejects.toThrow('Open Manager chat to send a request.')
      expect(notes.all()[id]?.managerPrompt).toBe(MANAGER_INSTRUCTIONS)
    } finally { sessions.dispose() }
  })

  const shell: typeof runShell = (_root, _command, heard) => {
    heard('On branch main\n')
    return { done: Promise.resolve({ stdout: 'On branch main\n', stderr: '', output: 'On branch main\n', code: 0, stopped: false }), stop: () => undefined }
  }

  it('keeps a Codex conversation started with a shell command visible after refreshing and sends its output with the next message', async () => {
    const { server, codex } = setup()
    const sessions = new Sessions({ codex, shell, notes: memoryNotes(), changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined, claude: () => { throw new Error('Wrong provider') }, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    try {
      const id = await sessions.shell({ provider: 'codex', root: ROOT, command: 'git status' })
      expect(id).toBe('codex:thread-1')
      await tick()
      codex.list = async () => [{ id, root: ROOT, title: '', stands: '', at: 100_000, driven: true }]
      expect(await sessions.items(id)).toEqual([expect.objectContaining({ kind: 'shell', command: 'git status', output: 'On branch main\n' })])
      expect(await sessions.list([ROOT])).toEqual([expect.objectContaining({ id, provider: 'codex', title: '!git status', here: true })])

      await sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'what changed?' })
      await tick()
      expect(server.requests.find((one) => one.method === 'turn/start')?.params).toMatchObject({ threadId: 'thread-1', input: [{ type: 'text', text: '<bash-input>git status</bash-input>\n\n<bash-stdout>On branch main\n</bash-stdout><bash-stderr></bash-stderr>\n\nwhat changed?', text_elements: [] }] })
    } finally {
      sessions.dispose()
    }
  })

  it('runs a shell command in an uncached Codex conversation despite a stale Claude preference and resumes the same thread', async () => {
    const { server, codex } = setup()
    const sessions = new Sessions({ codex, shell, notes: memoryNotes(), changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined, claude: () => { throw new Error('Wrong provider') }, claudeAccount: async () => { throw new Error('Wrong account') }, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    try {
      const id = await sessions.shell({ session: 'codex:migrated', provider: 'claude', root: ROOT, command: 'git status' })
      expect(id).toBe('codex:migrated')
      await tick()
      expect(server.requests.find((one) => one.method === 'thread/turns/list')?.params?.threadId).toBe('migrated')
      expect(await sessions.items(id)).toEqual([expect.objectContaining({ kind: 'shell', output: 'On branch main\n' })])

      await sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'what changed?' })
      await tick()
      expect(server.requests.find((one) => one.method === 'thread/resume')?.params?.threadId).toBe('migrated')
      expect(server.requests.some((one) => one.method === 'thread/start')).toBe(false)
      expect(server.requests.find((one) => one.method === 'turn/start')?.params).toMatchObject({ threadId: 'migrated', input: [{ type: 'text', text: '<bash-input>git status</bash-input>\n\n<bash-stdout>On branch main\n</bash-stdout><bash-stderr></bash-stderr>\n\nwhat changed?', text_elements: [] }] })
    } finally {
      sessions.dispose()
    }
  })

  it('keeps migrated visibility and user changes while hiding external Codex conversations', async () => {
    const { codex } = setup()
    const notes = memoryNotes()
    notes.set('visible', { here: true, title: 'My task', status: 'todo', model: 'sonnet' })
    notes.set('hidden', { here: true, hidden: true })
    notes.set('viewed', { seen: 100 })
    codex.list = async () => ['visible', 'hidden', 'external', 'imported', 'viewed'].map((id) => ({ id: `codex:${id}`, root: ROOT, title: id, stands: '', at: Date.now(), driven: true, ...(id === 'external' ? {} : { importedFrom: id }) }))
    const sessions = new Sessions({ codex, notes, changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined, there: async () => true, disk: { list: async () => [], read: async () => undefined, has: async () => false, every: async () => [] } })
    expect((await sessions.list([ROOT])).map((one) => one.id)).toEqual(['codex:visible'])
    expect(notes.all()['codex:visible']).toMatchObject({ shown: true, title: 'My task', status: 'todo' })
    expect(notes.all()['codex:visible']).not.toHaveProperty('model')
    expect(notes.all()['codex:imported']).toMatchObject({ here: false, shown: false })
    expect(notes.all()['codex:viewed']).toMatchObject({ seen: 100, here: false, shown: false })
    expect((await sessions.hidden([ROOT], false)).flatMap((folder) => folder.chats.map((one) => one.id)).sort()).toEqual(['codex:external', 'codex:hidden', 'codex:imported', 'codex:viewed'])
    sessions.hide('codex:visible')
    sessions.bring('codex:hidden')
    sessions.bring('codex:imported')
    expect((await sessions.list([ROOT])).map((one) => one.id).sort()).toEqual(['codex:hidden', 'codex:imported'])
    sessions.dispose()
  })

  it('uses an enabled assistant and only selects Claude for hosts when Claude is enabled', () => {
    expect(assistantFor({ ...DEFAULT_SETTINGS, chatProvider: 'codex' })).toBe('codex')
    expect(assistantFor({ ...DEFAULT_SETTINGS, chatProvider: 'codex', chatProviders: ['claude'] })).toBe('claude')
    expect(assistantFor({ ...DEFAULT_SETTINGS, chatProviders: ['codex'] }, 'ssh://host/work')).toBe('codex')
    expect(assistantFor({ ...DEFAULT_SETTINGS, chatProvider: 'codex' }, 'ssh://host/work')).toBe('claude')
  })

  it('resumes a migrated Codex conversation absent from the listing without falling back to Claude', async () => {
    const { server, codex } = setup()
    const sessions = new Sessions({ codex, notes: memoryNotes(), changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined, claude: () => { throw new Error('Wrong provider') }, claudeAccount: async () => { throw new Error('Wrong account') }, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    const id = await sessions.send({ session: 'codex:migrated', provider: 'claude', root: ROOT, mode: 'manual', text: 'Continue', reasoning: 'high' })
    await tick()
    expect(id).toBe('codex:migrated')
    expect(server.requests.find((one) => one.method === 'thread/resume')?.params?.threadId).toBe('migrated')
    expect(server.requests.some((one) => one.method === 'thread/start')).toBe(false)
    expect(server.requests.find((one) => one.method === 'turn/start')?.params).toMatchObject({ threadId: 'migrated', effort: 'high' })
    sessions.dispose()
  })

  it('rejects a Codex continuation when the Codex backend is absent', async () => {
    const sessions = new Sessions({ notes: memoryNotes(), changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined, claude: () => { throw new Error('Wrong provider') } })
    await expect(sessions.send({ session: 'codex:migrated', root: ROOT, mode: 'manual', text: 'Continue' })).rejects.toThrow('Codex is not available')
    sessions.dispose()
  })
  it('keeps legacy sessions on Claude and generates the native Codex resume command', () => {
    expect(providerOf('old-session')).toBe('claude')
    expect(resumeCommand('old-session')).toBe('claude --resume old-session')
    expect(resumeCommand('codex:thread')).toBe('codex resume thread')
  })

  it('maps permission modes without disabling the sandbox or approvals', () => {
    expect(codexOptions(ROOT, 'manual')).toMatchObject({ sandbox: 'workspace-write', approvalPolicy: 'untrusted', approvalsReviewer: 'user' })
    expect(codexOptions(ROOT, 'auto')).toMatchObject({ sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' })
    expect(codexOptions(ROOT, 'plan')).toMatchObject({ sandbox: 'read-only', approvalPolicy: 'on-request' })
    expect(codexEnvironment({ OPENAI_API_KEY: 'test-key', CODEX_API_KEY: 'test-key', OPENAI_BASE_URL: 'https://example.test', CODEX_THREAD_ID: 'parent', CODEX_HOME: '/custom', PATH: '/bin' })).toMatchObject({ CODEX_HOME: '/custom' })
    expect(codexEnvironment({ OPENAI_API_KEY: 'test-key', CODEX_API_KEY: 'test-key' })).not.toHaveProperty('OPENAI_API_KEY')
    expect(codexEnvironment({ CODEX_API_KEY: 'test-key' })).not.toHaveProperty('CODEX_API_KEY')
  })

  it('keeps simultaneous MCP requests separate through the shared approval cards and Auto mode', async () => {
    const { server, codex } = setup()
    const rows: ChatSession[][] = []
    const items: SessionItems[] = []
    const sessions = new Sessions({ codex, notes: memoryNotes(), changed: (all) => rows.push([...all]), items: (one) => items.push(one), account: () => undefined, notify: () => undefined, there: async () => true, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    try {
      const id = await sessions.send({ root: ROOT, provider: 'codex', mode: 'manual', text: 'Review the UI' })
      await tick()
      const params: Extract<CodexEvent, { method: 'mcpServer/elicitation/request' }>['params'] = { threadId: id.slice(6), turnId: null, serverName: 'computer', mode: 'openai/form', _meta: { context: 'private-server-metadata' }, message: 'Allow GeckIt Local?', requestedSchema: { type: 'object', properties: {} } }
      for (const requestId of ['first', 'second']) server.event({ method: 'mcpServer/elicitation/request', id: requestId, params })
      expect(rows.at(-1)?.find((one) => one.id === id)?.state).toBe('asks')
      expect(items.flatMap((one) => one.items).filter((item) => item.kind === 'card').map((item) => item.card)).toEqual([
        expect.objectContaining({ kind: 'elicitation', title: 'Allow GeckIt Local?', where: 'Requested by computer' }),
        expect.objectContaining({ kind: 'elicitation', title: 'Allow GeckIt Local?', where: 'Requested by computer' }),
      ])
      expect(JSON.stringify(items)).not.toContain('private-server-metadata')
      await sessions.mode(id, 'auto')
      await sessions.answer(id, 'card:first', 'session')
      expect(server.requests.some((one) => one.id === 'first' && one.result !== undefined)).toBe(false)
      await sessions.answer(id, 'card:first', '{"action":"accept","content":{}}')
      expect(rows.at(-1)?.find((one) => one.id === id)?.state).toBe('asks')
      await sessions.answer(id, 'card:second', '{"action":"decline","content":null}')
      expect(rows.at(-1)?.find((one) => one.id === id)?.state).toBe('working')
      expect(server.requests.filter((one) => ['first', 'second'].includes(String(one.id)) && one.result !== undefined).map((one) => one.result)).toEqual([{ action: 'accept', content: {}, _meta: null }, { action: 'decline', content: null, _meta: null }])
      expect(items.flatMap((one) => one.items).flatMap((item) => item.kind === 'card' && item.card.answered !== undefined ? [item.card.answered] : [])).toEqual(['Accepted: Allow GeckIt Local?', 'Declined: Allow GeckIt Local?'])
      server.event({ method: 'mcpServer/elicitation/request', id: 'third', params })
      expect(rows.at(-1)?.find((one) => one.id === id)?.state).toBe('asks')
      expect(server.requests.some((one) => one.id === 'third' && one.result !== undefined)).toBe(false)
    } finally { sessions.dispose() }
  })

  it('starts, queues and restores Codex sessions without invoking Claude', async () => {
    const { server, codex } = setup()
    const rows: ChatSession[][] = []
    const items: SessionItems[] = []
    const notes = memoryNotes()
    const sessions = new Sessions({ codex, notes, changed: (all) => rows.push([...all]), items: (one) => items.push(one), account: () => undefined, notify: () => undefined, there: async () => true, claudeAccount: async () => { throw new Error('Wrong provider') }, disk: { list: async () => [], read: async () => undefined, has: async () => false }, usage: async () => ({ windows: new Map() }), claudeProgram: async () => undefined })
    const id = await sessions.send({ root: ROOT, provider: 'codex', mode: 'manual', text: 'First' })
    await tick()
    expect(rows.at(-1)?.find((one) => one.id === id)).toMatchObject({ provider: 'codex', state: 'working', model: 'first' })
    await sessions.send({ session: id, root: ROOT, mode: 'manual', text: 'Second' })
    expect(notes.all()[id]?.queued?.[0]?.message.session).toBe(id)
    server.event({ method: 'item/agentMessage/delta', params: { threadId: id.slice(6), itemId: 'answer', delta: 'Done' } })
    server.complete(id.slice(6))
    sessions.carryOn(id)
    await tick()
    expect(server.requests.filter((one) => one.method === 'thread/start')).toHaveLength(1)
    expect(server.requests.filter((one) => one.method === 'turn/start')).toHaveLength(2)
    expect((await sessions.list([ROOT])).some((one) => one.id === 'codex:terminal')).toBe(false)
    expect((await sessions.hidden([ROOT], true)).flatMap((one) => one.chats).some((one) => one.id === 'codex:terminal')).toBe(true)
    sessions.bring('codex:terminal')
    expect((await sessions.list([ROOT])).find((one) => one.id === 'codex:terminal')?.provider).toBe('codex')
    sessions.hide('codex:terminal')
    expect((await sessions.hidden([ROOT], true)).flatMap((one) => one.chats).some((one) => one.id === 'codex:terminal')).toBe(true)
    sessions.bring('codex:terminal')
    server.history = [{ id: 'old', startedAt: 100, status: 'completed', error: null, items: [{ type: 'agentMessage', id: 'native-answer', text: 'Native history' }] }]
    expect(await sessions.items('codex:terminal')).toContainEqual({ kind: 'theirs', id: 'codex:native-answer', text: 'Native history' })
    sessions.dispose()
  })

  it('attaches a native goal before the first turn and shows a completed goal on the card', async () => {
    const { server, codex } = setup()
    const notes = memoryNotes()
    const rows: ChatSession[][] = []
    const sessions = new Sessions({ codex, notes, changed: (all) => rows.push([...all]), items: () => undefined, account: () => undefined, notify: () => undefined, there: async () => true, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    const id = await sessions.send({ root: ROOT, provider: 'codex', mode: 'auto', text: 'Fix the bug', goal: 'The bug is fixed and tests pass' })
    await tick()
    const set = server.requests.findIndex((one) => one.method === 'thread/goal/set')
    const turn = server.requests.findIndex((one) => one.method === 'turn/start')
    expect(set).toBeGreaterThan(-1)
    expect(turn).toBeGreaterThan(set)
    expect(rows.at(-1)?.find((one) => one.id === id)?.goal?.condition).toBe('The bug is fixed and tests pass')
    await sessions.send({ session: id, root: ROOT, mode: 'auto', text: '/goal The regression test passes' })
    expect(server.goals.get(id.slice(6))?.objective).toBe('The regression test passes')
    expect(rows.at(-1)?.find((one) => one.id === id)).toMatchObject({ state: 'working', goal: { condition: 'The regression test passes' } })
    await sessions.send({ session: id, root: ROOT, mode: 'auto', text: '/goal clear' })
    expect(server.goals.has(id.slice(6))).toBe(false)
    expect(rows.at(-1)?.find((one) => one.id === id)).toMatchObject({ state: 'working' })
    expect(rows.at(-1)?.find((one) => one.id === id)?.goal).toBeUndefined()
    await sessions.send({ session: id, root: ROOT, mode: 'auto', text: '/goal The regression test passes' })
    expect(server.requests.filter((one) => one.method === 'turn/start')).toHaveLength(1)
    const current = server.goals.get(id.slice(6))
    expect(current).toBeDefined()
    if (current === undefined) return
    const goal = { ...current, status: 'complete' as const }
    server.goals.set(id.slice(6), goal)
    server.event({ method: 'thread/goal/updated', params: { threadId: id.slice(6), turnId: null, goal } })
    await tick()
    expect(rows.at(-1)?.find((one) => one.id === id)?.status).toBeUndefined()
    expect(rows.at(-1)?.find((one) => one.id === id)?.state).toBe('working')
    server.complete(id.slice(6))
    await tick()
    expect(rows.at(-1)?.find((one) => one.id === id)).toMatchObject({
      goalMet: 'The regression test passes',
      status: 'done',
      checklist: { items: [{ title: 'The regression test passes', state: 'passed' }] },
    })
    expect(rows.at(-1)?.find((one) => one.id === id)?.goal).toBeUndefined()
    await sessions.send({ session: id, root: ROOT, mode: 'auto', text: '/goal A new outcome is verified' })
    expect(rows.at(-1)?.find((one) => one.id === id)?.status).toBeUndefined()
    expect(rows.at(-1)?.find((one) => one.id === id)?.goalMet).toBeUndefined()
    expect(rows.at(-1)?.find((one) => one.id === id)?.goal?.condition).toBe('A new outcome is verified')
    sessions.dispose()
  })

  it('attaches a cold checklist conversation before activating a native goal without sending a user message', async () => {
    const { server, codex } = setup()
    const id = 'codex:terminal'
    const notes = memoryNotes()
    notes.set(id, { shown: true })
    const rows: ChatSession[][] = []
    const items: SessionItems[] = []
    const sessions = new Sessions({ codex, notes, later: (run) => { const timer = setTimeout(run, 0); return () => clearTimeout(timer) }, changed: (all) => rows.push([...all]), items: (one) => items.push(one), account: () => undefined, notify: () => undefined, there: async () => true, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    try {
      await sessions.list([ROOT])
      sessions.setChecklist(id, { items: [{ id: 'a', title: 'Tests pass', check: 'none' }, { id: 'b', title: 'Docs updated', check: 'none' }] })
      await vi.waitFor(() => expect(server.goals.get('terminal')).toMatchObject({ objective: 'Tests pass', status: 'active' }))
      const resume = server.requests.findIndex((one) => one.method === 'thread/resume')
      const set = server.requests.findIndex((one) => one.method === 'thread/goal/set')
      expect(resume).toBeGreaterThan(-1)
      expect(set).toBeGreaterThan(resume)
      expect(server.requests[set]?.params).toMatchObject({ threadId: 'terminal', objective: 'Tests pass', status: 'active' })
      server.event({ method: 'turn/started', params: { threadId: 'terminal', turn: { id: 'turn-terminal', status: 'inProgress', startedAt: 100, error: null, items: [] } } })
      await vi.waitFor(() => expect(rows.at(-1)?.find((one) => one.id === id)).toMatchObject({ state: 'working', goal: { condition: 'Tests pass' } }))
      const current = server.goals.get('terminal')
      if (current === undefined) throw new Error('Expected a native goal')
      const completed = { ...current, status: 'complete' as const }
      server.goals.set('terminal', completed)
      server.event({ method: 'thread/goal/updated', params: { threadId: 'terminal', turnId: 'turn-terminal', goal: completed } })
      server.complete('terminal')
      await vi.waitFor(() => expect(server.goals.get('terminal')).toMatchObject({ objective: 'Docs updated', status: 'active' }))
      expect(server.requests.filter((one) => one.method === 'thread/goal/set')).toHaveLength(2)
      expect(server.requests.some((one) => one.method === 'turn/start')).toBe(false)
      expect(items.flatMap((one) => one.items).some((one) => one.kind === 'mine')).toBe(false)
    } finally { sessions.dispose() }
  })

  it('reconciles a goal completed while GeckIt was closed', async () => {
    const { server, codex } = setup()
    const notes = memoryNotes()
    notes.set('codex:terminal', { shown: true, goal: { condition: 'Tests pass', checks: 0 } })
    server.goals.set('terminal', { threadId: 'terminal', objective: 'Tests pass', status: 'complete', tokenBudget: null, tokensUsed: 1, timeUsedSeconds: 1, createdAt: 100, updatedAt: 200 })
    const sessions = new Sessions({ codex, notes, changed: () => undefined, items: () => undefined, account: () => undefined, notify: () => undefined, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    expect((await sessions.list([ROOT])).find((one) => one.id === 'codex:terminal')).toMatchObject({ goalMet: 'Tests pass', status: 'done', checklist: { items: [{ title: 'Tests pass', state: 'passed' }] } })
    expect(notes.all()['codex:terminal']?.goal).toBeUndefined()
    sessions.dispose()
  })

  it('shows goals created outside GeckIt and refreshes an open conversation', async () => {
    const { server, codex } = setup()
    const notes = memoryNotes()
    notes.set('codex:terminal', { shown: true })
    server.goals.set('terminal', { threadId: 'terminal', objective: 'test', status: 'active', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 100, updatedAt: 100 })
    const rows: ChatSession[][] = []
    const sessions = new Sessions({ codex, notes, changed: (all) => rows.push([...all]), items: () => undefined, account: () => undefined, notify: () => undefined, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    sessions.watching('codex:terminal')
    expect((await sessions.list([ROOT])).find((one) => one.id === 'codex:terminal')?.goal?.condition).toBe('test')
    server.goals.set('terminal', { ...server.goals.get('terminal')!, objective: 'idle edit' })
    await sessions.items('codex:terminal')
    expect(rows.at(-1)?.find((one) => one.id === 'codex:terminal')?.goal?.condition).toBe('idle edit')
    await sessions.send({ session: 'codex:terminal', root: ROOT, mode: 'auto', text: 'Continue' })
    await tick()
    server.goals.set('terminal', { ...server.goals.get('terminal')!, objective: 'edited' })
    await sessions.items('codex:terminal')
    expect(rows.at(-1)?.find((one) => one.id === 'codex:terminal')?.goal?.condition).toBe('edited')
    server.goals.delete('terminal')
    await sessions.items('codex:terminal')
    expect(rows.at(-1)?.find((one) => one.id === 'codex:terminal')?.goal).toBeUndefined()
    sessions.dispose()
  })

  it('updates the open conversation when a goal changes during a Codex turn', async () => {
    const { server, codex } = setup()
    const notes = memoryNotes()
    notes.set('codex:terminal', { shown: true })
    const rows: ChatSession[][] = []
    const sessions = new Sessions({ codex, notes, changed: (all) => rows.push([...all]), items: () => undefined, account: () => undefined, notify: () => undefined, disk: { list: async () => [], read: async () => undefined, has: async () => false } })
    await sessions.list([ROOT])
    await sessions.send({ session: 'codex:terminal', root: ROOT, mode: 'auto', text: 'Continue' })
    await tick()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      sessions.watching('codex:terminal')
      await tick()
      server.goals.set('terminal', { threadId: 'terminal', objective: 'this is a test goal', status: 'active', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 100, updatedAt: 100 })
      await vi.advanceTimersByTimeAsync(2_000)
      await tick()
      expect(rows.at(-1)?.find((one) => one.id === 'codex:terminal')?.goal?.condition).toBe('this is a test goal')
      const refreshed = rows.length
      await vi.advanceTimersByTimeAsync(2_000)
      await tick()
      expect(rows).toHaveLength(refreshed)
      server.goals.delete('terminal')
      await vi.advanceTimersByTimeAsync(2_000)
      await tick()
      expect(rows.at(-1)?.find((one) => one.id === 'codex:terminal')?.goal).toBeUndefined()
    } finally {
      sessions.dispose()
      vi.useRealTimers()
    }
  })

  it('starts a restored conversation whose first message was queued before quitting', async () => {
    const { server, codex } = setup()
    const notes = memoryNotes()
    notes.set('codex:unsaved', { unborn: ROOT, title: 'Waiting', mode: 'manual', queued: [{ id: 'queued:first', at: 100, message: { session: 'codex:unsaved', root: ROOT, mode: 'manual', text: 'First message' } }] })
    const rows: ChatSession[][] = []
    const sessions = new Sessions({ codex, notes, changed: (all) => rows.push([...all]), items: () => undefined, account: () => undefined, notify: () => undefined, disk: { list: async () => [], read: async () => undefined, has: async () => false }, usage: async () => ({ windows: new Map() }), claudeProgram: async () => undefined })
    sessions.carryOn('codex:unsaved')
    await tick()
    expect(server.requests.some((one) => one.method === 'thread/resume')).toBe(false)
    expect(server.requests.find((one) => one.method === 'turn/start')?.params?.threadId).toBe('thread-1')
    expect(rows.at(-1)?.find((one) => one.id === 'codex:thread-1')).toMatchObject({ state: 'working', title: 'Waiting' })
    expect(rows.at(-1)?.some((one) => one.id === 'codex:unsaved')).toBe(false)
    sessions.dispose()
  })
})
