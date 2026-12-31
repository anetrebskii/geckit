import { canStartChecklistGoal, shownChecklist, TaskChecklistEditor } from './TaskChecklist'
import { Servers } from '../remote/Servers'
import { readNames, readPhotos, useMe, useMover, usePeopleNames } from '../own-account'
import { hereIs } from '../here'
import { PersonFace } from '../ui/Account'
import { HereInTask } from '../ui/Here'
import { AssigneePicker } from './Assignee'
import { readSignIn } from '../../../shared/live-view'
import type { SignInLink } from '../../../shared/live-view'
import { checklistStopped } from '../../../shared/checklists'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { DEFAULT_SETTINGS, homeOf, inProgress, providerOf, SESSION_STATUSES, shownProjects } from '../../../shared/api'
import { sessionDraft } from '../../../shared/prompt-kinds'
import type { ChatSession, CutOff, QueuedMessage, SessionImage, SessionProvider, SessionStatus, ShortcutDraft } from '../../../shared/api'
import { linksIn } from '../../../shared/links'
import { llmProviderInfo, registerProviderInfo } from '../../../shared/providers'
import { Icon } from '../ui/Icon'
import { Menu, Picker } from '../ui/Menu'
import { SettingsDialog } from '../ui/SettingsDialog'
import type { Section } from '../ui/SettingsDialog'
import { FOLDER_FILTER_KEY, MOD, ShortcutsDialog, TASK_SEARCH_KEY } from '../ui/Shortcuts'
import { Board, keptTask, NewTask, TopBar } from './Board'
import { movedOrder, ordered } from '../../../shared/order'
import { CutOffDialog } from './CutOff'
import { GoalSafeguard } from './GoalSafeguard'
import { CloseSubtasks } from './CloseSubtasks'
import { DeleteChats } from './DeleteChats'
import { AppNav, PlacePage, useWidth } from './PlacePages'
import { NAMES_FOLD, keptPlace, namesShown, placeName, togglesNames } from './places'
import type { Place } from './places'
import { MANAGER_CHAT_EVENT } from './manager-chat-open'
import { PhoneHome } from './PhoneHome'
import { EdgeBack } from './PhoneKit'
import { EdgeInfo, PhoneNav } from './PhoneNav'
import { Screen } from './Screen'
import { FileView } from './FileView'
import { Composer } from './Composer'
import { ChatComments } from './ChatComments'
import { authorOf } from './comments'
import type { ChatComment } from './comments'
import { SelectionBar } from './SelectionBar'
import { NameField } from './NameField'
import { projectColor } from '../../../shared/project-color'
import { hostOf, isRemote } from '../../../shared/hosts'
import { HostChip, HostPromptCard, HostTroubleCard } from './HostParts'
import { PhoneHostSheet } from './PhoneHostSheet'
import { managerTrace, RequestChat } from './Request'
import { computerName, needsComputer } from './PhoneHosts'
import { homePath, projectLabel, projectName, tint } from './project'
import { Sidebar, Tags } from './Sidebar'
import { TagChips } from './Tags'
import { HeaderTags, TaskTags } from './TaskTags'
import { ConversationLinks, TaskLinks, TaskNumber } from './TaskRefs'
import { Status, TalkStatus } from './Status'
import { Notices } from './Notices'
import { Recent } from './Recent'
import { ShortcutList } from './ShortcutList'
import { Switcher } from './Switcher'
import type { Seek } from './Switcher'
import { Files } from './Prose'
import type { FileHow } from './Prose'
import { Transcript } from './Transcript'
import { Welcome } from './Welcome'
import { SignInSheet } from './SignInSheet'
import { ON_PHONE } from '../on-phone'
import { PairAgain } from './PairAgain'
import { Consent } from '../ui/Consent'
import { EmployeeAssignment, TEAM_EVENT } from '../employees/Employees'
import { Team } from '../employees/Team'
import { useChat } from './useChat'
import { SOLO, popsOut } from './solo'

interface Recently {
  readonly list: readonly ChatSession[]
  readonly at: number
}

/** A sidebar as wide as the pointer says, leaving the conversation room to be read. */
const sidebarAt = (x: number): number => Math.round(Math.min(Math.max(x, 220), window.innerWidth - 420))
const PANEL_WIDTH = 380
/** The checklist panel's width for a pointer at x: at least 280, and the conversation keeps at least 360. */
const panelAt = (grip: HTMLElement, x: number): number => {
  const area = grip.parentElement?.getBoundingClientRect()
  if (area === undefined) return PANEL_WIDTH
  return Math.round(Math.max(280, Math.min(area.right - x, area.width - 360)))
}

/** The bar across the top of the window, which the strip of board below a conversation starts under: `--bar` in the stylesheet. */
const TOP_BAR = 45

/** A strip of board as tall as the pointer says: never less than a card, and leaving the conversation its half of the window. */
const boardAt = (y: number): number => Math.round(Math.min(Math.max(y - TOP_BAR, 96), Math.max(96, window.innerHeight / 2)))

/**
 * Claude Code, in a window.
 *
 * The projects and their conversations on the left, one conversation on the
 * right. Everything it runs is the person's own `claude`, on their own plan,
 * in the folder they chose.
 */
