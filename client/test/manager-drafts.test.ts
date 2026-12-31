import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { discardDraft, draftFor, NEW_CONVERSATION } from '../src/renderer/src/chat/manager-drafts'
import { keepEntries } from '../src/renderer/src/kept'

const storage = new Map<string, unknown>()
vi.mock('../src/renderer/src/kept', () => ({
  readKept: async (key: string) => storage.get(key),
  keepEntries: vi.fn(async (entries: [string, unknown][]) => {
    for (const [key, value] of entries) {
      if (value === undefined) storage.delete(key)
      else storage.set(key, value)
    }
    return true
  }),
}))

describe('Manager attachment drafts', () => {
  beforeEach(() => {
    storage.clear()
    vi.stubGlobal('window', {})
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('keeps unsent files in the conversation created by a voice message', async () => {
    const draft = draftFor(NEW_CONVERSATION)
    await draft.load()
    const request = { id: 'spoken', create: {}, text: 'Hello' }
    const files = [new File(['doc'], 'notes.txt')]
    await draft.save({ text: 'Separate input', files, pending: { spoken: true, phase: 'sending', request } })
    await draft.accepted(request, { id: request.id, session: 'session', thread: 'created', state: 'sent' })
    expect(draft.current()).toEqual({ text: '' })
    expect(draftFor('created').current()).toEqual({ text: 'Separate input', files })
  })

  it('keeps the original stored files if a voice draft cannot move due to quota', async () => {
    const draft = draftFor(NEW_CONVERSATION)
    await draft.load()
    const request = { id: 'spoken-full', create: {}, text: 'Start' }
    const files = [new File(['original'], 'draft.txt')]
    await draft.save({ text: '', files, pending: { spoken: true, phase: 'sending', request } })
    const original = new Map(storage)
    vi.mocked(keepEntries).mockResolvedValueOnce(false)
    await draft.accepted(request, { id: request.id, session: 'session', thread: 'quota', state: 'sent' })
    expect(vi.mocked(keepEntries).mock.lastCall?.[0]).toHaveLength(4)
    expect(storage).toEqual(original)
    expect(draftFor('quota').current()).toMatchObject({ files, storageFailed: true })
    expect(draft.current()).toEqual({ text: '' })
  })

  it('keeps blobs out of text edits and removes them when the conversation is deleted or replaced', async () => {
    const draft = draftFor('existing')
    await draft.load()
    const files = [new File(['data'], 'doc.txt')]
    await draft.save({ text: '', files })
    await draft.save({ text: 'Read', files })
    expect(vi.mocked(keepEntries).mock.lastCall?.[0]).toHaveLength(1)
    expect(storage.size).toBe(2)
    const replacement = draftFor('existing', 'revision-2')
    await replacement.load()
    expect(replacement.current()).toEqual({ text: '' })
    expect(storage.size).toBe(0)
    await replacement.save({ text: '', files })
    discardDraft('existing', 'revision-2')
    expect(storage.size).toBe(0)
    expect(replacement.current()).toEqual({ text: '' })
  })

  it('only reconciles an old shared pending request on the matching session', async () => {
    const request = { id: 'pending', text: 'Review', session: 'remote' }
    storage.set('manager-chat-draft', { text: request.text, pending: { request, phase: 'sending' } })
    const local = draftFor('main')
    await local.load('local')
    expect(local.current()).toEqual({ text: '' })
    window.geckitWorkspaceId = 'other'
    const remote = draftFor('main')
    await remote.load('remote')
    expect(remote.current().pending).toEqual({ request, phase: 'checking' })
    expect(storage.has('manager-chat-draft')).toBe(false)
  })

  it('retains the draft in memory and reports an unavailable store', async () => {
    const draft = draftFor('unavailable')
    await draft.load()
    vi.mocked(keepEntries).mockResolvedValueOnce(false)
    const files = [new File(['doc'], 'notes.txt')]
    await draft.save({ text: '', files })
    expect(draft.current()).toMatchObject({ files, storageFailed: true })
    await draft.save({ text: 'Retry', files })
    expect(draft.current().storageFailed).toBeUndefined()
    expect(storage.size).toBe(2)
  })
})
