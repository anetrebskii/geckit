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

export function CartesiaSettings({ api, language }: { readonly api: CartesiaApi; readonly language: string }): React.JSX.Element {
  const [saved, setSaved] = useState<string | null>(null)
  const [key, setKey] = useState('')
  const [voice, setVoice] = useState('')
  const [busy, setBusy] = useState(true)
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
      setNotice(remove ? 'Key removed.' : 'Saved.')
    } catch (error) {
      setProblem(error instanceof Error ? reason(error) : 'Could not update Cartesia.')
    } finally { setBusy(false) }
  }
  const changed = key.trim() !== '' || (saved !== null && saved !== voice.trim())
  return <section className="field configuration-settings" aria-labelledby="cartesia-heading">
    <h3 id="cartesia-heading">Cartesia voice</h3>
    <p>Preview sends a sample to Cartesia. Play sends an answer. Voice mode sends progress and replies in short phrases. Each request uses credits. Your key stays encrypted on this computer.</p>
    <label htmlFor="cartesia-key">API key</label>
    <p><a href={KEYS} onClick={(event) => { event.preventDefault(); window.geckit.chat.openLink(KEYS) }}>Get a Cartesia API key</a></p>
    <input id="cartesia-key" type="password" autoComplete="off" disabled={busy} placeholder={saved === null ? 'Cartesia API key' : 'Key saved — enter a new key to replace it'} value={key} onChange={(event) => { setKey(event.target.value); setNotice('') }} />
    <label htmlFor="cartesia-voice">Voice ID</label>
    <input id="cartesia-voice" type="text" spellCheck={false} disabled={busy} value={voice} placeholder="Skylar (default)" onChange={(event) => { setVoice(event.target.value); setNotice('') }} />
    <div className="configuration-actions">
      <button type="button" className="primary" disabled={busy || !changed} onClick={() => void update(false)}>Save</button>
      <PlayVoice api={api} preview disabled={busy || changed || saved === null} text={language === 'Russian' ? 'Привет! Так я буду озвучивать ответы в GeckIt.' : 'Hello! This is how I will read your answers in GeckIt.'} />
      {saved !== null && <button type="button" className="quiet" disabled={busy} onClick={() => void update(true)}>Remove key</button>}
    </div>
    {notice && <p role="status">{notice}</p>}
    {problem && <p role="alert" className="configuration-error">{problem}</p>}
  </section>
}
