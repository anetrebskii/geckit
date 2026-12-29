import { skillsOf } from './channel-safety'
import type { ChatSession, SessionItem, VoiceActivity } from './api'

/** A provider can keep an idle chat in memory (held) between spoken turns. */
export function voiceSendBlocked(session: Pick<ChatSession, 'state' | 'goalPause' | 'heldSend' | 'queued'> | undefined): boolean {
  return !session || session.state === 'asks' || session.goalPause !== undefined || Boolean(session.heldSend || session.queued?.length)
}

const normalized = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Only a standalone request controls the microphone. Quoted or negated commands are ordinary speech. */
export function voiceAction(text: string, interrupted?: string): 'end' | 'ignore' | 'send' {
  const heard = normalized(text)
  if (!heard || (interrupted && (' ' + normalized(interrupted) + ' ').includes(' ' + heard + ' '))) return 'ignore'
  const words = heard
    .replace(/^(?:(?:пожалуйста|давай|можешь|давайте|please|can you|could you) )+/, '')
    .replace(/ (?:пожалуйста|спасибо|please)$/, '')
  if (words === 'стоп' || words === 'stop') return interrupted === undefined ? 'end' : 'ignore'
  if (/^(?:stop|end|leave|exit|turn off|disable) (?:the )?(?:voice mode|voice chat|voice conversation|conversation)$/.test(words)) return 'end'
  if (/^(?:выйди|выйти|выйдем) из (?:голосового режима|режима голосового общения)$/.test(words)) return 'end'
  const verb = /^(?:выключи|отключи|заверши|закончи|останови|прекрати|выключить|отключить|завершить|остановить|закончить|закончим|завершим|отключим|выключим) /
  const subject = /^(?:голосовой режим|режим голосового общения|голосовое общение|голосовой чат|голосовой разговор|разговор|голосовую связь)$/
  return verb.test(words) && subject.test(words.replace(verb, '')) ? 'end' : 'send'
}

/** Strip code and links on the complete message, before splitting it into requests. */
export function voiceProse(text: string): string {
  let fence = ''
  return skillsOf(text).text.split('\n').filter((line) => {
    const marker = line.trimStart().slice(0, 3)
    if (marker !== '```' && marker !== '~~~') return !fence
    if (!fence) fence = marker
    else if (marker === fence) fence = ''
    return false
  }).join('\n')
    .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+|[*`#]/g, '').trim()
}

const MAX_PHRASE = 160

function phrase(text: string, complete: boolean): string {
  const sentence = /[.!?…][»”"')\]]*(?=\s|$)|\n/.exec(text)
  if (sentence && sentence.index + sentence[0].length <= MAX_PHRASE) return text.slice(0, sentence.index + sentence[0].length)
  if (text.length <= MAX_PHRASE) return complete ? text : ''
  // Never split a token across requests, including credentials checked by the main process.
  const boundary = text.slice(0, MAX_PHRASE + 1).search(/\s+\S*$/)
  return boundary < 0 ? '' : text.slice(0, boundary)
}

/** Pull exactly one phrase after the preceding audio finishes. Transcript snapshots can repeat or grow. */
export function spokenTurn(text: string, previous: string | undefined, manager: boolean) {
  let mine: string | undefined
  let cursor: { id: string; prefix: string } | undefined
  return (items: readonly SessionItem[], working: boolean): string | undefined => {
    let start = -1
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]
      if (item?.kind !== 'mine') continue
      if (item.unsent || item.id === previous) return
      // Manager feeds command results back as user turns before answering the original request.
      if (manager && item.text.startsWith('[GeckIt CLI result]\n')) continue
      const request = manager ? item.text.replace(/^\[User request\]\n/, '') : item.text
      if (request.trim() !== text || (mine !== undefined && item.id !== mine)) return
      mine = item.id
      start = i + 1
      break
    }
    if (start < 0) return
    if (cursor) {
      while (start < items.length && items[start]?.id !== cursor.id) start++
    }
    for (let i = start; i < items.length; i++) {
      const item = items[i]
      if (item?.kind !== 'theirs') continue
      const prose = voiceProse(item.text)
      const prefix = cursor?.id === item.id ? cursor.prefix : ''
      if (!prose.startsWith(prefix)) continue
      const rest = prose.slice(prefix.length).trimStart()
      const part = phrase(rest, !working || i < items.length - 1)
      if (!part) continue
      cursor = { id: item.id, prefix: prose.slice(0, prose.length - rest.length + part.length) }
      return part.trim()
    }
  }
}

/** Keep 384 ms before recognition so Silero's onset threshold never clips the first syllable. */
export function voiceSegments(preview?: (samples: Float32Array) => void) {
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
    // A rolling ten seconds keeps provisional Whisper work bounded even on long turns.
    if (preview && activity === 'speaking' && blocks.length % 10 === 0) {
      const recent = blocks.slice(-78)
      const clip = new Float32Array(recent.length * samples.length)
      recent.forEach((block, i) => clip.set(block, i * samples.length))
      preview(clip)
    }
    if (activity !== 'ended') return
    const segment = new Float32Array(blocks.length * samples.length)
    blocks.forEach((block, i) => segment.set(block, i * samples.length))
    blocks = []
    return segment
  }
}
