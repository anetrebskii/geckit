import { useState } from 'react'
import { Segments } from './Secrets'

type Source = 'tunnel' | 'computer' | 'service'
type System = 'mac' | 'linux' | 'windows'

/** The SOCKS5 port the tunnel opens on the server; only that server reaches it. */
export const TUNNEL_ADDRESS = 'socks5://127.0.0.1:18080'
const LOGIN = 'you@server'
const KEEP = '-o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes'

const TUNNEL: Record<System, { readonly command: (login: string) => string; readonly note: string }> = {
  mac: { command: (login) => `caffeinate -s ssh -N -R 18080 ${KEEP} ${login}`, note: 'caffeinate keeps the Mac awake while the tunnel runs. Stop it with Control-C.' },
  linux: { command: (login) => `autossh -M 0 -N -R 18080 ${KEEP} ${login}`, note: 'autossh reconnects after a drop; install it with your package manager.' },
  windows: { command: (login) => `while ($true) { ssh -N -R 18080 ${KEEP} ${login}; Start-Sleep 5 }`, note: 'Run in PowerShell; it reconnects after a drop. Keep the PC from sleeping.' },
}

/** geckit proxy serve on a computer with GeckIt installed. */
const SERVE: Record<System, string> = {
  mac: '~/.geckit/bin/geckit proxy serve',
  linux: '~/.geckit/bin/geckit proxy serve',
  windows: '& "$HOME\\.geckit\\bin\\geckit.cmd" proxy serve',
}

const here = (): System => /win/i.test(navigator.platform) ? 'windows' : /linux/i.test(navigator.platform) ? 'linux' : 'mac'

function Command({ text }: { readonly text: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const copy = (): void => { void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }) }
  return <div className="proxy-guide-command">
    <code>{text}</code>
    <button type="button" className="quiet" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
  </div>
}

/** How to get a proxy: an SSH tunnel to the person's computer, that computer as a proxy, or a bought one. Changes nothing until Fill in. */
export function ProxyGuide({ disabled, onUse }: { readonly disabled: boolean; readonly onUse: (address: string) => void }): React.JSX.Element {
  const [source, setSource] = useState<Source>('tunnel')
  const [system, setSystem] = useState<System>(here)
  const [login, setLogin] = useState('')
  const systems = <Segments label="Your computer" choices={[{ value: 'mac', label: 'macOS' }, { value: 'linux', label: 'Linux' }, { value: 'windows', label: 'Windows' }]} chosen={system} disabled={disabled} onPick={setSystem} />
  return <details className="proxy-guide">
    <summary>How to get a proxy</summary>
    <div className="proxy-guide-body">
      <Segments label="Proxy source" choices={[{ value: 'tunnel', label: 'SSH tunnel' }, { value: 'computer', label: 'Proxy on your computer' }, { value: 'service', label: 'Proxy service' }]} chosen={source} disabled={disabled} onPick={setSource} />
      {source === 'service' ? <p>Buy a residential or ISP proxy. Enter its HTTP address, username and password above. Country and session options usually go in the username.</p> : null}
      {source === 'tunnel' ? <>
        <p>For GeckIt on a server you can reach by SSH. A tunnel from your computer opens a proxy on the server, so sites see your home IP. Nothing opens on your network.</p>
        <ol className="proxy-guide-steps">
          <li><label>SSH login for this computer<input value={login} placeholder={LOGIN} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(event) => setLogin(event.target.value)} /></label></li>
          <li>
            <span className="proxy-guide-step">Run this on your computer</span>
            {systems}
            <Command text={TUNNEL[system].command(login.trim() === '' ? LOGIN : login.trim())} />
            <p className="browser-profiles-hint">{TUNNEL[system].note}</p>
          </li>
          <li>
            <span className="proxy-guide-step">Fill in the proxy address, then Save</span>
            <p className="browser-profiles-hint">While the tunnel runs, the server reaches your home internet at {TUNNEL_ADDRESS}. No username or password.</p>
            <button type="button" className="quiet proxy-guide-use" disabled={disabled} onClick={() => onUse(TUNNEL_ADDRESS)}>Fill in {TUNNEL_ADDRESS}</button>
          </li>
        </ol>
      </> : null}
      {source === 'computer' ? <>
        <p>Another computer with GeckIt runs the proxy, and this GeckIt signs in to it over the internet. Sites see that computer's network IP. Use it when SSH to this computer is not possible.</p>
        <ol className="proxy-guide-steps">
          <li>
            <span className="proxy-guide-step">Run this on that computer</span>
            {systems}
            <Command text={SERVE[system]} />
            <p className="browser-profiles-hint">It prints the proxy address, username and password, and runs until Control-C. The password stays the same at the next start.</p>
          </li>
          <li>
            <span className="proxy-guide-step">Forward the port on that network's router</span>
            <p className="browser-profiles-hint">Forward TCP port 8899 to that computer, as the command says. The proxy reaches only the public internet, never that network.</p>
          </li>
          <li>
            <span className="proxy-guide-step">Enter what it printed above, then Save</span>
            <p className="browser-profiles-hint">Proxy address, username and password. The password crosses the internet unencrypted, so use it for nothing else.</p>
          </li>
        </ol>
      </> : null}
    </div>
  </details>
}
