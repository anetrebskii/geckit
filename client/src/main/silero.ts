import { join } from 'node:path'
import type { IpcMain, WebContents } from 'electron'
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

export function registerSilero(ipc: IpcMain, allowed: (sender: WebContents) => boolean): void {
  let engine: ReturnType<typeof loadSilero> | undefined
  const recordings = new WeakMap<WebContents, Promise<(samples: Float32Array) => Promise<VoiceActivity>>>()
  ipc.handle('vad:install', ({ sender }) => {
    if (!allowed(sender)) throw new Error('Open Voice mode on this computer.')
    return silero.install().then(() => silero.status())
  })
  ipc.handle('vad:frame', async ({ sender }, samples: Float32Array, first: boolean) => {
    if (!allowed(sender) || !(samples instanceof Float32Array) || samples.length !== 2048 || silero.status().state !== 'ready') throw new Error('Silero is unavailable')
    if (first) {
      engine ??= silero.install().then(loadSilero).catch((error: Error) => { engine = undefined; throw error })
      recordings.set(sender, engine.then((begin) => begin()))
    }
    const record = await recordings.get(sender)
    return record ? record(samples) : 'quiet'
  })
  ipc.on('vad:end', ({ sender }) => recordings.delete(sender))
}
