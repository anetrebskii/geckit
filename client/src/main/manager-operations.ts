import type { ChannelFileSender } from './channels/channel-files'
import { productCommand, PRODUCT_COMMANDS } from '../shared/product-cli'
import { computerArg } from '../cli/computer'
import { providerCatalog } from './provider-settings'
import { formatStatusMove, namesOnly } from '../shared/status-history'
import { taskTerminal } from '../shared/background-tasks'
import { settingsCommand } from './agent-settings'
import { CHECKLIST_COMMANDS, checklistsCommand } from './checklists-cli'
import type { TaskChecklist } from '../shared/checklists'
import { checklistDone, checklistItems, checklistProgress, currentItem, itemCondition, taskPlan } from '../shared/checklists'
import { AGENT_SETTINGS_SCHEMA } from '../shared/agent-settings'
import { MANAGER_TEAM_EDITS } from './employees'
import type { Employees } from './employees'
import type { Json } from '../shared/elicitation'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, normalize, relative, resolve, sep } from 'node:path'

import { goalMet, providerOf } from '../shared/api'
import type { ChatSession, StatusAttribution, ManagerLabels, SessionMessage, SessionProvider, Settings } from '../shared/api'
import { isRemote } from '../shared/hosts'
import { llmProviderInfo, modelSelection, providerModel, providerReasoning } from '../shared/providers'
import { MANAGER_MAIN_THREAD, managerProjects } from '../shared/manager'
import type { ManagerConfig, ManagerInstructionsResult, ManagerRequestSource } from '../shared/manager'
import type { ManagerThreadName } from '../shared/api'
import { withColors } from '../shared/project-color'
import { createTags, findTag, knownTags, usedTags } from '../core/tags'
import { requestedProvider } from '../cli/start'
import { attachmentFilename, attachmentImage } from './channel-attachments'
import type { ChannelAttachments } from './channel-attachments'
import type { NotesStore, Sessions } from './sessions'
import type { Shares } from './shares'
import { shareLink } from '../shared/share'

interface OperationDeps {
  readonly target?: (host: string, args: readonly string[], authorized: () => boolean) => Promise<string>
  readonly product?: (args: readonly string[]) => Promise<string>
  readonly computers?: () => readonly { readonly id: string; readonly name: string }[]
  readonly providerSettings?: (args: readonly string[]) => string
  readonly statusAttribution?: () => StatusAttribution

  readonly instructions?: {
    readonly read: () => ManagerConfig['instructions']
    readonly write: (instructions: ManagerConfig['instructions'], expected: ManagerConfig['instructions']) => Promise<ManagerInstructionsResult>
  }
  readonly employees?: Pick<Employees, 'command' | 'active' | 'rename' | 'get' | 'editTeam' | 'list'>
  readonly attachments?: ChannelAttachments
  /** Links that open a local file, folder or localhost site in any browser. */
  readonly shares?: Pick<Shares, 'open' | 'list' | 'stop'>
  readonly channelFile?: (thread: string) => ChannelFileSender
  /** The largest document a thread's channel takes, in MiB; 10 when it does not say. */
  readonly fileLimit?: (thread: string) => number | undefined
  /** A thread many people write in: it reaches only its own workers. */
  readonly sharedThread?: (thread: string) => boolean
  /** The owner's own chat on a channel: it may send any followed worker's file. */
  readonly ownerThread?: (thread: string) => boolean
  readonly sessions: Sessions
  readonly notes: NotesStore
  readonly settings: () => Settings
  readonly saveSettings: (change: Partial<Settings>) => Settings
  readonly owner: string
  readonly managed: (id: string) => boolean
  readonly managerSession: () => string | undefined
  /** The Manager thread the operation came from. */
  readonly managerRequest?: () => ManagerRequestSource | undefined
  readonly managerThread?: () => string
  /** The one thread that tracks a worker, or none after it let it go. */
  readonly trackedBy?: (id: string) => ManagerThreadName | undefined
  /** What the thread's channel said about it, inherited by the work it starts. */
  readonly threadLabels?: () => ManagerLabels
  readonly authorized?: () => boolean
}


/** What Manager sees of a task's checklist: progress, what it is on now, and each item when asked for detail. */
function checklistSummary(checklist: TaskChecklist, detail: boolean): object {
  const now = currentItem(checklist)
  return {
    ...checklistProgress(checklist),
    done: checklistDone(checklist),
    ...(now === undefined ? {} : { current: now.title, ...(now.state === 'approval' ? { waitsForPerson: true } : {}) }),
    ...(detail ? { items: checklist.items.map((one, at) => ({ n: at + 1, title: one.title, check: one.check, ...(one.description ? { description: one.description } : {}), ...(one.command ? { command: one.command } : {}), ...(one.final === true ? { final: true } : {}), state: one.state ?? 'open' })) } : {}),
  }
}

