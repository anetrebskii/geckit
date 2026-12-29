import { join } from 'node:path'
import type { OnnxValue } from 'onnxruntime-web'

import type { VoiceActivity } from '../shared/api'
import { dataDirectory } from '../core/platform'
import { modelDownload } from './model-download'

export const silero = modelDownload(
  () => join(dataDirectory(), 'whisper', 'silero-vad-v6.2.onnx'),
  'https://raw.githubusercontent.com/snakers4/silero-vad/v6.2/src/silero_vad/data/silero_vad.onnx',
  2_327_524, '1a153a22f4509e292a94e67d6f9b85e8deb25b4988682b7e174c65279d8788e3',
)

/** At 16 kHz each 512-sample frame spans 32 ms. Ignore clicks and short pauses. */
export function speechEndpoint() {
  let speech = 0
  let quiet = 0
  return (probability: number): VoiceActivity => {
    if (probability >= 0.5) {
      speech++
      quiet = 0
    } else if (speech < 5) speech = 0
    else if (probability < 0.35) quiet++
    else quiet = 0
    if (quiet < 25) return speech >= 5 ? 'speaking' : 'quiet'
    speech = quiet = 0
    return 'ended'
  }
}

export async function loadSilero(path: string) {
  const { env, InferenceSession, Tensor } = await import('onnxruntime-web')
  env.wasm.numThreads = 1
  const model = await InferenceSession.create(path, { executionProviders: ['wasm'] })
  const sr = new Tensor('int64', BigInt64Array.of(16000n), [])
  return () => {
    // Silero v6 carries 64 samples and the recurrent state forward within one recording.
    const input = new Float32Array(64 + 512)
    let state: OnnxValue = new Tensor('float32', new Float32Array(256), [2, 1, 128])
    const ended = speechEndpoint()
    return async (samples: Float32Array): Promise<VoiceActivity> => {
      let activity: VoiceActivity = 'quiet'
      for (let at = 0; at < samples.length; at += 512) {
        input.set(samples.subarray(at, at + 512), 64)
        const { output, stateN } = await model.run({ input: new Tensor('float32', input, [1, 576]), sr, state })
        if (!stateN || !output) throw new Error('Invalid Silero output')
        state = stateN
        input.copyWithin(0, 512)
        activity = ended(Number(output.data[0]))
        if (activity === 'ended') return activity
      }
      return activity
    }
  }
}

/** Each client's recording by an id it picked, so frames from two windows or computers never share Silero's state. */
export function voiceActivity() {
  let engine: ReturnType<typeof loadSilero> | undefined
  const recordings = new Map<string, Promise<(samples: Float32Array) => Promise<VoiceActivity>>>()
  return {
    install: () => silero.install().then(() => silero.status()),
    /** 2048 samples at 16 kHz as float32 bytes, which every transport carries as they are. */
    frame: async (id: string, bytes: Uint8Array, first: boolean): Promise<VoiceActivity> => {
      if (typeof id !== 'string' || id.length > 64 || !(bytes instanceof Uint8Array) || bytes.byteLength !== 8192 || silero.status().state !== 'ready') throw new Error('Silero is unavailable')
      if (first) {
        engine ??= silero.install().then(loadSilero).catch((error: Error) => { engine = undefined; throw error })
        recordings.delete(id)
        recordings.set(id, engine.then((begin) => begin()))
        // A client gone without ending leaves its recording; the oldest go past 32.
        for (const old of recordings.keys()) { if (recordings.size <= 32) break; recordings.delete(old) }
      }
      const record = await recordings.get(id)
      return record ? record(new Float32Array(bytes.slice().buffer)) : 'quiet'
    },
    end: (id: string): void => { recordings.delete(id) },
  }
}
