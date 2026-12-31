import { modelLabel, useProviderModels } from '../provider-models'
import { typed } from '../time-marks'
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'

import type { SessionItem, Settings } from '../../../shared/api'
import type { ManagerSendRequest, ManagerThread, ManagerView } from '../../../shared/manager'
import { MANAGER_CHAT_UPDATE, MANAGER_MAIN_THREAD } from '../../../shared/manager'
import { llmProviderInfo } from '../../../shared/providers'
import { fileProblem, ManagerFiles, readFiles } from './ManagerFiles'
import { Icon } from '../ui/Icon'
import { Picker } from '../ui/Menu'
import { draftFor, NEW_CONVERSATION } from './manager-drafts'
import type { PendingSend } from './manager-drafts'
import { ON_PHONE } from '../on-phone'
import { useComposerKey } from './composer-keys'
import { DictatingStrip, fitField, KeptRecording, PhoneDictationStatus, SendControls, useDictation } from './MessageControls'
import { StartVoiceMode, VoiceConversation } from './VoiceConversation'

const AGAIN = 'Another model reads the whole conversation again at your next message.'

/** The conversation's assistant, which stays as it was given, and its model, changed here as in any conversation. */
function ModelControls({ thread, settings, disabled, onModel }: { readonly thread: ManagerThread; readonly settings: Settings; readonly disabled: boolean; readonly onModel: (model: string) => void }): React.JSX.Element {
  const { said, catalog: list, ask } = useProviderModels(thread.provider, undefined, false)
  const assistant = llmProviderInfo(thread.provider, 'stream', settings.providerPlugins).name
  const named = modelLabel(list, thread.model)
  const choices = [
    { value: '', label: 'Default', says: `as ${assistant} is set up` },
    ...(list !== undefined ? list.filter((one) => one.value !== '').map((one) => ({ value: one.value, label: one.name, ...(one.disabled === true ? { disabled: true } : {}), ...(one.says === undefined ? {} : { says: one.says }) })) : [{ value: '__asking', label: said === 'unsaid' ? `${assistant} did not say which models it has` : `Asking ${assistant}...` }]),
  ]
  return <>
    <Picker className="picker assistant-picker" label={assistant} title="Assistant" chosen={thread.provider} disabled choices={[{ value: thread.provider, label: assistant, says: 'Each Manager conversation keeps the assistant it was started with.' }]} onPick={() => undefined} />
    <Picker label={named} title="Model" chosen={thread.model} disabled={disabled} choices={choices} {...(thread.session === undefined ? {} : { note: AGAIN })} onOpen={ask} onPick={(value) => { if (value !== '__asking' && value !== thread.model) onModel(value) }} />
  </>
}

