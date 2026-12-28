import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'

import type { CartesiaApi, VadApi } from '../../../shared/api'
import { base64, speechWav } from '../recorder'
import { listenContinuously } from '../vad'
import { endsVoiceMode, spokenAnswer } from '../../../shared/voice-turn'
import type { SpokenTurn } from '../../../shared/voice-turn'
import { useVoicePlayback } from '../ui/Cartesia'
import type { Chat } from './useChat'

export function VoiceConversation({ chat, session, api, vad, end, blocked }: {
  readonly chat: Chat
  readonly session: string
  readonly api: CartesiaApi
  readonly vad: VadApi
  readonly end: () => void
  readonly blocked: boolean
}): React.JSX.Element {
  const [attempt, retry] = useState(0)
  const [status, setStatus] = useState('Starting voice mode…')
  const [issue, setIssue] = useState('')
  const [failed, setFailed] = useState(false)
  const pending = useRef<SpokenTurn>(undefined)
  const playback = useVoicePlayback(api)
  const device = chat.settings.microphoneDeviceId

  const receive = useEffectEvent((text: string, duringPlayback: boolean) => {
    if (endsVoiceMode(text)) { end(); return }
    if (duringPlayback || !text) return
    if (blocked || chat.itemsFor !== session || chat.checkingIp || chat.session?.goalPause !== undefined ||
        chat.working || chat.session?.held || chat.session?.queued?.length) {
      setIssue('Message not sent. Wait for the chat to be ready, then speak again.')
      return
    }
    setIssue('')
    playback.stop()
    pending.current = { text, previous: chat.items.findLast((item) => item.kind === 'mine')?.id }
    chat.send(undefined, text)
  })

  const speaking = useEffectEvent(() => playback.state === 'playing')
  useLayoutEffect(() => {
    let active = true
    let close: (() => void) | undefined
    let queue = Promise.resolve()
    const fail = (error: Error): void => {
      if (!active) return
      active = false
      setFailed(true)
      setStatus('Voice mode paused')
      setIssue(error.message)
    }
    const start = async (): Promise<void> => {
      if (await api.voice() === null) throw new Error('Add a Cartesia API key in Settings under Voice mode.')
      if (!active) return
      close = listenContinuously(vad, device, () => setStatus('Listening'), (samples, overlapped) => {
        if (samples === null) {
          setIssue('This phrase exceeded three minutes and was not sent. Pause, then speak again.')
          return
        }
        queue = queue.then(async () => {
          if (!active) return
          setStatus('Transcribing…')
          const audio = await base64(speechWav(samples))
          if (!active) return
          const answer = await window.geckit.transcribe({ audio })
          if (!active) return
          if (!answer.ok) throw new Error(answer.error ?? 'Could not transcribe this phrase.')
          setStatus('Listening')
          receive(answer.text?.trim() ?? '', overlapped)
        }).catch((error: Error) => {
          if (active) { setStatus('Listening'); setIssue(error.message) }
        })
      }, fail, speaking)
    }
    void start().catch(fail)
    return () => { active = false; close?.() }
  }, [api, vad, device, attempt])

  const readAnswer = useEffectEvent((text: string) => { void playback.play(text) })
  useEffect(() => {
    if (!pending.current || chat.working || chat.itemsFor !== session) return
    const answer = spokenAnswer(chat.items, pending.current)
    if (!answer) return
    pending.current = undefined
    readAnswer(answer)
  }, [chat.items, chat.working, chat.itemsFor, session])

  return <div className="dictating voice-conversation">
    {!failed && <span className="dictating-dot" />}
    <span role="status">{status}{chat.working ? ' · Assistant working' : playback.state === 'loading' ? ' · Generating audio…' : playback.state === 'playing' ? ' · Speaking' : ''}</span>
    {(issue || playback.problem) && <span role="alert" className="cartesia-error">{issue || playback.problem}</span>}
    <div className="spacer" />
    {failed && <button type="button" className="quiet" onClick={() => { setFailed(false); setIssue(''); setStatus('Starting voice mode…'); retry(attempt + 1) }}>Retry</button>}
    {playback.state !== 'idle' && <button type="button" className="quiet" onClick={playback.stop}>Skip audio</button>}
    <button type="button" className="quiet" onClick={end}>End voice mode</button>
  </div>
}