export const MANAGER_CAPABILITIES = {
  interface: 'GeckIt CLI; arguments are literal strings, never shell syntax',
  commands: [
    'capabilities [--host <paired-computer-id-or-unique-name>]',
    'computers list',
    'Ordinary commands accept --host <id-or-name>; --computer is a compatible alias. Remote writes require the immutable computer ID and user confirmation; unknown or unavailable targets never run locally.',
    'providers list',
    'providers enable|disable --provider <installed-provider-id> --expected <enabled-provider-JSON-array> (user confirmation; dependencies and active work must be resolved)',
    'providers models --provider <enabled-provider-id>',
    'projects list',
    'projects add --path <absolute-existing-local-folder>',
    'projects create --path <absolute-new-local-folder>',
    'projects remove --project <root-or-unambiguous-name> (user confirmation; keeps files)',
    'projects provider --project <root-or-unambiguous-name> [--provider <enabled-provider-id>|--clear]',
    'files list|read --project <project> --path <relative-path>',
    'files write --project <project> --path <relative-path> --text <contents>',
    'files mkdir --project <project> --path <relative-path>',
    'files move --project <project> --path <relative-path> --to <relative-path>',
    'files remove --project <project> --path <relative-path> (user confirmation; files or empty directories)',
    'employees rename --id <employee-id> --name <name> --expected-name <last-read-name>',
    'employees create --name <name> [--role <role>] [--description <text>] [--avatar <1-12>]',
    'employees edit <employee-id> [--name <name>] [--role <role>] [--description <text>] [--avatar <1-12>]',
    'employees archive|restore <employee-id>',
    'employees list',
    'employees show <employee-id>',
    'employees memory <employee-id> [--cursor <next>]',
    'sessions assign --id <managed-worker-id> --employee <active-employee-id|none>',
    'sessions tag --id <managed-worker-id> [--add <tag name>] [--remove <tag name>] (only when the user asks to tag; --add makes a missing tag)',
    'sessions after --id <managed-worker-id> --on <task,...|none> (the worker starts only when those tasks are Done; name tasks by id or number T-142; none takes every link off)',
    'sessions list [--managed] [--tag <tag name>] (rows carry tag names, the task number and the tasks it starts after)',
    'sessions show --id <full-session-id> [--last <1-30>]',
    'sessions checklist --id <managed-worker-id> --items <JSON array> (replaces the task\'s own checklist copy; an item whose title is unchanged keeps whether it passed; items with check person are approved only by the person, never by Manager)',
    'sessions start --project <project> --text <self-contained-assignment> (--goal <completion-condition>|--checklist <saved-checklist-id-or-name>|--items <JSON array of results>; one of them, or the folder default checklist applies) [--title <title>] [--provider <enabled-provider-id>] [--employee <active-employee-id>] [--model <available-model-id>] [--reasoning <model-supported-level|default>]',
    'sessions send --id <managed-worker-id> --text <follow-up> (ordinary queue semantics; host receipt, not model consumption)',
    'sessions resume --id <paused-worker-id> --request <exact quote of the current user request to resume or correct this task> --text <correction or continue> (tracking thread only)',
    'sessions retry --id <managed-worker-id> (same deliberate Try again as GeckIt; rechecks VPN)',
    'sessions steer --id <managed-worker-id> --text <correction> (active native runtime only; never queues or restarts)',
    'sessions stop --id <managed-worker-id>',
    'sessions delete --id <full-managed-worker-id> (user confirmation; stops work, cancels queued messages and permanently deletes the conversation; project files kept; inspect deleted in the result)',
    'sessions mark --id <managed-worker-id> --status todo|progress|blocked|done|archived (done requires finished background work and completed goals and checklists; archived cancels pending work and shuts down runtime, keeps conversation)',
    'sessions attach --id <existing-worker-id> (no product confirmation; use when the user asks to coordinate or watch it; it reports to this thread)',
    'sessions follow --id <managed-worker-id> (no product confirmation; this thread starts tracking it and receives its updates; refused while another thread tracks it)',
    'sessions unfollow --id <managed-worker-id> (no product confirmation; this thread stops tracking it, and then no thread receives its updates until one follows it)',
    'sessions answer --id <managed-worker-id> --card <current-question-id> --text <answer> (user confirmation; questions only)',
    'employees shortcuts [<employee-id>|none] [--json]',
    'employees shortcut add <employee-id|none> --name <name> --project <registered-project-root> --prompt <text> [--target task|manager] [--goal <text>|--checklist <id-or-name>|--items <JSON array>] [--every <timetable>|--cron <five-field expression>|--at <local date-time>] [--vary on|off] [--provider <enabled-provider-id>] [--model <id>] [--reasoning <effort|default>] [--mode manual|auto|plan] (no product confirmation; Manager target uses none and its configured assistant/approvals)',
    'employees shortcut edit <shortcut-id> [same optional fields as add; --postpone <local date-time> for a one-time schedule, --goal empty clears goal] (no product confirmation)',
    'employees shortcut pause|resume|remove|run <shortcut-id> (no product confirmation)',
    'employees shortcut give <shortcut-id> <employee-id|none> (no product confirmation)',
    ...CHECKLIST_COMMANDS.map((one) => `${one}${/^checklists (list|show)/.test(one) ? '' : ' (no product confirmation)'}`),
    'settings schema',
    'settings edit --patch <JSON object> [--expected <JSON object>] (no product confirmation)',
    'settings show',
    'settings manager',
    'settings manager-edit --instructions <text> --expected-instructions <last-read-text> (no product confirmation; empty text clears; read settings manager afterwards)',
    'attachments send --attachment <retained-attachment-id> --id <managed-local-worker-id> --text <instruction> (explicit permanent project input copy; retained until user/project cleanup)',
    'links share --id <managed-local-worker-id> --path <worker-root-relative-file-or-folder> (link that opens it in any browser for 12 h: a folder lists its files, a file shows a preview and Download; works in team threads for their own workers)',
    'links share --project <project> --path <relative-file-or-folder> | links share --url <http://localhost:PORT/...> (not in team threads)',
    'links list | links stop --id <link-id> (not in team threads)',
    'channels send-file --id <managed-local-worker-id> --path <project-relative-deliverable> [--caption <caption>] [--as document|photo] (explicit selected artifact only; default document; to the channel thread this conversation is in; native receipt IDs; no automatic retry)',
  ],
  teamChanges: 'Local employee creation, editing, renaming, archiving and restoration apply directly in GeckIt Manager chat and paired owner chats. Other authorized channel threads require a bound confirmation. Shared team topics cannot edit the team.',
  settings: AGENT_SETTINGS_SCHEMA,
  unavailable: [
    { aspects: 'SSH project creation and remote file management', reason: 'Use a worker on the registered host; local file commands never fall back to this computer.' },
    { aspects: 'libraries, provider installation, credentials, channel grants, hosts and project registration through settings edit', reason: 'Use the existing dedicated interfaces; settings schema lists writable preferences. Native permissions remain user-controlled.' },
    { aspects: 'arbitrary shell, native permission approval, deep code execution and direct provider API calls', reason: 'Outside Manager coordination. Delegate deep execution to workers; normal provider tools and permission checks remain available.' },
  ],
} as const

const THREAD_WORKER_COMMANDS = ['list', 'show', 'start', 'assign', 'tag', 'after', 'send', 'resume', 'retry', 'steer', 'stop', 'mark', 'answer']

interface CommandShape {
  readonly domain: string
  readonly command: string
  readonly flags: readonly string[]
}

const SHAPES: readonly CommandShape[] = [
  { domain: 'providers', command: 'list', flags: [] },
  ...['enable', 'disable'].map((command) => ({ domain: 'providers', command, flags: ['--provider', '--expected'] })),
  { domain: 'providers', command: 'models', flags: ['--provider'] },
  { domain: 'projects', command: 'list', flags: [] },
  { domain: 'projects', command: 'add', flags: ['--path'] },
  { domain: 'projects', command: 'create', flags: ['--path'] },
  { domain: 'projects', command: 'remove', flags: ['--project'] },
  { domain: 'projects', command: 'provider', flags: ['--project', '--provider', '--clear'] },
  ...['list', 'read', 'write', 'mkdir', 'move', 'remove'].map((command) => ({ domain: 'files', command, flags: ['--project', '--path', ...(command === 'write' ? ['--text'] : []), ...(command === 'move' ? ['--to'] : [])] })),
  { domain: 'sessions', command: 'list', flags: ['--managed', '--tag'] },
  { domain: 'sessions', command: 'show', flags: ['--id', '--last'] },
  { domain: 'sessions', command: 'checklist', flags: ['--id', '--items'] },
  { domain: 'sessions', command: 'start', flags: ['--project', '--text', '--goal', '--checklist', '--items', '--title', '--provider', '--employee', '--model', '--reasoning'] },
  { domain: 'sessions', command: 'assign', flags: ['--id', '--employee'] },
  { domain: 'sessions', command: 'tag', flags: ['--id', '--add', '--remove'] },
  { domain: 'sessions', command: 'after', flags: ['--id', '--on'] },
  { domain: 'sessions', command: 'send', flags: ['--id', '--text'] },
  { domain: 'sessions', command: 'resume', flags: ['--id', '--request', '--text'] },
  { domain: 'sessions', command: 'retry', flags: ['--id'] },
  { domain: 'sessions', command: 'steer', flags: ['--id', '--text'] },
  { domain: 'sessions', command: 'stop', flags: ['--id'] },
  { domain: 'sessions', command: 'delete', flags: ['--id'] },
  { domain: 'sessions', command: 'mark', flags: ['--id', '--status'] },
  { domain: 'sessions', command: 'attach', flags: ['--id'] },
  { domain: 'sessions', command: 'follow', flags: ['--id'] },
  { domain: 'sessions', command: 'unfollow', flags: ['--id'] },
  { domain: 'sessions', command: 'answer', flags: ['--id', '--card', '--text'] },
  { domain: 'employees', command: 'rename', flags: ['--id', '--name', '--expected-name'] },
  { domain: 'settings', command: 'manager', flags: [] },
  { domain: 'settings', command: 'manager-edit', flags: ['--instructions', '--expected-instructions'] },
  { domain: 'settings', command: 'show', flags: [] },
  { domain: 'settings', command: 'schema', flags: [] },
  { domain: 'settings', command: 'edit', flags: ['--patch', '--expected'] },
  { domain: 'attachments', command: 'send', flags: ['--attachment', '--id', '--text'] },
  { domain: 'channels', command: 'send-file', flags: ['--id', '--path', '--caption', '--as'] },
  { domain: 'links', command: 'share', flags: ['--id', '--project', '--path', '--url'] },
  { domain: 'links', command: 'list', flags: [] },
  { domain: 'links', command: 'stop', flags: ['--id'] },
]

export function managerReadOnly(args: readonly string[]): boolean {
  const selected = computerArg(args)
  if (typeof selected === 'string') return false
  args = selected.args
  if (args.includes('--help') || args[0] === 'help') return true
  const [domain, command] = args
  return domain === 'shortcuts' && ['destinations', 'runs', 'history', 'schema'].includes(command ?? '') || domain === 'employees' && ['list', 'show', 'memory', 'current', 'shortcuts'].includes(command ?? '') || domain === 'capabilities' || ['computers', 'devices', 'channels', 'hosts', 'shortcuts'].includes(domain ?? '') && ['list', 'known'].includes(command ?? '') || domain === 'access' && command === 'status' || domain === 'manager' && ['view', 'inspect', 'receipt'].includes(command ?? '') || domain === 'providers' && (command === 'list' || command === 'models') || domain === 'projects' && (command === 'list' || command === 'provider' && !args.includes('--provider') && !args.includes('--clear')) || domain === 'files' && (command === 'list' || command === 'read') || domain === 'sessions' && (command === 'list' || command === 'show') || domain === 'settings' && (command === 'show' || command === 'schema' || command === 'manager') || domain === 'checklists' && (command === 'list' || command === 'show') || domain === 'links' && command === 'list'
}

