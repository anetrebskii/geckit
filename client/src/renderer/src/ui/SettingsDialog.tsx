import { Fragment, useCallback, useEffect, useRef, useState } from 'react'

import { ANYWHERE, BROWSER_STORE_URL, GOAL_WORK_MINUTES, UPDATE_CHANNELS, appName, assistantsIn, channelLabel, profileOf } from '../../../shared/api'
import { independentProviderInfo, instructionsFor, llmProviderInfo } from '../../../shared/providers'
import { deviceCode } from '../../../shared/account'
import { NO_PEOPLE } from '../chat/Assignee'
import { PersonFace } from './Account'
import type { Anywhere, NoticeWhen, OpenRule, BrowserBridgeState, PhoneView, ProjectProfile, SessionProvider, Settings, Theme, UpdateChannel } from '../../../shared/api'
import { HostsSection } from '../chat/Hosts'
import { SecretsSection } from './Secrets'
import { AssistantStatus } from '../chat/AssistantStatus'
import type { AssistantStatusChat } from '../chat/AssistantStatus'
import { hostOf } from '../../../shared/hosts'
import { homePath, projectLabel, projectName } from '../chat/project'
import { Icon } from './Icon'
import extensionIcon from '../../../../extension/icons/128.png'
import { Menu, Picker } from './Menu'
import { MOD, said } from './Shortcuts'
import { Version } from './UpdateNotice'
import { BrowserProfiles } from './BrowserProfiles'
import { AddAssistantButton, AddLibrary, FailedLibraryRow, LibraryActions, LibraryUpdates, useLibraries } from './Libraries'
import { Channels } from './Channels'
import { VpnIpSettings } from './VpnIpSettings'
import { VoiceDetection } from './VoiceDetection'
import { CartesiaSettings } from './Cartesia'
import { ConfigurationSettings } from './ConfigurationSettings'
import { ChecklistsSection } from './Checklists'

/**
 * Settings, a section at a time: General, Profiles, Hosts, Phrases, Correct and dictation, Voice mode, Phone, Version.
 *
 * Chat needs no key: it runs on the Claude plan through the person's own
 * `claude`, which is signed in from a terminal and never from here.
 */

const THEMES: readonly { value: Theme; label: string; says: string }[] = [
  { value: 'system', label: 'System', says: 'as the system is set' },
  { value: 'light', label: 'Light', says: '' },
  { value: 'dark', label: 'Dark', says: '' },
]

export const LANGUAGES = [
  'English',
  'Russian',
  'Spanish',
  'German',
  'French',
  'Portuguese',
  'Italian',
  'Polish',
  'Turkish',
  'Ukrainian',
  'Chinese',
  'Japanese',
]

export type Section = 'general' | 'vpn' | 'assistants' | 'integrations' | 'secrets' | 'channels' | 'profiles' | 'hosts' | 'checklists' | 'phrases' | 'correct' | 'voice' | 'phone' | 'people' | 'version'

const SECTIONS: readonly { readonly value: Section; readonly label: string }[] = [
  { value: 'general', label: 'General' },
  { value: 'vpn', label: 'VPN IP check' },
  { value: 'assistants', label: 'Assistants' },
  { value: 'integrations', label: 'Browsers' },
  { value: 'secrets', label: 'Secrets' },
  { value: 'channels', label: 'Channels' },
  { value: 'profiles', label: 'Profiles' },
  { value: 'hosts', label: 'Hosts' },
  { value: 'phone', label: 'Devices' },
  { value: 'people', label: 'People' },
  { value: 'checklists', label: 'Checklists' },
  { value: 'phrases', label: 'Phrases' },
  { value: 'correct', label: 'Correct and dictation' },
  ...(window.geckit.cartesia || window.geckit.vad ? [{ value: 'voice', label: 'Voice mode' }] as const : []),
  { value: 'version', label: 'Version' },
]

/** Where the taskbar is: the flash is offered there alone, the Mac bouncing the Dock itself. */
const WINDOWS = window.geckit.platform === 'win32'

/** When a notice flashes or sounds: for a question or a request to start conversations, for every notice, or never. */
const NOTICE_WHEN: readonly { readonly value: NoticeWhen; readonly label: string; readonly says: string }[] = [
  { value: 'asks', label: 'For questions', says: 'A question, a permission, or a request to start conversations: what a conversation cannot go on without.' },
  { value: 'all', label: 'For every notice', says: 'Questions, and a conversation finished, stopped or at the plan limit.' },
  { value: 'never', label: 'Never', says: 'The card or the notification alone.' },
]

/** What a notice setting says of its value. */
const noticeWhenLabel = (when: NoticeWhen): string => NOTICE_WHEN.find((one) => one.value === when)?.label ?? 'Never'

const NOTE = { fontSize: 12, color: 'var(--text-faint)' } as const

const ANYWHERE_SAID: readonly (readonly [Anywhere, string])[] = [
  ['correct', 'Correct the selected text'],
  ['dictate', 'Dictate'],
  ['record', 'Record the screen'],
  ['screenshot', 'Screenshot into a task or question'],
  ['orders', 'Say what to do'],
  ['search', 'Search tasks'],
]

