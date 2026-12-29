import { useEffect, useRef, useState } from 'react'

import type { CartesiaApi } from '../../../shared/api'
import { Icon } from './Icon'

const KEYS = 'https://play.cartesia.ai/keys'
const reason = (error: Error): string => error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
let stopCurrent: (() => void) | undefined

export function useVoicePlayback(api: CartesiaApi, text?: string, interrupted?: () => void) {
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle')
  const [problem, setProblem] = useState('')
  const own = useRef<() => void>(undefined)
  useEffect(() => () => own.current?.(), [text])
  const play = async (message: string): Promise<void> => {
    stopCurrent?.()
    setProblem('')
    setState('loading')
    let audio: HTMLAudioElement | undefined
    const stop = (): void => {
      if (own.current !== stop) return
      own.current = stopCurrent = undefined
      if (audio) {
        audio.onended = audio.onerror = null
        audio.pause()
        URL.revokeObjectURL(audio.src)
      } else api.stop()
      setState('idle')
    }
    own.current = stop
    stopCurrent = () => { interrupted?.(); stop() }
    try {
      const bytes = await api.speak(message)
      if (own.current !== stop) return
      audio = new Audio(URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })))
      audio.onended = stop
      audio.onerror = () => { interrupted?.(); setProblem('Could not play Cartesia audio.'); stop() }
      await audio.play()
      if (own.current === stop) setState('playing')
    } catch (error) {
      if (own.current !== stop) return
      interrupted?.()
      setProblem(error instanceof Error ? reason(error) : 'Could not play Cartesia audio.')
      stop()
    }
  }
  return { state, play, stop: () => own.current?.(), problem }
}

export function PlayVoice({ api, text, preview = false, disabled = false }: {
  readonly api: CartesiaApi
  readonly text: string
  readonly preview?: boolean
  readonly disabled?: boolean
}): React.JSX.Element {
  const { state, play, stop, problem } = useVoicePlayback(api, text)
  const busy = state !== 'idle'
  const label = busy ? 'Stop' : preview ? 'Preview voice' : 'Play answer with Cartesia'
  return <>
    <button type="button" className={preview ? 'quiet' : 'icon-button copy-answer'} disabled={!busy && disabled}
      style={!preview && busy ? { opacity: 1 } : undefined} title={label} aria-label={label} onClick={() => busy ? stop() : void play(text)}>
      {preview ? label : <Icon name={busy ? 'stop' : 'play'} size={13} />}
    </button>
    {state === 'loading' && <span role="status">Generating audio…</span>}
    {problem && <span role="alert" className="cartesia-error">{problem}</span>}
  </>
}

const openKeys = (event: React.MouseEvent): void => { event.preventDefault(); window.geckit.chat.openLink(KEYS) }

// Cartesia's free plan is the way in: say it wherever a key is asked for.
export function CartesiaFreePlan(): React.JSX.Element {
  return <div className="cartesia-free">
    <span className="cartesia-free-badge">Free to try</span>
    <span>Cartesia's free plan includes monthly credits, enough to try voice mode at no cost.</span>
    <a href={KEYS} onClick={openKeys}>Get a free API key <Icon name="external" size={11} /></a>
  </div>
}

