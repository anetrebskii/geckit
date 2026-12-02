import { useState } from 'react'
import { Segments } from './Secrets'

type Source = 'home' | 'service'
type System = 'mac' | 'linux' | 'windows'

/** The SOCKS5 port the tunnel opens on the server; only that server reaches it. */
export const TUNNEL_ADDRESS = 'socks5://127.0.0.1:18080'
const LOGIN = 'you@server'
const KEEP = '-o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes'

const COMMANDS: Record<System, { readonly command: (login: string) => string; readonly note: string }> = {
  mac: { command: (login) => `caffeinate -s ssh -N -R 18080 ${KEEP} ${login}`, note: 'caffeinate keeps the Mac awake while the tunnel runs. Stop it with Control-C.' },
  linux: { command: (login) => `autossh -M 0 -N -R 18080 ${KEEP} ${login}`, note: 'autossh reconnects after a drop; install it with your package manager.' },
  windows: { command: (login) => `while ($true) { ssh -N -R 18080 ${KEEP} ${login}; Start-Sleep 5 }`, note: 'Run in PowerShell; it reconnects after a drop. Keep the PC from sleeping.' },
}

const here = (): System => /win/i.test(navigator.platform) ? 'windows' : /linux/i.test(navigator.platform) ? 'linux' : 'mac'

/** How to get a proxy: the person's home internet through an SSH tunnel, or a bought one. Changes nothing until Use. */
export function ProxyGuide({ disabled, onUse }: { readonly disabled: boolean; readonly onUse: (address: string) => void }): React.JSX.Element {
  const [source, setSource] = useState<Source>('home')
  const [system, setSystem] = useState<System>(here)
  const [login, setLogin] = useState('')
  const [copied, setCopied] = useState(false)
  const command = COMMANDS[system].command(login.trim() === '' ? LOGIN : login.trim())
  const copy = (): void => { void navigator.clipboard.writeText(command).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }) }
  return <details className="proxy-guide">
    <summary>How to get a proxy</summary>
    <div className="proxy-guide-body">
      <Segments label="Proxy source" choices={[{ value: 'home', label: 'Your home internet' }, { value: 'service', label: 'Proxy service' }]} chosen={source} disabled={disabled} onPick={setSource} />
      {source === 'service' ? <p>Buy a residential or ISP proxy. Enter its HTTP address, username and password above. Country and session options usually go in the username.</p> : <>
        <p>For GeckIt on a server. An SSH tunnel from your computer opens a proxy on the server, so sites see your home IP. Nothing opens on your network.</p>
        <ol className="proxy-guide-steps">
          <li><label>SSH login for this computer<input value={login} placeholder={LOGIN} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(event) => setLogin(event.target.value)} /></label></li>
          <li>
            <span className="proxy-guide-step">Run this on your computer</span>
            <Segments label="Your computer" choices={[{ value: 'mac', label: 'macOS' }, { value: 'linux', label: 'Linux' }, { value: 'windows', label: 'Windows' }]} chosen={system} disabled={disabled} onPick={setSystem} />
            <div className="proxy-guide-command">
              <code>{command}</code>
              <button type="button" className="quiet" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
            </div>
            <p className="browser-profiles-hint">{COMMANDS[system].note}</p>
          </li>
          <li>
            <span className="proxy-guide-step">Fill in the proxy address, then Save</span>
            <p className="browser-profiles-hint">While the tunnel runs, the server reaches your home internet at {TUNNEL_ADDRESS}. No username or password.</p>
            <button type="button" className="quiet proxy-guide-use" disabled={disabled} onClick={() => onUse(TUNNEL_ADDRESS)}>Fill in {TUNNEL_ADDRESS}</button>
          </li>
        </ol>
      </>}
    </div>
  </details>
}