export function Chat(): React.JSX.Element {
  const [servers, setServers] = useState<string>()
  const [remote, setRemote] = useState(false)
  const [signIn, setSignIn] = useState<SignInLink>()
  const [signingIn, setSigningIn] = useState<SessionProvider>()
  useEffect(() => window.geckit.signIn?.onOpen((url) => { const link = readSignIn(url); if (link !== undefined) { setSignIn(link); setServers(link.computer) } }), [])
  const chat = useChat()
  const peopleKey = chat.settings.people.map((one) => `${one.email} ${String(one.seen)}`).join()
  useEffect(() => { readPhotos(); readNames() }, [peopleKey])
  const mover = useMover(chat.session ?? {})
  // This computer's conversation windows close while Chat shows another computer, and come back with it.
  const away = servers !== undefined && remote
  // Optional: a window drawn against an older preload has no such call.
  useEffect(() => { if (popsOut()) window.geckit.chat.away?.(away) }, [away])
  // A conversation's own window opens on it, and closes once it is deleted or its folder leaves GeckIt.
  const { goTo } = chat
  useEffect(() => { if (SOLO !== undefined) goTo(SOLO) }, [goTo])
  const soloListed = useRef(false)
  const soloHere = SOLO !== undefined && (chat.everyone.some((one) => one.id === SOLO) || chat.questions.some((one) => one.id === SOLO))
  useEffect(() => {
    if (SOLO === undefined) return
    if (soloHere) soloListed.current = true
    else if (soloListed.current) window.close()
  }, [soloHere])
  useEffect(() => { if (SOLO !== undefined && chat.session !== undefined) document.title = chat.session.title }, [chat.session])
  registerProviderInfo(chat.settings.providerPlugins)
  const providerInfo = llmProviderInfo(chat.provider, chat.transport)
  const assistant = providerInfo.name
  const [over, setOver] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [setting, setSetting] = useState<Section>()
  const [keys, setKeys] = useState(false)
  // The shortcuts dialog and what it opened on; `at` makes a second ask from the tray open it afresh.
  const [managing, setManaging] = useState<{ readonly edit: string | ShortcutDraft; readonly at: number; readonly only?: true } | undefined>()
  const [team, setTeam] = useState<{ readonly first?: string } | undefined>()
  // The place the window shows, kept in the settings so the window opens on it again; the phone has its own menu.
  const width = useWidth()
  const place: Place = ON_PHONE ? 'tasks' : keptPlace(chat.settings.chatPlace)
  const [navOver, setNavOver] = useState(false)
  // A conversation opened from a page other than Tasks, as a question from Questions, stands over that page rather than taking the window to Tasks.
  const [raisedOn, setRaisedOn] = useState<Place>()
  const raised = !ON_PHONE && place !== 'tasks' && raisedOn === place && chat.shown.kind === 'session'
  const visibleSession = !away && (SOLO !== undefined || place === 'tasks' || raised) && chat.shown.kind === 'session' ? chat.shown.id : undefined
  useEffect(() => { window.geckit.time?.watch(visibleSession) }, [visibleSession])
  useEffect(() => () => window.geckit.time?.watch(undefined), [])
  // Where the person is, for the others: a quick chat or the Manager's conversation is said as its page, never which one.
  const seenSession = visibleSession === undefined ? undefined : chat.session
  const hereOver = seenSession?.question === true ? 'questions' : seenSession?.manager === true ? 'manager' : undefined
  const seenTask = hereOver === undefined ? seenSession?.id : undefined
  useEffect(() => hereIs({ task: seenTask, over: hereOver, covered: away, ...(ON_PHONE ? {} : { page: place }) }), [seenTask, hereOver, away, place])
  const [teamFirst, setTeamFirst] = useState<string | undefined>()
  const { change, open } = chat
  const go = useCallback((next: Place) => {
    setNavOver(false)
    if (raised) open({ kind: 'new' })
    setRaisedOn(undefined)
    change({ chatPlace: next })
  }, [change, open, raised])
  const rail = !namesShown(width, chat.settings.navNames)
  const navNames = chat.settings.navNames
  const toggleNames = useCallback((): void => {
    if (width < NAMES_FOLD) setNavOver((shown) => !shown)
    else change({ navNames: !navNames })
  }, [width, change, navNames])
  // Cmd+K from another place searches the board once it is no longer covered.
  const searchAfter = useRef(false)
  useEffect(() => {
    const parts = frame.current?.querySelectorAll<HTMLElement>(':scope > .board-head, :scope > .board, :scope > .sidebar, :scope > .talk') ?? []
    for (const part of parts) part.inert = place !== 'tasks' && !(raised && part.classList.contains('talk'))
    if (place === 'tasks' && searchAfter.current) {
      searchAfter.current = false
      document.querySelector<HTMLInputElement>('.board-search-field')?.focus()
    }
  }, [place, raised])
  const openTeam = useCallback((first?: string) => {
    setSetting(undefined)
    if (ON_PHONE) {
      setTeam({ ...(first === undefined ? {} : { first }) })
      return
    }
    setTeamFirst(first)
    go('team')
  }, [go])
  useEffect(() => {
    if (ON_PHONE) return
    const open = (): void => go('manager')
    window.addEventListener(MANAGER_CHAT_EVENT, open)
    return () => window.removeEventListener(MANAGER_CHAT_EVENT, open)
  }, [go])
  const openShortcuts = useCallback((edit: string | ShortcutDraft) => {
    if (!ON_PHONE && edit === 'list') go('shortcuts')
    else setManaging({ edit, at: Date.now() })
  }, [go])
  const openSettings = useCallback((section: Section) => {
    if (ON_PHONE) setSetting(section)
    else go(section === 'checklists' ? 'checklists' : section === 'secrets' ? 'secrets' : section === 'integrations' ? 'browsers' : 'settings')
  }, [go])
  useEffect(() => {
    const open = (event: Event): void => openTeam((event as CustomEvent<string | undefined>).detail)
    window.addEventListener(TEAM_EVENT, open)
    return () => window.removeEventListener(TEAM_EVENT, open)
  }, [openTeam])
  // Held alone for a moment, the command key shows which number opens which conversation.
  const [holding, setHolding] = useState(false)
  // The conversations in the order the sidebar draws them, which is what Cmd+1 and Ctrl+Tab go by.
  const order = useRef<readonly ChatSession[]>([])
  const [seek, setSeek] = useState<Seek | undefined>()
  // Finding in the conversation shown, asked for at a moment; another conversation opened puts the field away.
  const [finding, setFinding] = useState<{ readonly id: string; readonly at: number } | undefined>()
  const closeFind = useCallback(() => setFinding(undefined), [])
  const find = (): void => {
    if (chat.shown.kind === 'session') setFinding({ id: chat.shown.id, at: Date.now() })
  }
  // Ctrl+Tab while Ctrl is held: the conversations opened last, and the one it is on.
  const [recent, setRecent] = useState<Recently | undefined>()
  // Read on the key going up, which can come before the list is drawn when Ctrl+Tab is tapped quickly.
  const recentRef = useRef<Recently | undefined>(undefined)
  // The sidebar's width while its edge is dragged, and how far from the edge it was taken.
  const [sizing, setSizing] = useState<number | undefined>()
  // The window's own element: the strip of board above a conversation is sized on it while its edge is dragged, so that no keystroke's worth of window is drawn again per pointer move.
  const frame = useRef<HTMLDivElement>(null)
  // The conversation whose name is being typed over in the header.
  const [naming, setNaming] = useState<string | undefined>()
  // Asking whether to leave this conversation for a new one about something else.
  const [clearing, setClearing] = useState(false)
  // The chat a New task form follows up, and the queued message it was opened from.
  // Text selected in the chat, quoted under the cursor in New task.
  const [quote, setQuote] = useState<string>()
  // The comment being written, in the conversation it belongs to.
  const [commenting, setCommenting] = useState<{ readonly session: ChatSession['id']; readonly comment: ChatComment }>()
  const commentOn = chat.session?.id
  const author = authorOf(useMe(), usePeopleNames())
  const editComment = useCallback((comment: ChatComment | undefined) => {
    setCommenting(comment === undefined || commentOn === undefined ? undefined : { session: commentOn, comment })
  }, [commentOn])
  const [follow, setFollow] = useState<{ readonly session: ChatSession; readonly queued?: QueuedMessage; readonly quoted?: true }>()
  // The conversation whose terminal command was just copied, for the check that says so.
  const [copied, setCopied] = useState<string | undefined>()
  const [more, setMore] = useState<DOMRect | undefined>()
  const [deleting, setDeleting] = useState<ChatSession | undefined>()
  // The board's New task form is open.
  // Which form is open, New task or Ask a question; never both.
  const [form, setForm] = useState<'task' | 'question' | undefined>(() => (SOLO !== undefined ? undefined : keptTask(false) !== undefined ? 'task' : keptTask(true) !== undefined ? 'question' : undefined))
  const making = form === 'task'
  const asking = form === 'question'
  const [infoing, setInfoing] = useState(false)
  const [pulled, setPulled] = useState<number>()
  // On the phone, New task opened to be filled from a recording.
  const [recordFirst, setRecordFirst] = useState(false)
  // The project of a conversation just cleared, which the form for the next one opens in.
  const [clearedIn, setClearedIn] = useState<string | undefined>()
  const [formStarting, setFormStarting] = useState(false)
  // The pictures a form opens with: the screenshot that opened it, or what the other form held.
  const [seed, setSeed] = useState<readonly SessionImage[]>([])
  // The paths of other files dropped on the gecko, for the words of the form it opened.
  const [seedPaths, setSeedPaths] = useState<readonly string[]>([])
  // What was said to the gecko for a voice task, for the words of the form it opened.
  const [seedText, setSeedText] = useState('')
  const closeForm = (): void => {
    setForm(undefined)
    setFormStarting(false)
    setSeed([])
    setSeedPaths([])
    setSeedText('')
    setClearedIn(undefined)
    setFollow(undefined)
    setQuote(undefined)
  }
  // A follow-up opens New task with the draft, or a queued message, and their pictures, in the chat's folder.
  // Text selected in the transcript comes as a quote, with no pictures, and leaves the draft alone.
  const followUp = (queued?: QueuedMessage, quote?: string): void => {
    const session = chat.session
    if (session === undefined) return
    // Width past any screen: the picture as it was queued, not scaled for a thumbnail.
    const pictures = quote !== undefined ? Promise.resolve([]) : queued === undefined ? Promise.resolve(chat.pictures) : Promise.all(Array.from({ length: queued.images }, (_none, index) => window.geckit.chat.queuedPicture(session.id, queued.id, index, 8192))).then((all) => all.filter((one): one is SessionImage => one !== undefined))
    void pictures.then((seeded) => {
      setSeed(seeded)
      setSeedText(quote !== undefined ? '' : queued?.text ?? chat.draft)
      setQuote(quote)
      setFollow({ session, ...(queued === undefined ? {} : { queued }), ...(quote === undefined ? {} : { quoted: true as const }) })
      setForm('task')
    })
  }
  const [cut, setCut] = useState<readonly CutOff[] | undefined>()
  useEffect(() => {
    if (ON_PHONE) return
    void window.geckit.chat.cutOff().then((list) => {
      if (list.length > 0) setCut(list)
    })
  }, [])
  // The Mac's own screen, shown on the phone.
  const [screening, setScreening] = useState(false)
  const grab = useRef(0)
  const grabY = useRef(0)
  const { addFiles, send, root } = chat
  // The host the open conversation, or the one about to start, runs on.
  const host = root === undefined ? undefined : chat.hosts.find((one) => one.id === hostOf(root))

  // The transcript is drawn again whenever one of these is, so they are made
  // once rather than on every keystroke in the field below it.
  const again = useCallback((id: string) => send(id), [send])
  const proceed = useCallback(() => send(undefined, 'continue'), [send])
  // The dialog listens for Escape with this, so it is made once.
  const closeSettings = useCallback(() => {
    setSetting(undefined)
  }, [])
  const closeKeys = useCallback(() => setKeys(false), [])
  const closeShortcuts = useCallback(() => setManaging(undefined), [])
  const shortcutFrom = useCallback(
    (session: ChatSession) => {
      const said = (prompt: string): void => setManaging({ edit: sessionDraft(session, prompt, providerOf(session.id)), at: Date.now() })
      void window.geckit.chat.firstAsked(session.id).then(said)
    },
    [],
  )
  const openKeys = useCallback(() => {
    setSetting(undefined)
    setKeys(true)
  }, [])
  // A file pressed on the phone, shown here since the phone has nothing to open it in.
  const [viewing, setViewing] = useState<{ readonly root: string; readonly path: string } | undefined>()
  // Open or shut, the checklist panel stays as it was left in this window.
  const [checklistShown, setChecklistShown] = useState(() => { try { return localStorage.getItem('checklistPanel') === 'open' } catch { return false } })
  const [panelWidth, setPanelWidth] = useState(() => { try { return Number(localStorage.getItem('checklistPanelWidth')) || PANEL_WIDTH } catch { return PANEL_WIDTH } })
  const [panelSizing, setPanelSizing] = useState<number | undefined>()
  const keepPanelWidth = (width: number): void => {
    setPanelWidth(width)
    try { localStorage.setItem('checklistPanelWidth', String(width)) } catch { /* a window without storage just forgets */ }
  }
  const showChecklist = (open: boolean): void => {
    setChecklistShown(open)
    try { localStorage.setItem('checklistPanel', open ? 'open' : 'shut') } catch { /* a window without storage just forgets */ }
  }
  const file = useCallback(
    (path: string, how: FileHow) => {
      if (root === undefined) return
      // A file on a host is not on this computer to open in an application, so it is shown here.
      if (ON_PHONE || isRemote(root)) setViewing({ root, path })
      else if (how === 'reveal') window.geckit.chat.reveal(root, path)
      else if (how === 'menu') window.geckit.chat.fileMenu(root, path)
      else window.geckit.chat.openFile(root, path)
    },
    [root],
  )
  // What `#123` in an answer means, where the project pushes to GitHub. Kept with the project it was read for, so another project's is not used for it.
  const [repo, setRepo] = useState<{ readonly root: string; readonly name?: string } | undefined>()
  useEffect(() => {
    if (root === undefined) return
    let here = true
    // Asked through a promise, so a window drawn against an older main process is left without a repository rather than broken.
    void Promise.resolve()
      .then(() => window.geckit.chat.repo(root))
      .then((found) => {
        if (here) setRepo({ root, ...(found === undefined ? {} : { name: found }) })
      })
      .catch(() => undefined)
    return () => {
      here = false
    }
  }, [root])
  const named = repo !== undefined && repo.root === root ? repo.name : undefined
  // Read through a ref, so the list changing does not draw every answer again.
  const tasksRef = useRef(chat.everyone)
  useEffect(() => {
    tasksRef.current = chat.everyone
  }, [chat.everyone])
  const openTask = chat.goTo
  const files = useMemo(
    () => (root === undefined ? undefined : { root, onFile: file, ...(named === undefined ? {} : { repo: named }), task: (number: number) => tasksRef.current.find((one) => one.number === number), onTask: openTask }),
    [root, file, named, openTask],
  )
  const links = useMemo(() => linksIn(chat.items), [chat.items])


  useEffect(() => {
    const modifier = MOD === 'Cmd' ? 'Meta' : 'Control'
    let timer: number | undefined
    const letGo = (): void => {
      window.clearTimeout(timer)
      setHolding(false)
    }
    const down = (event: KeyboardEvent): void => {
      if (event.key !== modifier) letGo()
      else if (!event.repeat) timer = window.setTimeout(() => setHolding(true), 400)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', letGo)
    window.addEventListener('blur', letGo)
    return () => {
      letGo()
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', letGo)
      window.removeEventListener('blur', letGo)
    }
  }, [])

  useEffect(() => window.geckit.chat.onSpotlight((again) => setSwitching((up) => !(again && up))), [])
  // A screenshot with no form open opens New task with it; an open form takes it itself.
  useEffect(
    () =>
      window.geckit.chat.onScreenshot((image) => {
        if (making || asking) return
        setSeed([image])
        setForm('task')
      }),
    [making, asking],
  )
  // New task chosen at the gecko opens the form with what was dropped on it or said to it; an open form takes it itself.
  useEffect(
    () =>
      window.geckit.chat.onTask((handed) => {
        if (making || asking) return
        setSeed(handed.images)
        setSeedPaths(handed.paths)
        setSeedText(handed.text ?? '')
        setForm('task')
      }),
    [making, asking],
  )
  useEffect(() => window.geckit.shortcuts.onManage(openShortcuts), [openShortcuts])
  // After every listener here and in useChat, which effects are set up in the order they are written.
  useEffect(() => window.geckit.chat.listening(), [])

  useEffect(() => {
    // The next conversation in the list, wrapping round, so holding the keys walks it.
    const step = (by: number): void => {
      const list = order.current
      if (list.length === 0) return
      const shown = chat.shown
      const now = shown.kind === 'session' ? list.findIndex((one) => one.id === shown.id) : -1
      const next = list[now < 0 ? (by > 0 ? 0 : list.length - 1) : (now + by + list.length) % list.length]
      if (next !== undefined) chat.show(next)
    }

    // This one first, then the rest by when each was last open here.
    const opened = (): ChatSession[] => {
      const shown = chat.shown.kind === 'session' ? chat.shown.id : undefined
      const rank = (one: ChatSession): number => (one.id === shown ? Infinity : (one.seen ?? 0))
      return chat.everyone
        .filter((one) => one.seen !== undefined || one.id === shown)
        .sort((one, other) => rank(other) - rank(one))
        .slice(0, 12)
    }

    const toRecent = (next: Recently | undefined): void => {
      recentRef.current = next
      setRecent(next)
    }

    const key = (event: KeyboardEvent): void => {
      if (servers) return
      if (setting) return
      if (clearing || deleting !== undefined || chat.compacting !== undefined || chat.closing !== undefined) {
        if (event.key === 'Escape') {
          event.preventDefault()
          setClearing(false)
          setDeleting(undefined)
          chat.setCompacting(undefined)
          chat.setClosing(undefined)
        }
        return
      }
      if (making || asking) {
        if (event.key === 'Escape') {
          event.preventDefault()
          if (!formStarting) closeForm()
        }
        return
      }
      if (switching || keys || managing !== undefined || cut !== undefined || team !== undefined) return
      const now = recentRef.current
      if (now !== undefined && event.key === 'Escape') {
        event.preventDefault()
        toRecent(undefined)
        return
      }
      if (SOLO !== undefined) {
        const meta = event.metaKey || event.ctrlKey
        if (meta && !event.shiftKey && event.key === 'f' && chat.shown.kind === 'session') {
          event.preventDefault()
          setFinding({ id: chat.shown.id, at: Date.now() })
        } else if (event.key === 'F2' && chat.session !== undefined) {
          event.preventDefault()
          setNaming(chat.session.id)
        } else if (meta && event.key === 'r') {
          event.preventDefault()
          chat.refresh()
        } else if (((meta && event.key === '.') || event.key === 'Escape') && chat.working) {
          event.preventDefault()
          chat.stop()
        }
        return
      }
      if (event.ctrlKey && event.key === 'Tab') {
        event.preventDefault()
        const by = event.shiftKey ? -1 : 1
        if (now !== undefined) {
          toRecent({ ...now, at: (now.at + by + now.list.length) % now.list.length })
          return
        }
        const list = opened()
        const from = chat.shown.kind === 'session' && list[0]?.id === chat.shown.id ? 1 : 0
        if (list.length > from) toRecent({ list, at: by > 0 ? from : list.length - 1 })
        return
      }
      // As in a terminal: the command Claude is waiting on goes on in the background, and the turn goes on without it.
      if (event.ctrlKey && !event.metaKey && event.key === 'b') {
        const lasting = chat.items.findLast((one) => one.kind === 'did' && one.live === true && one.lasting === true)
        if (lasting !== undefined) {
          event.preventDefault()
          chat.toBackground(lasting.id)
          return
        }
      }
      if (!ON_PHONE && togglesNames(event, window.geckit.platform === 'darwin')) {
        event.preventDefault()
        toggleNames()
        return
      }
      const meta = event.metaKey || event.ctrlKey
      if (meta && event.key === ',') {
        event.preventDefault()
        openSettings('general')
        return
      }
      if (meta && event.key === '/') {
        event.preventDefault()
        setKeys(true)
        return
      }
      if (meta && !event.shiftKey && event.key === 'f' && chat.shown.kind === 'session') {
        event.preventDefault()
        setFinding({ id: chat.shown.id, at: Date.now() })
        return
      }
      if (meta && event.key === 'j') {
        event.preventDefault()
        openShortcuts('list')
        return
      }
      if (meta && event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault()
        step(event.key === 'ArrowDown' ? 1 : -1)
        return
      }
      if (meta && !event.altKey && /^[1-9]$/.test(event.key)) {
        event.preventDefault()
        const wanted = order.current[Number(event.key) - 1]
        if (wanted !== undefined) chat.show(wanted)
        return
      }
      if (meta && !event.altKey && !event.shiftKey && event.key.toUpperCase() === TASK_SEARCH_KEY) {
        event.preventDefault()
        // The board has the search as a field of its own; the key goes to it rather than opening a second one over it.
        const inBoard = document.querySelector<HTMLInputElement>('.board-search-field')
        if (inBoard === null) setSwitching(true)
        else if (place === 'tasks') inBoard.focus()
        else {
          searchAfter.current = true
          go('tasks')
        }
        return
      }
      if (meta && event.shiftKey && event.key.toLowerCase() === 'n') {
        event.preventDefault()
        if (!ON_PHONE) go('questions')
        setForm('question')
        return
      }
      if (meta && event.key === 'n') {
        event.preventDefault()
        if (place !== 'tasks') go('tasks')
        setForm('task')
      }
      if (meta && !event.altKey && !event.shiftKey && event.key.toUpperCase() === FOLDER_FILTER_KEY) {
        event.preventDefault()
        if (place !== 'tasks') go('tasks')
        // The button is the control; pressing it is what opens the menu in its place.
        const folder = document.querySelector<HTMLButtonElement>('.project')
        if (folder === null) window.dispatchEvent(new Event('geckit:folders'))
        else folder.click()
        return
      }
      if (event.key === 'F2' && chat.session !== undefined) {
        event.preventDefault()
        setNaming(chat.session.id)
      }
      if (meta && event.key === 'r') {
        event.preventDefault()
        chat.refresh()
      }
      if (meta && event.key === '.' && chat.working) {
        event.preventDefault()
        chat.stop()
        return
      }
      // Over the board the conversation is a popup: Escape puts it away rather than stopping what it is doing.
      if (event.key === 'Escape' && (chat.settings.chatView === 'board' || ON_PHONE || raised) && chat.shown.kind === 'session') {
        event.preventDefault()
        chat.open({ kind: 'new' })
        return
      }
      if (event.key === 'Escape' && chat.working) {
        event.preventDefault()
        chat.stop()
      }
    }
    // Letting go of Ctrl is what opens it, as in VS Code.
    const up = (event: KeyboardEvent): void => {
      if (servers) return
      const now = recentRef.current
      if (now === undefined || event.key !== 'Control') return
      toRecent(undefined)
      const chosen = now.list[now.at]
      if (chosen !== undefined) chat.goTo(chosen.id)
    }
    const away = (): void => toRecent(undefined)

    window.addEventListener('keydown', key)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', away)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', away)
    }
  }, [chat, servers, switching, setting, keys, managing, clearing, deleting, making, asking, formStarting, cut, team, place, raised, go, toggleNames, openSettings, openShortcuts])

  const title = chat.session?.title ?? 'New conversation'

  // The board stands where the list does, and a conversation opened from it
  // comes up over it rather than beside it.
  // The phone has no list, whichever view the Mac is on.
  const board = SOLO === undefined && (chat.settings.chatView === 'board' || ON_PHONE)
  const overBoard = board && chat.shown.kind === 'session'
  // Below the board rather than over it: the board stays as a strip across the top, and the conversation takes the rest. The phone has no room for both.
  const below = board && !ON_PHONE && chat.settings.conversationPlace === 'below'
  const docked = overBoard && below

  // The open card goes to the top or the bottom of In progress; the button for where it already stands is off.
  const openId = overBoard ? chat.session?.id : undefined
  const [topOrder, bottomOrder] = useMemo(() => {
    if (openId === undefined) return [undefined, undefined]
    const all = ordered(
      chat.sessions.filter((one) => inProgress(one.status)),
      chat.settings.progressOrder,
    ).map((one) => one.id)
    if (!all.includes(openId)) return [undefined, undefined]
    return [
      all[0] === openId ? undefined : movedOrder(chat.settings.progressOrder, [openId], 'top'),
      all.at(-1) === openId ? undefined : movedOrder(chat.settings.progressOrder, [openId], 'bottom'),
    ]
  }, [openId, chat.sessions, chat.settings.progressOrder])

  const remoteView = servers === undefined ? null : <Servers key={signIn?.token ?? servers} initialServer={servers} {...(signIn === undefined ? {} : { signIn })} onWorkspace={setRemote} onClose={() => { setServers(undefined); setSignIn(undefined); setRemote(false) }} />

  const content = (
    <>
    {servers !== undefined && remote ? null : (
    <div
      ref={frame}
      className={`chat${board ? ' boarded' : ''}${docked ? ' docked' : ''}${ON_PHONE || SOLO !== undefined ? '' : ' topped'}${SOLO === undefined ? '' : ' solo'}${over && !making && !asking ? ' dropping' : ''}${holding ? ' holding' : ''}${sizing === undefined ? '' : ' sizing'}`}
      style={{ '--side': `${String(sizing ?? chat.settings.sidebarWidth)}px`, '--dock': `${String(chat.settings.boardHeight)}px` } as React.CSSProperties}
      // The whole window takes a drop. Anywhere else on the page, a dropped
      // file is a page the window would go to instead.
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setOver(!making && !asking && (place !== 'manager' || raised))
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        setOver(false)
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setOver(false)
        if (making || asking || (place === 'manager' && !raised)) return
        addFiles([...event.dataTransfer.files])
      }}
    >
      {ON_PHONE || SOLO !== undefined ? null : (
        <TopBar
          chat={chat}
          onNew={() => setForm('task')}
          onSeek={setSeek}
          onPlace={go}
        />
      )}
      {board && ON_PHONE ? (
        <PhoneHome
          chat={chat}
          onNew={(how) => {
            setRecordFirst(how === 'record')
            setForm('task')
          }}
          onAsk={() => setForm('question')}
          onScreen={() => setScreening(true)}
          onSeek={setSeek}
        />
      ) : board ? (
        <Board chat={chat} onShortcutFrom={shortcutFrom} />
      ) : SOLO !== undefined ? null : (
        <Sidebar
          chat={chat}
          orderRef={order}
          onShortcutFrom={shortcutFrom}
        />
      )}
      {raised && place !== 'questions' && !making && !asking ? <div className="talk-scrim raised" onMouseDown={() => chat.open({ kind: 'new' })} /> : null}
      {overBoard && !below && !making && !asking && !raised ? <div className="talk-scrim" onMouseDown={() => chat.open({ kind: 'new' })} /> : null}
      {making ? (
        <>
          <div className="talk-scrim form-scrim" onMouseDown={formStarting ? undefined : closeForm} />
          <NewTask onEmployees={() => openTeam()} onChecklists={() => openSettings('checklists')} chat={chat} record={recordFirst} seed={seed} seedPaths={seedPaths} seedText={seedText} quote={quote} given={follow?.session.root ?? clearedIn} onClose={closeForm} onStarting={setFormStarting} follows={follow?.session} onStarted={() => {
            if (follow === undefined || follow.quoted === true) return
            if (follow.queued === undefined) chat.clearDraft(follow.session.id)
            else void window.geckit.chat.unqueue(follow.session.id, follow.queued.id)
          }} />
        </>
      ) : null}
      {team === undefined || ON_PHONE ? null : <Team chat={chat} first={team.first} onClose={() => setTeam(undefined)} onOpen={(id) => { setTeam(undefined); chat.open({ kind: 'session', id }) }} onShortcut={(edit) => setManaging({ edit, at: Date.now(), only: true })} />}
      {cut === undefined ? null : <CutOffDialog list={cut} onClose={() => setCut(undefined)} />}
      {asking ? (
        <>
          <div className="talk-scrim form-scrim" onMouseDown={formStarting ? undefined : closeForm} />
          <NewTask question chat={chat} seed={seed} seedPaths={seedPaths} onClose={closeForm} onStarting={setFormStarting} />
        </>
      ) : null}
      {/* There is no sidebar to make wider on the board. */}
      <div
        className="side-grip"
        hidden={board || SOLO !== undefined}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          const edge = event.currentTarget.getBoundingClientRect()
          // Measured from the chat's own left, which starts past the navigation rail.
          grab.current = event.clientX - Math.round(edge.left + edge.width / 2 - (frame.current?.getBoundingClientRect().left ?? 0))
          setSizing(sidebarAt(event.clientX - grab.current))
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) setSizing(sidebarAt(event.clientX - grab.current))
        }}
        onPointerUp={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
          chat.change({ sidebarWidth: sidebarAt(event.clientX - grab.current) })
          setSizing(undefined)
        }}
        onLostPointerCapture={() => setSizing(undefined)}
        onDoubleClick={() => chat.change({ sidebarWidth: DEFAULT_SETTINGS.sidebarWidth })}
      />
      {/* The lower edge of the strip of board above a conversation, dragged to give the board or the conversation more of the window. Unlike the sidebar's edge it is dragged with the whole board and a conversation drawn, so the height goes onto the element and only the end of the drag is kept. */}
      <div
        className="dock-grip"
        hidden={!docked}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          const edge = event.currentTarget.getBoundingClientRect()
          grabY.current = event.clientY - Math.round(edge.top + edge.height / 2)
          frame.current?.classList.add('docking')
          frame.current?.style.setProperty('--dock', `${String(boardAt(event.clientY - grabY.current))}px`)
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) frame.current?.style.setProperty('--dock', `${String(boardAt(event.clientY - grabY.current))}px`)
        }}
        onPointerUp={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
          chat.change({ boardHeight: boardAt(event.clientY - grabY.current) })
        }}
        onLostPointerCapture={() => {
          frame.current?.classList.remove('docking')
          frame.current?.style.setProperty('--dock', `${String(chat.settings.boardHeight)}px`)
        }}
        onDoubleClick={() => chat.change({ boardHeight: DEFAULT_SETTINGS.boardHeight })}
      />

      <div className={`talk${(board && !below) || raised ? ' over' : ''}${raised ? ' raised' : ''}${chat.session?.state === 'asks' ? ' asks' : ''}${checklistShown && !ON_PHONE && chat.session !== undefined && chat.root !== undefined ? ' inspecting' : ''}`} hidden={!raised && board && !overBoard} style={{ '--talk-panel': `${String(panelWidth)}px` } as React.CSSProperties}>
        {ON_PHONE && overBoard ? <EdgeBack onBack={() => chat.open({ kind: 'new' })} /> : null}
        {ON_PHONE && overBoard && chat.session !== undefined ? <EdgeInfo onPull={setPulled} onOpen={() => setInfoing(true)} /> : null}
        {ON_PHONE && overBoard && host?.state === 'lost' ? (
          <div className="phone-offline phone-host-away" role="status">
            <span className="phone-spin" />
            Reconnecting to {host.name}
          </div>
        ) : null}
        {ON_PHONE ? (
          <PhoneNav
            chat={chat}
            links={links}
            onScreen={() => setScreening(true)}
            info={infoing}
            pulled={pulled}
            onInfo={setInfoing}
            onFind={find}
            onFollowUp={() => followUp()}
            onClear={() => {
              const home = chat.session === undefined ? undefined : homeOf(chat.session)
              if (home !== undefined) chat.setRoot(home)
              chat.startNew()
              setClearedIn(home)
              setForm('task')
            }}
          />
        ) : (
          <div className="talk-head drag">
            {chat.session === undefined ? null : (
              <span className="head-crumb">
                <span className="tinted" style={tint(projectColor(homeOf(chat.session), chat.settings))}>{projectName(homeOf(chat.session))}</span>
                <Icon name="right" size={11} />
              </span>
            )}
            {chat.session === undefined || naming === chat.session.id ? null : <TaskNumber number={chat.session.number} className="no-drag" />}
            {chat.session === undefined ? (
              <span className="title">{title}</span>
            ) : naming === chat.session.id ? (
              <NameField
                key={chat.session.id}
                name={chat.session.title}
                className="title-field no-drag"
                onDone={(name) => {
                  if (name !== undefined && chat.session !== undefined) chat.rename(chat.session.id, name)
                  setNaming(undefined)
                }}
              />
            ) : (
              <button
                type="button"
                className="title no-drag"
                title="Rename (F2)"
                onClick={() => setNaming(chat.session?.id)}
              >
                {title}
              </button>
            )}
            {chat.session !== undefined ? (
              <>
                <HereInTask task={chat.session.id} />
                {host === undefined ? null : <HostChip host={host} onTerminal={() => window.geckit.hosts.terminal(host.id)} />}
                <Tags session={chat.session} marked={false} />
                {chat.session.manager === true ? null : <HeaderTags session={chat.session} tags={chat.tagsOf(chat.session)} catalog={chat.settings.taskTags} everyone={chat.everyone} chips={<TagChips tags={chat.tagsOf(chat.session)} />} />}
              </>
            ) : chat.root === undefined ? null : (
              <Picker
                label={`in ${projectLabel(chat.root)}`}
                choices={shownProjects(chat.settings).map((one) => ({ value: one, label: projectLabel(one), says: homePath(one) }))}
                chosen={chat.root}
                title="Start it in"
                tip={homePath(chat.root)}
                className="picker head-project no-drag"
                onPick={chat.setRoot}
              />
            )}
            <div className="spacer" />
            {chat.session === undefined ? null : (
              <>
                {popsOut() ? (
                  <button
                    type="button"
                    className="icon-button no-drag head-pop-out"
                    title="Open in new window"
                    aria-label="Open in new window"
                    onClick={() => {
                      if (chat.session === undefined) return
                      window.geckit.chat.popOut(chat.session.id)
                      chat.open({ kind: 'new' })
                    }}
                  >
                    <Icon name="external" />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="icon-button no-drag"
                  title={`Find in this conversation (${MOD}+F)`}
                  aria-label="Find in this conversation"
                  onClick={find}
                >
                  <Icon name="search" />
                </button>
                <button
                  type="button"
                  className="icon-button no-drag"
                  title={copied === chat.session.id ? 'Copied' : 'More'}
                  aria-label="More"
                  aria-haspopup="menu"
                  aria-expanded={more !== undefined}
                  onClick={(event) => {
                    const anchor = event.currentTarget.getBoundingClientRect()
                    setMore((was) => (was === undefined ? anchor : undefined))
                  }}
                >
                  <Icon name={copied === chat.session.id ? 'check' : 'more'} />
                </button>
                {more === undefined ? null : (
                  <Menu
                    anchor={more}
                    autoFocus
                    choices={[
                      { value: 'terminal', label: 'Copy terminal command', icon: 'terminal' },
                      { value: 'export', label: 'Export Markdown', icon: 'copy' },
                      { value: 'refresh', label: `Refresh (${MOD}+R)`, icon: 'refresh' },
                      ...(overBoard && inProgress(chat.session.status)
                        ? [
                            { value: 'top', label: 'Move to top of In progress', icon: 'ahead', disabled: topOrder === undefined },
                            { value: 'bottom', label: 'Move to bottom of In progress', icon: 'behind', disabled: bottomOrder === undefined },
                          ]
                        : []),
                      ...(overBoard ? [{ value: 'place', label: below ? 'Open conversations over the board' : 'Open conversations below the board', icon: below ? 'over' : 'below' }] : []),
                      ...(popsOut() ? [{ value: 'window', label: 'Open in new window', icon: 'external' }] : []),
                      { value: 'delete', label: 'Delete', danger: true, divided: true, icon: 'trash' },
                    ]}
                    onPick={(value) => {
                      setMore(undefined)
                      const id = chat.session?.id
                      if (id === undefined) return
                      if (value === 'terminal') {
                        void chat.copyTerminal(id).then((done) => {
                          if (!done) return
                          setCopied(id)
                          setTimeout(() => setCopied((now) => (now === id ? undefined : now)), 1500)
                        })
                      } else if (value === 'export') void window.geckit.chat.exportConversation(id).then((saved) => window.geckit.chat.openFile('', saved.path))
                      else if (value === 'refresh') chat.refresh()
                      else if (value === 'top' && topOrder !== undefined) chat.change({ progressOrder: topOrder })
                      else if (value === 'bottom' && bottomOrder !== undefined) chat.change({ progressOrder: bottomOrder })
                      else if (value === 'place') chat.change({ conversationPlace: below ? 'over' : 'below' })
                      else if (value === 'window') {
                        window.geckit.chat.popOut(id)
                        chat.open({ kind: 'new' })
                      } else if (value === 'delete') setDeleting(chat.session)
                    }}
                    onClose={() => setMore(undefined)}
                  />
                )}
                {chat.root === undefined ? null : (
                  <button
                    type="button"
                    className={`icon-button no-drag inspector-toggle${checklistShown ? ' on' : ''}`}
                    title={checklistShown ? 'Hide details' : 'Show details'}
                    aria-label="Details"
                    aria-pressed={checklistShown}
                    onClick={() => showChecklist(!checklistShown)}
                  >
                    <Icon name="sidebar" />
                  </button>
                )}
              </>
            )}
            {overBoard ? (
              <button
                type="button"
                className="icon-button no-drag"
                title={raised ? `Back to ${placeName(place)} (Esc)` : 'Back to the board (Esc)'}
                aria-label={raised ? `Back to ${placeName(place)}` : 'Back to the board'}
                onClick={() => chat.open({ kind: 'new' })}
              >
                <Icon name="close" />
              </button>
            ) : null}
          </div>
        )}

        <div className={`talk-main${panelSizing === undefined ? '' : ' sizing'}`} style={{ '--panel': `${String(panelSizing ?? panelWidth)}px` } as React.CSSProperties}>
          <div className="talk-column">
          {chat.loadingTranscript ? (
            <div className="history-loading" role="status">Loading messages…</div>
          ) : null}
          {chat.shown.kind === 'new' && chat.items.length === 0 ? (
            <div className="transcript">
              <div className="turn" role={chat.checkingIp ? 'status' : undefined} style={{ paddingTop: 40, color: 'var(--text-dim)' }}>
                {chat.checkingIp ? 'Checking public IP...' : chat.root === undefined
                  ? 'Choose a folder on the left. Everything asked here runs in that folder.'
                  : host !== undefined
                    ? host.state === 'lost'
                      ? `Reconnecting to ${host.name}`
                      : host.state === 'connecting'
                        ? `Connecting to ${host.name}`
                        : host.state === 'needs' || host.state === 'missing' || host.state === 'signin'
                          ? ON_PHONE
                            ? needsComputer(host, chat.prompts)
                              ? `${host.name} needs you on ${computerName()}${host.problem === undefined ? '.' : `: ${host.problem}`}`
                              : `${host.name} needs you`
                            : `${host.name} needs you, above`
                          : `Ask anything about ${projectLabel(chat.root)}. What it may do without asking is under the field.`
                    : chat.account === undefined
                      ? `Looking for ${assistant}...`
                      : chat.account.here !== true
                      ? `${assistant} is not on this computer. Install it, then reopen this window.`
                      : chat.account.signedIn === false
                      ? <>Nobody is signed in to {assistant}. <button type="button" className="primary" onClick={() => setSigningIn(chat.provider)}>Sign in</button></>
                        : chat.account.key === true && providerInfo.planName !== ''
                          ? `${assistant} is signed in with an API key. Sign in with your ${providerInfo.planName} plan.`
                          : `Ask anything about ${projectLabel(chat.root)}. What it may do without asking is under the field.`}
              </div>
            </div>
          ) : (
            <Files value={files}>
              <RequestChat value={chat}>
              <Transcript
                at={chat.itemsFor}
                items={chat.items}
                working={chat.working}
                onAnswer={chat.answer}
                onAgain={again}
                onFile={file}
                onStopShell={chat.stopShell}
                onTypeShell={chat.typeShell}
                onBackground={chat.toBackground}
                onContinue={chat.session?.goalPause === undefined ? proceed : undefined}
                onRetry={chat.session?.goalPause === undefined ? chat.retry : undefined}
                vpnStartAll={chat.session?.vpnHeld === true && chat.vpnHeld > 1 ? { count: chat.vpnHeld, go: chat.startVpnHeld } : undefined}
                checkingIp={chat.checkingIp}
                retrying={chat.retrying}
                queued={chat.session?.queued}
                heldSend={chat.session?.heldSend === true}
                tasks={chat.session?.tasks}
                skills={chat.session?.skills}
                onTasks={chat.showTasks}
                seek={seek}
                earlier={chat.earlier}
                onEarlier={chat.showEarlier}
                onSteps={chat.loadSteps}
                find={finding?.id === chat.itemsFor ? finding.at : undefined}
                onFindClose={closeFind}
              />
              </RequestChat>
            </Files>
          )}
          {ON_PHONE || chat.session === undefined || making ? null : (
            <SelectionBar
              name={chat.session.title}
              onTask={(quote) => followUp(undefined, quote)}
              onComment={(quote, place) => editComment({ id: crypto.randomUUID(), quote, text: '', by: author, ...(place === undefined ? {} : { place }) })}
            />
          )}
          {ON_PHONE || commentOn === undefined || making ? null : (
            <ChatComments
              key={commentOn}
              comments={chat.comments}
              editing={commenting?.session === commentOn ? commenting.comment : undefined}
              loaded={chat.itemsFor}
              onEdit={editComment}
              onKeep={(comment) => chat.keepComment(commentOn, comment)}
              onDrop={(id) => chat.dropComment(commentOn, id)}
            />
          )}
          {chat.session === undefined || making ? null : <GoalSafeguard key={`${chat.session.id}:${String(chat.session.goalSignInUntil ?? '')}`} task={chat.session} />}
          <Composer chat={chat} visibleSession={making || asking ? undefined : visibleSession} onContinue={followUp} onComment={ON_PHONE ? undefined : editComment} onChecklist={ON_PHONE ? undefined : () => showChecklist(!checklistShown)} checklistShown={checklistShown} />
          {ON_PHONE ? null : <TalkStatus chat={chat} {...(SOLO === undefined ? { onClear: () => setClearing(true) } : {})} />}
          </div>
          {checklistShown && !ON_PHONE && chat.session !== undefined && chat.root !== undefined ? (
            <div
              className={`panel-grip${panelSizing === undefined ? '' : ' on'}`}
              title="Drag to resize, double-click for the usual width"
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId)
                setPanelSizing(panelAt(event.currentTarget, event.clientX))
              }}
              onPointerMove={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) setPanelSizing(panelAt(event.currentTarget, event.clientX))
              }}
              onPointerUp={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
                keepPanelWidth(panelAt(event.currentTarget, event.clientX))
                setPanelSizing(undefined)
              }}
              onLostPointerCapture={() => setPanelSizing(undefined)}
              onDoubleClick={() => keepPanelWidth(PANEL_WIDTH)}
            />
          ) : null}
          {checklistShown && !ON_PHONE && chat.session !== undefined && chat.root !== undefined ? (
            <TaskChecklistEditor
              key={chat.session.id}
              panel
              canStart={canStartChecklistGoal(chat.session)}
              stopped={checklistStopped(chat.session.status)}
              checklist={shownChecklist(chat.session.checklist, chat.session.goal?.condition, chat.session.goalMet)}
              goal={chat.session.goal?.state === undefined ? chat.session.goal?.condition : undefined}
              personItem={chat.session.personItem}
              saveAs={{ settings: chat.settings, change: chat.change, title: chat.session.title, root: chat.session.root }}
              onSave={(next, edit) => { if (chat.session !== undefined) chat.setChecklist(chat.session.id, next, edit) }}
              onClear={() => { if (chat.session === undefined) return; chat.setChecklist(chat.session.id, { items: [] }); if (chat.session.goal !== undefined) chat.say('/goal clear') }}
              onClose={() => showChecklist(false)}
              below={<ConversationLinks links={links} />}
              above={<>
                <section className="task-tags task-props" aria-label="Properties">
                  <h3>Properties</h3>
                  <Picker
                    label={<><Icon name={chat.session.status ?? 'progress'} size={14} /><span>{SESSION_STATUSES.find((one) => one.status === chat.session?.status)?.label ?? 'In progress'}</span></>}
                    choices={[{ status: 'todo', label: 'To do' }, { status: '', label: 'In progress' }, ...SESSION_STATUSES.filter((one) => one.status !== 'todo')].map((one) => ({
                      value: one.status,
                      label: <span className={`status-choice ${one.status === '' ? 'progress' : one.status}`}><Icon name={one.status === '' ? 'progress' : one.status} size={14} /><span>{one.label}</span>{one.status === (chat.session?.status ?? '') ? <Icon name="check" size={13} /> : null}</span>,
                    }))}
                    title="Status"
                    note="A new message moves it back to In progress."
                    tip="Mark it in review, blocked or done"
                    className={`picker no-drag task-prop marked ${chat.session.status ?? 'progress'}`}
                    onPick={(value) => {
                      if (chat.session !== undefined) chat.mark(chat.session.id, value === '' ? undefined : (value as SessionStatus))
                    }}
                  />
                  {chat.session.manager === true || chat.session.question === true ? null : <AssigneePicker key={`for:${chat.session.id}`} session={chat.session} people={chat.settings.people} className="picker no-drag task-prop" />}
                  <EmployeeAssignment key={chat.session.id} chat={chat} onManage={openTeam} />
                  {chat.session.by === undefined ? null : <div className="task-prop" title={chat.session.by.email}><PersonFace person={chat.session.by} /><span>Created by {chat.session.by.name}</span></div>}
                  {mover === undefined ? null : <div className="task-prop" title={mover.email}><PersonFace person={mover} /><span>Last moved by {mover.name}</span></div>}
                  {chat.session.managerThread === undefined ? null : <div className="task-prop" title={managerTrace(chat.session).join('\n')}><Icon name="manager" size={14} /><span>Reports to {chat.session.managerThread.said === 'GeckIt' ? 'Manager' : chat.session.managerThread.said}</span></div>}
                </section>
                {chat.session.manager === true ? null : <><TaskTags session={chat.session} tags={chat.tagsOf(chat.session)} catalog={chat.settings.taskTags} everyone={chat.everyone} />{chat.session.number === undefined || chat.session.question === true ? null : <TaskLinks session={chat.session} sessions={chat.everyone} colors={chat.settings.projectColors} onGo={chat.goTo} />}</>}
              </>}
            />
          ) : null}
        </div>

      </div>

      <Status chat={chat} />

      {ON_PHONE ? <PairAgain /> : null}
      <Notices chat={chat} />
      {/* On the phone a host's question is a sheet over whatever is open, one at a time, the oldest first; what stands in the way of a host is on its page in Settings, since only the computer can fix it. */}
      {ON_PHONE ? (
        chat.prompts[0] === undefined ? null : (
          <PhoneHostSheet key={chat.prompts[0].id} prompt={chat.prompts[0]} host={chat.hosts.find((one) => one.id === chat.prompts[0]?.host)} />
        )
      ) : chat.prompts.length === 0 && (host === undefined || !['missing', 'signin', 'needs'].includes(host.state)) ? null : (
        <div className="host-prompts">
          {chat.prompts.map((prompt) => (
            <HostPromptCard
              key={prompt.id}
              prompt={prompt}
              hostName={chat.hosts.find((one) => one.id === prompt.host)?.name ?? prompt.host}
              canRemember={chat.hosts.find((one) => one.id === prompt.host)?.canRemember ?? false}
            />
          ))}
          {host === undefined || chat.prompts.some((one) => one.host === host.id) ? null : <HostTroubleCard host={host} />}
        </div>
      )}
      {screening ? <Screen onClose={() => setScreening(false)} /> : null}
      {viewing === undefined ? null : <FileView root={viewing.root} path={viewing.path} onClose={() => setViewing(undefined)} />}
      <Consent settings={chat.settings} change={chat.change} />
      {recent === undefined ? null : (
        <Recent
          showProviders={chat.showProviders}
          list={recent.list}
          at={recent.at}
          colors={chat.settings}
          onAt={(index) => {
            const next = { list: recent.list, at: index }
            recentRef.current = next
            setRecent(next)
          }}
          onPick={(index) => {
            recentRef.current = undefined
            setRecent(undefined)
            const chosen = recent.list[index]
            if (chosen !== undefined) chat.goTo(chosen.id)
          }}
        />
      )}
      {switching ? <Switcher chat={chat} onClose={() => setSwitching(false)} onSeek={setSeek} /> : null}
      {setting ? (
        <SettingsDialog assistantChat={chat} first={setting} settings={chat.settings} change={chat.change} onClose={closeSettings} onShortcuts={openKeys} />
      ) : null}
      {keys ? <ShortcutsDialog onClose={closeKeys} /> : null}
      {signingIn === undefined ? null : <SignInSheet provider={signingIn} settings={chat.settings} phone={ON_PHONE} onClose={() => setSigningIn(undefined)} />}
      {chat.settings.welcomed || ON_PHONE ? null : <Welcome chat={chat} />}
      {managing === undefined ? null : (
        <ShortcutList key={managing.at} chat={chat} start={managing.edit} only={managing.only === true} onTeam={() => { setManaging(undefined); openTeam() }} onClose={closeShortcuts} />
      )}
      {chat.compacting !== undefined && chat.session !== undefined ? (
        <div className="dialog-scrim" onMouseDown={() => chat.setCompacting(undefined)}>
          <div className="dialog" onMouseDown={(event) => event.stopPropagation()}>
            <h2>Compact the conversation?</h2>
            <p>
              {assistant} writes a summary of it so far and goes on from the summary, to free up its context. Everything stays here to read, but what the summary leaves out {assistant} no longer has in mind.
            </p>
            <div className="dialog-actions">
              <button type="button" className="quiet" onClick={() => chat.setCompacting(undefined)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                autoFocus
                onClick={() => {
                  if (chat.compacting === 'typed') chat.send()
                  else chat.say('/compact')
                  chat.setCompacting(undefined)
                }}
              >
                Compact
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {chat.closing === undefined ? null : (
        <CloseSubtasks closing={chat.closing} chat={chat} onClose={() => chat.setClosing(undefined)} onConfirm={chat.closeWithSubtasks} />
      )}
      {deleting === undefined ? null : (
        <DeleteChats
          chats={[deleting]}
          onClose={() => setDeleting(undefined)}
          onDelete={() => {
            chat.remove([deleting.id])
            setDeleting(undefined)
          }}
        />
      )}
      {clearing && chat.session !== undefined ? (
        <div className="dialog-scrim" onMouseDown={() => setClearing(false)}>
          <div className="dialog" onMouseDown={(event) => event.stopPropagation()}>
            <h2>Clear the conversation?</h2>
            <p>
              The next message starts a new conversation in {projectLabel(homeOf(chat.session))}, with nothing of this one
              in mind. This one stays in the list.
            </p>
            <div className="dialog-actions">
              <button type="button" className="quiet" onClick={() => setClearing(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                autoFocus
                onClick={() => {
                  const home = chat.session === undefined ? undefined : homeOf(chat.session)
                  if (home !== undefined) chat.setRoot(home)
                  chat.startNew()
                  setClearing(false)
                  // On the board a new conversation is no conversation open at all, so the form for one comes up in its place, as on the phone.
                  if (board) {
                    setClearedIn(home)
                    setForm('task')
                  }
                }}
              >
                Clear
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
    )}
    {remoteView}
    </>
  )

  if (ON_PHONE || SOLO !== undefined) return content
  // A GeckIt computer's workspace is that computer's own Chat window in a frame, with its own sidebar; the tree keeps its shape so the connection is not remounted.

  return (
    <div
      className={away ? 'app-away' : `app${place === 'tasks' ? '' : ' placed'}${place === 'questions' ? ' on-questions' : ''}${asking ? ' asking' : ''}`}
      // The rail is outside the scrim, so a press on it puts away an open conversation the same way.
      onMouseDownCapture={(event) => {
        if (making || asking || !(event.target instanceof Element) || event.target.closest('.app-nav') === null) return
        if ((raised && place !== 'questions') || (overBoard && !below)) chat.open({ kind: 'new' })
      }}
    >
      {away ? null : <AppNav chat={chat} place={place} rail={rail} over={navOver} onPlace={go} onToggle={toggleNames} reading={servers ?? ''} onComputer={(id) => { go('tasks'); setServers(id ?? ':add') }} />}
      {!away && navOver ? <div className="nav-catch" onMouseDown={() => { setNavOver(false) }} /> : null}
      <div className="app-main">
        {content}
        {away || place === 'tasks' ? null : (
          <section className="place-page">
            <PlacePage chat={chat} place={place} teamFirst={teamFirst} onPlace={go} openId={raised && chat.shown.kind === 'session' ? chat.shown.id : undefined} onOpenHere={(id) => { setRaisedOn(place); chat.goTo(id) }} onAsk={() => { setForm('question') }} onKeys={() => { setKeys(true) }} onTeam={openTeam} onShortcut={(edit) => { setManaging({ edit, at: Date.now(), only: true }) }} />
          </section>
        )}
      </div>
      {away ? null : <div className="nav-toggle-hole no-drag" aria-hidden="true" />}
    </div>
  )
}
