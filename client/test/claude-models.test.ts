import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { claudeModelsFrom } from '../src/main/sessions/models'
import { claudeArgs } from '../src/main/sessions/claude'
import { modelVersion } from '../src/shared/providers'

/**
 * Claude Code's answer to the greeting, as 2.1.274 gave it: every model it
 * can run, and one it names and cannot, with its own reason why.
 */
const answer = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'claude-initialize-2.1.274.json'), 'utf8')) as Record<string, unknown>

describe('the models the tool says it has', () => {
  it('lists what it can run, without its own Default', () => {
    const models = claudeModelsFrom(answer) ?? []
    expect(models.filter((one) => one.disabled !== true).map((one) => one.value)).toEqual([
      'opus[1m]',
      'claude-fable-5-1[1m]',
      'sonnet',
      'haiku',
    ])
    expect(models[0]).toMatchObject({ name: 'Opus (1M context)', id: 'claude-opus-5[1m]', version: '5', supportsAdaptiveThinking: true, supportsFastMode: true, supportsAutoMode: true })
    expect(models.find((one) => one.value === 'haiku')).toMatchObject({ id: 'claude-haiku-4-5-20251001', version: '4.5' })
  })

  it('lists what it cannot run yet, in its own words and with no id of a model', () => {
    const models = claudeModelsFrom(answer) ?? []
    expect(models.filter((one) => one.disabled === true)).toEqual([
      {
        value: 'cc-update-required-1',
        name: 'Opus 5.5 (disabled)',
        says: 'Update to 2.1.280+ to use Opus 5.5',
        disabled: true,
      },
    ])
  })

  it('says nothing where the answer names no models', () => {
    expect(claudeModelsFrom({})).toBeUndefined()
  })

  it('uses the effort levels reported by Claude Code for each model', () => {
    const models = claudeModelsFrom(answer)
    expect(models?.find((one) => one.isDefault)?.reasoning?.map((one) => one.value)).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    expect(models?.find((one) => one.value === 'haiku')?.reasoning).toBeUndefined()
    expect(models?.find((one) => one.disabled)?.reasoning).toBeUndefined()
  })

  it('launches with an explicit Claude effort and leaves Default to the CLI', () => {
    const options = { id: 'session', resume: true, mode: 'manual' } as const
    const args = claudeArgs({ ...options, reasoning: 'max' })
    expect(args.slice(args.indexOf('--effort'), args.indexOf('--effort') + 2)).toEqual(['--effort', 'max'])
    for (const reasoning of [undefined, '', 'ultra'] as const) {
      expect(claudeArgs({ ...options, reasoning })).not.toContain('--effort')
    }
  })

  it('keeps reported token limits and leaves unknown versions unset', () => {
    expect(modelVersion('custom-build')).toBeUndefined()
    expect(claudeModelsFrom({ models: [{ value: 'custom', displayName: 'Custom', resolvedModel: 'custom-build', contextWindow: 128000, maxOutputTokens: 32000 }] })?.[0]).toMatchObject({ contextWindow: 128000, maxOutputTokens: 32000 })
    expect(modelVersion('gpt-5.6-codex')).toBe('5.6')
  })
})
