import type { SessionItem, VoiceActivity } from './api'

/** Only a standalone request controls the microphone. Quoted or negated commands are ordinary speech. */
export function endsVoiceMode(text: string): boolean {
  const words = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/^(?:(?:пожалуйста|давай|можешь|давайте|please|can you|could you) )+/, '')
    .replace(/ (?:пожалуйста|спасибо|please)$/, '')
  if (words === 'стоп' || words === 'stop') return true
  if (/^(?:stop|end|leave|exit|turn off|disable) (?:the )?(?:voice mode|voice chat|voice conversation|conversation)$/.test(words)) return true
  if (/^(?:выйди|выйти|выйдем) из (?:голосового режима|режима голосового общения)$/.test(words)) return true
  const verb = /^(?:выключи|отключи|заверши|закончи|останови|прекрати|выключить|отключить|завершить|остановить|закончить|закончим|завершим|отключим|выключим) /
  const subject = /^(?:голосовой режим|режим голосового общения|голосовое общение|голосовой чат|голосовой разговор|разговор|голосовую связь)$/
  return verb.test(words) && subject.test(words.replace(verb, ''))
}

export interface SpokenTurn {
  readonly text: string
  readonly previous: string | undefined
}

/** Match the new user turn before reading anything back, even if the chat was already populated. */
export function spokenAnswer(items: readonly SessionItem[], turn: SpokenTurn): string | undefined {
  let answer: string | undefined
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item?.kind === 'mine') {
      if (item.unsent || item.id === turn.previous || item.text.trim() !== turn.text) return
      return answer
    }
    if (item?.kind === 'theirs' && item.phase !== 'commentary') answer ??= item.text
  }
}

/** Keep 384 ms before recognition so Silero's onset threshold never clips the first syllable. */
export function voiceSegments() {
  let blocks: Float32Array[] = []
  let overflow = false
  return (activity: VoiceActivity, samples: Float32Array): Float32Array | null | undefined => {
    // Discard the rest of an oversized phrase rather than sending a partial instruction.
    if (overflow) {
      if (activity === 'ended') overflow = false
      return
    }
    blocks.push(samples)
    if (activity === 'quiet' && blocks.length > 3) blocks.shift()
    if (blocks.length * samples.length > 180 * 16000) {
      blocks = []
      overflow = activity !== 'ended'
      return null
    }
    if (activity !== 'ended') return
    const segment = new Float32Array(blocks.length * samples.length)
    blocks.forEach((block, i) => segment.set(block, i * samples.length))
    blocks = []
    return segment
  }
}