export function SettingsDialog({
  settings,
  change,
  onClose,
  onShortcuts,
  first,
  assistantChat,
}: {
  readonly settings: Settings
  readonly change: (change: Partial<Settings>) => void
  readonly onClose: () => void
  readonly onShortcuts: () => void
  /** The section it opens on. */
  readonly first?: Section
  readonly assistantChat?: AssistantStatusChat
}): React.JSX.Element {
  const [section, setSection] = useState<Section>(first ?? 'general')
  const close = onClose
  const onPhone = document.documentElement.classList.contains('phone')
  const navigation = useRef<HTMLElement>(null)

  useEffect(() => {
  }, [first, onPhone])

  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) close()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [close])

  return (
    <div className="dialog-scrim" onMouseDown={close}>
      <div className="dialog settings-dialog" onMouseDown={(event) => event.stopPropagation()}>
        <h2>Settings</h2>
        <div className="settings-body">
          <nav ref={navigation} className="settings-nav" aria-label="Sections">
            {SECTIONS.filter((one) => !onPhone || (one.value !== 'phone' && one.value !== 'channels' && one.value !== 'integrations' && one.value !== 'secrets')).map((one) => (
              <button
                key={one.value}
                type="button"
                className={one.value === section ? 'on' : ''}
                aria-current={one.value === section ? 'page' : undefined}
                onClick={() => setSection(one.value)}
              >
                {one.label}
              </button>
            ))}
          </nav>
          <div key={section} className="settings-page">
            <SectionBody section={section} settings={settings} change={change} assistantChat={assistantChat} onWelcome={onClose} />
          </div>
        </div>

        <div className="dialog-actions">
          <button type="button" className="quiet" onClick={onShortcuts}>
            Keyboard shortcuts ({MOD}+/)
          </button>
          <span className="spacer" />
          <button type="button" className="primary" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </div>
  )
}

/** One section's body, as the Settings page and the places taken out of it draw it. */
export function SectionBody({
  section,
  settings,
  change,
  assistantChat,
  onWelcome,
}: {
  readonly section: Section
  readonly settings: Settings
  readonly change: (change: Partial<Settings>) => void
  readonly assistantChat?: AssistantStatusChat | undefined
  readonly onWelcome: () => void
}): React.JSX.Element {
  return (
    <>
            {section === 'general' ? (
              <General
                settings={settings}
                change={change}
                onWelcome={() => {
                  change({ welcomed: false })
                  onWelcome()
                }}
              />
            ) : null}
            {section === 'profiles' ? <Profiles settings={settings} change={change} /> : null}
            {section === 'vpn' ? <VpnIpSettings settings={settings} /> : null}
            {section === 'assistants' ? <Assistants settings={settings} change={change} assistantChat={assistantChat} /> : null}
            {section === 'integrations' ? <Integrations settings={settings} change={change} /> : null}
            {section === 'secrets' ? <SecretsSection /> : null}
            {section === 'channels' ? <Channels settings={settings} change={change} /> : null}
            {section === 'hosts' ? <HostsSection /> : null}
            {section === 'checklists' ? <ChecklistsSection settings={settings} change={change} /> : null}
            {section === 'phrases' ? <Phrases settings={settings} change={change} /> : null}
            {section === 'correct' ? <Correct settings={settings} change={change} /> : null}
            {section === 'voice' && <>
              {window.geckit.vad && <VoiceDetection api={window.geckit.vad} />}
              {window.geckit.cartesia && <CartesiaSettings api={window.geckit.cartesia} language={settings.nativeLanguage} />}
            </>}
            {section === 'phone' ? <PhoneAccess /> : null}
            {section === 'people' ? <People people={settings.people} /> : null}
            {section === 'version' ? <Updates settings={settings} change={change} /> : null}
    </>
  )
}

/** Sections that are places of their own in the Chat window's sidebar, so the Settings page no longer lists them. */
const PLACED: readonly Section[] = ['integrations', 'secrets', 'checklists']

/** Settings as a page of the Chat window: the section list on the left, the section on the right. */
export function SettingsPage({
  settings,
  change,
  onShortcuts,
  assistantChat,
}: {
  readonly settings: Settings
  readonly change: (change: Partial<Settings>) => void
  readonly onShortcuts: () => void
  readonly assistantChat?: AssistantStatusChat
}): React.JSX.Element {
  const [section, setSection] = useState<Section>('general')
  return (
    <div className="settings-body place-settings">
      <nav className="settings-nav" aria-label="Sections">
        {SECTIONS.filter((one) => !PLACED.includes(one.value)).map((one) => (
          <button key={one.value} type="button" className={one.value === section ? 'on' : ''} aria-current={one.value === section ? 'page' : undefined} onClick={() => setSection(one.value)}>
            {one.label}
          </button>
        ))}
        <span className="spacer" />
        <button type="button" className="quiet" title={`Keyboard shortcuts (${MOD}+/)`} onClick={onShortcuts}>
          Keyboard shortcuts
        </button>
      </nav>
      <div key={section} className="settings-page">
        <SectionBody section={section} settings={settings} change={change} assistantChat={assistantChat} onWelcome={() => undefined} />
      </div>
    </div>
  )
}

interface Part {
  readonly settings: Settings
  readonly change: (change: Partial<Settings>) => void
}