export function ManagerComposer({ drop, view, settings, connected, historyReady, closed, posted, thread, onModel, voiceItems, onVoice }: {
  readonly drop: React.Ref<(files: File[]) => void>
  readonly voiceItems: readonly SessionItem[] | undefined
  readonly onVoice: (on: boolean) => void
  readonly view: ManagerView
  readonly settings: Settings
  readonly connected: boolean
  readonly historyReady: boolean
  readonly closed?: string | undefined
  readonly posted?: string | undefined
  readonly thread?: ManagerThread | undefined
  readonly onModel?: ((model: string) => void) | undefined
}): React.JSX.Element {
  const store = draftFor(thread?.id ?? MANAGER_MAIN_THREAD, view.historyRevision)
  const { subscribe, current, load, save, reconcile, accepted } = store
  const held = useSyncExternalStore(subscribe, current, current)
  const remote = ON_PHONE || window.geckitWorkspaceId !== undefined
  const input = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const [ready, setReady] = useState(store.ready)
  const busy = held.pending !== undefined && held.pending.phase !== 'failed'
  const blocked = !connected ? 'Computer disconnected. Reconnect to send.' : view.appChat !== true ? MANAGER_CHAT_UPDATE : !view.config.enabled ? 'Manager disabled. History is kept.' : view.state === 'paused' ? 'Manager paused' : view.state === 'blocked' ? 'Manager unavailable' : closed
  useEffect(() => { void load(view.session?.id).then(() => setReady(true)) }, [load, view.session?.id])
  useEffect(() => { if (ready && connected && view.appChat === true && held.pending?.phase === 'checking') void reconcile() }, [ready, connected, view, reconcile, held.pending?.phase])
  useEffect(() => { if (!ON_PHONE && ready && blocked === undefined && !busy) field.current?.focus({ preventScroll: true }) }, [ready, blocked, busy])
  useLayoutEffect(() => { if (field.current !== null) fitField(field.current, held.text) }, [held.text])
  const write = (text: string): void => {
    const draft = current()
    void save({ text, files: draft.files, ...(draft.pending === undefined || draft.pending.phase === 'failed' ? {} : { pending: draft.pending }) })
  }
  const remove = useCallback((index: number) => {
    const draft = current()
    setProblem('')
    void save({ text: draft.text, files: draft.files?.filter((_, at) => at !== index) })
  }, [current, save])
  const add = (files: File[]): void => {
    if (!ready || busy || !files.length) return
    if (!view.appFiles) { setProblem('Update GeckIt on the computer to attach files.'); return }
    const draft = current()
    const next = [...(draft.files ?? []), ...files]
    const error = fileProblem(next, remote)
    setProblem(error ?? '')
    if (error === undefined) void save({ text: draft.text, files: next })
    field.current?.focus()
  }
  useImperativeHandle(drop, () => add)
  const dictation = useDictation({ settings, draft: held.text, setDraft: write, field, place: view.session?.id ?? 'manager', session: view.session?.id, autoSend: () => { void send() }, sendLater: () => { const go = send; return () => void go() } })
  const send = async (spoken?: string): Promise<void> => {
    const draft = current()
    const files = spoken === undefined ? draft.files ?? [] : []
    const text = spoken ?? draft.text
    if (files.length && !view.appFiles) { setProblem('Update GeckIt on the computer to attach files.'); return }
    if (!ready || !historyReady || (draft.pending !== undefined && draft.pending.phase !== 'failed') || blocked !== undefined || (!files.length && text.trim() === '')) return
    const request: ManagerSendRequest = draft.pending?.phase === 'failed' &&
      Boolean(draft.pending.spoken) === (spoken !== undefined) && draft.pending.request.text === text &&
      draft.pending.request.session === view.session?.id && (draft.pending.request.create !== undefined) === (thread?.id === NEW_CONVERSATION)
      ? draft.pending.request
      : { id: crypto.randomUUID(), text, ...(view.session === undefined ? {} : { session: view.session.id }), ...(thread?.id === NEW_CONVERSATION ? { create: thread.model === '' ? {} : { model: thread.model } } : {}) }
    const pending: PendingSend = { request, phase: 'sending', ...(spoken === undefined ? {} : { spoken: true }) }
    setProblem('')
    await save({ text: draft.text, files: draft.files, pending })
    try {
      const payload = files.length ? { ...request, files: await readFiles(files, remote) } : request
      await accepted(request, await window.geckit.manager.send(payload))
    } catch (caught) {
      if (current().pending?.request.id !== request.id) return
      await save({ ...current(), pending: { ...pending, phase: 'checking', ...(caught instanceof Error ? { error: caught.message } : {}) } })
      await reconcile()
    }
  }
  const cannot = !ready || !historyReady || busy || blocked !== undefined
  const voiceAvailable = !ON_PHONE && thread?.place === undefined && window.geckit.vad && window.geckit.cartesia
  const talking = Boolean(voiceAvailable && voiceItems)
  useComposerKey('voice', field, () => {
    if (talking) onVoice(false)
    else if (!cannot && !dictation.capturing) onVoice(true)
  }, Boolean(voiceAvailable))
  const hint = blocked ?? posted ?? ''
  const session = view.session?.id
  return <div className="composer manager-composer">
    {held.pending === undefined ? null : <div className="manager-send-state" role="status"><span>{held.pending.phase === 'sending' ? 'Sending...' : held.pending.phase === 'checking' ? 'Checking whether your message was received...' : 'Message was not sent. Try again.'}</span>{held.pending.phase === 'failed' && held.pending.error !== undefined && held.pending.error !== 'Message was not sent. Try again.' ? <span>{held.pending.error}</span> : null}{held.pending.phase === 'checking' && connected && view.appChat === true ? <button type="button" className="quiet small" onClick={() => { void reconcile() }}>Check status</button> : null}</div>}
    {held.storageFailed ? <p className="manager-error" role="alert">Could not save the draft on this device. Keep this window open until you send it.</p> : null}
    {problem === '' ? null : <p className="manager-error" role="alert">{problem}</p>}
    <div className="composer-inner">
      {held.files?.length ? <ManagerFiles files={held.files} disabled={busy} remove={remove} /> : null}
      <input ref={input} type="file" hidden multiple onChange={(event) => {
        add(Array.from(event.currentTarget.files ?? []))
        event.currentTarget.value = ''
      }} />
      <textarea ref={field} onPaste={(event) => {
        if (event.clipboardData.files.length) { event.preventDefault(); add(Array.from(event.clipboardData.files)) }
      }} rows={1} enterKeyHint={ON_PHONE ? 'enter' : undefined} value={held.text} disabled={!ready || busy} readOnly={dictation.capturing} placeholder={dictation.placeholder('Message Manager')} aria-label="Message Manager" onChange={(event) => { typed(view.session?.id); write(event.target.value) }} onKeyDown={(event) => {
        if (ON_PHONE && event.key === 'Enter') return
        if (dictation.keyDown(event)) return
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); void send() }
      }} />
      <DictatingStrip dictation={dictation} />
      {talking && voiceItems && window.geckit.vad && window.geckit.cartesia && (
        <VoiceConversation manager api={window.geckit.cartesia} vad={window.geckit.vad} device={settings.microphoneDeviceId}
          items={voiceItems} working={view.state === 'working' || thread?.manager !== undefined || busy}
          blocked={cannot || view.decisions.length > 0 || view.requests?.some((request) => request.state !== 'sent') === true || view.historyPending !== undefined || thread?.hold === 'compacting' ||
            (held.pending !== undefined && !held.pending.spoken)}
          send={(text) => { void send(text) }} end={() => onVoice(false)} />
      )}
      <div className="composer-bar">
        {view.appFiles ? <button type="button" className="icon-button" title="Attach files" aria-label="Attach files" disabled={!ready || busy} onClick={() => input.current?.click()}><Icon name="paperclip" size={15} /></button> : null}
        {thread === undefined || onModel === undefined ? null : <ModelControls thread={thread} settings={settings} disabled={!connected} onModel={onModel} />}
        {ON_PHONE ? null : <span className="composer-hint manager-composer-hint" role="status">{hint}</span>}
        <KeptRecording dictation={dictation} />
        <span className="spacer" />
        {voiceAvailable && !talking && <StartVoiceMode disabled={cannot || dictation.capturing} start={() => onVoice(true)} />}
        <SendControls dictation={dictation} pictures={held.files?.length ?? 0} typed={held.text.trim() !== ''} working={view.state === 'working'} cannot={cannot} micDisabled={cannot || talking} onSend={() => { void send() }} onStop={session === undefined ? undefined : () => { void window.geckit.manager.stop(session) }} />
      </div>
    </div>
    <PhoneDictationStatus dictation={dictation} />
    {ON_PHONE && hint !== '' ? <p className="manager-composer-hint" role="status">{hint}</p> : null}
  </div>
}
