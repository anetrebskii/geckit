import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'

import type { CartesiaApi, SessionItem, VadApi } from '../../../shared/api'
import { base64, speechWav } from '../recorder'
import { listenContinuously } from '../vad'
import { spokenTurn, voiceAction } from '../../../shared/voice-turn'
import { useVoicePlayback, VoiceSetup } from '../ui/Cartesia'
import { Icon } from '../ui/Icon'
import { MOD } from '../ui/Shortcuts'

export function StartVoiceMode({ disabled, start }: { readonly disabled: boolean; readonly start: () => void }): React.JSX.Element {
  return <button type="button" className="icon-button" aria-label="Start voice mode"
    title={`Start voice mode (${MOD}+Shift+D). Pauses send messages automatically. Cartesia reads replies aloud.`}
    disabled={disabled} onClick={start}>
    <Icon name="waveform" size={16} />
  </button>
}

export function VoiceConversation({ items, working, device, send, manager = false, api, vad, end, blocked }: {
  readonly items: readonly SessionItem[]
  readonly working: boolean
  readonly manager?: boolean
  readonly device: string
  readonly send: (text: string) => void
  readonly api: CartesiaApi
  readonly vad: VadApi
  readonly end: () => void
  readonly blocked: boolean
}): React.JSX.Element {
  const [attempt, retry] = useState(0)
  const [status, setStatus] = useState('Starting voice mode…')
  const [issue, setIssue] = useState('')
  const [failed, setFailed] = useState(false)
  const [caption, setCaption] = useState('')
  const [needsKey, setNeedsKey] = useState(false)
  const pending = useRef<ReturnType<typeof spokenTurn>>(undefined)
  const clip = useRef('')
  const playback = useVoicePlayback(api, undefined, () => { pending.current = undefined })
  const skip = (): void => {
    pending.current = undefined
    playback.stop()
  }
  const interrupt = useEffectEvent(() => {
    if (playback.state === 'idle') return undefined
    skip()
    return playback.state === 'playing' ? clip.current : ''
  })
  const receive = useEffectEvent((text: string, interrupted: string | undefined) => {
    const action = voiceAction(text, interrupted)
    if (action === 'ignore') return
    if (action === 'end') { end(); return }
    if (blocked || (working && interrupted === undefined)) {
      setIssue('Message not sent. Wait for the chat to be ready, then speak again.')
      return
    }
    setIssue('')
    playback.stop()
    pending.current = spokenTurn(text, items.findLast((item) => item.kind === 'mine')?.id, manager)
    send(text)
  })

  useLayoutEffect(() => {
    let active = true
    let close: (() => void) | undefined
    let queue = Promise.resolve()
    let revision = 0
    let previewing = false
    let echo: string | undefined
    const preview = async (samples: Float32Array): Promise<void> => {
      if (previewing) return
      previewing = true
      const current = revision
      try {
        const audio = await base64(speechWav(samples))
        if (!active || current !== revision) return
        const result = await window.geckit.transcribe({ audio })
        if (active && current === revision && result.ok && result.text) setCaption(result.text.trim())
      } catch {
        // Previews are optional. The complete phrase reports transcription failures.
      } finally { previewing = false }
    }
    const fail = (error: Error): void => {
      if (!active) return
      active = false
      setCaption('')
      setFailed(true)
      setStatus('Voice mode paused')
      setIssue(error.message)
    }
    const start = async (): Promise<void> => {
      if (await api.voice() === null) { if (active) setNeedsKey(true); return }
      if (!active) return
      setNeedsKey(false)
      close = listenContinuously(vad, device, () => setStatus('Listening'), (samples) => {
        const interrupted = echo
        const current = ++revision
        if (samples === null) {
          setCaption('')
          setStatus('Listening')
          setIssue('This phrase exceeded three minutes and was not sent. Pause, then speak again.')
          return
        }
        queue = queue.then(async () => {
          if (!active) return
          if (current === revision) setStatus('Transcribing…')
          const audio = await base64(speechWav(samples))
          if (!active) return
          const answer = await window.geckit.transcribe({ audio })
          if (!active) return
          if (!answer.ok) throw new Error(answer.error ?? 'Could not transcribe this phrase.')
          receive(answer.text?.trim() ?? '', interrupted)
        }).catch((error: Error) => {
          if (active) setIssue(error.message)
        }).finally(() => {
          if (active && current === revision) { setStatus('Listening'); setCaption('') }
        })
      }, fail, () => {
        revision++
        setCaption('')
        setStatus('Hearing you…')
        echo = interrupt()
      }, (samples) => { void preview(samples) })
    }
    void start().catch(fail)
    return () => { active = false; close?.() }
  }, [api, vad, device, attempt])

  const readAnswer = useEffectEvent((text: string) => {
    clip.current = text
    void playback.play(text)
  })
  useEffect(() => {
    if (playback.state !== 'idle' || status !== 'Listening') return
    const part = pending.current?.(items, working)
    if (part) readAnswer(part)
  }, [items, working, playback.state, status])

  if (needsKey) return <VoiceSetup api={api} cancel={end} saved={() => { setNeedsKey(false); retry(attempt + 1) }} />

  return <div className="dictating voice-conversation">
    {!failed && <span className="dictating-dot" />}
    <span role="status">{status}{working ? ' · Assistant working' : ''}{playback.state === 'loading' ? ' · Generating audio…' : playback.state === 'playing' ? ' · Speaking' : ''}</span>
    {(issue || playback.problem) && <span role="alert" className="cartesia-error">{issue || playback.problem}</span>}
    <div className="spacer" />
    {failed && <button type="button" className="voice-action" onClick={() => { setFailed(false); setIssue(''); setStatus('Starting voice mode…'); retry(attempt + 1) }}>Retry</button>}
    {playback.state !== 'idle' && <button type="button" className="voice-action" onClick={skip}>Skip audio</button>}
    <button type="button" className="voice-action voice-end" onClick={end}><Icon name="close" size={12} />End voice mode</button>
    {caption && <span className="voice-caption" aria-label="Live transcript">{caption}</span>}
  </div>
}