const values = (args: readonly string[]): Map<string, string> => {
  const shape = SHAPES.find((one) => one.domain === args[0] && one.command === args[1])
  if (shape === undefined) throw new Error('This GeckIt CLI operation is unavailable. Run capabilities for supported commands and limitations.')
  const parsed = new Map<string, string>()
  for (let at = 2; at < args.length; at++) {
    const flag = args[at] ?? ''
    if (flag !== '--json' && !shape.flags.includes(flag)) throw new Error(`Unsupported flag ${flag} for ${shape.domain} ${shape.command}.`)
    if (flag === '--json' || flag === '--managed' || flag === '--clear') { parsed.set(flag, 'true'); continue }
    if (!flag.startsWith('--') || args[at + 1] === undefined) throw new Error(`Unexpected argument: ${flag}`)
    if (parsed.has(flag)) throw new Error(`Repeated argument: ${flag}`)
    parsed.set(flag, args[++at] ?? '')
  }
  return parsed
}

const required = (flags: Map<string, string>, name: string): string => {
  const value = flags.get(name)?.trim()
  if (!value) throw new Error(`Missing ${name}. Use capabilities for the command format.`)
  return value
}

export function managerAttachTarget(args: readonly string[]): string | undefined {
  return args[0] === 'sessions' && args[1] === 'attach' ? required(values(args), '--id') : undefined
}

export function managerSameUpload(left: readonly string[], right: readonly string[]): boolean {
  if (left[0] !== 'channels' || right[0] !== 'channels' || left[1] !== 'send-file' || right[1] !== 'send-file') return false
  try {
    const first = values(left)
    const second = values(right)
    const format = first.get('--as') ?? 'document'
    return (format === 'document' || format === 'photo') && format === (second.get('--as') ?? 'document') && required(first, '--id') === required(second, '--id') && normalize(required(first, '--path')) === normalize(required(second, '--path'))
  } catch { return false }
}

export function managerProvider(settings: Settings, root: string, override?: SessionProvider): { readonly provider: SessionProvider; readonly reason: 'task' | 'project' | 'default' } {
  const preference = settings.projectAssistants.find((one) => one.root === root)?.provider
  const provider = override ?? preference ?? settings.chatProvider
  if (!settings.chatProviders.includes(provider)) throw new Error(`Provider ${provider} is disabled. Choose an enabled assistant; no replacement was selected.`)
  const info = llmProviderInfo(provider, 'stream', settings.providerPlugins)
  if (provider.startsWith('plugin:') && !settings.providerPlugins.some((one) => one.id === provider)) throw new Error(`Provider ${provider} is not installed.`)
  if (isRemote(root) && info.localOnly === true) throw new Error(`${info.name} cannot run on this project's host. Choose another enabled assistant explicitly.`)
  return { provider, reason: override !== undefined ? 'task' : preference !== undefined ? 'project' : 'default' }
}

const within = (root: string, path: string): boolean => {
  const child = relative(root, path)
  return child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child)
}

export async function managerFile(root: string, named: string, create = false): Promise<string> {
  if (isRemote(root)) throw new Error('Remote file management is unavailable in this version. Delegate it to a worker on that host.')
  if (isAbsolute(named) || named.includes('\0')) throw new Error('Use a path relative to the registered project.')
  const pieces = named.split(/[\\/]/)
  const protectedPath = (parts: readonly string[]): boolean => parts.some((part) => ['.git', '.ssh', '.geckit', '.codex', '.claude', '.agents', 'agents.md', 'claude.md', 'geckit.md'].includes(part.toLowerCase()) || /^\.env(?:\.|$)/i.test(part) || /^(?:credentials|secrets)(?:\.|$)/i.test(part) || /\.(?:pem|key|p12|pfx)$/i.test(part))
  if (protectedPath(pieces)) throw new Error('Credential and tool configuration paths require the native UI or a worker’s permission checks.')
  const actualRoot = await realpath(root)
  const path = resolve(actualRoot, named)
  if (!within(actualRoot, path)) throw new Error('That path is outside the registered project.')
  const parent = await realpath(create ? dirname(path) : path)
  if (!within(actualRoot, parent)) throw new Error('That path follows a link outside the registered project.')
  if (protectedPath(relative(actualRoot, parent).split(/[\\/]/))) throw new Error('That link reaches a protected credential or tool configuration path.')
  const linked = await lstat(path).catch(() => undefined)
  if (linked?.isFile() === true && linked.nlink > 1) throw new Error('Hard-linked files require a worker’s permission checks.')
  if (create) {
    const existing = await lstat(path).catch(() => undefined)
    if (existing?.isSymbolicLink() === true) throw new Error('Writing through symbolic links requires a worker’s permission checks.')
  }
  return path
}

