import { recordingTime } from './time-marks'
import { useEffect, useState } from 'react'

import { join } from '../../shared/wav'
import { keep, readKept } from './kept'

/** Dictation on the phone, heard by iOS or by the host; nothing anywhere else. */
export interface Dictate {
  /** Resolves once it listens, and rejects with what stands in the way. */
  /** With goOn, what is said is added to the recording kept for place, and both are written down together. */
  readonly start: (language: string, heard: (text: string) => void, ended: () => void, place?: string, goOn?: boolean) => Promise<void>
  /** Resolves once the last of what was said has been handed to heard. */
  readonly stop: () => Promise<void>
  /** Stops without writing down; what the host was to hear is kept to be tried again. */
  readonly cancel: () => void
  /** Whether words arrive while they are said, or only after stop. */
  readonly live: boolean
}

/** The phone's microphone, lent by the app on the phone: a WAV at 16 kHz mono, as base64. */
export interface Voice {
  readonly start: () => Promise<void>
  readonly stop: () => Promise<string>
  readonly drop: () => void
}

/** Listens to how loud the microphone is, 0 to 1; returns what stops listening. */
export type Level = (said: (level: number) => void) => () => void

declare global {
  interface Window {
    geckitDictate?: Dictate
    geckitVoice?: Voice
    geckitLevel?: Level
  }
}

/** How loud the microphone is while on, for the mic to swell with the voice. */
export function useLevel(on: boolean): number {
  const [level, setLevel] = useState(0)
  useEffect(() => {
    const listen = window.geckitLevel
    if (!on || listen === undefined) return
    const stop = listen(setLevel)
    return () => {
      stop()
      setLevel(0)
    }
  }, [on])
  return level
}

export type Ear = 'phone' | 'host'

const EAR = 'geckit.dictation-ear'

/** Who hears dictation on this phone: the host with its whisper model unless the phone was chosen. */
export const ear = (): Ear => (localStorage.getItem(EAR) === 'phone' ? 'phone' : 'host')
export const setEar = (chosen: Ear): void => localStorage.setItem(EAR, chosen)

export const voice = (): Voice | undefined => window.geckitVoice

/** The last recording the host did not write down, kept on the phone until it does, so it can be tried again after the app was closed. */
export interface Unheard {
  /** The conversation it was said in, or the project of a new one. */
  readonly place: string
  readonly audio: string
  readonly why: string
}

const UNHEARD = 'dictation-unheard'
// About a second of the WAV as base64; anything shorter held nothing worth keeping.
const SECOND = 43_000

export const readUnheard = (): Promise<Unheard | undefined> => readKept<Unheard>(UNHEARD)
export const dropUnheard = (): Promise<void> => keep(UNHEARD, undefined)

// No language given: whisper hears which one was spoken, so Russian and English both come out as said.
async function writeDown(kept: Omit<Unheard, 'why'>): Promise<string> {
  await keep(UNHEARD, { ...kept, why: 'It was not written down.' })
  try {
    const answer = await window.geckit.transcribe({ audio: kept.audio })
    if (!answer.ok) throw new Error(answer.error ?? 'The host heard nothing.')
    await dropUnheard()
    return answer.text ?? ''
  } catch (error) {
    await keep(UNHEARD, { ...kept, why: error instanceof Error ? error.message : String(error) })
    throw error
  }
}

/** Has the host write down the kept recording once more; it is dropped once it does. */
export async function hearAgain(): Promise<string> {
  const kept = await readUnheard()
  if (kept === undefined) throw new Error('Nothing is kept to try again.')
  return writeDown(kept)
}

let waiting: { readonly heard: (text: string) => void; readonly ended: () => void; readonly place: string; readonly before?: string } | undefined

const onHost = (mic: Voice): Dictate => {
  const recorded = async (before: string | undefined): Promise<string> => {
    const audio = await mic.stop()
    return before === undefined ? audio : join(before, audio)
  }
  return {
  live: false,
  start: async (_language, heard, ended, place = '', goOn = false) => {
    const kept = goOn ? await readUnheard() : undefined
    await mic.start()
    waiting = { heard, ended, place, ...(kept?.place === place ? { before: kept.audio } : {}) }
  },
  stop: async () => {
    const said = waiting
    if (said === undefined) return
    waiting = undefined
    try {
      const text = await writeDown({ place: said.place, audio: await recorded(said.before) })
      if (text !== '') said.heard(text)
    } finally {
      said.ended()
    }
  },
  // Closed while recording, what was said is kept rather than thrown away.
  cancel: () => {
    const said = waiting
    if (said === undefined) return
    waiting = undefined
    void recorded(said.before)
      .then((audio) => (audio.length > SECOND ? keep(UNHEARD, { place: said.place, audio, why: 'Closed before it was written down.' }) : undefined))
      .catch(() => undefined)
  },
  }
}

let endTime: (() => void) | undefined
let captureId = 0
const endCapture = (): void => { endTime?.(); endTime = undefined }

export const dictate = (session?: string): Dictate | undefined => {
  const mic = voice()
  const ears = ear() === 'host' && mic !== undefined ? onHost(mic) : window.geckitDictate
  if (ears === undefined) return undefined
  return {
    live: ears.live,
    start: async (language, heard, ended, place, goOn) => {
      const id = ++captureId
      let finished = false
      await ears.start(language, heard, () => {
        finished = true
        if (id === captureId) endCapture()
        ended()
      }, place, goOn)
      if (!finished && id === captureId) {
        endCapture()
        endTime = recordingTime(session)
      }
    },
    stop: () => { captureId++; endCapture(); return ears.stop() },
    cancel: () => { captureId++; endCapture(); ears.cancel() },
  }
}

const CODES: Readonly<Partial<Record<string, string>>> = {
  English: 'EN',
  Russian: 'RU',
  Spanish: 'ES',
  German: 'DE',
  French: 'FR',
  Portuguese: 'PT',
  Italian: 'IT',
  Polish: 'PL',
  Turkish: 'TR',
  Ukrainian: 'UK',
  Chinese: 'ZH',
  Japanese: 'JA',
}

export const languageCode = (language: string): string => CODES[language] ?? language.slice(0, 2).toUpperCase()

const KEPT = 'geckit.dictation-language'

/** Which of the two languages dictation listens in, kept on this phone between tasks. */
export function useDictationLanguage(first: string, second: string): readonly [string, () => void] {
  const [language, setLanguage] = useState(() => (localStorage.getItem(KEPT) === second ? second : first))
  const shown = language === second ? second : first
  const flip = (): void => {
    const next = shown === first ? second : first
    localStorage.setItem(KEPT, next)
    setLanguage(next)
  }
  return [shown, flip]
}
