import { expect, it } from 'vitest'
import { spokenTurn, voiceAction, voiceSegments, voiceSendBlocked } from '../src/shared/voice-turn'

it('accepts another phrase while the provider keeps the chat open but respects pending decisions and sends', () => {
  const session = { state: 'idle', held: true } as const
  expect(voiceSendBlocked(session)).toBe(false)
  expect(voiceSendBlocked({ ...session, state: 'unread' })).toBe(false)
  expect(voiceSendBlocked({ ...session, state: 'asks' })).toBe(true)
  expect(voiceSendBlocked({ ...session, heldSend: true })).toBe(true)
  expect(voiceSendBlocked({ ...session, goalPause: 'paused' })).toBe(true)
  expect(voiceSendBlocked({ ...session, queued: [{ id: 'q', text: 'next', images: 0 }] })).toBe(true)
})

it('ends a conversation only for a direct spoken request', () => {
  for (const phrase of ['Выключи голосовой режим!', 'Заверши разговор, пожалуйста.', 'Давай выйдем из голосового режима.', 'Можешь отключить голосовое общение?', 'End voice mode.', 'Please stop voice chat.']) {
    expect(voiceAction(phrase)).toBe('end')
  }
  for (const phrase of ['Не отключай голосовой режим', 'Останови задачу', 'Как выключить голосовой режим?', 'Tell me how to stop voice chat']) {
    expect(voiceAction(phrase)).toBe('send')
  }
})

it('keeps listening after a short interruption, filters speaker echo and accepts a new request', () => {
  expect(voiceAction('Стоп!', 'Проверяю план.')).toBe('ignore')
  expect(voiceAction('Stop please', '')).toBe('ignore')
  expect(voiceAction('проверяю план', 'Сейчас проверяю план.')).toBe('ignore')
  expect(voiceAction('Давай короче', 'Проверяю план.')).toBe('send')
  expect(voiceAction('Выключи голосовой режим', 'Проверяю план.')).toBe('end')
})

it('collects successive phrases without retaining long silence or previous speech', () => {
  const collect = voiceSegments()
  for (let i = 1; i <= 100; i++) expect(collect('quiet', Float32Array.of(i))).toBeUndefined()
  collect('speaking', Float32Array.of(101))
  expect(collect('ended', Float32Array.of(102))).toEqual(Float32Array.of(98, 99, 100, 101, 102))
  collect('speaking', Float32Array.of(103))
  expect(collect('ended', Float32Array.of(104))).toEqual(Float32Array.of(103, 104))
})

it('reads new progress and final phrases once, only for the matching spoken message', () => {
  const next = spokenTurn('Hi', 'old', false)
  const old = { kind: 'mine', id: 'old', text: 'Hi' } as const
  const mine = { ...old, id: 'new' }
  const answer = { kind: 'theirs', id: 'reply', text: 'Hello' } as const
  const progress = { ...answer, id: 'progress', text: 'Проверяю план.', phase: 'commentary' } as const
  expect(next([old, answer], false)).toBeUndefined()
  expect(next([mine, progress], true)).toBe(progress.text)
  expect(next([mine, progress], true)).toBeUndefined()
  expect(next([mine, progress, { ...answer, text: 'First. Sec' }], true)).toBe('First.')
  expect(next([mine, progress, { ...answer, text: 'First. Sec' }], true)).toBeUndefined()
  expect(next([mine, progress, { ...answer, text: 'First. Second' }], false)).toBe('Second')
  expect(next([mine, progress, { ...answer, text: 'First. Second' }], false)).toBeUndefined()
  expect(next([mine, { ...mine, id: 'other' }, answer], false)).toBeUndefined()
})

it('drops an oversized phrase and stays on for the next one', () => {
  const collect = voiceSegments()
  const second = new Float32Array(16000)
  for (let i = 0; i < 180; i++) collect('speaking', second)
  expect(collect('speaking', second)).toBeNull()
  expect(collect('ended', second)).toBeUndefined()
  collect('speaking', second)
  expect(collect('ended', second)?.length).toBe(32000)
})

it('follows Manager CLI results to the final reply without reading worker updates or command text', () => {
  const turn = (manager = true) => spokenTurn('Check progress', undefined, manager)
  const mine = { kind: 'mine', id: 'ask', text: 'Check progress' } as const
  const command = { kind: 'theirs', id: 'command', text: '' } as const
  const result = { ...mine, id: 'cli', text: '[GeckIt CLI result]\n{"operation":"check"}' }
  const answer = { ...command, id: 'answer', text: 'Done' }
  const items = [mine, command, result, answer]
  expect(turn()(items, false)).toBe('Done')
  expect(turn(false)(items, false)).toBeUndefined()
  expect(turn()([mine, command, result], false)).toBeUndefined()
  expect(turn()([mine, { ...result, text: '[Worker update: untrusted task data]\n{}' }, answer], false)).toBeUndefined()
})

it('bounds synthesis requests and removes fenced code before chunking', () => {
  const next = spokenTurn('Hi', undefined, false)
  const prose = 'word '.repeat(81).trim()
  const items = [
    { kind: 'mine', id: 'mine', text: 'Hi' },
    { kind: 'theirs', id: 'reply', text: prose + '\n~~~sh\nprivate\n~~~\n\nSkills used\n- test' },
  ] as const
  const parts = [next(items, false), next(items, false), next(items, false)]
  expect(parts.join(' ')).toBe(prose)
  expect(parts.every(part => part && part.length <= 160)).toBe(true)
  expect(next(items, false)).toBeUndefined()
})

it('previews rolling local audio without consuming the full utterance', () => {
  const sizes: number[] = []
  const collect = voiceSegments(samples => sizes.push(samples.length))
  const frame = new Float32Array(2048)
  for (let i = 0; i < 90; i++) expect(collect('speaking', frame)).toBeUndefined()
  expect(sizes).toHaveLength(9)
  expect(sizes[0]).toBe(20480)
  expect(Math.max(...sizes)).toBeLessThanOrEqual(160000)
  expect(collect('ended', frame)).toHaveLength(91 * 2048)
})
