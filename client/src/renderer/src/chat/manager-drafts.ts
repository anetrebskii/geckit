import type { ManagerRequestReceipt, ManagerSendRequest } from '../../../shared/manager'
import { MANAGER_MAIN_THREAD } from '../../../shared/manager'
import { keepEntries, readKept } from '../kept'

export interface PendingSend {
  readonly spoken?: true
  readonly request: ManagerSendRequest
  readonly phase: 'sending' | 'checking' | 'failed'
  readonly error?: string
}

interface ManagerDraft extends Pick<ManagerSendRequest, 'text'> {
  readonly files?: readonly File[] | undefined
  readonly pending?: PendingSend
  readonly storageFailed?: boolean
}

const KEY = 'manager-chat-draft'
/** The conversation shown before its first message, made on the computer only when that message is sent. */
export const NEW_CONVERSATION = 'new'
function createDraft(key: string, revision?: string) {
  let draft: ManagerDraft = { text: '' }
  let loaded = false
  let loading: Promise<void> | undefined
  let checking: Promise<void> | undefined
  const listeners = new Set<() => void>()
  const subscribe = (said: () => void): (() => void) => { listeners.add(said); return () => { listeners.delete(said) } }
  const notify = (): void => { for (const said of listeners) said() }
  const filesKey = `${key}:files`
  let filesDirty = false
  let discarded = false
  const save = async (next: ManagerDraft, movedFrom?: string): Promise<void> => {
    if (discarded) return
    const previous = draft
    draft = next
    notify()
    // Keep the file blobs out of the transaction on ordinary keystrokes.
    const { files, storageFailed: _failed, ...message } = next
    const entries: [string, unknown][] = [[key, { ...message, revision, hasFiles: Boolean(files?.length) }]]
    if (previous.files !== files || filesDirty) {
      filesDirty = true
      entries.push([filesKey, files?.length ? files : undefined])
    }
    // Move a voice-started draft atomically. Quota errors must leave the source recoverable.
    if (movedFrom) entries.unshift([movedFrom, undefined], [`${movedFrom}:files`, undefined])
    const kept = await keepEntries(entries)
    if (kept && draft === next) filesDirty = false
    if (!kept && draft === next) {
      draft = { ...next, storageFailed: true }
      notify()
    }
  }
  const load = (session?: string): Promise<void> => loading ??= (async () => {
    let kept = await readKept<ManagerDraft & { hasFiles?: boolean; revision?: string }>(key)
    if (kept && kept.revision !== revision) {
      await keepEntries([[key, undefined], [filesKey, undefined]])
      kept = undefined
    }
    if (kept === undefined && revision === undefined) {
      // Older versions shared one draft across all windows. Only check a receipt on its own session.
      const legacy = await readKept<ManagerDraft>(KEY)
      if (legacy && (legacy.pending ? session !== undefined && legacy.pending.request.session === session : key === `${KEY}:${MANAGER_MAIN_THREAD}`)) {
        kept = legacy
        await keepEntries([[key, legacy], [KEY, undefined]])
      }
    }
    if (kept !== undefined) {
      const files = kept.hasFiles ? await readKept<readonly File[]>(filesKey) : kept.files
      filesDirty = !kept.hasFiles && files !== undefined
      if (discarded) return
      draft = { text: kept.text, files, ...(kept.pending === undefined ? {} : { pending: { ...kept.pending, phase: kept.pending.phase === 'failed' ? 'failed' : 'checking' } }) }
    }
    loaded = true
    notify()
  })()

  const accepted = async (request: ManagerSendRequest, receipt: ManagerRequestReceipt): Promise<void> => {
    if (draft.pending?.request.id !== request.id) return
    const unsent = draft.pending.spoken && (draft.text || draft.files?.length) ? { text: draft.text, files: draft.files } : undefined
    if (unsent && request.create && receipt.thread) {
      const destination = draftFor(receipt.thread)
      await destination.load()
      if (draft.pending?.request.id !== request.id) return
      await destination.save(unsent, key)
      draft = { text: '' }
      filesDirty = false
      notify()
    } else await save(unsent ?? { text: '' })
    if (listeners.size > 0) window.dispatchEvent(new CustomEvent('manager:sent', { detail: receipt.session }))
  }

  async function reconcile(): Promise<void> {
    if (checking !== undefined) return checking
    const pending = draft.pending
    if (pending === undefined || pending.phase === 'failed') return
    checking = (async () => {
      try {
        const receipt = await window.geckit.manager.receipt(pending.request.id)
        if (draft.pending?.request.id !== pending.request.id) return
        if (receipt !== undefined) await accepted(pending.request, receipt)
        else await save({ ...draft, pending: { ...pending, phase: 'failed', error: pending.error ?? 'Message was not sent. Try again.' } })
      } catch {
        if (draft.pending?.request.id === pending.request.id) await save({ ...draft, pending: { ...pending, phase: 'checking' } })
      }
    })().finally(() => { checking = undefined })
    return checking
  }

  const discard = (): void => {
    discarded = true
    draft = { text: '' }
    notify()
  }
  return { revision, discard, subscribe, current: () => draft, ready: () => loaded, save, load, accepted, reconcile }
}

const drafts = new Map<string, ReturnType<typeof createDraft>>()
function draftKey(thread: string): string {
  const server = window.geckitWorkspaceId
  return (server === undefined ? '' : `server:${server}:`) + `${KEY}:${thread}`
}

export function discardDraft(thread: string, revision?: string): void {
  const key = draftKey(thread)
  const store = drafts.get(key)
  if (store && store.revision !== revision) return
  store?.discard()
  drafts.delete(key)
  void keepEntries([[key, undefined], [`${key}:files`, undefined]])
}

export function draftFor(thread: string, revision?: string) {
  const key = draftKey(thread)
  let store = drafts.get(key)
  if (!store || store.revision !== revision) {
    store = createDraft(key, revision)
    drafts.set(key, store)
  }
  return store
}