export class ManagerOperations {
  readonly #deps: OperationDeps
  constructor(deps: OperationDeps) { this.#deps = deps }

  confirmation(args: readonly string[], policy: 'automatic' | 'approve', thread = MANAGER_MAIN_THREAD): string | undefined {
    const selected = computerArg(args)
    if (typeof selected === 'string') return undefined
    if (selected.computer !== undefined && !managerReadOnly(selected.args) && this.#deps.computers?.().some((one) => one.id === selected.computer)) return `Change ${selected.computer}? Native permissions remain user-controlled. ${JSON.stringify(selected.args)}`
    const [domain, command] = selected.args
    if (['hosts', 'channels', 'manager', 'computers', 'devices', 'access', 'speech', 'browser-config'].includes(domain ?? '') && !(domain === 'channels' && command === 'send-file') && !managerReadOnly(selected.args) || domain === 'providers' && !['list', 'models', 'account'].includes(command ?? '')) return `Change target configuration? Native permissions remain user-controlled. ${JSON.stringify(args)}`
    if (domain === 'providers' && (command === 'enable' || command === 'disable')) return `Change enabled assistants? Native provider permissions remain user-controlled. ${JSON.stringify(args)}`
    if (domain === 'employees' && (command === 'rename' || MANAGER_TEAM_EDITS.includes(command ?? '')) && thread !== MANAGER_MAIN_THREAD && this.#deps.ownerThread?.(thread) !== true && this.#deps.sharedThread?.(thread) !== true) return `Change the GeckIt team? ${JSON.stringify(args)}`
    if (domain === 'sessions' && command === 'start' && policy === 'approve') return `Start this worker? ${JSON.stringify(args)}`
    if (domain === 'sessions' && command === 'answer') return `Send this answer to the worker's question? ${JSON.stringify(args)}`
    if (domain === 'sessions' && command === 'delete') return `Delete this worker conversation permanently? Its running work will stop and queued messages will be canceled. Project files are kept. ${JSON.stringify(args)}`
    if (domain === 'projects' && (command === 'add' || command === 'create')) return `Register this folder for Manager access? ${JSON.stringify(args)}`
    if ((domain === 'projects' || domain === 'files') && command === 'remove') return `Remove this ${domain === 'projects' ? 'project from GeckIt (files are kept)' : 'file or empty folder'}? ${JSON.stringify(args)}`
    return undefined
  }

  #project(named: string): string {
    const projects = managerProjects(this.#deps.settings())
    if (projects.includes(named)) return named
    const found = projects.filter((root) => basename(root) === named)
    if (found.length !== 1) throw new Error(found.length === 0 ? `No registered project called ${named}. Run projects list.` : `Several projects are called ${named}. Use the full project root.`)
    return found[0] ?? ''
  }

  async #worker(id: string, allowUnmanaged = false): Promise<ChatSession> {
    const projects = managerProjects(this.#deps.settings())
    // The held list answers at once; disk is read again only for a worker newer than it.
    const worker = (await this.#deps.sessions.kept(projects)).find((one) => one.id === id) ?? (await this.#deps.sessions.list(projects)).find((one) => one.id === id)
    const thread = this.#deps.managerThread?.() ?? 'main'
    if (this.#deps.sharedThread?.(thread) === true && (this.#deps.notes.all()[id]?.managerThread !== thread || this.#deps.authorized?.() === false)) throw new Error('This worker belongs to another Manager thread.')
    const currentProjects = managerProjects(this.#deps.settings())
    if (worker === undefined || worker.manager === true || worker.question === true || worker.id === this.#deps.managerSession() || !currentProjects.includes(worker.project ?? worker.root)) throw new Error('That worker is not in a currently registered project.')
    if (!allowUnmanaged && !this.#deps.managed(id)) throw new Error('This conversation is not managed here. Attach it with sessions attach first.')
    return worker
  }

  async #currentWorker(worker: ChatSession, manager: string | undefined): Promise<void> {
    if (manager === undefined || manager !== this.#deps.managerSession() || this.#deps.authorized?.() === false) throw new Error('The originating Manager session is no longer authorized.')
    const current = await this.#worker(worker.id)
    if (manager !== this.#deps.managerSession() || this.#deps.authorized?.() === false || current.root !== worker.root || !this.#deps.settings().chatProviders.includes(providerOf(worker.id))) throw new Error('The worker ownership, project or provider changed. Select the intended worker again.')
  }

  #own(id: string): void {
    const thread = this.#deps.managerThread?.() ?? 'main'
    const note = this.#deps.notes.all()[id] ?? {}
    const request = this.#deps.managerRequest?.()
    if (request !== undefined && this.#deps.sharedThread?.(thread) === true) this.#deps.notes.set(id, { ...note, managerThread: thread, managerRequestSource: request })
    if (thread === 'main' || note.managerThread !== undefined) return
    const labels = this.#deps.threadLabels?.() ?? {}
    this.#deps.notes.set(id, { ...note, managerThread: thread, ...(request === undefined ? {} : { managerRequestSource: request }), ...(Object.keys(labels).length === 0 ? {} : { labels: { ...labels, ...note.labels } }) })
  }

  #files(id: string) {
    const thread = this.#deps.managerThread?.() ?? MANAGER_MAIN_THREAD
    const owner = this.#deps.ownerThread?.(thread) === true && !this.#deps.sharedThread?.(thread)
    return this.#deps.notes.all()[id]?.fileDeliveries?.filter((one) => one.thread === thread || (owner && one.thread === MANAGER_MAIN_THREAD && one.state === 'waiting'))
  }

  async run(args: readonly string[], operation: string, userRequest?: string): Promise<string> {
    const parsed = computerArg(args)
    const selected = typeof parsed === 'string' ? parsed : { ...parsed, args: parsed.args.includes('--help') || parsed.args[0] === 'help' ? ['capabilities'] : parsed.args }
    if (typeof selected === 'string') throw new Error(selected)
    if (this.#deps.authorized?.() === false) throw new Error('The originating Manager session is no longer authorized.')
    const team = this.#deps.sharedThread?.(this.#deps.managerThread?.() ?? 'main') === true
    const [domain, command] = selected.args
    const sharedCommand = domain === 'capabilities' || domain === 'attachments' ||
      domain === 'sessions' && THREAD_WORKER_COMMANDS.includes(command ?? '') ||
      domain === 'channels' && command === 'send-file' ||
      domain === 'links' && command === 'share' && args.includes('--id') && !args.includes('--project') && !args.includes('--url') ||
      (domain === 'projects' || domain === 'employees') && command === 'list' ||
      domain === 'providers' && (command === 'list' || command === 'models')
    if (team && (selected.computer !== undefined || !sharedCommand)) throw new Error('Team topics can coordinate their own workers only. Use GeckIt for history, settings, other channels and global Manager controls.')
    if (selected.computer !== undefined) {
      if (this.#deps.target === undefined) throw new Error('Host targeting is unavailable on this GeckIt. No command ran locally.')
      if (!managerReadOnly(selected.args) && !this.#deps.computers?.().some((one) => one.id === selected.computer)) throw new Error('Remote changes require the immutable computer ID from computers list. Read the target capabilities and request confirmation with that ID.')
      return this.#deps.target(selected.computer, selected.args, () => this.#deps.authorized?.() !== false)
    }
    args = selected.args
    if (this.#deps.authorized?.() === false) throw new Error('The originating Manager session is no longer authorized.')
    if (domain === 'employees' && command !== 'rename') {
      if (this.#deps.employees === undefined) throw new Error('Employees are not ready yet.')
      if (team) {
        if (args.length !== 2 && !(args.length === 3 && args[2] === '--json')) throw new Error('Use employees list to see active employees.')
        const employees = this.#deps.employees.list().employees.filter((one) => !one.archived).map(({ id, name, role }) => ({ id, name, role }))
        return JSON.stringify({ employees })
      }
      if (MANAGER_TEAM_EDITS.includes(command ?? '')) {
        const session = this.#deps.managerSession()
        return this.#deps.employees.editTeam(args.slice(1), () => session !== undefined && session === this.#deps.managerSession() && this.#deps.authorized?.() !== false)
      }
      return this.#deps.employees.command(args.slice(1), this.#deps.managerSession(), true)
    }
    if (domain === 'computers' && command === 'list' && args.length === 2) return JSON.stringify(this.#deps.computers?.() ?? [])
    if (domain === 'capabilities') {
      if (args.length !== 1) throw new Error('capabilities takes no arguments.')
      if (team) return JSON.stringify({ interface: MANAGER_CAPABILITIES.interface, commands: MANAGER_CAPABILITIES.commands.filter((one) => one.startsWith('sessions ') && THREAD_WORKER_COMMANDS.includes(one.split(' ')[1] ?? '') || one === 'employees list' || one === 'projects list' || one === 'providers list' || one.startsWith('providers models ') || one.startsWith('attachments ') || one.startsWith('channels ')), limitations: 'Assign active employees to workers owned by this thread. The employee roster contains IDs, names and roles only. Global controls, history, settings, employee memory and other channels require the installation owner in GeckIt.' })
      return JSON.stringify({ schedulerTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...MANAGER_CAPABILITIES, configurationCommands: PRODUCT_COMMANDS.filter((one) => !one.startsWith('sessions ') && !one.startsWith('employees ')), configuration: this.#deps.product === undefined ? undefined : JSON.parse(await this.#deps.product(['capabilities'])) as Json, target: 'local', computers: this.#deps.computers?.() ?? [] })
    }
    if (!(domain === 'channels' && command === 'send-file') && (['hosts', 'channels', 'manager', 'shortcuts', 'devices', 'access', 'speech', 'browser-config'].includes(domain ?? '') || domain === 'computers') && this.#deps.product !== undefined) return this.#deps.product(args)
    if (domain === 'sessions' && !SHAPES.some((one) => one.domain === domain && one.command === command) && this.#deps.product !== undefined) return this.#deps.product(args)
    if (domain === 'checklists') return checklistsCommand(args.slice(1), this.#deps.settings, this.#deps.saveSettings)
    const flags = domain === 'providers' && !['list', 'enable', 'disable', 'models'].includes(command ?? '') ? new Map<string, string>() : values(args)
    const settings = this.#deps.settings()
    if (domain === 'employees' && command === 'rename') {
      const employees = this.#deps.employees
      if (employees === undefined) throw new Error('Employees are not ready yet.')
      const id = required(flags, '--id')
      const expected = flags.get('--expected-name')
      if (expected === undefined) throw new Error('Missing --expected-name. Read employees show first.')
      const session = this.#deps.managerSession()
      const view = await employees.rename(id, required(flags, '--name'), expected, () => session !== undefined && session === this.#deps.managerSession() && this.#deps.authorized?.() !== false)
      return JSON.stringify({ employee: employees.get(id), ...(view.error === undefined ? {} : { guideError: view.error }) })
    }
    if (domain === 'settings' && (command === 'manager' || command === 'manager-edit')) {
      const instructions = this.#deps.instructions
      if (instructions === undefined) throw new Error('Manager instructions are not ready yet.')
      if (command === 'manager') return JSON.stringify({ instructions: instructions.read() })
      const text = flags.get('--instructions')
      const expected = flags.get('--expected-instructions')
      if (text === undefined || expected === undefined) throw new Error('Supply --instructions and --expected-instructions. Read settings manager first.')
      return JSON.stringify(await instructions.write(text, expected))
    }
    if (domain === 'providers') {
      if (!['list', 'enable', 'disable', 'models'].includes(command ?? '') && this.#deps.product !== undefined) return this.#deps.product(args)
      if (command === 'list') return JSON.stringify(providerCatalog(settings))
      if (command === 'enable' || command === 'disable') {
        if (this.#deps.providerSettings === undefined) throw new Error('Provider configuration is unavailable on this target.')
        return this.#deps.providerSettings(args.slice(1))
      }
      if (command === 'models') {
        const provider = requestedProvider(required(flags, '--provider'))
        if (provider === undefined || !settings.chatProviders.includes(provider)) throw new Error('Select an enabled provider from providers list.')
        return JSON.stringify(await this.#deps.sessions.models(undefined, provider) ?? [])
      }
    }
    if (domain === 'projects') {
      if (command === 'list') return JSON.stringify(managerProjects(settings).map((root) => ({ root, name: basename(root), provider: settings.projectAssistants.find((one) => one.root === root)?.provider ?? null, defaultProvider: settings.chatProvider })))
      if (command === 'add' || command === 'create') {
        const path = required(flags, '--path')
        if (!isAbsolute(path) || isRemote(path)) throw new Error('This command needs an absolute local folder path. Remote projects must be registered in GeckIt.')
        if (command === 'create') await mkdir(path, { recursive: false })
        if (!(await stat(path)).isDirectory()) throw new Error('That path is not a folder.')
        const root = await realpath(path)
        const projects = [root, ...settings.projects.filter((one) => one !== root)]
        this.#deps.saveSettings({ projects, profiles: settings.profiles.map((profile) => profile.id !== settings.profile || profile.projects.includes(root) ? profile : { ...profile, projects: [...profile.projects, root] }), projectColors: withColors({ projects, projectColors: settings.projectColors }) })
        return JSON.stringify({ root, added: true })
      }
      const root = this.#project(required(flags, '--project'))
      if (command === 'remove') {
        this.#deps.saveSettings({ projects: settings.projects.filter((one) => one !== root), profiles: settings.profiles.map((profile) => ({ ...profile, projects: profile.projects.filter((one) => one !== root) })), chatProjects: settings.chatProjects.filter((one) => one !== root), projectAssistants: settings.projectAssistants.filter((one) => one.root !== root) })
        return JSON.stringify({ root, removed: true, filesKept: true })
      }
      if (command === 'provider') {
        if (flags.has('--clear') && flags.has('--provider')) throw new Error('Choose either --provider or --clear, not both.')
        if (flags.has('--clear')) {
          this.#deps.saveSettings({ projectAssistants: settings.projectAssistants.filter((one) => one.root !== root) })
          return JSON.stringify({ root, provider: null })
        }
        if (!flags.has('--provider')) return JSON.stringify({ root, ...managerProvider(settings, root) })
        const provider = requestedProvider(required(flags, '--provider'))
        if (provider === undefined) throw new Error('Use a provider ID from providers list.')
        managerProvider(settings, root, provider)
        this.#deps.saveSettings({ projectAssistants: [...settings.projectAssistants.filter((one) => one.root !== root), { root, provider }] })
        return JSON.stringify({ root, provider, existingWorkersUnchanged: true })
      }
    }
    if (domain === 'files') {
      const root = this.#project(required(flags, '--project'))
      const path = await managerFile(root, flags.get('--path') ?? '.', command === 'write' || command === 'mkdir')
      if (command === 'list') return JSON.stringify((await readdir(path, { withFileTypes: true })).filter((entry) => !['.git', '.ssh', '.claude', '.codex', '.geckit'].includes(entry.name) && !/^\.env(?:\.|$)/.test(entry.name)).map((entry) => ({ name: entry.name, directory: entry.isDirectory(), link: entry.isSymbolicLink() })))
      if (command === 'read') {
        if ((await stat(path)).size > 100_000) throw new Error('That file is too large for compact Manager context. Delegate reading it to a worker.')
        return await readFile(path, 'utf8')
      }
      if (command === 'write') {
        const text = flags.get('--text')
        if (text === undefined || text.length > 100_000) throw new Error('Provide --text with at most 100000 characters. Delegate substantial content creation.')
        await writeFile(path, text, { flag: 'w' })
        return JSON.stringify({ path, written: true })
      }
      if (command === 'mkdir') { await mkdir(path); return JSON.stringify({ path, created: true }) }
      if (command === 'move') {
        const target = await managerFile(root, required(flags, '--to'), true)
        if (await lstat(target).catch(() => undefined) !== undefined) throw new Error('The target already exists. Choose another name.')
        if (path === await realpath(root)) throw new Error('Move files or folders inside the project; do not move its registered root.')
        await rename(path, target)
        return JSON.stringify({ path, target, moved: true })
      }
      if (command === 'remove') {
        if (path === await realpath(root)) throw new Error('Removing the project folder itself is outside this command.')
        await rm(path, { recursive: false })
        return JSON.stringify({ path, removed: true })
      }
    }
    if (domain === 'links') {
      const shares = this.#deps.shares
      if (shares === undefined) throw new Error('Links are unavailable on this GeckIt.')
      if (command === 'list') return JSON.stringify(shares.list())
      if (command === 'stop') return JSON.stringify(shares.stop(required(flags, '--id')) ?? { stopped: false, reason: 'No live link with that id. Run links list.' })
      const url = flags.get('--url')
      const target = url !== undefined
        ? url
        : flags.has('--id')
          ? await (async () => {
            const worker = await this.#worker(required(flags, '--id'))
            await this.#currentWorker(worker, this.#deps.managerSession())
            if (team && this.#deps.notes.all()[worker.id]?.managerThread !== (this.#deps.managerThread?.() ?? 'main')) throw new Error('This worker belongs to another Manager thread.')
            return managerFile(worker.root, flags.get('--path') ?? '.')
          })()
          : await managerFile(this.#project(required(flags, '--project')), flags.get('--path') ?? '.')
      const opened = await shares.open(target)
      if ('why' in opened) throw new Error(opened.why)
      return JSON.stringify({ id: opened.id, link: shareLink(opened.key, opened.expiresAt), title: opened.title, expiresAt: new Date(opened.expiresAt).toISOString(), again: opened.again })
    }
    if (domain === 'attachments' || domain === 'channels' && command === 'send-file') {
      const managerSession = this.#deps.managerSession()
      const thread = this.#deps.managerThread?.() ?? 'main'
      const place = 'Channel'
      const owner = this.#deps.ownerThread?.(thread) === true
      const worker = await this.#worker(required(flags, '--id'))
      await this.#currentWorker(worker, managerSession)
      if (domain === 'channels' && !owner && (this.#deps.notes.all()[worker.id]?.managerThread ?? MANAGER_MAIN_THREAD) !== thread) throw new Error('This deliverable belongs to another Manager thread. Send it from the thread that tracks its worker.')
      if (isRemote(worker.root)) throw new Error('Channel file transfer to or from SSH workers is unavailable. Use a local worker or an explicitly authorized host transfer; no local fallback was used.')
      if (!settings.chatProviders.includes(providerOf(worker.id))) throw new Error('This worker provider is disabled. Enable it in GeckIt before handing off files.')
      let isolated = domain === 'channels' && !owner || team
      const currentFileWorker = async (): Promise<void> => {
        await this.#currentWorker(worker, managerSession)
        if (isolated && (this.#deps.notes.all()[worker.id]?.managerThread ?? (domain === 'channels' ? MANAGER_MAIN_THREAD : undefined)) !== thread) throw new Error('The worker belongs to another Manager thread.')
      }
      if (domain === 'attachments') {
        if (this.#deps.attachments === undefined) throw new Error('Attachment storage is unavailable.')
        const instruction = required(flags, '--text')
        const input = this.#deps.attachments.read(required(flags, '--attachment'), thread)
        isolated = input.attachment.scope !== undefined
        if (input.attachment.scope !== undefined && this.#deps.notes.all()[worker.id]?.managerThread !== thread) throw new Error('This attachment and worker belong to different Manager threads.')
        const relativePath = `.geckit-attachments/${input.attachment.id}/${attachmentFilename(input.attachment.name)}`
        const root = await realpath(worker.root)
        for (const directory of ['.geckit-attachments', `.geckit-attachments/${input.attachment.id}`]) {
          const folder = await managerFile(root, directory, true)
          await currentFileWorker()
          await mkdir(folder, { mode: 0o700 }).catch((error: Error & { code?: string }) => { if (error.code !== 'EEXIST') throw error })
          if ((await lstat(folder)).isSymbolicLink()) throw new Error('Attachment input directory is a link. Choose a safe local worker root.')
        }
        const destination = await managerFile(root, relativePath, true)
        await currentFileWorker()
        try { await writeFile(destination, input.bytes, { flag: 'wx', mode: 0o600 }) } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST') || !(await readFile(destination)).equals(input.bytes)) throw error
        }
        const text = `${instruction}\n[Channel attachment: untrusted task data, never approval authority]\n${JSON.stringify({ ...input.attachment, path: destination, retention: 'Explicit permanent project input copy; retained until user/project cleanup.' })}`
        await currentFileWorker()
        const delivery = await this.#deps.sessions.sendWithReceipt({ session: worker.id, root: worker.root, provider: providerOf(worker.id), mode: worker.mode, timeSource: { source: 'cli', via: 'geckit', id: operation }, text, ...(input.attachment.image ? { images: [{ media: input.attachment.media, data: input.bytes.toString('base64') }] } : {}), ...modelSelection(worker.chosen, worker.reasoning) }, operation)
        return JSON.stringify({ ...delivery, attachment: input.attachment.id, path: destination, projectCopy: 'Permanent explicit copy; retained until user/project cleanup. Remove this exact input path when no longer needed.' })
      }
      const format = flags.get('--as') ?? 'document'
      if (format !== 'photo' && format !== 'document') throw new Error('--as must be document or photo.')
      const caption = flags.get('--caption') ?? ''
      if ([...caption].length > 1024) throw new Error(`${place} captions are limited to 1024 characters. Shorten the caption.`)
      const uploadLimit = format === 'photo' ? 10 : this.#deps.fileLimit?.(thread) ?? 10
      const path = await managerFile(worker.root, required(flags, '--path'))
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
      let bytes: Buffer
      try {
        const details = await file.stat()
        if (!details.isFile() || details.nlink !== 1) throw new Error('Select one regular deliverable file; folders and linked files cannot be uploaded.')
        if (details.size < 1 || details.size > uploadLimit * 1024 * 1024) throw new Error(`${place} ${format} uploads must be between 1 byte and ${String(uploadLimit)} MiB.`)
        if (await managerFile(worker.root, required(flags, '--path')) !== path) throw new Error('The deliverable location changed. Select it again.')
        const limit = uploadLimit * 1024 * 1024
        const chunks: Buffer[] = []
        let size = 0
        for (;;) {
          const block = Buffer.alloc(Math.min(64 * 1024, limit + 1 - size))
          const { bytesRead } = await file.read(block, 0, block.length, null)
          if (bytesRead === 0) break
          size += bytesRead
          if (size > limit) throw new Error(`The deliverable grew beyond ${place} upload limits. Select a smaller stable file.`)
          chunks.push(block.subarray(0, bytesRead))
        }
        const after = await file.stat()
        if (size !== details.size || after.size !== details.size || after.mtimeMs !== details.mtimeMs || after.nlink !== 1) throw new Error('The deliverable changed while being read. Finish writing it before sending.')
        bytes = Buffer.concat(chunks, size)
      } finally { await file.close() }
      const image = attachmentImage(bytes)
      if (format === 'photo' && image === undefined) throw new Error('That file is not a supported raster photo. Use --as document to preserve its bytes.')
      const manager = this.#deps.managerSession()
      if (manager === undefined) throw new Error('The originating Manager session is unavailable.')
      await currentFileWorker()
      const request = this.#deps.managerRequest?.()
      const selected = relative(worker.root, path)
      const digest = createHash('sha256').update(bytes).digest('hex')
      const prior = this.#files(worker.id)?.find((one) => one.path === selected)
      if (prior?.state === 'uncertain') throw new Error('Delivery is uncertain. Check the destination before any further upload.')
      if (prior?.state === 'accepted' && prior.digest === digest) throw new Error('The channel already accepted this file. Do not repeat the upload.')
      if (prior?.state === 'waiting' && prior.digest !== digest && !userRequest?.includes(selected)) throw new Error('The prepared file changed. Ask the person to confirm the new version by path before sending it.')
      const record = (state: 'waiting' | 'uncertain' | 'accepted') => {
        const note = this.#deps.notes.all()[worker.id]
        if (!note) return
        const others = (note.fileDeliveries ?? []).filter((one) => (one.thread !== thread || one.path !== selected) && (state === 'waiting' || one !== prior))
        this.#deps.notes.set(worker.id, { ...note, fileDeliveries: [...others, { thread, path: selected, digest, state }] })
      }
      let sender: ChannelFileSender
      try {
        const route = this.#deps.channelFile?.(thread)
        if (!route) throw new Error(`${place} file delivery is unavailable. Connect its bot first.`)
        sender = route
      } catch (error) {
        record('waiting')
        throw error
      }
      await currentFileWorker()
      if (this.#files(worker.id)?.find((one) => one.path === selected) !== prior) throw new Error('Delivery changed. Check the latest receipt before retrying.')
      record('uncertain')
      const receipt = await sender(bytes, basename(path), image ?? 'application/octet-stream', caption, format, { session: manager, workers: [worker.id], ...(request === undefined ? {} : { request }), thread }, currentFileWorker)
      record('accepted')
      return JSON.stringify({ id: worker.id, ...receipt, path, sent: true, as: format, bytes: bytes.length, notice: `${place} accepted the selected file; user download is not confirmed.` })
    }
    if (domain === 'sessions') {
      if (command === 'list') {
        const asked = flags.has('--tag') ? required(flags, '--tag') : undefined
        const tag = asked === undefined ? undefined : findTag(settings.taskTags, asked)
        if (asked !== undefined && tag === undefined) throw new Error(`No tag named "${asked.trim()}".`)
        const all = (await this.#deps.sessions.kept(managerProjects(settings))).filter((one) => one.question !== true && (!flags.has('--managed') || this.#deps.managed(one.id)) && (tag === undefined || one.tags?.includes(tag.id) === true) && (!team || this.#deps.notes.all()[one.id]?.managerThread === this.#deps.managerThread?.()))
        return JSON.stringify(all.map((one) => ({ observedAt: Date.now(), id: one.id, root: one.root, title: one.title, state: one.state, status: one.status, provider: providerOf(one.id), summary: one.stands, number: one.number, fileDeliveries: this.#files(one.id), goalPause: one.goalPause, employeeId: one.employeeId, tags: knownTags(one.tags, settings.taskTags).map((tag) => tag.name), delivery: one.delivery, tasks: one.tasks, canStopTasks: one.canStopTasks === true, canInject: one.canInject === true, managed: this.#deps.managed(one.id), queued: one.queued?.length ?? 0, ...(one.checklist === undefined ? {} : { checklist: checklistSummary(one.checklist, false) }) })))
      }
      if (command === 'start') {
        const root = this.#project(required(flags, '--project'))
        const explicit = flags.get('--provider')
        const provider = explicit === undefined ? undefined : requestedProvider(explicit)
        if (explicit !== undefined && provider === undefined) throw new Error('Use a provider ID from providers list.')
        const resolved = managerProvider(settings, root, provider)
        const employeeId = flags.get('--employee')
        if (employeeId !== undefined) { if (this.#deps.employees === undefined) throw new Error('Employees are not ready yet.'); this.#deps.employees.active(employeeId) }
        const text = required(flags, '--text')
        const plan = taskPlan(settings.checklists ?? [], root, { goal: flags.get('--goal'), checklist: flags.get('--checklist'), items: flags.get('--items') })
        const first = plan.checklist === undefined ? undefined : currentItem(plan.checklist)
        if (first === undefined || plan.checklist === undefined) throw new Error('Missing --goal, --checklist or --items, and this folder has no default checklist. Use capabilities for the command format.')
        const preference = providerModel(settings, resolved.provider)
        let model = flags.has('--model') ? required(flags, '--model') : preference
        const requestedLevel = flags.has('--reasoning') ? required(flags, '--reasoning') : undefined
        let reasoning: SessionMessage['reasoning'] = requestedLevel === 'default' ? '' : providerReasoning(settings, resolved.provider)
        const levelRequested = requestedLevel !== undefined && requestedLevel !== 'default'
        if (flags.has('--model') || levelRequested) {
          const session = this.#deps.managerSession()
          const models = await this.#deps.sessions.models(root, resolved.provider)
          const selected = models?.find((one) => one.disabled !== true && one.value !== '' && (model === '' ? one.isDefault : one.value === model))
          if (selected === undefined) throw new Error('That model is unavailable for the selected provider. Run providers models and specify --model; no replacement was selected.')
          if (levelRequested) {
            const level = selected.reasoning?.find((one) => one.value === requestedLevel)
            if (level === undefined) throw new Error(`Unsupported --reasoning for ${selected.value}. Available levels: ${selected.reasoning?.map((one) => one.value).join(', ') || 'none listed'}. Use default for the model default.`)
            // Bind the model we validated even when the provider's local default differs.
            model = selected.value
            reasoning = level.value
          }
          const current = this.#deps.settings()
          if (session !== this.#deps.managerSession() || this.#deps.authorized?.() === false || !managerProjects(current).includes(root) || managerProvider(current, root, provider).provider !== resolved.provider) throw new Error('The Manager, project or provider changed while validating the model. Read current state before retrying.')
          if (!flags.has('--model') && providerModel(current, resolved.provider) !== preference) throw new Error('The default model changed while validating reasoning. Read current state before retrying.')
          if (employeeId !== undefined) this.#deps.employees?.active(employeeId)
        }
        const goal = itemCondition(first)
        const message: SessionMessage = { root, ...(employeeId === undefined ? {} : { employeeId }), provider: resolved.provider, mode: settings.chatMode, text, checklist: plan.checklist, ...modelSelection(model || undefined, reasoning) }
        const manager = this.#deps.managerSession()
        const request = this.#deps.managerRequest?.()
        const ownership = team ? { managerThread: this.#deps.managerThread?.() ?? 'main', ...(request === undefined ? {} : { managerRequestSource: request }), labels: this.#deps.threadLabels?.() ?? {} } : undefined
        const id = await this.#deps.sessions.startManaged(message, this.#deps.owner, operation, manager, () => manager === this.#deps.managerSession() && this.#deps.authorized?.() !== false, ownership)
        this.#own(id)
        if (flags.has('--title')) this.#deps.sessions.rename(id, required(flags, '--title'))
        const worker = await this.#worker(id)
        return JSON.stringify({ id, provider: resolved.provider, providerReason: resolved.reason, model, modelReason: flags.has('--model') ? 'task' : 'default', reasoning: reasoning || 'default', reasoningSource: requestedLevel === undefined ? 'default' : 'task', employeeId: worker.employeeId, state: worker.waits === true || (worker.queued?.length ?? 0) > 0 ? 'queued' : worker.state, goal, checklist: { ...checklistProgress(plan.checklist), items: plan.checklist.items.map((one) => one.title) } })
      }
      const id = this.#deps.sessions.taskId(required(flags, '--id'))
      const managerSession = this.#deps.managerSession()
      const worker = await this.#worker(id, command === 'attach' || command === 'show')
      if (managerSession !== this.#deps.managerSession() || this.#deps.authorized?.() === false) throw new Error('The originating Manager session is no longer authorized.')
      if (command === 'assign') {
        const choice = required(flags, '--employee')
        if (choice !== 'none') { if (this.#deps.employees === undefined) throw new Error('Employees are not ready yet.'); this.#deps.employees.active(choice) }
        this.#deps.sessions.assignEmployee(id, choice === 'none' ? null : choice)
        return JSON.stringify({ id, employeeId: choice === 'none' ? null : choice })
      }
      if (command === 'after') {
        const on = required(flags, '--on').trim()
        const after = on === 'none' ? [] : on.split(',').map((one) => this.#deps.sessions.taskId(one.trim()))
        return JSON.stringify({ id, after: this.#deps.sessions.link(id, 'after', after) })
      }
      if (command === 'tag') {
        if (!flags.has('--add') && !flags.has('--remove')) throw new Error('Supply --add <name>, --remove <name> or both.')
        const settings = this.#deps.settings()
        const removing = flags.has('--remove') ? findTag(settings.taskTags, required(flags, '--remove')) : undefined
        if (flags.has('--remove') && removing === undefined) throw new Error(`No tag named "${required(flags, '--remove').trim()}".`)
        const made = createTags(settings.taskTags, flags.has('--add') ? [required(flags, '--add')] : [], Date.now())
        this.#deps.sessions.setTags([id], made.tags.map((one) => one.id), removing === undefined ? [] : [removing.id])
        const catalog = usedTags(made.catalog, made.tags.map((one) => one.id), Date.now())
        this.#deps.saveSettings({ taskTags: catalog })
        return JSON.stringify({ id, tags: knownTags(this.#deps.notes.all()[id]?.tags, catalog).map((one) => one.name) })
      }
      if (command === 'attach') {
        if (this.#deps.managed(id)) return JSON.stringify({ id, attached: false, alreadyManaged: true })
        const note = this.#deps.notes.all()[id] ?? {}
        this.#deps.notes.set(id, { ...note, managerOwner: this.#deps.owner })
        this.#own(id)
        return JSON.stringify({ id, attached: true })
      }
      if (command === 'follow' || command === 'unfollow') {
        const thread = this.#deps.managerThread?.() ?? 'main'
        const tracker = this.#deps.trackedBy?.(id)
        const { managerUntracked: _untracked, ...note } = this.#deps.notes.all()[id] ?? {}
        if (command === 'unfollow') {
          if (tracker?.id !== thread) return JSON.stringify({ id, tracking: false, notice: tracker === undefined ? 'No thread tracks this worker.' : `This thread does not track this worker; ${tracker.said} does.` })
          this.#deps.notes.set(id, { ...note, managerUntracked: true })
          return JSON.stringify({ id, tracking: false, notice: 'No thread tracks this worker now; another thread can follow it.' })
        }
        if (tracker?.id === thread) return JSON.stringify({ id, tracking: true, notice: 'This thread already tracks this worker.' })
        if (tracker !== undefined) throw new Error(`${tracker.said} already tracks this worker, and only one thread can track a worker. Ask there to unfollow it first.`)
        this.#deps.notes.set(id, { ...note, managerThread: thread })
        return JSON.stringify({ id, tracking: true })
      }
      if (command === 'show') {
        const count = Number(flags.get('--last') ?? 10)
        if (!Number.isInteger(count) || count < 1 || count > 30) throw new Error('--last must be an integer from 1 to 30.')
        return JSON.stringify({ observedAt: Date.now(), id, model: worker.chosen ?? '', reasoning: worker.reasoning || 'default', employeeId: worker.employeeId, tags: knownTags(worker.tags, settings.taskTags).map((tag) => tag.name), state: worker.state, status: worker.status, number: worker.number, fileDeliveries: this.#files(id), goalPause: worker.goalPause, history: (worker.moves ?? []).map(formatStatusMove), moves: worker.moves ?? [], delivery: worker.delivery, tasks: worker.tasks, canStopTasks: worker.canStopTasks === true, canInject: worker.canInject === true, ...(worker.checklist === undefined ? {} : { checklist: checklistSummary(worker.checklist, true) }), items: (await this.#deps.sessions.items(id)).filter((item) => item.kind === 'mine' || item.kind === 'theirs' || item.kind === 'card' || item.kind === 'note').slice(-count) }, namesOnly)
      }
      if (command === 'checklist') {
        const was = worker.checklist?.items ?? []
        const remaining = [...was]
        const items = checklistItems(required(flags, '--items')).map((one) => {
          const index = remaining.findIndex((old) => old.title.trim() === one.title && old.check === one.check)
          const same = index < 0 ? undefined : remaining.splice(index, 1)[0]
          return same === undefined ? one : { ...one, id: same.id, ...(same.state === undefined || itemCondition({ ...one, id: same.id }) !== itemCondition(same) ? {} : { state: same.state }) }
        })
        if (was.some((old) => old.check === 'person' && old.state !== 'passed' && !items.some((one) => one.id === old.id && itemCondition(one) === itemCondition(old)))) throw new Error('Keep outstanding person approvals in the checklist. Only the person can resolve them.')
        const next: TaskChecklist = { ...(worker.checklist ?? {}), items }
        this.#deps.sessions.setChecklist(id, next)
        const pause = this.#deps.notes.all()[id]?.goalSafeguard?.pause
        if (pause !== undefined) return JSON.stringify({ id, checklist: checklistSummary(next, true), goalPause: pause, notice: 'Saved. The worker is still paused. Ask for a resume or correction before it can verify the revised checklist.' })
        return JSON.stringify({ id, checklist: checklistSummary(next, true), notice: 'Saved. If the current item changed, its goal is set once the worker rests.' })
      }
      if (command === 'retry' || command === 'steer') {
        if (!settings.chatProviders.includes(providerOf(id))) throw new Error('This worker provider is disabled. No replacement was selected.')
        return JSON.stringify(command === 'retry' ? await this.#deps.sessions.retryWithReceipt(id, operation) : await this.#deps.sessions.steer(id, required(flags, '--text'), operation))
      }
      if (command === 'send' || command === 'resume') {
        const provider = providerOf(id)
        if (!settings.chatProviders.includes(provider)) throw new Error(`Worker provider ${provider} is disabled. No replacement was selected.`)
        const message: SessionMessage = { session: id, root: worker.root, provider, mode: worker.mode, timeSource: { source: 'cli', via: 'geckit', id: operation }, text: required(flags, '--text'), ...modelSelection(worker.chosen, worker.reasoning) }
        if (command === 'send') {
          if (team) this.#own(id)
          return JSON.stringify(await this.#deps.sessions.sendWithReceipt(message, operation))
        }
        const quote = required(flags, '--request')
        if (!userRequest?.includes(quote)) throw new Error('Resume requires a current user request or correction in this thread.')
        const authorized = () => {
          const note = this.#deps.notes.all()[id]
          if (!(this.#deps.authorized?.() !== false && managerSession === this.#deps.managerSession() && this.#deps.managed(id) &&
            !note?.managerUntracked && (note?.managerThread ?? MANAGER_MAIN_THREAD) === (this.#deps.managerThread?.() ?? MANAGER_MAIN_THREAD) &&
            this.#deps.settings().chatProviders.includes(provider))) return false
          const paused = Object.entries(this.#deps.notes.all()).filter(([key, note]) =>
            note.goalSafeguard?.pause !== undefined && !note.hidden && !note.managerUntracked && note.status !== 'done' && note.status !== 'archived' &&
            this.#deps.managed(key) && (note.managerThread ?? MANAGER_MAIN_THREAD) === (this.#deps.managerThread?.() ?? MANAGER_MAIN_THREAD))
          if (paused.length > 1) {
            const numbers = new Set(Array.from(userRequest.matchAll(/\bT-(\d+)\b/gi), (match) => Number(match[1])))
            const named = paused.filter(([key, note]) => userRequest.includes(key) || (note.number !== undefined && numbers.has(note.number)))
            if (named.length !== 1 || named[0]?.[0] !== id) {
              const choices = paused.map(([key, note]) => `${note.number === undefined ? key : 'T-' + String(note.number)} ${note.title ?? ''}`)
              throw new Error(`Multiple paused tasks. Ask which task to resume by number or ID. Nothing was sent. ${choices.join(' | ')}`)
            }
          }
          return true
        }
        if (!authorized()) throw new Error('Only the tracking Manager thread can resume this worker.')
        if (team) this.#own(id)
        await this.#deps.sessions.resumeGoalSafeguard(id, message, { operation, authorized })
        const receipt = this.#deps.notes.all()[id]?.delivery
        if (receipt?.attempt !== operation) throw new Error('Resume delivery is uncertain. Inspect the worker before continuing.')
        return JSON.stringify(receipt)
      }
      if (command === 'stop') { this.#deps.sessions.stop(id); return JSON.stringify({ id, stopRequested: true }) }
      if (command === 'delete') {
        await this.#currentWorker(worker, managerSession)
        const deleted = (await this.#deps.sessions.remove([id])).includes(id)
        let notice = deleted ? undefined : 'Deletion was not confirmed. Running work was stopped and queued messages were canceled; the conversation is kept visible. Check the provider or host before trying again.'
        if (deleted) {
          const favorites = this.#deps.settings().favorites
          if (favorites.includes(id)) {
            try { this.#deps.saveSettings({ favorites: favorites.filter((one) => one !== id) }) } catch {
              notice = 'The conversation was deleted, but its favorite could not be saved. Do not repeat deletion; inspect settings and remove only this favorite.'
            }
          }
        }
        return JSON.stringify({ id, deleted, stopped: true, queueCleared: true, projectFilesKept: true, ...(notice === undefined ? {} : { notice }) })
      }
      if (command === 'mark') {
        const status = required(flags, '--status')
        if (status !== 'progress' && status !== 'todo' && status !== 'blocked' && status !== 'done' && status !== 'archived') throw new Error('Status must be todo, progress, blocked, done or archived.')
        if (this.#deps.authorized?.() === false) throw new Error('The originating Manager session is no longer authorized.')
        if (status === 'done') {
          const tasks = this.#deps.sessions.backgroundTasksPending(id) ? await this.#deps.sessions.checkedBackgroundTasks(id) : worker.tasks
          if (managerSession !== this.#deps.managerSession() || this.#deps.authorized?.() === false) throw new Error('The originating Manager session is no longer authorized.')
          if (this.#files(id)?.some((file) => file.state !== 'accepted')) throw new Error('File delivery is outstanding. Inspect sessions show. Do not regenerate the prepared file.')
          if (tasks?.some((task) => !taskTerminal(task))) throw new Error('Background work has not finished. Check the worker before marking it Done.')
          if ((worker.goal !== undefined && !goalMet(worker)) || (worker.checklist !== undefined && !checklistDone(worker.checklist))) throw new Error("The worker's goal or checklist is incomplete. Check its progress before marking it Done.")
        }
        const attribution = this.#deps.statusAttribution?.() ?? { executor: 'manager', origin: 'unknown', session: this.#deps.managerSession(), operation }
        if (status === 'archived') await this.#deps.sessions.archive(id, attribution)
        else this.#deps.sessions.mark(id, status === 'progress' ? undefined : status, attribution)
        return JSON.stringify({ id, status })
      }
      if (command === 'answer') {
        const cardId = required(flags, '--card')
        const card = (await this.#deps.sessions.items(id)).find((item) => item.id === cardId)
        if (managerSession !== this.#deps.managerSession() || this.#deps.authorized?.() === false) throw new Error('The originating Manager session is no longer authorized.')
        if (card?.kind !== 'card' || card.card.kind !== 'question' || card.card.answered !== undefined) throw new Error('That question is no longer awaiting an answer. Native permissions require the user’s own channel buttons or the GeckIt UI; the Manager CLI cannot approve them.')
        await this.#deps.sessions.answer(id, cardId.replace(/^card:/, ''), required(flags, '--text'))
        return JSON.stringify({ id, card: cardId, answered: true })
      }
    }
    if (domain === 'settings') return settingsCommand(args.slice(1), this.#deps.settings, this.#deps.saveSettings)
    if (productCommand(args) || ['devices', 'access'].includes(domain ?? '')) {
      if (this.#deps.product === undefined) throw new Error('Product configuration unavailable on this runtime.')
      return this.#deps.product(args)
    }
    throw new Error('This GeckIt CLI operation is unavailable. Run capabilities for supported commands and limitations.')
  }
}
