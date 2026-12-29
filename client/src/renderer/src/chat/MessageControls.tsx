import { useEffect, useRef, useState } from 'react'

import type { Settings } from '../../../shared/api'
import { dictate, dropUnheard, hearAgain, languageCode, readUnheard, useDictationLanguage, useLevel } from '../dictate'
import type { Dictate, Unheard } from '../dictate'
import { ON_PHONE } from '../on-phone'
import { useComposerKey } from './composer-keys'
import { BARS, time, toHear, useRecorder } from '../recorder'
import { downloading, useSpeechModel } from '../speech'
import { tap } from '../tap'
import { Icon } from '../ui/Icon'
import { Picker } from '../ui/Menu'
import { MOD } from '../ui/Shortcuts'

export type Dictation = ReturnType<typeof useDictation>

/** One dictation on the phone, from opening the microphone to the words written down. */
interface Capture { readonly ears: Dictate; opening: boolean; stopping: boolean; abandoned: boolean; said?: string }

function micProblem(error: unknown): string {
  return typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string' ? error.message : String(error)
}

/** Grows the field with what is in it, up to a limit, and back to one line when it is empty. */
export function fitField(area: HTMLTextAreaElement, text: string): void {
  area.style.height = ''
  if (text === '') return
  area.style.height = '0px'
  // Over the board the conversation is put away between openings, and a field
  // that is not on the screen measures nothing. Left to itself it stands one
  // line high, which is what it is measured to anyway.
  const wanted = area.scrollHeight
  area.style.height = wanted === 0 ? '' : `${String(Math.min(wanted, 260))}px`
}

/** Dictation into a message field: whisper on the computer, the phone's or the host's ears on the phone. */
/** Seconds of silence after which a recording finishes by itself, and from when the strip says so. */
const SILENCE_STOP = 10
const SILENCE_SAID = 5
/** How far over the room's own noise, on the 0 to 1 bars, counts as someone speaking. */
const SPEAKING = 0.2

/** How often, in milliseconds, what is being recorded is heard so far. */
const PARTIAL_EVERY = 3000

/** How long what was dictated waits in the field before it goes by itself. */
const SEND_AFTER = 5

/** A countdown to send what was dictated: its words, the field's conversation and place, and when it goes. */
interface Armed { readonly text: string; readonly at: number; readonly session: string | undefined; readonly place: string }

/** Countdowns whose field was closed or left, by place, still running, until the field is shown again or they send. */
const handedOff = new Map<string, { readonly text: string; readonly at: number; readonly send: () => void; readonly timer: number }>()

/** The microphones this computer has, named once the microphone was allowed. */
function useMics(on: boolean): readonly MediaDeviceInfo[] {
  const [mics, setMics] = useState<readonly MediaDeviceInfo[]>([])
  useEffect(() => {
    if (!on) return
    const refresh = (): void => void navigator.mediaDevices.enumerateDevices().then((all) => setMics(all.filter((one) => one.kind === 'audioinput' && one.deviceId !== 'default')), () => undefined)
    refresh()
    navigator.mediaDevices.addEventListener('devicechange', refresh)
    return () => navigator.mediaDevices.removeEventListener('devicechange', refresh)
  }, [on])
  return mics
}

