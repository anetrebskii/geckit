import { useEffect, useState } from 'react'

import type { CartesiaApi, SpeechModel, VadApi } from '../../../shared/api'
import { percent } from '../speech'
import { CartesiaSettings } from './Cartesia'
import { Icon } from './Icon'

// Settings, Voice mode: what it does, then its two parts as rows, each with its own state.
const share = (model?: SpeechModel): number => model && model.total > 0 ? percent(model) : 0

export function VoiceSettings({ vad, cartesia, language }: {
  readonly vad: VadApi | undefined
  readonly cartesia: CartesiaApi | undefined
  readonly language: string
}): React.JSX.Element {
  return <section className="voice-settings" aria-labelledby="voice-settings-heading">
    <header className="voice-settings-head">
      <span className="voice-settings-mark" aria-hidden="true"><Icon name="waveform" size={18} /></span>
      <span>
        <h4 id="voice-settings-heading">Voice mode</h4>
        <p>Talk to an assistant hands-free: pause to send, speak to interrupt. Start it with the waveform button beside the microphone in any chat, and say “end voice mode” to stop.</p>
      </span>
    </header>
    <div className="voice-settings-group">
      {vad && <VoiceDetection api={vad} />}
      {cartesia && <CartesiaSettings api={cartesia} language={language} />}
    </div>
  </section>
}

function VoiceDetection({ api }: { readonly api: VadApi }): React.JSX.Element {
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
  const failed = model?.state === 'failed'
  const ready = model?.state === 'ready'
  return <div className="voice-row">
    <div className="voice-row-main">
      <span className="voice-row-icon" aria-hidden="true"><Icon name="mic" size={15} /></span>
      <span className="voice-row-copy">
        <span className="voice-row-name">Speech detection</span>
        <span className="voice-row-detail">Silero VAD hears when you start and stop talking, where your conversations run. A one-time 2.3 MB download.</span>
      </span>
      {failed
        ? <span role="alert" className="voice-row-state failed"><span className="host-dot needs" />Download failed <button type="button" className="quiet" onClick={() => { setModel(undefined); retry(attempt + 1) }}>Retry</button></span>
        : <span role="status" className="voice-row-state"><span className={ready ? 'host-dot' : 'host-dot connecting'} />{ready ? 'Ready' : `Downloading ${share(model)}%`}</span>}
    </div>
    {!ready && !failed && <div className="progress" aria-hidden="true"><span style={{ width: `${share(model)}%` }} /></div>}
  </div>
}
