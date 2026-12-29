export interface PhraseRecorder {
  /** What has been recorded so far, while it records, to be heard before it ends. */
  soFar: () => Blob | undefined
  /** Finish one independently decodable phrase without closing the microphone. */
  split: () => Promise<Blob> | undefined
}

const PAUSE = 1000
const MAX_PHRASE = 24_000
const PREVIEW = 3000

function endSentence(text: string): string {
  if (/[.!?…。！？]["'»”’)]*$/.test(text)) return text
  return text.replace(/[,;:]+$/, '') + '.'
}

/** One Whisper request at a time. Only the unfinished phrase can replace its preview. */
export function dictationPhrases(
  recorder: PhraseRecorder,
  transcribe: (audio: Blob) => Promise<string | null>,
  show: (text: string) => void,
  current: () => boolean,
) {
  let since = Date.now()
  let previewAt = since + PREVIEW
  let paused = false
  let fixed = ''
  let preview = ''
  let pending = 0
  let queue = Promise.resolve()
  let failure: Error | undefined

  const atPause = (now: number, loudAt: number) => loudAt > since && now - loudAt >= PAUSE
  const enqueue = (audio: Promise<Blob>, kind: 'preview' | 'pause' | 'final'): void => {
    const final = kind !== 'preview'
    pending++
    queue = queue.then(async () => {
      const clip = await audio
      if (!current()) return
      try {
        const text = clip.size ? await transcribe(clip) : ''
        if (!current()) return
        if (text === null && preview === fixed) return
        if (final && !text) throw new Error('Nothing was heard in part of the recording')
        if (!text) return
        const phrase = kind === 'pause' ? endSentence(text) : text
        preview = fixed ? fixed + ' ' + phrase : phrase
        show(preview)
      } catch (error) {
        // Keep the best preview for manual recovery, but never auto-send an incomplete final.
        if (final) failure = error instanceof Error ? error : new Error(String(error))
      }
      if (final) fixed = preview
    }).finally(() => { pending-- })
  }

  return {
    tick(now: number, loudAt: number) {
      if (loudAt > since) paused = false
      if (paused) return
      const pause = atPause(now, loudAt)
      if (pause || now - since >= MAX_PHRASE) {
        const audio = recorder.split()
        if (!audio) return
        enqueue(audio, pause ? 'pause' : 'final')
        paused = pause
        since = now
        previewAt = now + PREVIEW
      } else if (!pending && now >= previewAt) {
        const audio = recorder.soFar()
        if (audio) enqueue(Promise.resolve(audio), 'preview')
        previewAt = now + PREVIEW
      }
    },
    async finish(audio: Blob, loudAt: number) {
      if (!paused || loudAt > since) enqueue(Promise.resolve(audio), atPause(Date.now(), loudAt) ? 'pause' : 'final')
      await queue
      if (failure) throw failure
      return fixed
    },
  }
}