export function useDictation({ settings, draft, setDraft, field, place, session, onHeard, autoSend, sendLater }: {
  readonly settings: Pick<Settings, 'microphoneDeviceId' | 'nativeLanguage' | 'secondLanguage'>
  readonly draft: string
  readonly setDraft: (text: string) => void
  readonly field: React.RefObject<HTMLTextAreaElement | null>
  /** Where a recording the host failed to write down is kept for. */
  readonly place: string
  /** A change of it drops what is being recorded. */
  readonly session: string | undefined
  readonly onHeard?: (text: string) => void
  /** Sends what was dictated once it has waited SEND_AFTER seconds untouched; without it nothing goes by itself. */
  readonly autoSend?: () => void
  /** Called as the countdown starts; what it returns sends there, even after the field was closed or another conversation shown. */
  readonly sendLater?: () => () => void
}) {
  // What was dictated, where, and when it goes; any change to the words, or another conversation, keeps it.
  const [armed, setArmed] = useState<Armed | undefined>()
  const [now, setNow] = useState(() => Date.now())
  const shownArmed = armed !== undefined && armed.text === draft && armed.session === session && armed.place === place ? armed : undefined
  const sendingIn = shownArmed === undefined ? undefined : Math.min(SEND_AFTER, Math.max(1, Math.ceil((shownArmed.at - now) / 1000)))
  const sendNow = useRef(autoSend)
  // What sends once the field is gone, and the countdown as it stands, for the cleanup to hand over.
  const later = useRef<(() => void) | undefined>(undefined)
  const counting = useRef<Armed | undefined>(undefined)
  useEffect(() => {
    sendNow.current = autoSend
    counting.current = shownArmed
  })
  const armSend = (text: string): void => {
    if (sendNow.current === undefined || text.trim() === '') return
    const at = Date.now() + SEND_AFTER * 1000
    setNow(Date.now())
    setArmed({ text, at, session, place })
    later.current = sendLater?.()
  }
  const keep = (): void => {
    later.current = undefined
    setArmed(undefined)
  }
  // Left while counting down, it goes on in the window and still sends when it ends; shown again before that,
  // the field takes it back, so the countdown and its bar show where they are.
  useEffect(() => {
    const back = handedOff.get(place)
    if (back !== undefined) {
      handedOff.delete(place)
      window.clearTimeout(back.timer)
      later.current = back.send
      // Taken back from a timer outside React, which no render can read.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setArmed({ text: back.text, at: back.at, session, place })
      setNow(Date.now())
    }
    return () => {
      const send = later.current
      const was = counting.current
      later.current = undefined
      if (send === undefined || was === undefined) return
      handedOff.set(was.place, { text: was.text, at: was.at, send, timer: window.setTimeout(() => { handedOff.delete(was.place); send() }, Math.max(0, was.at - Date.now())) })
      setArmed(undefined)
    }
  }, [session, place])
  useEffect(() => {
    if (shownArmed === undefined) return
    const left = shownArmed.at - Date.now()
    const timer = window.setTimeout(() => {
      if (Date.now() < shownArmed.at) {
        setNow(Date.now())
        return
      }
      setArmed(undefined)
      later.current = undefined
      sendNow.current?.()
    }, left <= 0 ? 0 : left % 1000 || 1000)
    return () => window.clearTimeout(timer)
  }, [shownArmed, now])
  const [listening, setListening] = useState<string | undefined>()
  const [opening, setOpening] = useState(false)
  const active = useRef<Capture>(undefined)
  const [spoken, flipSpoken] = useDictationLanguage(settings.nativeLanguage, settings.secondLanguage)
  const [unheard, setUnheard] = useState<string | undefined>()
  // The host writes down what was said once the mic stops, which takes a few seconds.
  const [writing, setWriting] = useState(false)
  const level = useLevel(listening !== undefined)
  // A recording said here that the host failed to write down, kept on the phone to try again.
  const [kept, setKept] = useState<Unheard | undefined>()
  // Dictation on the computer: heard by whisper here, and put after what was typed.
  const [hearing, setHearing] = useState(false)
  const [micError, setMicError] = useState('')
  const model = useSpeechModel()
  // What was typed before this recording, which what is heard goes after; and which recording a late answer belongs to.
  const typedBefore = useRef('')
  const take = useRef(0)
  const after = (text: string): string => (typedBefore.current === '' ? text : `${typedBefore.current} ${text}`)
  const hear = async (audio: Blob): Promise<void> => {
    take.current += 1
    setHearing(true)
    try {
      const answer = await window.geckit.transcribe(await toHear(audio))
      const text = answer.text?.trim() ?? ''
      if (!answer.ok || text === '') {
        setMicError(answer.error ?? 'Nothing was heard')
        return
      }
      const next = after(text)
      setDraft(next)
      onHeard?.(next)
      armSend(next)
    } catch (error) {
      setMicError(error instanceof Error ? error.message : String(error))
    } finally {
      setHearing(false)
      field.current?.focus()
    }
  }
  const recorder = useRecorder(settings.microphoneDeviceId, (audio) => void hear(audio), undefined, session)
  const { cancel: dropRecording, soFar, recording } = recorder
  // While it records, what was said so far is written into the field every few seconds, one at a time, so it shows
  // as it goes and stays there, kept with the draft, if the recording breaks off.
  useEffect(() => {
    if (!recording) return
    const mine = take.current
    let busy = false
    const timer = window.setInterval(() => {
      const audio = soFar()
      if (busy || audio === undefined) return
      busy = true
      void toHear(audio)
        .then((request) => window.geckit.transcribe(request))
        .then((answer) => {
          const text = answer.text?.trim() ?? ''
          if (take.current === mine && answer.ok && text !== '') setDraft(after(text))
        }, () => undefined)
        .finally(() => { busy = false })
    }, PARTIAL_EVERY)
    return () => window.clearInterval(timer)
    // setDraft is the field's own and is read when an answer comes; a new one must not restart the timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, soFar])
  // A recording nobody speaks into for SILENCE_STOP seconds finishes by itself, as Enter would. The room's noise is
  // the quietest the bars have been, rising slowly, so a fan or a noisy mic does not count as speech.
  const loudAt = useRef(0)
  const floor = useRef(1)
  const [silentFor, setSilentFor] = useState(0)
  const { levels, stop: finishRecording } = recorder
  useEffect(() => {
    if (!recording) return
    const peak = Math.max(...levels)
    floor.current = peak < floor.current ? peak : floor.current + 0.002
    if (peak > floor.current + SPEAKING) loudAt.current = Date.now()
  }, [recording, levels])
  useEffect(() => {
    if (!recording) return
    loudAt.current = Date.now()
    floor.current = 1
    const timer = window.setInterval(() => {
      const quiet = Math.floor((Date.now() - loudAt.current) / 1000)
      setSilentFor(quiet)
      if (quiet >= SILENCE_STOP) finishRecording()
    }, 500)
    return () => {
      window.clearInterval(timer)
      setSilentFor(0)
    }
  }, [recording, finishRecording])
  // The microphone's own error, until it is closed.
  const [closedError, setClosedError] = useState('')
  const problem = micError !== '' ? micError : recorder.error !== closedError ? recorder.error : ''
  useEffect(() => () => {
    // Left while recording: what was heard so far stays in this field's draft, and an answer still on its way is not put in another's.
    take.current += 1
    dropRecording()
  }, [dropRecording, session])
  const record = (): void => {
    if (recorder.recording) {
      recorder.stop()
      return
    }
    setMicError('')
    keep()
    typedBefore.current = draft.trimEnd()
    take.current += 1
    recorder.start()
    field.current?.focus()
  }
  // Send uses the visible draft. Stop recording and ignore partial transcripts still in flight.
  const stopForSend = (): void => {
    take.current += 1
    recorder.cancel()
  }
  // Dropped on purpose: what was heard of it so far goes too.
  const dropTake = (): void => {
    stopForSend()
    setDraft(typedBefore.current)
  }
  const close = (): void => {
    keep()
    if (recorder.recording) dropTake()
    setMicError('')
    setClosedError(recorder.error)
    field.current?.focus()
  }

  // What is said goes after what was typed, and replaces itself as iOS hears it better.
  const lookKept = (): void => void readUnheard().then((one) => setKept(one?.place === place ? one : undefined))
  useEffect(lookKept, [place])
  const failed = (error: unknown): void => {
    setUnheard(micProblem(error))
    lookKept()
  }
  const listen = (goOn = false): void => {
    const current = active.current
    const finish = (capture: Capture, said?: string): void => {
      if (active.current !== capture) return
      active.current = undefined
      setOpening(false)
      setListening(undefined)
      setWriting(false)
      if (said !== undefined) armSend(said)
    }
    if (current !== undefined) {
      if (current.opening || current.stopping) return
      current.stopping = true
      setListening(undefined)
      setWriting(true)
      void current.ears.stop().then(() => {
        if (active.current !== current || current.ears.live) return
        setKept(undefined)
        finish(current, current.said)
      }, (error: unknown) => {
        if (active.current !== current) return
        failed(error)
        finish(current)
      })
      return
    }
    const ears = dictate(session)
    if (ears === undefined || writing) return
    const capture: Capture = { ears, opening: true, stopping: false, abandoned: false }
    active.current = capture
    const typed = draft.trimEnd()
    keep()
    setUnheard(undefined)
    setOpening(true)
    tap('light')
    void ears.start(spoken, (text) => {
      if (active.current !== capture || text === '') return
      capture.said = typed === '' ? text : `${typed} ${text}`
      setDraft(capture.said)
    }, () => {
      if (ears.live) finish(capture, capture.said)
    }, place, goOn).then(() => {
      capture.opening = false
      if (capture.abandoned) ears.cancel()
      if (active.current !== capture) return
      setOpening(false)
      setListening(ears.live ? `Listening in ${spoken}` : 'Recording')
    }, (error: unknown) => {
      if (active.current !== capture) return
      setUnheard(micProblem(error))
      finish(capture)
    })
  }
  useEffect(() => () => {
    const capture = active.current
    if (capture === undefined) return
    active.current = undefined
    capture.abandoned = true
    if (!capture.opening && !capture.stopping) capture.ears.cancel()
    setOpening(false)
    setListening(undefined)
    setWriting(false)
  }, [session])
  const tryAgain = (): void => {
    const typed = draft.trimEnd()
    setUnheard(undefined)
    setWriting(true)
    hearAgain()
      .then((text) => {
        setKept(undefined)
        if (text !== '') setDraft(typed === '' ? text : `${typed} ${text}`)
      })
      .catch(failed)
      .finally(() => setWriting(false))
  }
  const drop = (): void => {
    setKept(undefined)
    setUnheard(undefined)
    void dropUnheard()
  }
  /** Enter puts a recording in the field and Escape drops it; true when the key was that. */
  const keyDown = (event: React.KeyboardEvent): boolean => {
    if (sendingIn !== undefined && event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      keep()
      return true
    }
    if (hearing && event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      return true
    }
    if (!recorder.recording || (event.key !== 'Enter' && event.key !== 'Escape')) return false
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Enter') recorder.stop()
    else dropTake()
    return true
  }
  const phoneStatus = opening ? 'Opening the microphone' : listening ?? (writing ? 'Writing down what you said' : unheard)
  /** What the field says while words are being heard, or the given words. */
  const placeholder = (idle: string): string =>
    ON_PHONE
      ? idle
      : recorder.recording
        ? 'Listening'
        : hearing
          ? 'Writing down what you said'
          : idle
  const capturing = listening !== undefined || opening || writing || recorder.recording || hearing
  useComposerKey('dictate', field, () => { if (!hearing) record() }, !ON_PHONE)
  const mics = useMics(!ON_PHONE && recorder.recording)
  // A microphone picked while recording starts the recording again on it, since the open one cannot be swapped.
  const restartOnMic = useRef(false)
  const pickMic = (deviceId: string): void => {
    if (deviceId === settings.microphoneDeviceId) return
    if (recorder.recording) {
      recorder.cancel()
      restartOnMic.current = true
    }
    void window.geckit.settings.set({ microphoneDeviceId: deviceId })
  }
  const { start: startRecording } = recorder
  useEffect(() => {
    if (!restartOnMic.current) return
    restartOnMic.current = false
    startRecording()
  }, [settings.microphoneDeviceId, startRecording])
  return { silentFor, sendingIn, sendAt: shownArmed?.at, keep, mics, micId: settings.microphoneDeviceId, pickMic, recorder, hearing, problem, model, record, stopForSend, close, listening, spoken, flipSpoken, opening, writing, phoneStatus, unheard, level, kept, listen, tryAgain, drop, keyDown, placeholder, capturing }
}

export function PhoneDictationStatus({ dictation, className = 'phone-hint' }: { readonly dictation: Dictation; readonly className?: string }): React.JSX.Element | null {
  const { phoneStatus, unheard, sendingIn } = dictation
  if (ON_PHONE && sendingIn !== undefined) return <SendingIn dictation={dictation} className={className} />
  if (!ON_PHONE || phoneStatus === undefined) return null
  return <div className={unheard === undefined ? className : `${className} trouble`} role={unheard === undefined ? 'status' : 'alert'}>{phoneStatus}</div>
}

/** On the computer, the recording under the field, or what went wrong with it. */
export function DictatingStrip({ dictation }: { readonly dictation: Dictation }): React.JSX.Element | null {
  const { recorder, hearing, problem, model, sendingIn, mics, micId } = dictation
  if (ON_PHONE) return null
  if (sendingIn !== undefined && !recorder.recording && !hearing) return <SendingIn dictation={dictation} className="dictating" />
  if (!recorder.recording && !hearing && problem === '') return null
  const micName = mics.find((one) => one.deviceId === micId)?.label || 'Default microphone'
  return (
    <div className={problem !== '' && !recorder.recording && !hearing ? 'dictating failed' : 'dictating'}>
      {recorder.recording ? (
        <>
          <span className="dictating-dot" />
          <span className="bars">
            {Array.from({ length: BARS }, (_one, index) => (
              <span key={index} style={{ height: 4 + (recorder.levels[index] ?? 0) * 14 }} />
            ))}
          </span>
          <span className="dictating-time">{time(recorder.elapsed)}</span>
          <span>{dictation.silentFor >= SILENCE_SAID ? `Silence. Finishes in ${String(SILENCE_STOP - dictation.silentFor)} s` : 'Recording. Enter finishes, Esc drops it'}</span>
        </>
      ) : hearing ? (
        <>
          <Icon name="spinner" size={12} className="spinning" />
          <span>{model?.state === 'downloading' ? `${downloading(model)}. It is written down once that is done` : 'Writing down what you said'}</span>
        </>
      ) : (
        <span>{problem}</span>
      )}
      <div className="spacer" />
      {recorder.recording ? (
<Picker
          label={<span className="dictating-mic">{micName}</span>}
          title="Microphone"
          chosen={micId}
          choices={[{ value: '', label: 'Default microphone' }, ...mics.map((one) => ({ value: one.deviceId, label: one.label || `Microphone ${one.deviceId.slice(0, 6)}` }))]}
          onPick={dictation.pickMic}
        />
      ) : null}
      {hearing ? null : (
        <button
          type="button"
          className="icon-button"
          aria-label={recorder.recording ? 'Drop the recording' : 'Close'}
          title={recorder.recording ? 'Drop the recording (Esc)' : 'Close'}
          onClick={dictation.close}
        >
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  )
}

/** What was dictated, about to be sent by itself, with the way to keep it in the field. */
function SendingIn({ dictation, className }: { readonly dictation: Dictation; readonly className: string }): React.JSX.Element {
  // Shown again partway through, the bar starts where the countdown is rather than full.
  const [gone] = useState(() => Math.max(0, SEND_AFTER - ((dictation.sendAt ?? 0) - Date.now()) / 1000))
  return (
    <div className={`${className} sending-in`} role="status" style={{ '--send-after': `${String(SEND_AFTER)}s`, '--send-gone': `-${gone.toFixed(2)}s` } as React.CSSProperties}>
      <Icon name="send" size={11} className="sending-in-icon" />
      <span>Sending in <b className="sending-in-left">{dictation.sendingIn}</b> s</span>
      <div className="spacer" />
      <button type="button" className="sending-in-keep" onClick={dictation.keep} title="Keep it in the field to edit">
        Don't send{ON_PHONE ? null : <kbd>Esc</kbd>}
      </button>
      <span className="sending-in-bar" aria-hidden="true" />
    </div>
  )
}

/** On the phone, a recording the host failed to write down, with what can be done with it. */
export function KeptRecording({ dictation }: { readonly dictation: Dictation }): React.JSX.Element | null {
  const { kept, listening, writing } = dictation
  if (!ON_PHONE || kept === undefined || listening !== undefined || writing || dictation.opening) return null
  return (
    <Picker
      label="Not written down"
      title="What you said"
      explained
      note={kept.why}
      choices={[
        { value: 'again', label: 'Try again', says: 'The host writes down the same recording once more' },
        ...(dictate()?.live === false ? [{ value: 'on', label: 'Go on recording', says: 'What you say next is added to it, and both are written down together' }] : []),
        { value: 'drop', label: 'Drop the recording', says: 'What was said is lost', danger: true },
      ]}
      onPick={(value) => {
        if (value === 'again') dictation.tryAgain()
        else if (value === 'on') dictation.listen(true)
        else dictation.drop()
      }}
    />
  )
}

/** The buttons at the end of a message box: dictation, Send or Queue, and Stop while it works. */
export function SendControls({ dictation, typed, pictures = 0, working, cannot, checkingIp = false, hidden = false, micDisabled, queue, queues = false, onSend, onStop, stopTitle = 'Stop' }: {
  readonly dictation: Dictation
  /** Whether anything but spaces is typed. */
  readonly typed: boolean
  readonly pictures?: number
  readonly working: boolean
  /** Nothing can be sent now, whatever is typed. */
  readonly cannot: boolean
  readonly checkingIp?: boolean
  /** Something else stands in their place, such as a host being reached. */
  readonly hidden?: boolean
  readonly micDisabled: boolean
  /** The title of the button that queues what is typed while it works; without it, what is typed is sent. */
  readonly queue?: string
  /** Whether Send queues the message rather than sends it. */
  readonly queues?: boolean
  readonly onSend: () => void
  /** Without it there is no Stop. */
  readonly onStop?: (() => void) | undefined
  readonly stopTitle?: string
}): React.JSX.Element {
  const { recorder, hearing, listening, opening, writing, spoken, level } = dictation
  const ears = ON_PHONE ? dictate() : undefined
  const micBusy = opening || listening !== undefined || writing
  const beside = !micBusy && (typed || pictures > 0 || working)
  const send = (): void => {
    if (!ON_PHONE) dictation.stopForSend()
    onSend()
  }
  const label = queues ? 'Queue' : 'Send'
  return (
    <>
      {ON_PHONE || hidden ? null : (
        <button
          type="button"
          className={recorder.recording ? 'icon-button dictate-mic on' : 'icon-button dictate-mic'}
          disabled={micDisabled || hearing}
          onClick={dictation.record}
          title={recorder.recording ? `Finish (Enter or ${MOD}+D)` : `Dictate (${MOD}+D)`}
          aria-label={recorder.recording ? 'Stop dictating' : 'Dictate'}
        >
          <Icon name={recorder.recording ? 'check' : 'mic'} size={15} />
        </button>
      )}
      {checkingIp || hidden ? null : working && !micBusy && (typed || pictures > 0) ? (
        <button
          type="button"
          className="send"
          disabled={cannot || hearing}
          onClick={send}
          title={queue === undefined ? (ON_PHONE ? 'Send' : 'Send (Enter)') : `${queue}${ON_PHONE ? '' : ' (Enter)'}`}
          aria-label={queue === undefined ? 'Send' : 'Queue'}
        >
          <Icon name="send" size={14} />
        </button>
      ) : null}
      {checkingIp || hidden ? null : ears?.live === true && !micBusy ? (
        <button type="button" className={beside ? 'spoken beside' : 'spoken'} onClick={dictation.flipSpoken} aria-label={`Dictating in ${spoken}. Switch language`}>
          {languageCode(spoken)}
        </button>
      ) : null}
      {!checkingIp && !hidden && ears !== undefined ? (
        <button
          type="button"
          className={listening !== undefined ? 'send listening' : beside ? 'send mic beside' : 'send'}
          style={{ '--level': level } as React.CSSProperties}
          disabled={opening || writing || (cannot && listening === undefined)}
          onClick={() => dictation.listen()}
          aria-label={listening !== undefined ? 'Stop dictating' : `Dictate in ${spoken}`}
        >
          <Icon name={opening || writing ? 'spinner' : listening !== undefined ? 'stop' : 'mic'} size={listening !== undefined ? 12 : 16} className={opening || writing ? 'spinning' : ''} />
        </button>
      ) : null}
      {checkingIp ? (
        <button type="button" className="quiet sending" onClick={onStop} title="Cancel sending" aria-label="Cancel sending">
          <Icon name="spinner" className="spinning" size={14} />
          <span>Sending...</span>
          <Icon name="close" size={12} />
        </button>
      ) : hidden || (ears !== undefined && !beside) ? null : working && ON_PHONE && (typed || pictures > 0) ? null : working ? (onStop === undefined ? null : (
        <button type="button" className="send stop" onClick={onStop} title={stopTitle} aria-label="Stop">
          <Icon name="stop" size={12} />
        </button>
      )) : (
        <button
          type="button"
          className="send"
          disabled={cannot || hearing || (!typed && pictures === 0)}
          onClick={send}
          title={ON_PHONE ? label : `${label} (Enter)`}
          aria-label={label}
        >
          <Icon name="send" size={14} />
        </button>
      )}
    </>
  )
}
