import { useEffect, useState } from 'react'

import type { SpeechModel, VadApi } from '../../../shared/api'
import { percent } from '../speech'

export function VoiceDetection({ api }: {
  readonly api: VadApi
}): React.JSX.Element {
  const [model, setModel] = useState<SpeechModel>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const off = api.onModel(setModel)
    let active = true
    void api.install().then((next) => {
      if (active) setModel(next)
    }, () => {
      if (active) setModel({ state: 'failed', received: 0, total: 0 })
    })
    return () => { active = false; off() }
  }, [api, attempt])
  return <section className="field configuration-settings">
    <h3>Voice conversations</h3>
    <p>Start Voice mode beside the microphone in a chat. Watch your words appear as you speak. A pause sends the final transcript. Cartesia reads progress and replies one phrase at a time. Speak to interrupt. Phrases already sent may use credits. Say “end voice mode” or press End voice mode to leave.</p>
    <p>Silero VAD detects speech on this computer and downloads once (2.3 MB).</p>
    {model?.state === 'failed'
      ? <div role="alert" className="configuration-error">Could not download Silero VAD. <button type="button" className="quiet" onClick={() => { setModel(undefined); retry(attempt + 1) }}>Retry</button></div>
      : <p role="status">{model?.state === 'ready' ? 'Silero VAD is ready.' : `Downloading Silero VAD… ${model ? percent(model) : 0}%`}</p>}
  </section>
}