function Assistants({ settings, change, assistantChat }: Part & { readonly assistantChat?: AssistantStatusChat | undefined }): React.JSX.Element {
  const enabled = assistantsIn(settings)
  const providers = settings.providerPlugins.map(independentProviderInfo)
  const codexInfo = llmProviderInfo('codex', 'stream', settings.providerPlugins)
  const toggle = (provider: SessionProvider, on: boolean): void => {
    const chatProviders = on ? [...enabled, provider] : enabled.filter((one) => one !== provider)
    if (chatProviders.length === 0) return
    change({ chatProviders, chatProvider: chatProviders.includes(settings.chatProvider) ? settings.chatProvider : chatProviders[0] ?? 'claude' })
  }
  const onPhone = document.documentElement.classList.contains('phone')
  const libraries = useLibraries(settings, window.geckit.chat)
  return (
    <section className="assistant-settings" aria-labelledby="assistant-settings-title">
      <div className="provider-library-head">
        <h3 id="assistant-settings-title">Assistants</h3>
        {onPhone ? null : <AddAssistantButton libraries={libraries} />}
      </div>
      <AssistantStatus chat={assistantChat ?? { settings, provider: settings.chatProvider, hosts: [], plans: [], plan: undefined, plansAt: {} }} />
      <div className="assistant-options">
        <label className="assistant-option">
          <span className="assistant-option-copy">
            <span className="assistant-option-name"><Icon name="claude" size={14} /> Claude Code</span>
            <span className="assistant-option-description">Your Claude plan</span>
          </span>
          <input className="assistant-toggle" type="checkbox" role="switch" aria-label="Use Claude Code" aria-describedby="assistant-settings-note" checked={enabled.includes('claude')} disabled={enabled.length === 1 && enabled.includes('claude')} onChange={(event) => toggle('claude', event.target.checked)} />
        </label>
        <details className="assistant-guide">
          <summary>GeckIt instructions</summary>
          <label className="check"><input type="checkbox" checked={settings.guideClaude} onChange={(event) => change({ guideClaude: event.target.checked })} />Tell Claude Code how GeckIt works</label>
          <span style={NOTE}>Writes GECKIT.md in ~/.claude and links it from ~/.claude/CLAUDE.md. Turning this off removes both.</span>
        </details>
        <label className="assistant-option">
          <span className="assistant-option-copy">
            <span className="assistant-option-name"><Icon name={codexInfo.icon} size={14} /> {codexInfo.name}</span>
            <span className="assistant-option-description">Your ChatGPT plan. Local folders only.</span>
          </span>
          <input className="assistant-toggle" type="checkbox" role="switch" aria-label={`Use ${codexInfo.name}`} aria-describedby="assistant-settings-note" checked={enabled.includes('codex')} disabled={enabled.length === 1 && enabled.includes('codex')} onChange={(event) => toggle('codex', event.target.checked)} />
        </label>
        <details className="assistant-guide">
          <summary>GeckIt instructions</summary>
          <label className="check"><input type="checkbox" checked={settings.guideCodex} onChange={(event) => change({ guideCodex: event.target.checked })} />Tell Codex how GeckIt works</label>
          <span style={NOTE}>Writes GECKIT.md in ~/.codex and links it from ~/.codex/AGENTS.md. Turning this off removes both.</span>
        </details>
        {providers.map((one) => {
          const instructions = instructionsFor(one)
          return (
          <Fragment key={one.id}>
            <div className="assistant-option assistant-library">
              <label className="assistant-option-copy" htmlFor={`assistant-${one.id}`}>
                <span className="assistant-option-name"><Icon name={one.icon} size={14} /> {one.name}</span>
                <span className="assistant-option-description" title={one.source}>{libraries.ready.has(one.id) ? 'Update ready · ' : ''}{one.source?.replace(/^https:\/\//, '') ?? 'Installed locally'}</span>
              </label>
              {onPhone ? <input id={`assistant-${one.id}`} className="assistant-toggle" type="checkbox" role="switch" aria-label={`Use ${one.name}`} checked={enabled.includes(one.family)} disabled={enabled.length === 1 && enabled.includes(one.family)} onChange={(event) => toggle(one.family, event.target.checked)} /> : <LibraryActions provider={one} libraries={libraries}><input id={`assistant-${one.id}`} className="assistant-toggle" type="checkbox" role="switch" aria-label={`Use ${one.name}`} checked={enabled.includes(one.family)} disabled={enabled.length === 1 && enabled.includes(one.family)} onChange={(event) => toggle(one.family, event.target.checked)} /></LibraryActions>}
            </div>
            <details className="assistant-guide">
              <summary>GeckIt instructions</summary>
              <label className="check"><input type="checkbox" checked={instructions === 'claude' ? settings.guideClaude : instructions === 'codex' ? settings.guideCodex : settings.guidePlugins[one.id] ?? true} onChange={(event) => instructions === 'claude' ? change({ guideClaude: event.target.checked }) : instructions === 'codex' ? change({ guideCodex: event.target.checked }) : change({ guidePlugins: { ...settings.guidePlugins, [one.id]: event.target.checked } })} />Tell {one.name} how GeckIt works</label>
              <span style={NOTE}>{instructions === 'codex' ? 'Shares Codex instructions.' : instructions === 'claude' ? 'Shares Claude Code instructions.' : `${one.name} manages its own instructions.`}</span>
            </details>
          </Fragment>
          )
        })}
        {onPhone ? null : libraries.failures.map((failure) => <FailedLibraryRow key={failure.id ?? failure.name} failure={failure} libraries={libraries} />)}
      </div>
      <p className="assistant-settings-note" id="assistant-settings-note">Turning off an assistant hides its conversations and pauses its shortcuts.</p>
      {onPhone ? null : <AddLibrary libraries={libraries} />}
      {onPhone ? null : <LibraryUpdates settings={settings} change={change} libraries={libraries} />}
    </section>
  )
}

/** What GeckIt connects its assistants to outside itself; for now its own Chrome extension. */
function Integrations({ settings, change }: Part): React.JSX.Element {
  return (
    <section className="assistant-settings" aria-labelledby="integration-settings-title">
      <h3 id="integration-settings-title">Browsers</h3>
      <ChromeBridge settings={settings} change={change} />
    </section>
  )
}


const GB = (bytes: number): string => (bytes / 1e9).toFixed(1)

function ChromeBridge({ settings, change }: Part): React.JSX.Element {
  const [state, setState] = useState<BrowserBridgeState>()
  const [deleted, setDeleted] = useState(false)
  const [stateProblem, setStateProblem] = useState('')
  const on = settings.chromeBridge
  const refresh = useCallback(async (): Promise<void> => {
    try { setState(await window.geckit.browser.state()); setStateProblem('') }
    catch (error) { setStateProblem(error instanceof Error ? error.message : String(error)) }
  }, [])
  useEffect(() => {
    let live = true
    const look = (): void => { void window.geckit.browser.state().then((next) => { if (live) { setState(next); setStateProblem('') } }, (error: Error) => { if (live) setStateProblem(error.message) }) }
    look()
    const timer = setInterval(look, 2_000)
    return () => { live = false; clearInterval(timer) }
  }, [on])
  useEffect(() => {
    if (!deleted) return
    const timer = setTimeout(() => setDeleted(false), 3_000)
    return () => clearTimeout(timer)
  }, [deleted])
  const model = state?.model
  const remove = (): void => { void window.geckit.browser.deleteModel().then(() => { setDeleted(true); return window.geckit.browser.state() }).then(setState) }
  return (
    <div className="chrome-bridge">
      <BrowserProfiles testing={state?.testing} loading={state === undefined && stateProblem === ''} refresh={refresh} enabled={on} />
      {stateProblem === '' ? null : <p className="browser-profile-error" role="alert">{stateProblem}</p>}
      <section className="browser-connection" aria-labelledby="browser-connection-title">
        <h4 id="browser-connection-title">Browser connection</h4>
        <div className="assistant-options">
          <label className="assistant-option">
            <span className="assistant-option-copy">
              <span className="assistant-option-name"><Icon name="globe" size={14} /> Chrome through GeckIt</span>
              <span className="assistant-option-description">{state?.supported === false ? 'Not on Windows yet.' : 'Codex and Claude work in your own Chrome, in the profiles and tabs you are signed in to, through the GeckIt Browser extension. On, their instructions say to use it for every Chrome task; off, that and the bridge are removed.'}</span>
            </span>
            <input className="assistant-toggle" type="checkbox" role="switch" aria-label="Chrome through GeckIt" checked={on} disabled={!on && state?.supported === false} onChange={(event) => change({ chromeBridge: event.target.checked })} />
          </label>
          {state === undefined || !state.supported ? null : on ? (
            <div className="chrome-bridge-status" aria-live="polite">
              <div className="chrome-extension">
                <img className="chrome-extension-icon" src={extensionIcon} alt="" width={28} height={28} />
                <span className="chrome-extension-copy">
                  <span className="chrome-extension-name">GeckIt Browser</span>
                  <span className="chrome-extension-state"><span className={state.connected ? 'host-dot' : 'host-dot idle'} />{state.connected ? 'Connected to Chrome' : 'Not added to Chrome yet'}</span>
                </span>
                <a className="quiet" href={BROWSER_STORE_URL} target="_blank" rel="noreferrer">{state.connected ? 'Add to another profile' : 'Add to Chrome'}</a>
              </div>
              {state.connected ? null : (
                <details className="chrome-extension-folder">
                  <summary>Install from a folder instead</summary>
                  <p>Open chrome://extensions, turn on Developer mode, press Load unpacked and choose this folder.</p>
                  <div className="chrome-bridge-folder">
                    <code title={state.folder}>{state.folder}</code>
                    <button type="button" className="quiet" onClick={() => { void window.geckit.browser.openFolder() }}>Open folder</button>
                  </div>
                </details>
              )}
              {!state.modelServer ? <p>find matches words: this build has no search model.</p>
                : model?.state === 'ready' ? <p>Search model ready.</p>
                : model?.state === 'failed' ? (
                  <p className="chrome-bridge-row">The search model did not download: {model.error?.replace(/\.$/, "")}.<button type="button" className="quiet" onClick={() => { void window.geckit.browser.fetchModel() }}>Try again</button></p>
                ) : model === undefined ? null : (
                  <div>
                    <p>Downloading the search model, {GB(model.received)} of {GB(model.total)} GB. Until it is here, find matches words.</p>
                    <div className="progress"><span style={{ width: `${model.total === 0 ? 0 : Math.round((model.received / model.total) * 100)}%` }} /></div>
                  </div>
                )}
            </div>
          ) : deleted ? (
            <div className="chrome-bridge-status" aria-live="polite"><p>Search model deleted.</p></div>
          ) : model?.state === 'ready' ? (
            <div className="chrome-bridge-status">
              <p className="chrome-bridge-row">The search model stays on this computer, {GB(model.total)} GB.<button type="button" className="quiet" onClick={remove}>Delete model</button></p>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  )
}

function General({ settings, change, onWelcome }: Part & { readonly onWelcome: () => void }): React.JSX.Element {
  // A hot-reloaded window can still be connected to the Claude-only service.
  const legacyCompact = 'autoCompactClaude' in settings && typeof settings.autoCompactClaude === 'boolean' ? settings.autoCompactClaude : undefined
  const rules = settings.openWith
  const setRule = (at: number, rule: OpenRule | undefined): void =>
    change({
      openWith: rule === undefined ? rules.filter((_one, index) => index !== at) : rules.map((one, index) => (index === at ? rule : one)),
    })
  const pickApp = (at: number): void => {
    void window.geckit.settings.pickApp().then((app) => {
      const rule = rules[at]
      if (app !== undefined && rule !== undefined) setRule(at, { ...rule, app })
    })
  }

  return (
    <>
      <div className="field">
        <label htmlFor="theme">Appearance</label>
        <Picker
          label={THEMES.find((one) => one.value === settings.theme)?.label ?? 'System'}
          choices={THEMES.map((one) => ({ value: one.value, label: one.label, ...(one.says === '' ? {} : { says: one.says }) }))}
          chosen={settings.theme}
          onPick={(value) => change({ theme: value as Theme })}
          className="select"
        />
      </div>

      {!document.documentElement.classList.contains('phone') && <ConfigurationSettings />}

      <div className="field">
        <label>Gecko</label>
        <label className="check">
          <input type="checkbox" role="switch" checked={settings.showGecko} onChange={(event) => change({ showGecko: event.target.checked })} />
          Show the gecko
        </label>
        <span style={NOTE}>
          A small gecko floats on the desktop and sits in the menu bar, showing whether Claude is working or a conversation is waiting for you. Press it for its menu, drop files on it, drag it anywhere, and resize it from its corner. Off, the menu bar has its plain icon; the menu bar's own menu shows it again.
        </span>
      </div>


      <div className="field">
        <label htmlFor="open-with">Open files from a conversation with</label>
        {rules.map((rule, at) => (
          <div key={at} className="open-rule">
            <input
              type="text"
              value={rule.kinds}
              placeholder="ts tsx json"
              aria-label="Kinds of file"
              onChange={(event) => setRule(at, { ...rule, kinds: event.target.value })}
            />
            <button type="button" className="select" title={rule.app} onClick={() => pickApp(at)}>
              <span>{rule.app === '' ? 'Choose an application...' : appName(rule.app)}</span>
            </button>
            <button type="button" className="icon-button" aria-label="Remove" onClick={() => setRule(at, undefined)}>
              <Icon name="close" size={12} />
            </button>
          </div>
        ))}
        <div>
          <button type="button" className="quiet" onClick={() => change({ openWith: [...rules, { kinds: '', app: '' }] })}>
            Add a rule
          </button>
        </div>
        <span style={NOTE}>
          Extensions, then the application. * is anything no other rule names. A file with no rule opens in the
          application the system picks for it.
        </span>
      </div>

      <div className="field">
        <label>Usage</label>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.analytics && settings.analyticsAsked}
            onChange={(event) => change({ analytics: event.target.checked, analyticsAsked: true })}
          />
          Count which features are used
        </label>
        <span style={NOTE}>
          Tells us which features get used, so we know what to polish next. Google Analytics gets only feature names such as correct, the version, the time zone and its country, and a random id for this installation. Never your chats, files, keys, personal or confidential data.
        </span>
      </div>

      <div className="field">
        <label>Errors</label>
        <label className="check">
          <input type="checkbox" checked={settings.sendErrors} onChange={(event) => change({ sendErrors: event.target.checked })} />
          Send error reports
        </label>
        <span style={NOTE}>
          Sends Sentry the error and where in GeckIt it happened, with paths, addresses and links taken out. Never your conversations, files or keys. Off, errors are kept here and GeckIt asks before sending them.
        </span>
      </div>

      {!WINDOWS ? null : (
        <div className="field">
          <label>Flash in the taskbar</label>
          <Picker
            label={noticeWhenLabel(settings.flashFor)}
            choices={NOTICE_WHEN}
            chosen={settings.flashFor}
            explained
            onPick={(value) => change({ flashFor: value as NoticeWhen })}
            className="select"
          />
          <span style={NOTE}>
            A notice about another conversation, when the window is not in front, flashes it in the taskbar until it is brought to the front.
          </span>
        </div>
      )}

      <div className="field">
        <label>Sound for a notice</label>
        <Picker
          label={noticeWhenLabel(settings.soundFor)}
          choices={NOTICE_WHEN}
          chosen={settings.soundFor}
          explained
          onPick={(value) => change({ soundFor: value as NoticeWhen })}
          className="select"
        />
        <span style={NOTE}>
          The system alert, whether or not the window is in front: a notice is always about a conversation other than the open one.
        </span>
      </div>

      <div className="field">
        <label className="check">
          <input type="checkbox" checked={legacyCompact ?? settings.autoCompactIdle} onChange={(event) => change({
            [legacyCompact === undefined ? 'autoCompactIdle' : 'autoCompactClaude']: event.target.checked,
          })} />
          Auto-compact idle chats
        </label>
        <span style={NOTE}>
          {legacyCompact !== undefined && <strong>Only Claude chats can auto-compact until you restart GeckIt. </strong>}
          All assistants use a one-hour cache estimate. When the assistant supports compaction, chats over 100,000 tokens get a two-minute countdown after 50 minutes idle. Open the chat to skip.
          Done and archived tasks are excluded. Summaries use your plan and may omit details, even when the window is closed.
        </span>
      </div>

      <div className="field">
        <label>Active time per goal task</label>
        <Picker
          label={settings.goalWorkMinutes === 0 ? 'No limit' : `${String(settings.goalWorkMinutes ?? 30)} minutes`}
          choices={GOAL_WORK_MINUTES.map((minutes) => ({ value: String(minutes), label: minutes === 0 ? 'No limit' : `${String(minutes)} minutes` }))}
          chosen={String(settings.goalWorkMinutes ?? 30)}
          onPick={(minutes) => change({ goalWorkMinutes: Number(minutes) })}
          className="select"
        />
        <span style={NOTE}>Each task has its own allowance. Time waiting for you does not count.</span>
      </div>

      <div className="field">
        <label>Conversations working at once</label>
        <Picker
          label={settings.workingAtOnce === 0 ? 'No limit' : String(settings.workingAtOnce)}
          choices={[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((count) => ({ value: String(count), label: count === 0 ? 'No limit' : String(count) }))}
          chosen={String(settings.workingAtOnce)}
          onPick={(value) => change({ workingAtOnce: Number(value) })}
          className="select"
        />
        <span style={NOTE}>
          A message sent while this many are working waits in its conversation. When one of them stops, the highest card in In progress with a message waiting goes first. A question asked with Ask never waits.
        </span>
      </div>

      <div className="field">
        <label>Shortcuts in any application</label>
        {ANYWHERE_SAID.map(([key, what]) => (
          <label key={key} className="check">
            <input
              type="checkbox"
              checked={!settings.anywhereOff.includes(key)}
              onChange={(event) =>
                change({
                  anywhereOff: event.target.checked
                    ? settings.anywhereOff.filter((one) => one !== key)
                    : [...settings.anywhereOff, key],
                })
              }
            />
            {what} <span style={NOTE}>{said(ANYWHERE[key])}</span>
          </label>
        ))}
        <span style={NOTE}>
          A shortcut turned off here is left to whatever else uses it, such as another copy of GeckIt running beside this one.
        </span>
      </div>

      <div className="field">
        <label>Welcome</label>
        <div>
          <button type="button" className="quiet" onClick={onWelcome}>
            Show again
          </button>
        </div>
      </div>
    </>
  )
}

function Updates({ settings, change }: Part): React.JSX.Element {
  return (
    <>
      <div className="field">
        <label>Version</label>
        <Version />
      </div>

      <div className="field">
        <label>Channel</label>
        <Picker
          label={channelLabel(settings.updateChannel)}
          choices={UPDATE_CHANNELS.map((one) => ({ value: one.value, label: one.label, says: one.says }))}
          chosen={settings.updateChannel}
          onPick={(value) => change({ updateChannel: value as UpdateChannel })}
          className="select"
        />
        <span style={NOTE}>
          Every build goes to Development first, and the ones that hold up are promoted to Stable, which is also what the
          website downloads. Moving to Stable from a newer development build keeps this one until Stable passes it.
        </span>
      </div>

      <div className="field">
        <label>Updates</label>
        <label className="check">
          <input type="checkbox" checked={settings.autoUpdate} onChange={(event) => change({ autoUpdate: event.target.checked })} />
          Update GeckIt automatically
        </label>
        <span style={NOTE}>
          Checks on launch and every hour, and downloads a new version in the background. It installs when the app restarts.
        </span>
      </div>
    </>
  )
}

const counted = (count: number): string => `${String(count)} ${count === 1 ? 'folder' : 'folders'}`

/**
 * The projects under where they are, Local first and then each host, as the
 * project picker groups them; with no project on a host, one list with no heads.
 */
function byWhere(settings: Settings): readonly { readonly name?: string; readonly roots: readonly string[] }[] {
  if (!settings.projects.some((root) => hostOf(root) !== undefined)) return [{ roots: settings.projects }]
  const local = settings.projects.filter((root) => hostOf(root) === undefined)
  const hosts = settings.hosts.map((host) => ({ name: host.name, roots: settings.projects.filter((root) => hostOf(root) === host.id) }))
  return [{ name: 'Local', roots: local }, ...hosts].filter((group) => group.roots.length > 0)
}

/**
 * The profile in use, and the projects in it.
 *
 * Ticking a profile uses it at once, and it is the one edited under the list:
 * the board behind the dialog shows what the ticks mean while they are being ticked.
 */
function Profiles({ settings, change }: Part): React.JSX.Element {
  const profiles = settings.profiles
  const inUse = profileOf(settings)
  const name = useRef<HTMLInputElement>(null)
  // A profile just made has its name picked out, ready to be typed over, once its field is there.
  const made = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (made.current === undefined || inUse?.id !== made.current) return
    name.current?.focus()
    name.current?.select()
    made.current = undefined
  }, [inUse])

  const edit = (one: ProjectProfile): void => change({ profiles: profiles.map((kept) => (kept.id === one.id ? one : kept)) })
  const make = (): void => {
    const id = crypto.randomUUID()
    change({ profiles: [...profiles, { id, name: 'New profile', projects: [] }], profile: id })
    made.current = id
  }
  const rows = [
    { id: '', name: 'All folders', says: 'Every folder, always' },
    ...profiles.map((one) => ({
      id: one.id,
      name: one.name.trim() === '' ? 'New profile' : one.name,
      says: counted(settings.projects.filter((root) => one.projects.includes(root)).length),
    })),
  ]

  return (
    <>
      <div className="field">
        <label>Profile in use</label>
        <div className="projects-listed" role="radiogroup" aria-label="Profile in use">
          {rows.map((row) => {
            const on = settings.profile === row.id || (row.id === '' && inUse === undefined)
            return (
              <button
                key={row.id}
                type="button"
                role="radio"
                aria-checked={on}
                className="project-listed"
                onClick={() => change({ profile: row.id })}
              >
                <span className="tick">{on ? <Icon name="check" size={13} /> : null}</span>
                <span className="name">{row.name}</span>
                <span className="says">{row.says}</span>
              </button>
            )
          })}
        </div>
        <div>
          <button type="button" className="quiet" onClick={make}>
            New profile
          </button>
        </div>
      </div>

      {inUse === undefined ? null : (
        <>
          <div className="field">
            <label htmlFor="profile-name">Name</label>
            <input
              id="profile-name"
              ref={name}
              type="text"
              value={inUse.name}
              onChange={(event) => edit({ ...inUse, name: event.target.value })}
            />
          </div>
          <div className="field">
            <label>Folders in this profile</label>
            {settings.projects.length === 0 ? (
              <span style={NOTE}>Add a folder first, from the folder picker.</span>
            ) : (
              <div className="projects-listed">
                {byWhere(settings).map((group) => [
                  group.name === undefined ? null : (
                    <div key={`head-${group.name}`} className="projects-listed-head">
                      {group.name}
                    </div>
                  ),
                  ...group.roots.map((root) => {
                  const on = inUse.projects.includes(root)
                  return (
                    <button
                      key={root}
                      type="button"
                      role="switch"
                      aria-checked={on}
                      aria-label={projectLabel(root)}
                      className={`project-listed${on ? '' : ' off'}`}
                      onClick={() =>
                        edit({ ...inUse, projects: on ? inUse.projects.filter((one) => one !== root) : [...inUse.projects, root] })
                      }
                    >
                      <span className="tick">{on ? <Icon name="check" size={13} /> : null}</span>
                      <span className="name">{projectName(root)}</span>
                      <span className="says">{homePath(root)}</span>
                    </button>
                  )
                  }),
                ])}
              </div>
            )}
            <span style={NOTE}>
              The board, the folder picker, New task, search and shortcuts show only these folders. Conversations in
              other folders keep running and still tell you when they need you.
            </span>
          </div>
          <div>
            <button
              type="button"
              className="quiet"
              onClick={() => change({ profiles: profiles.filter((one) => one.id !== inUse.id), profile: '' })}
            >
              Delete profile
            </button>
          </div>
        </>
      )}
    </>
  )
}

function Phrases({ settings, change }: Part): React.JSX.Element {
  const phrases = settings.phrases
  const [added, setAdded] = useState(false)
  const setPhrase = (at: number, text: string | undefined): void =>
    change({
      phrases: text === undefined ? phrases.filter((_one, index) => index !== at) : phrases.map((one, index) => (index === at ? text : one)),
    })

  return (
    <div className="field">
      <label>Phrases</label>
      {phrases.map((phrase, at) => (
        <div key={at} className="phrase-rule">
          <input
            type="text"
            value={phrase}
            placeholder="commit to main"
            aria-label="Phrase"
            autoFocus={added && at === phrases.length - 1}
            onChange={(event) => setPhrase(at, event.target.value)}
          />
          <button type="button" className="icon-button" aria-label="Remove" onClick={() => setPhrase(at, undefined)}>
            <Icon name="close" size={12} />
          </button>
        </div>
      ))}
      <div>
        <button
          type="button"
          className="quiet"
          onClick={() => {
            setAdded(true)
            change({ phrases: [...phrases, ''] })
          }}
        >
          Add a phrase
        </button>
      </div>
      <span style={NOTE}>
        Each phrase is a button over the message field, and a press adds it to the message. The + next to them saves what is typed as a new one.
      </span>
    </div>
  )
}

function Correct({ settings, change }: Part): React.JSX.Element {
  return (
    <>
      <p>Correct uses an assistant enabled in Settings through your own Claude Code or Codex command and subscription.</p>

      <div className="two">
        <div className="field">
          <label htmlFor="first">Your language</label>
          <Picker
            label={settings.nativeLanguage}
            choices={LANGUAGES.map((one) => ({ value: one, label: one }))}
            chosen={settings.nativeLanguage}
            onPick={(value) => change({ nativeLanguage: value })}
            className="select"
          />
        </div>
        <div className="field">
          <label htmlFor="second">Translate into</label>
          <Picker
            label={settings.secondLanguage}
            choices={LANGUAGES.map((one) => ({ value: one, label: one }))}
            chosen={settings.secondLanguage}
            onPick={(value) => change({ secondLanguage: value })}
            className="select"
          />
        </div>
      </div>
    </>
  )
}

/** Where the phone app is handed out before it is in the App Store. */
const TESTFLIGHT = 'https://testflight.apple.com/join/7B7vbk2e'

type DeviceView = NonNullable<PhoneView['devices']>[number]

/** A device as the computer knows it: the name it gave, whether it is here now or when it last was, and Remove in its menu after a question, as Secrets' rows, unless it is only listed. */
function DeviceRow({ device, listOnly }: { readonly device: DeviceView; readonly listOnly: boolean }): React.JSX.Element {
  const [asking, setAsking] = useState(false)
  const [more, setMore] = useState<DOMRect>()
  const phone = /phone/i.test(device.name)
  return (
    <li className={`browser-profile device-row${asking ? ' asking' : ''}`} onKeyDown={(event) => { if (event.key === 'Escape' && asking) { event.preventDefault(); event.stopPropagation(); setAsking(false) } }}>
      <div className="browser-profile-main">
        <span className="secret-row-icon" aria-hidden="true"><Icon name={phone ? 'phone' : 'display'} size={16} /></span>
        <div className="browser-profile-lines">
          <div className="browser-profile-title">
            <strong>{device.name}</strong>
            {device.person === undefined ? null : <span className="browser-profile-status" title={device.person.email}>{device.person.name}</span>}
            {device.live ? <span className="browser-profile-status on">Connected</span> : null}
          </div>
          <p className="secret-row-line faint">{[`ID ${deviceCode(device.id)}`, ...(device.address === undefined ? [] : [`IP ${device.address}`]), device.live || device.seen === undefined ? `Added ${dayOf(device.created)}` : `Last connected ${whenOf(device.seen)}`].join(' · ')}</p>
        </div>
        {asking || listOnly ? null : <div className="browser-profile-actions">
          <button type="button" className="icon-button" aria-label={`More for ${device.name}`} aria-haspopup="menu" aria-expanded={more !== undefined} onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setMore((was) => was === undefined ? box : undefined) }}><Icon name="more" size={16} /></button>
        </div>}
      </div>
      {asking ? (
        <div className="browser-profile-confirm">
          <p>Remove {device.name}? It loses access at once and needs a new code to connect again.</p>
          <div className="browser-profile-confirm-actions">
            <button type="button" className="quiet" autoFocus onClick={() => setAsking(false)}>Cancel</button>
            <button type="button" className="primary danger" onClick={() => window.geckit.phone.remove(device.id)}>Remove</button>
          </div>
        </div>
      ) : null}
      {more === undefined ? null : <Menu anchor={more} choices={[{ value: 'remove', label: 'Remove', icon: 'trash', danger: true }]} autoFocus onPick={() => { setMore(undefined); setAsking(true) }} onClose={() => setMore(undefined)} />}
    </li>
  )
}

