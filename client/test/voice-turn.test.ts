import { expect, it } from 'vitest'
import { endsVoiceMode, spokenAnswer, voiceSegments } from '../src/shared/voice-turn'

it('ends a conversation only for a direct spoken request', () => {
  for (const phrase of ['Выключи голосовой режим!', 'Заверши разговор, пожалуйста.', 'Давай выйдем из голосового режима.', 'Можешь отключить голосовое общение?', 'End voice mode.', 'Please stop voice chat.']) {
    expect(endsVoiceMode(phrase)).toBe(true)
  }
  for (const phrase of ['Не отключай голосовой режим', 'Останови задачу', 'Как выключить голосовой режим?', 'Tell me how to stop voice chat']) {
    expect(endsVoiceMode(phrase)).toBe(false)
  }
})

it('collects successive phrases without retaining long silence or previous speech', () => {
  const collect = voiceSegments()
  for (let i = 1; i <= 100; i++) expect(collect('quiet', Float32Array.of(i))).toBeUndefined()
  collect('speaking', Float32Array.of(101))
  expect(collect('ended', Float32Array.of(102))).toEqual(Float32Array.of(98, 99, 100, 101, 102))
  collect('speaking', Float32Array.of(103))
  expect(collect('ended', Float32Array.of(104))).toEqual(Float32Array.of(103, 104))
})

it('reads only the new final answer following this spoken message', () => {
  const turn = { text: 'Hi', previous: 'old' }
  const old = { kind: 'mine', id: 'old', text: 'Hi' } as const
  const mine = { ...old, id: 'new' }
  const answer = { kind: 'theirs', id: 'reply', text: 'Hello' } as const
  expect(spokenAnswer([old, answer], turn)).toBeUndefined()
  expect(spokenAnswer([mine, { ...answer, phase: 'commentary' }], turn)).toBeUndefined()
  expect(spokenAnswer([mine, { ...mine, text: 'Other' }, answer], turn)).toBeUndefined()
  expect(spokenAnswer([mine, answer], turn)).toBe('Hello')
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