export function CartesiaSettings({ api, language }: { readonly api: CartesiaApi; readonly language: string }): React.JSX.Element {
  const [saved, setSaved] = useState<string | null>(null)
  const [key, setKey] = useState('')
  const [voice, setVoice] = useState('')
  const [busy, setBusy] = useState(true)
  const [editing, setEditing] = useState(false)
  const [problem, setProblem] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let here = true
    void api.voice().then((id) => {
      if (here) { setSaved(id); setVoice(id ?? '') }
    }, (error: Error) => { if (here) setProblem(reason(error)) }).finally(() => { if (here) setBusy(false) })
    return () => { here = false }
  }, [api])
  const update = async (remove: boolean): Promise<void> => {
    stopCurrent?.()
    setBusy(true)
    setProblem('')
    setNotice('')
    try {
      if (remove) await api.remove()
      else await api.save(key.trim(), voice.trim())
      setKey('')
      setSaved(remove ? null : voice.trim())
      setVoice(remove ? '' : voice.trim())
      setEditing(false)
      setNotice(remove ? 'Key removed.' : 'Saved.')
    } catch (error) {
      setProblem(error instanceof Error ? reason(error) : 'Could not update Cartesia.')
    } finally { setBusy(false) }
  }
  const connected = saved !== null
  const form = !busy && (!connected || editing)
  const ready = connected ? key.trim() !== '' || saved !== voice.trim() : key.trim() !== ''
  return <div className="voice-row" aria-labelledby="cartesia-heading">
    <div className="voice-row-main">
      <span className="voice-row-icon" aria-hidden="true"><Icon name="waveform" size={15} /></span>
      <span className="voice-row-copy">
        <span className="voice-row-name" id="cartesia-heading">Cartesia voice</span>
        <span className="voice-row-detail">{connected ? `Reads replies as ${saved === '' ? 'Skylar' : saved}. Each phrase uses credits.` : 'Reads progress and replies aloud. Needs a Cartesia API key.'}</span>
      </span>
      {!busy && <span role="status" className="voice-row-state"><span className={connected ? 'host-dot' : 'host-dot idle'} />{connected ? 'Connected' : 'Not set up'}</span>}
    </div>
    {connected && !editing && <div className="voice-row-actions">
      <PlayVoice api={api} preview disabled={busy} text={language === 'Russian' ? 'Привет! Так я буду озвучивать ответы в GeckIt.' : 'Hello! This is how I will read your answers in GeckIt.'} />
      <button type="button" className="quiet" disabled={busy} onClick={() => { setEditing(true); setNotice('') }}>Change key or voice</button>
      <button type="button" className="quiet voice-remove" disabled={busy} onClick={() => void update(true)}>Remove key</button>
    </div>}
    {form && <form className="voice-row-form" onSubmit={(event) => { event.preventDefault(); if (ready) void update(false) }}>
      {!connected && <CartesiaFreePlan />}
      <label htmlFor="cartesia-key">API key</label>
      <input id="cartesia-key" type="password" autoComplete="off" disabled={busy} placeholder={connected ? 'Leave blank to keep the saved key' : 'Paste your API key'} value={key} onChange={(event) => { setKey(event.target.value); setNotice('') }} />
      <label htmlFor="cartesia-voice">Voice ID <span className="voice-optional">optional</span></label>
      <input id="cartesia-voice" type="text" spellCheck={false} disabled={busy} value={voice} placeholder="Skylar (default)" onChange={(event) => { setVoice(event.target.value); setNotice('') }} />
      <div className="configuration-actions">
        <button type="submit" className="primary" disabled={busy || !ready}>{connected ? 'Save' : 'Connect Cartesia'}</button>
        {connected && <button type="button" className="quiet" onClick={() => { setEditing(false); setKey(''); setVoice(saved) }}>Cancel</button>}
      </div>
      <p className="voice-fineprint">Your key stays encrypted where your conversations run. Preview, Play and voice mode send text to Cartesia.</p>
    </form>}
    {notice && <p role="status" className="voice-row-note">{notice}</p>}
    {problem && <p role="alert" className="voice-row-note configuration-error">{problem}</p>}
  </div>
}

// Voice mode pressed with no key: set it up right in the composer, then start.
export function VoiceSetup({ api, saved, cancel }: {
  readonly api: CartesiaApi
  readonly saved: () => void
  readonly cancel: () => void
}): React.JSX.Element {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const save = async (): Promise<void> => {
    setBusy(true)
    setProblem('')
    try {
      await api.save(key.trim(), '')
      saved()
    } catch (error) {
      setProblem(error instanceof Error ? reason(error) : 'Could not save the key.')
      setBusy(false)
    }
  }
  return <form className="voice-setup" aria-labelledby="voice-setup-title" onSubmit={(event) => { event.preventDefault(); if (key.trim() !== '') void save() }}>
    <span className="voice-settings-mark" aria-hidden="true"><Icon name="waveform" size={16} /></span>
    <div className="voice-setup-body">
      <h4 id="voice-setup-title">Add a Cartesia key to talk</h4>
      <p>Voice mode reads replies aloud with Cartesia. Its free plan includes monthly credits, so you can try it at no cost.</p>
      <div className="voice-setup-row">
        <input type="password" autoComplete="off" autoFocus aria-label="Cartesia API key" placeholder="Paste your Cartesia API key" disabled={busy} value={key} onChange={(event) => { setKey(event.target.value); setProblem('') }} />
        <button type="submit" className="primary" disabled={busy || key.trim() === ''}>{busy ? 'Saving…' : 'Save and start'}</button>
      </div>
      {problem && <p role="alert" className="cartesia-error">{problem}</p>}
      <div className="voice-setup-foot">
        <a href={KEYS} onClick={openKeys}>Get a free API key <Icon name="external" size={11} /></a>
        <span>Stays encrypted where your conversations run</span>
        <span className="spacer" />
        <button type="button" className="voice-action" onClick={cancel}>Not now</button>
      </div>
    </div>
  </form>
}