const DAY_SAID = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const dayOf = (at: number): string => DAY_SAID.format(at)
export const PEOPLE_SAID = 'People you can assign tasks to: everyone signed in who has connected to this computer.'
export const PEOPLE_KEPT = 'Removing someone keeps the tasks they have and their access. To take away access, remove their device in Devices.'
export const whenOf = (at: number): string => {
  const minutes = Math.floor((Date.now() - at) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${String(minutes)} min ago`
  if (minutes < 24 * 60) return `${String(Math.floor(minutes / 60))} h ago`
  return dayOf(at)
}

/** Everyone a task can be assigned to, the latest to connect first, and taking out those who are not. */
function People({ people }: Pick<Settings, 'people'>): React.JSX.Element {
  return (
    <section className="secrets-section devices-section" aria-labelledby="people-title">
      <header className="browser-profiles-header">
        <div className="secrets-heading">
          <h4 id="people-title">People</h4>
          <p>{PEOPLE_SAID}</p>
        </div>
      </header>
      <div className="browser-profiles-group">
        {people.length === 0 ? <p className="secrets-empty">{NO_PEOPLE}</p> : <ul className="browser-profiles-list">{people.map((one) => (
          <li key={one.email} className="browser-profile">
            <div className="browser-profile-main">
              <PersonFace person={one} />
              <div className="browser-profile-lines">
                <div className="browser-profile-title"><strong>{one.name}</strong></div>
                <p className="secret-row-line faint">{one.email} · Last connected {whenOf(one.seen)}</p>
              </div>
              <div className="browser-profile-actions"><button type="button" className="quiet" aria-label={`Remove ${one.name}`} onClick={() => void window.geckit.chat.removePerson(one.id ?? one.email)}>Remove</button></div>
            </div>
          </li>
        ))}</ul>}
      </div>
      <p className="people-note">{PEOPLE_KEPT}</p>
    </section>
  )
}

export function PhoneAccess(): React.JSX.Element {
  const [view, setView] = useState<PhoneView>({ count: 0 })
  const [adding, setAdding] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let known: ReadonlySet<string> | undefined
    const show = (next: PhoneView): void => {
      // The device the code was for is in the list now, so the code goes.
      if (known !== undefined && next.devices?.some((one) => known?.has(one.id) === false) === true) setAdding(false)
      if (next.devices !== undefined) known = new Set([...(known ?? []), ...next.devices.map((one) => one.id)])
      // Why there is no code stays said until there is one, though the list is asked for again.
      setView((was) => adding && next.code === undefined && was.trouble !== undefined ? { trouble: was.trouble, ...next } : next)
    }
    const ask = (): void => { void window.geckit.phone.state().then(show) }
    ask()
    // A device connects without telling this window, so the list is asked for again while it is open, and often while one is expected.
    const again = window.setInterval(ask, adding ? 3000 : 30_000)
    const off = window.geckit.phone.onState(show)
    return () => {
      window.clearInterval(again)
      off()
    }
  }, [adding])

  useEffect(() => {
    if (!adding) return
    window.geckit.phone.newCode()
    // A code works once and for five minutes, so the one shown is replaced each minute.
    const renew = window.setInterval(() => window.geckit.phone.newCode(), 60_000)
    return () => {
      window.clearInterval(renew)
      window.geckit.phone.hideCode()
    }
  }, [adding])

  const copy = (code: string): void => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  const devices = view.devices === undefined ? undefined : [...view.devices].sort((a, b) => Number(b.live) - Number(a.live) || (b.seen ?? b.created) - (a.seen ?? a.created))
  return (
    <section className="secrets-section devices-section no-drag" aria-labelledby="devices-title">
      <header className="browser-profiles-header">
        <div className="secrets-heading">
          <h4 id="devices-title">Devices</h4>
          <p>Phones and computers that open your tasks and conversations from this computer.</p>
        </div>
        {adding ? null : <button type="button" className="quiet browser-profiles-new" onClick={() => setAdding(true)}><Icon name="plus" size={14} />Connect device</button>}
      </header>
      <div className="browser-profiles-group">
        {!adding ? null : (
          <div className="device-pair">
            <div className="phone-pair-body">
              {view.qr === undefined ? <span className="phone-pair-qr skeleton-line" aria-busy="true" /> : <img className="phone-pair-qr" src={view.qr} alt="Code to scan with the GeckIt app" width={148} height={148} />}
              <ol className="phone-pair-steps">
                <li>Install GeckIt on the device. On iPhone it is on <a href={TESTFLIGHT} onClick={(event) => { event.preventDefault(); window.geckit.chat.openLink(TESTFLIGHT) }}>TestFlight</a>.</li>
                <li>Open GeckIt and tap <b>Scan Code</b>.</li>
                <li>Point the camera at this code.</li>
              </ol>
            </div>
            <div className="phone-pair-foot">
              <span>Or copy the code and paste it in the app. It works once, for five minutes.</span>
              <button type="button" className="quiet" disabled={view.code === undefined} onClick={() => copy(view.code ?? '')}>{copied ? 'Copied' : 'Copy code'}</button>
              <button type="button" className="quiet" autoFocus onClick={() => setAdding(false)}>Cancel</button>
            </div>
          </div>
        )}
        {devices === undefined ? null : devices.length === 0 ? (adding ? null : <p className="secrets-empty">No devices yet. Connect your phone to follow conversations away from this computer.</p>)
          : <ul className="browser-profiles-list">{devices.map((one) => <DeviceRow key={one.id} device={one} listOnly={view.listOnly === true} />)}</ul>}
      </div>
      {view.trouble === undefined ? null : <p className="secret-error" role="alert">{view.trouble}</p>}
    </section>
  )
}
