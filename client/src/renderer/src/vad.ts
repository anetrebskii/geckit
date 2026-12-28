import type { VadApi } from '../../shared/api'
import { voiceSegments } from '../../shared/voice-turn'
import worklet from './vad-worklet.js?url&no-inline'

/** One stream per conversation, including the pauses between spoken turns. */
export function listenContinuously(api: VadApi, device: string, ready: () => void, phrase: (samples: Float32Array | null, overlapped: boolean) => void, fail: (error: Error) => void, playing: () => boolean): () => void {
  let active = true
  let node: AudioWorkletNode | undefined
  let stream: MediaStream | undefined
  let audio: AudioContext | undefined
  const close = (): void => {
    if (!active) return
    active = false
    node?.port.close()
    node?.disconnect()
    stream?.getTracks().forEach((track) => track.stop())
    void audio?.close()
    api.end()
  }
  const failed = (error: Error): void => {
    if (!active) return
    close()
    fail(error)
  }
  const connect = async (): Promise<void> => {
    await api.install()
    if (!active) return
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { ...(device ? { deviceId: { ideal: device } } : {}), echoCancellation: true, noiseSuppression: true },
    })
    if (!active) { stream.getTracks().forEach((track) => track.stop()); return }
    for (const track of stream.getTracks()) track.onended = () => failed(new Error('Microphone disconnected.'))
    audio = new AudioContext({ sampleRate: 16000 })
    await audio.audioWorklet.addModule(worklet)
    if (!active) return
    node = new AudioWorkletNode(audio, 'voice-samples', { channelCount: 1, channelCountMode: 'explicit' })
    node.onprocessorerror = () => failed(new Error('Could not process microphone audio.'))
    const collect = voiceSegments()
    let first = true
    let overlapped = false
    let queue = Promise.resolve()
    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      const audible = playing()
      queue = queue.then(async () => {
        if (!active) return
        const activity = await api.frame(data, first)
        first = false
        if (!active) return
        const segment = collect(activity, data)
        // A reply picked up by the mic must never become a new prompt.
        if (activity === 'quiet') overlapped = false
        else if (audible) overlapped = true
        if (segment !== undefined) { phrase(segment, overlapped); overlapped = false }
      }).catch(failed)
    }
    audio.createMediaStreamSource(stream).connect(node)
    // The worklet writes no output, so keeping its graph live never plays the microphone.
    node.connect(audio.destination)
    await audio.resume()
    if (active) ready()
  }
  void connect().catch(failed)
  return close
}
