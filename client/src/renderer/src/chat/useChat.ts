import { useProviderModels } from '../provider-models'
import { ON_PHONE } from '../on-phone'
import type { ChecklistEdit, TaskChecklist } from '../../../shared/checklists'
import { taskChecklist } from '../../../shared/checklists'
import { accountChanged, readAccount } from './accounts'
import { matchesEmployee } from '../employees/Employees'
import { useEmployees } from '../employees/useEmployees'
import type { Employee } from '../../../shared/employees'
import { useManager } from './useManager'
import { MANAGER_CHAT_GUIDANCE } from '../../../shared/manager'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type {
  CardAnswer,
  ChatSession,
  Lineup,
  ClaudeAccount,
  ClaudeTransport,
  ModelsSaid,
  PlaceUsage,
  PlanUsage,
  ReasoningEffort,
  SessionImage,
  SessionItem,
  SessionItems,
  SessionMessage,
  SessionMode,
  SessionProvider,
  SessionNotice,
  SessionStatus,
} from '../../../shared/api'
import { keptOrder } from '../../../shared/order'
import type { Closing } from './CloseSubtasks'
import { subtasksToClose } from './started'
import { DEFAULT_SETTINGS, assistantFor, assistantsIn, homeOf, providerOf, resumeCommand, shownProjects } from '../../../shared/api'
import { resolvedModel } from '../../../shared/model-details'
import { isCodexProvider, modelPreference, providerModel, providerReasoning, reasoningPreference } from '../../../shared/providers'
import { hostOf, isRemote } from '../../../shared/hosts'
import type { HostPrompt, HostView } from '../../../shared/hosts'
import { asImage, canShow } from '../pictures'
import { useMe, usePeopleNames } from '../own-account'
import { useSettings } from '../settings'
import type { Settings, TaskTag } from '../../../shared/api'
import { matchesTags, tagLookup } from '../../../shared/tags'
import { type ChatComment, withAuthorIds, withComments } from './comments'
import { readKept, useKeep } from './kept'
import { hostName } from './project'
import { withTables } from './paste'
import { useHosts } from './useHosts'
import { updatedItems } from '../../../shared/transcript-items'
import { isPending } from '../../../shared/steps'
import type { SessionListStatus } from '../../../shared/session-list'

/** What the window is showing: a conversation, or one that has not been sent yet. */

const hasItems = (checklist: TaskChecklist): boolean => checklist.items.some((one) => one.title.trim() !== '')

export type Shown = { readonly kind: 'new' } | { readonly kind: 'session'; readonly id: string }

/** Where a send goes and the choices it goes with, taken while the conversation is shown, to send there later. */
export interface SendFrom {
  readonly shown: Shown
  readonly root: string | undefined
  readonly held: { readonly mode: SessionMode; readonly model: string; readonly provider: SessionProvider; readonly reasoning: ReasoningEffort | '' | undefined; readonly prepared: boolean }
}

const NEW = 'new'

interface OpenTranscript {
  readonly id: string
  readonly items: readonly SessionItem[]
  readonly status: 'loading' | 'refreshing' | 'loaded' | 'failed'
}

const NO_ITEMS: readonly SessionItem[] = []
const NO_TRANSCRIPT: OpenTranscript = { id: NEW, items: NO_ITEMS, status: 'loading' }

/** Chosen where the list is every project's conversations at once. A root is a path, so nothing collides with this. */
export const ALL = 'all'

/** More than this in one message is a mistake rather than an intention. */
export const MOST_PICTURES = 8

/** How long a notice that asks for nothing stays up. */
const NOTICE_FOR = 8000

const NONE: readonly SessionImage[] = []

const NO_COMMENTS: readonly ChatComment[] = []

const blank = (text: string): boolean => text.trim() === ''
const without = (comments: readonly ChatComment[]): boolean => comments.length === 0

const keyOf = (shown: Shown): string => (shown.kind === 'new' ? NEW : shown.id)

/** What New task adds to a task beyond its words: the name it is given, and the chat it follows up. */
function preferredEffort(settings: Settings, provider: SessionProvider): Pick<SessionMessage, 'reasoning'> {
  const reasoning = providerReasoning(settings, provider)
  return reasoning === undefined ? {} : { reasoning }
}

export interface TaskMade {
  readonly name?: string
  readonly follows?: SessionMessage['follows']
  /** The tasks it starts after. */
  readonly after?: readonly ChatSession['id'][]
}

export interface Chat {
  readonly employees: readonly Employee[]
  readonly employeesById: ReadonlyMap<Employee['id'], Employee>
  /** A task's tags that still exist, in its own order: built once per change to the tags, not per card. */
  readonly tagsOf: (session: Pick<ChatSession, 'tags'>) => readonly TaskTag[]
  readonly settings: Settings
  /** Other computers conversations run on, and how each stands. */
  readonly hosts: readonly HostView[]
  /** What hosts are asking now. */
  readonly prompts: readonly HostPrompt[]
  /** The tasks waiting for fewer conversations to be working, top first. */
  readonly lineup: Lineup
  /** As many are working as the limit allows, so a new one would wait. */
  readonly full: boolean
  readonly change: (change: Partial<Settings>) => void
  readonly root: string | undefined
  /** Whose conversations are listed: one project's, or `ALL`. */
  readonly scope: string
  readonly sessions: readonly ChatSession[]
  /** The list has been read at least once, so an empty one means there is nothing. */
  readonly listed: boolean
  readonly listLoading: boolean
  readonly listProblem: string | undefined
  readonly listStatus: readonly SessionListStatus[]
  /** Every project's conversations, whichever is listed. */
  readonly everyone: readonly ChatSession[]
  /** General questions still open, newest first; each is gone a day after its last answer. */
  readonly questions: readonly ChatSession[]
  /** Every project's conversations that wait on the person: asking first, then answered and not yet read. */
  readonly waiting: readonly ChatSession[]
  /** Said in the window while it is in front, instead of a banner. One per conversation. */
  readonly notices: readonly SessionNotice[]
  readonly shown: Shown
  readonly session: ChatSession | undefined
  readonly items: readonly SessionItem[]
  /** The conversation the items are, which is the one shown once they have arrived. */
  readonly itemsFor: string
  readonly loadingTranscript: boolean
  /** How much of the conversation is before its items and still on the Mac: the phone is sent a conversation's end first. */
  readonly earlier: number
  readonly showEarlier: () => Promise<void>
  /** Puts the steps of a run the phone was sent as one line where the line is. */
  readonly loadSteps: (run: Extract<SessionItem, { kind: 'steps' }>) => void
  readonly draft: string
  /** On words in the open conversation, waiting to go with its next message. */
  readonly comments: readonly ChatComment[]
  /** Pictures pasted or dropped into the field, waiting to go with the message. */
  readonly pictures: readonly SessionImage[]
  readonly checkingIp: boolean
  readonly retrying: boolean
  readonly retry: () => void
  /** Conversations the VPN IP check paused, and Start all for them through the queue. */
  readonly vpnHeld: number
  readonly startVpnHeld: () => void
  /** Said when something was pasted that cannot be sent. */
  readonly trouble: string
  /** A file dropped on a conversation on a host is still being copied there: the message waits for its path. */
  readonly uploading: boolean
  readonly account: ClaudeAccount | undefined
  /** How much of the plan is spent, once a turn has said. */
  readonly plan: PlanUsage | undefined
  /** Every place's plan, by the account it runs on: this computer's and each host's with projects here. */
  readonly plans: readonly PlaceUsage[]
  /** When each place's usage was last measured, by the place: what a faint plan item's tooltip says it is as of. */
  readonly plansAt: Readonly<Record<string, number>>
  readonly models: ModelsSaid
  /** The mode and model the next message goes with, on a new session or an old one. */
  readonly mode: SessionMode
  readonly transport: ClaudeTransport
  readonly provider: SessionProvider
  readonly showProviders: boolean
  readonly reasoning: ReasoningEffort | ''
  setReasoning: (reasoning: ReasoningEffort | '') => void
  readonly model: string
  readonly working: boolean
  /** Bumped when the composer should take the caret. */
  readonly focusSeed: number
  /** Every project's conversations are listed while this is empty. */
  readonly chosen: readonly string[]
  setScope: (scope: string) => void
  /** That project in the list beside the others already there, or out of it. */
  alsoScope: (root: string) => void
  /** Exactly these projects in the list: every one of a host's, for All on it. */
  choose: (roots: readonly string[]) => void
  /** Where a new conversation starts: listing every project, only that changes; listing one, the list moves to it. */
  setRoot: (root: string) => void
  addProject: () => void
  forgetProject: (root: string) => void
  open: (shown: Shown) => void
  /** Open one that may belong to a project other than the one being listed. */
  show: (session: ChatSession) => void
  /** The same, by id. */
  goTo: (id: string) => void
  dismiss: (session: string) => void
  startNew: () => void
  setDraft: (text: string) => void
  /** Adds a comment to a conversation, or puts the changed one in its place. */
  keepComment: (session: string, comment: ChatComment) => void
  dropComment: (session: string, id: ChatComment['id']) => void
  /** Dropped or pasted: pictures are carried, anything else goes into the field as its path. */
  addFiles: (files: readonly File[]) => void
  /** Carries pictures with the message and gives their names, `[Image #n]`, for the words; those past the limit are left out. */
  addPictures: (images: readonly SessionImage[]) => string[]
  dropPicture: (at: number) => void
  setMode: (mode: SessionMode) => void
  setModel: (model: string) => void
  setProvider: (provider: SessionProvider) => void
  /** Asks which models the Claude Code that runs a project has for this chat. */
  askModels: () => void
  /** With from, it goes to the conversation captureSend named, with its choices then, whatever is shown now. */
  send: (again?: string, said?: string, from?: SendFrom) => void
  /** Where Send would go now and with what choices, to send there later even after the conversation is closed. */
  captureSend?: () => SendFrom
  /** A general question, in no project, which the board and the list never show. */
  ask: (text: string, images?: readonly SessionImage[]) => Promise<void>
  /** A new conversation from the board's form: the work goes first, then the goal. */
  startTask: (root: string, text: string, checklist: TaskChecklist, images?: readonly SessionImage[], employeeId?: Employee['id'], tags?: readonly string[], made?: TaskMade) => Promise<void>
  /** A new task put in To do, nothing sent: the words wait in its composer and the goal goes with its first message. */
  planTask: (root: string, text: string, checklist: TaskChecklist, employeeId?: Employee['id'], tags?: readonly string[], made?: TaskMade) => Promise<void>
  /** Empties a conversation's composer, words and pictures: what a follow-up task took from it. */
  clearDraft: (id: string) => void
  /** Words sent to the open conversation as they are, the field left alone: `/compact`, `/goal clear`. */
  say: (text: string) => void
  answer: (card: string, answer: CardAnswer | string) => void
  stop: () => void
  /** Cancels a message sent while Claude worked, before it goes. */
  unqueue: (queued: string) => void
  injectQueued: (queued: string) => Promise<void>
  /** A message waiting in the queue, said again in other words. */
  requeue: (queued: string, text: string) => void
  reorderQueued: (queued: string, target: string, after: boolean) => void
  /** Starts a message waiting in the queue as a new conversation of its own, empty or with this one's history as it was then, and opens it. */
  delegate: (queued: string, history: boolean) => void
  /** Stops a command typed after `!` that is still running. */
  stopShell: (item: string) => void
  /** Types a line to a command typed after `!` that is still running, as its keyboard. */
  typeShell: (item: string, text: string) => void
  /** Sends a command Claude is waiting on into the background, as Ctrl+B does in a terminal. */
  toBackground: (item: string) => void
  stopTask: (task: string) => void
  /** Takes a task that has ended off the list, as x does in the terminal's `/tasks`. */
  clearTask: (task: string) => void
  /** The dialog with what runs in the background is open. */
  readonly tasksShown: boolean
  showTasks: (open: boolean) => void
  /** A /compact waiting for a yes: typed in the field, or asked for with the button. */
  readonly compacting: 'typed' | 'clicked' | undefined
  setCompacting: (from: 'typed' | 'clicked' | undefined) => void
  rename: (id: string, title: string) => void
  /** The person's edit of a task's checklist. */
  setChecklist: (id: string, checklist: TaskChecklist, edit?: ChecklistEdit) => void
  /** To do, blocked or done; a message sent takes the mark off. */
  /** Marks one task or several; closing one with open subtasks asks first, through `closing`. */
  mark: (id: string | readonly string[], status: SessionStatus | undefined) => void
  /** Tasks waiting to be closed with their open subtasks, while the person is asked. */
  closing: Closing | undefined
  setClosing: (closing: Closing | undefined) => void
  closeWithSubtasks: () => void
  hide: (id: string) => void
  /** Lets go of the process holding a quiet conversation. The next message takes it up again from the tool's own file. */
  letGo: (id: string) => void
  /** Keeps a general question for good, or lets it go a day after its last answer again. */
  keep: (id: string, stays: boolean) => void
  /** Whether a child task's updates go to the conversation that started it. */
  followParent: (id: string, on: boolean) => void
  /** Throws the conversations away for good. The window asks before this is called. */
  remove: (ids: readonly string[]) => void
  terminal: (id: string) => void
  /** Puts the command that continues it in a terminal on the clipboard, and lets go of it here. */
  /** Copies the line that continues a conversation in a terminal, and lets go of it here; answers whether a line was copied. */
  copyTerminal: (id: string) => Promise<boolean>
  refresh: () => void
}

let before = new Map<string, { readonly said: string; readonly one: ChatSession }>()

/** The list as main sends it, each conversation that did not change kept as the object it was, so the cards drawing it are not drawn again. */
function sameAsBefore(all: readonly ChatSession[]): ChatSession[] {
  const now = new Map<string, { readonly said: string; readonly one: ChatSession }>()
  const kept = all.map((one) => {
    const said = JSON.stringify(one)
    const was = before.get(one.id)
    const same = was?.said === said ? was.one : one
    now.set(one.id, { said, one: same })
    return same
  })
  before = now
  return kept
}

function sameList(held: readonly ChatSession[], next: readonly ChatSession[]): readonly ChatSession[] {
  return held.length === next.length && held.every((one, index) => one === next[index]) ? held : next
}

export function useChat(): Chat {
  const [settings, change] = useSettings()
  const employees = useEmployees()
  const manager = useManager()
  const { hosts, prompts } = useHosts()
  const [lineup, setLineup] = useState<Lineup>({ working: 0, limit: 0 })
  useEffect(() => {
    let gone = false
    void window.geckit.lineup.state().then((now) => {
      if (!gone && now !== undefined) setLineup(now)
    })
    const off = window.geckit.lineup.onChanged(setLineup)
    return () => {
      gone = true
      off()
    }
  }, [])
  const [picked, setPicked] = useState<readonly string[] | undefined>()
  const [started, setStarted] = useState<string | undefined>()
  const [storedSessions, setSessions] = useState<readonly ChatSession[]>([])
  const [listed, setListed] = useState(false)
  const [listLoading, setListLoading] = useState(true)
  const [listProblem, setListProblem] = useState<string>()
  const [listStatus, setListStatus] = useState<readonly SessionListStatus[]>([])
  const listRequest = useRef(0)
  useEffect(() => {
    let changed = false
    const off = window.geckit.chat.onListStatus((status) => { changed = true; setListStatus(status) })
    void window.geckit.chat.listStatus().then((status) => { if (!changed) setListStatus(status) }, () => undefined)
    return () => { changed = true; off() }
  }, [])
  const [storedEveryone, setEveryone] = useState<readonly ChatSession[]>([])
  const [storedQuestions, setQuestions] = useState<readonly ChatSession[]>([])
  const [notices, setNotices] = useState<readonly SessionNotice[]>([])
  const restoring = useRef(document.documentElement.classList.contains('remote-workspace-page') ? sessionStorage.getItem('open-conversation') ?? undefined : undefined)
  const [shown, setShown] = useState<Shown>({ kind: 'new' })
  useEffect(() => {
    if (!document.documentElement.classList.contains('remote-workspace-page') || restoring.current !== undefined) return
    if (shown.kind === 'session') sessionStorage.setItem('open-conversation', shown.id)
    else sessionStorage.removeItem('open-conversation')
  }, [shown])
  const [nextChoices, setNextChoices] = useState<ReadonlyMap<string, Pick<SessionMessage, 'model' | 'reasoning'>>>(() => new Map())
  // Keep the last loaded transcript while its card is closed so it can reopen during the next read.
  const [transcript, setTranscript] = useState(NO_TRANSCRIPT)
  const showingTranscript = shown.kind === 'session' && transcript.id === shown.id
  const items = showingTranscript ? transcript.items : NO_ITEMS
  const itemsFor = showingTranscript && transcript.status !== 'loading' ? transcript.id : NEW
  const [earlier, setEarlier] = useState({ id: '', left: 0 })
  // What was typed and not sent, and the comments the next message carries.
  const [drafts, setDrafts] = useState(() => readKept<string>('drafts'))
  useKeep('drafts', drafts, blank)
  const [comments, setComments] = useState(() => readKept<readonly ChatComment[]>('comments'))
  useKeep('comments', comments, without)
  const names = usePeopleNames()
  const me = useMe()
  const byId = withAuthorIds(comments, names, me)
  if (byId !== comments) setComments(byId)
  const [pictures, setPictures] = useState<Record<string, readonly SessionImage[]>>({})
  const [trouble, setTrouble] = useState('')
  const [pendingSends, setPendingSends] = useState<ReadonlyMap<string, string>>(new Map())
  const pendingSendsRef = useRef(new Map<string, string>())
  // Files still being copied to a host, by the conversation they were dropped on.
  const [uploads, setUploads] = useState<Readonly<Record<string, number>>>({})
  const uploadsRef = useRef(uploads)
  useEffect(() => {
    uploadsRef.current = uploads
  }, [uploads])
  const [account, setAccount] = useState<ClaudeAccount | undefined>()
  const [plan, setPlan] = useState<PlanUsage | undefined>()
  const [plans, setPlansState] = useState<readonly PlaceUsage[]>([])
  // When a place's usage was last measured, so a faint plan item's tooltip can say as of when it was last asked. Every answer or tell counts, whether or not its numbers moved: it says when it was last known fresh, not when it last changed.
  const [plansAt, setPlansAt] = useState<Readonly<Record<string, number>>>({})
  const setPlans = useCallback((all: readonly PlaceUsage[]): void => {
    const at = Date.now()
    setPlansState(all)
    setPlansAt((held) => {
      const next = { ...held }
      for (const one of all) next[one.place] = at
      return next
    })
  }, [])
  const [focusSeed, setFocusSeed] = useState(0)
  // The projects the list shows, kept from last time. None of them is every one of the profile's.
  const chosen = useMemo<readonly string[]>(() => {
    const shown = shownProjects(settings)
    const kept = picked ?? settings.chatProjects ?? (settings.chatAll || shown[0] === undefined ? [] : [shown[0]])
    return kept.filter((one) => shown.includes(one))
  }, [picked, settings])
  // One project is a scope the rest of the window understands; several are every project, narrowed.
  const scope = chosen.length === 1 ? (chosen[0] ?? ALL) : ALL
  const enabled = useMemo(() => assistantsIn({ chatProviders: settings.chatProviders }), [settings.chatProviders])
  const visibleListStatus = useMemo(() => {
    const roots = chosen.length === 0 ? shownProjects(settings) : chosen
    return listStatus.filter((one) => enabled.includes(one.provider) && one.roots.some((root) => roots.includes(root)))
  }, [listStatus, chosen, settings, enabled])
  const sessions = useMemo(() => storedSessions.filter((one) => one.manager !== true && enabled.includes(providerOf(one.id))), [storedSessions, enabled])
  const visibleSessions = useMemo(() => sessions.filter((one) => matchesEmployee(one, settings.employeeFilter) && matchesTags(one, settings.tagFilter)), [sessions, settings.employeeFilter, settings.tagFilter])
  // Settings arrive whole on every write, so the catalog is compared by what it holds; otherwise every tagged card is drawn again.
  const tagsKey = JSON.stringify(settings.taskTags)
  const tagsOf = useMemo(() => tagLookup(JSON.parse(tagsKey) as TaskTag[]), [tagsKey])
  const everyone = useMemo(() => storedEveryone.filter((one) => one.manager !== true && enabled.includes(providerOf(one.id))), [storedEveryone, enabled])
  const questions = useMemo(() => storedQuestions.filter((one) => one.manager !== true && enabled.includes(providerOf(one.id))), [storedQuestions, enabled])
  const localOrder = settings === DEFAULT_SETTINGS ? undefined : settings.progressOrder
  useEffect(() => {
    if (localOrder === undefined || !(ON_PHONE || document.documentElement.classList.contains('remote-workspace-page'))) return
    const progressOrder = keptOrder(localOrder, storedEveryone)
    if (progressOrder !== undefined) change({ progressOrder })
  }, [localOrder, storedEveryone, change])
  const visibleNotices = useMemo(() => notices.filter((one) => one.session === '' || enabled.includes(providerOf(one.session))), [notices, enabled])
  const provider = shown.kind === 'session' ? providerOf(shown.id) : assistantFor(settings, scope === ALL ? started ?? shownProjects(settings)[0] ?? '' : scope)

  const shownRef = useRef(shown)
  const loadingItems = useRef<{ readonly shown: Shown; readonly updates: SessionItems[] } | undefined>(undefined)
  const itemsRef = useRef(items)
  useEffect(() => {
    itemsRef.current = items
  }, [items])
  const scopeRef = useRef(scope)
  const chosenRef = useRef(chosen)
  const sessionsRef = useRef(sessions)
  const everyoneRef = useRef(everyone)
  const questionsRef = useRef(questions)
  // The shown one is not kept here but where it is set: an effect of an earlier render can run after that and put it back.
  useEffect(() => {
    scopeRef.current = scope
    chosenRef.current = chosen
    sessionsRef.current = sessions
    everyoneRef.current = everyone
    questionsRef.current = questions
  }, [scope, chosen, sessions, everyone, questions])

  /** Listed: every project's, or only the chosen ones'. */
  const within = (one: ChatSession): boolean =>
    one.question !== true && (chosenRef.current.length === 0 || chosenRef.current.includes(homeOf(one)))

  const refreshList = useCallback(() => {
    const request = ++listRequest.current
    setListLoading(true)
    setListProblem(undefined)
    const one = chosenRef.current.length === 1 ? chosenRef.current[0] : undefined
    void window.geckit.chat.list(one).then((listed) => {
      if (request !== listRequest.current) return
      const all = sameAsBefore(listed)
      setSessions((held) => sameList(held, all.filter(within)))
      setListed(true)
      // Asked for every project, this is every project: the counts are made from the same answer.
      if (one === undefined) setEveryone((held) => sameList(held, all.filter((session) => session.question !== true)))
    }).catch((error: Error) => {
      if (request === listRequest.current) setListProblem(error.message)
    }).finally(() => {
      if (request === listRequest.current) setListLoading(false)
    })
  }, [])

  // Another profile changes what the list may hold, with the scope itself unmoved.
  const chosenList = chosen.join('\n')
  const projectList = shownProjects(settings).join('\n')
  useEffect(() => { void Promise.resolve().then(refreshList) }, [refreshList, scope, chosenList, projectList])

  // Asked until it is answered: a phone that opened while the host was starting, or while the link was down, would otherwise never know who is signed in.
  useEffect(() => {
    let gone = false
    let again: number | undefined
    const ask = (): void => {
      readAccount(provider).then(
        (said: ClaudeAccount | undefined) => {
          if (gone) return
          if (said === undefined) again = window.setTimeout(ask, 5_000)
          else setAccount(said)
        },
        () => {
          if (!gone) again = window.setTimeout(ask, 5_000)
        },
      )
    }
    ask()
    window.addEventListener('focus', ask)
    const off = window.geckit.chat.onAccount((said) => {
      accountChanged(said)
      if ((said.provider ?? 'claude') === provider) setAccount(said)
    })
    return () => {
      gone = true
      window.clearTimeout(again)
      off()
      window.removeEventListener('focus', ask)
    }
  }, [provider])

  // Asking has the plan measured again, so it is asked for only on opening and
  // on coming to the front, what a person does; main keeps each answer for a
  // while, and a turn brings fresh numbers by itself. No timer: a window left
  // open would otherwise start a `claude` on a beat all day.
  useEffect(() => {
    const ask = (): void => {
      if (document.visibilityState !== 'visible') return
      void window.geckit.chat.plan().then(setPlan)
      // A computer from before plans were measured per account says nothing here, and its one plan is still shown.
      void window.geckit.chat.plans().then(setPlans, () => undefined)
    }
    ask()
    window.addEventListener('focus', ask)
    const off = window.geckit.chat.onPlan(setPlan)
    const offPlans = window.geckit.chat.onPlans(setPlans)
    return () => {
      window.removeEventListener('focus', ask)
      off()
      offPlans()
    }
  }, [setPlans])

  useEffect(() => {
    void window.geckit.chat.list(undefined).then((all) => {
      const listed = sameAsBefore(all).filter((one) => one.question !== true)
      setEveryone((held) => sameList(held, listed))
    }, () => undefined)
    let asked = new Set<string>()
    return window.geckit.chat.onSessions((sent) => {
      const all = sameAsBefore(sent)
      setSessions((held) => sameList(held, all.filter(within)))
      setEveryone((held) => sameList(held, all.filter((one) => one.question !== true)))
      const now = all.filter((one) => one.question === true)
      setQuestions((held) => sameList(held, now))
      // A question deleted, by hand or a day after its last answer, is gone, and so is its view.
      const shownNow = shownRef.current
      if (shownNow.kind === 'session' && asked.has(shownNow.id) && !now.some((one) => one.id === shownNow.id)) {
        shownRef.current = { kind: 'new' }
        setShown({ kind: 'new' })
        setTranscript(NO_TRANSCRIPT)
        window.geckit.chat.watching(undefined)
      }
      asked = new Set(now.map((one) => one.id))
      // A question answered anywhere, here or in a terminal, has nothing left to say.
      setNotices((held) => {
        const kept = held.filter((notice) => !notice.asks || all.some((one) => one.id === notice.session && one.state === 'asks'))
        return kept.length === held.length ? held : kept
      })
    })
  }, [])

  useEffect(
    () =>
      window.geckit.chat.onNotice((notice) => {
        setNotices((held) => notice.title === '' ? held.filter((one) => one.session !== notice.session) : [...held.filter((one) => one.session !== notice.session), notice])
        if (notice.title !== '' && notice.session !== '' && !notice.asks) setTimeout(() => setNotices((held) => held.filter((one) => one !== notice)), NOTICE_FOR)
      }),
    [],
  )

  useEffect(
    () =>
      // A dev app started before this was added has a preload without it until it is started again.
      window.geckit.chat.onEarlier?.((said) => {
        if (shownRef.current.kind === 'session' && shownRef.current.id === said.id) setEarlier(said)
      }),
    [],
  )

  useEffect(
    () =>
      window.geckit.chat.onItems((arrived) => {
        if (shownRef.current.kind !== 'session' || shownRef.current.id !== arrived.id) return
        if (loadingItems.current?.shown === shownRef.current) loadingItems.current.updates.push(arrived)
        setTranscript((held) => held.id === arrived.id ? { ...held, items: updatedItems(held.items, [arrived]) } : held)
      }),
    [],
  )

  const managerIds = useRef(new Set<string>())
  // Conversations in windows of their own: opening one brings its window to the front instead.
  const ownWindows = useRef(new Set<string>())
  // Optional: a window drawn against an older preload, as the dev app after a hot reload, has no such call.
  useEffect(() => window.geckit.chat.onWindows?.((ids) => { ownWindows.current = new Set(ids) }), [])
  useEffect(() => { if (manager?.session !== undefined) managerIds.current.add(manager.session.id) }, [manager?.session])

  const draftEdits = useRef(new Map<string, number>())
  const persistedDrafts = useRef(new Map<string, string>())

  const open = useCallback((next: Shown): void => {
    restoring.current = undefined
    if (next.kind === 'session' && managerIds.current.has(next.id)) return
    if (next.kind === 'session' && ownWindows.current.has(next.id)) { window.geckit.chat.popOut(next.id); return }
    shownRef.current = next
    loadingItems.current = undefined
    setTrouble('')
    setShown(next)
    setFocusSeed((seed) => seed + 1)
    if (next.kind === 'new') {
      setTranscript((held) => {
        if (held.status === 'refreshing') return { ...held, status: 'loaded' }
        return held.status === 'loaded' ? held : NO_TRANSCRIPT
      })
      window.geckit.chat.watching(undefined)
      return
    }
    setNotices((held) => held.filter((one) => one.session !== next.id))
    setEarlier((held) => held.id === next.id ? held : { id: next.id, left: 0 })
    setTranscript((held) => {
      if (held.id !== next.id) return { id: next.id, items: NO_ITEMS, status: 'loading' }
      const status = held.status === 'loaded' || held.status === 'refreshing' ? 'refreshing' : 'loading'
      return held.status === status ? held : { ...held, status }
    })
    const updates: SessionItems[] = []
    const loading = { shown: next, updates }
    let recentShown = false
    loadingItems.current = loading
    window.geckit.chat.watching(next.id)
    void window.geckit.chat.cachedItems?.(next.id).then((cached) => {
      if (cached === undefined || shownRef.current !== next || loadingItems.current !== loading) return
      setTranscript((held) => recentShown ? held : { id: next.id, items: updatedItems(cached.items, updates), status: 'refreshing' })
      setEarlier({ id: next.id, left: cached.left })
    }).catch(() => undefined)
    void window.geckit.chat.recentItems?.(next.id).then((recent) => {
      if (recent === undefined || recent.length === 0 || shownRef.current !== next || loadingItems.current !== loading) return
      recentShown = true
      setTranscript((held) => {
        const pending = held.id === next.id ? held.items.filter(isPending) : []
        const items = updatedItems(recent, [{ id: next.id, items: pending }, ...updates])
        return { id: next.id, items, status: 'refreshing' }
      })
    }).catch(() => undefined)
    persistedDrafts.current.delete(next.id)
    const revision = draftEdits.current.get(next.id)
    void window.geckit.chat.preparedDraft(next.id).then((text) => {
      if (text === undefined || shownRef.current !== next) return
      persistedDrafts.current.set(next.id, text)
      setDrafts((all) => ({ ...all, [next.id]: draftEdits.current.get(next.id) === revision ? text : all[next.id] ?? '' }))
    }).catch((error: Error) => {
      if (shownRef.current === next) setTrouble(error.message)
    })
    void window.geckit.chat.items(next.id).then((read) => {
      if (shownRef.current !== next) return
      // Live changes received after this snapshot was requested take precedence.
      setTranscript((held) => ({
        id: next.id,
        items: read.length === 0 && recentShown ? held.items : updatedItems(read, updates),
        status: 'loaded',
      }))
      loadingItems.current = undefined
    }).catch((error: Error) => {
      if (!error.message.endsWith(MANAGER_CHAT_GUIDANCE)) {
        if (shownRef.current !== next) return
        loadingItems.current = undefined
        setTranscript((held) => ({ ...held, status: held.status === 'refreshing' ? 'loaded' : 'failed' }))
        setTrouble(error.message)
        return
      }
      managerIds.current.add(next.id)
      if (shownRef.current !== next) return
      shownRef.current = { kind: 'new' }
      loadingItems.current = undefined
      setShown({ kind: 'new' })
      setTranscript(NO_TRANSCRIPT)
      window.geckit.chat.watching(undefined)
    })
  }, [])

  useEffect(() => {
    const id = restoring.current
    if (id !== undefined && listed && enabled.includes(providerOf(id))) open({ kind: 'session', id })
  }, [enabled, listed, open])

  const refresh = useCallback(() => {
    refreshList()
    const current = shownRef.current
    if (current.kind === 'session') open({ ...current })
  }, [open, refreshList])

  const currentManager = manager?.session?.id
  const previousManager = useRef<string | undefined>(undefined)
  useEffect(() => {
    const previous = previousManager.current
    previousManager.current = currentManager
    const current = shownRef.current
    if (current.kind === 'session' && (current.id === currentManager || (previous !== undefined && currentManager === undefined && current.id === previous))) open({ kind: 'new' })
  }, [currentManager, open])

  if (shown.kind === 'session' && !enabled.includes(providerOf(shown.id))) {
    setShown({ kind: 'new' })
    setTranscript(NO_TRANSCRIPT)
  }
  useEffect(() => {
    const current = shownRef.current
    if (current.kind === 'session' && !enabled.includes(providerOf(current.id))) {
      shownRef.current = { kind: 'new' }
      window.geckit.chat.watching(undefined)
    }
  }, [enabled])

  // Nothing is watched while the window is behind something else.
  useEffect(() => {
    const said = (): void =>
      window.geckit.chat.watching(
        (ON_PHONE || document.hasFocus()) && shownRef.current.kind === 'session' ? shownRef.current.id : undefined,
      )
    window.addEventListener('focus', said)
    window.addEventListener('blur', said)
    return () => {
      window.removeEventListener('focus', said)
      window.removeEventListener('blur', said)
    }
  }, [])

  const session = useMemo(
    () =>
      shown.kind === 'new'
        ? undefined
        : (sessions.find((one) => one.id === shown.id) ?? questions.find((one) => one.id === shown.id)),
    [shown, sessions, questions],
  )

  // Where a message goes: the project listed, or the one the open conversation belongs to.
  const root =
    scope === ALL
      ? (session?.root ??
        (started !== undefined && shownProjects(settings).includes(started) ? started : shownProjects(settings)[0]))
      : scope
  const rootRef = useRef(root)
  useEffect(() => {
    rootRef.current = root
  }, [root])

  const mode = session?.mode ?? settings.chatMode
  const transport: ClaudeTransport = 'stream'
  const nextChoice = shown.kind === 'session' ? nextChoices.get(shown.id) : undefined
  const model = nextChoice?.model ?? session?.chosen ?? (provider === 'claude' ? undefined : session?.model) ?? providerModel(settings, provider)
  const wantedReasoning = nextChoice?.reasoning ?? session?.reasoning ?? (session === undefined || isCodexProvider(provider) ? providerReasoning(settings, provider) : undefined)
  // Which Claude Code the list is of, this computer's ('') or a host's by id: each has its own models, and a list is never shown for the other.
  const { said: models, catalog, ask: askProviderModels } = useProviderModels(provider, root, isCodexProvider(provider) && (root === undefined || !isRemote(root)))
  const reasoningModel = resolvedModel(catalog, model || session?.model)
  const pickedReasoning = wantedReasoning && reasoningModel !== undefined && reasoningModel.reasoning?.some((one) => one.value === wantedReasoning) !== true ? '' : wantedReasoning
  const working = session?.state === 'working' || session?.state === 'asks'

  const draft = drafts[keyOf(shown)] ?? ''

  // What Send needs, kept where a callback can read it without being made
  // again: a callback made again on every keystroke draws the whole
  // conversation again with it.
  const held = useRef({ me, names, drafts, comments, pictures, mode, model, provider, reasoning: pickedReasoning, settings, prepared: session?.prepared === true })
  useEffect(() => {
    held.current = { me, names, drafts, comments, pictures, mode, model, provider, reasoning: pickedReasoning, settings, prepared: session?.prepared === true }
  }, [me, names, drafts, comments, pictures, mode, model, provider, pickedReasoning, settings, session?.prepared])

  const setDraft = useCallback(
    (text: string) => {
      const shown = shownRef.current
      const id = keyOf(shown)
      draftEdits.current.set(id, (draftEdits.current.get(id) ?? 0) + 1)
      setDrafts((held) => ({ ...held, [id]: text }))
    },
    [],
  )

  const keepComment = useCallback((id: string, comment: ChatComment): void => {
    setComments((all) => {
      const now = all[id] ?? NO_COMMENTS
      return { ...all, [id]: now.some((one) => one.id === comment.id) ? now.map((one) => (one.id === comment.id ? comment : one)) : [...now, comment] }
    })
  }, [])
  const dropComment = useCallback((id: string, comment: ChatComment['id']): void => {
    setComments((all) => ({ ...all, [id]: (all[id] ?? NO_COMMENTS).filter((one) => one.id !== comment) }))
  }, [])

  useEffect(() => {
    const id = session?.prepared === true ? session.id : undefined
    const text = id === undefined ? undefined : drafts[id]
    if (id === undefined || text === undefined || !persistedDrafts.current.has(id) || persistedDrafts.current.get(id) === text || pendingSends.has(id)) return
    persistedDrafts.current.set(id, text)
    void window.geckit.chat.savePreparedDraft(id, { text }).catch((error: Error) => setTrouble(error.message))
  }, [drafts, session?.prepared, session?.id, pendingSends])

  // A turn that ended by itself, on an error or the plan's limit, is not one to send the next message into: it comes back to the field, ahead of what is typed there. The ones behind it keep their place in the queue, each its own message still. After Stop the queue carries on by itself, so nothing is taken out of it here.
  const taken = useRef(new Set<string>())
  useEffect(() => {
    const id = session?.id
    if (id === undefined) return
    if (working) {
      taken.current.delete(id)
      return
    }
    if (session?.heldSend === true || session?.checkingIp === true) return
    if (session?.state !== 'failed' && session?.state !== 'limit') return
    // One only, however many are waiting: the next is not pulled out too by the update the first one causes.
    if (taken.current.has(id)) return
    const first = session?.queued?.[0]
    if (first === undefined) return
    taken.current.add(id)
    void window.geckit.chat.unqueue(id, first.id).then((message) => {
      if (message === undefined) return
      setDrafts((all) => ({ ...all, [id]: [message.text, all[id] ?? ''].filter((text) => text.trim() !== '').join('\n\n') }))
      const images = message.images ?? []
      if (images.length > 0) setPictures((all) => ({ ...all, [id]: [...images, ...(all[id] ?? [])] }))
    })
  }, [session, working])

  // A path typed into the field, once known: quoted if it has a space in it, added after what is already there.
  const addWords = useCallback((key: string, words: string): void => {
    draftEdits.current.set(key, (draftEdits.current.get(key) ?? 0) + 1)
    setDrafts((held) => {
      const now = held[key] ?? ''
      return { ...held, [key]: `${now}${now === '' || now.endsWith(' ') ? '' : ' '}${words} ` }
    })
  }, [])
  const addPath = useCallback((key: string, path: string): void => addWords(key, path.includes(' ') ? `"${path}"` : path), [addWords])

  // What was dropped is a path on this computer; a host cannot read it, so it is copied there first. Says whether it is.
  const addLocal = useCallback((key: string, where: string | undefined, local: string, name: string): boolean => {
    if (where === undefined || !isRemote(where)) {
      addPath(key, local)
      return false
    }
    const busy = `Copying ${name} to ${hostName(where) ?? where}...`
    const count = (by: number): void => setUploads((held) => ({ ...held, [key]: Math.max(0, (held[key] ?? 0) + by) }))
    count(1)
    setTrouble(busy)
    void window.geckit.chat
      .upload(where, local)
      .catch(() => ({ problem: `Could not copy ${name}.` }))
      .then((landed) => {
        count(-1)
        if ('problem' in landed) {
          setTrouble(landed.problem)
          return
        }
        setTrouble((now) => (now === busy ? '' : now))
        addPath(key, landed.path)
      })
    return true
  }, [addPath])

  const addPictures = useCallback((images: readonly SessionImage[]): string[] => {
    const key = keyOf(shownRef.current)
    const before = held.current.pictures[key]?.length ?? 0
    const added = images.slice(0, Math.max(0, MOST_PICTURES - before))
    if (added.length > 0) setPictures((now) => ({ ...now, [key]: [...(now[key] ?? []), ...added].slice(0, MOST_PICTURES) }))
    return added.map((_one, index) => `[Image #${before + index + 1}]`)
  }, [])

  const addFiles = useCallback((files: readonly File[]) => {
    const key = keyOf(shownRef.current)
    const dropped = files.filter((one) => !canShow(one))
    let copying = false
    if (dropped.length > 0) {
      const where = rootRef.current
      for (const one of dropped) {
        const local = window.geckit.pathFor(one)
        if (local !== '' && addLocal(key, where, local, one.name)) copying = true
      }
    }

    const wanted = files.filter(canShow)
    if (wanted.length === 0) return
    // A copy under way keeps its line; only a drop of pictures alone starts from a clean one.
    if (!copying) setTrouble('')
    void Promise.all(wanted.map((file) => asImage(file).catch(() => undefined))).then((read) => {
      const kept = read.filter((one): one is SessionImage => one !== undefined)
      if (kept.length < wanted.length) setTrouble('A picture was too big to send')
      const names = addPictures(kept)
      // Each picture is named in the words where it was put, as the terminal does, so the message can point at it.
      if (names.length > 0) addWords(key, names.join(' '))
    })
  }, [addLocal, addWords, addPictures])

  const dropPicture = useCallback((at: number) => {
    const key = keyOf(shownRef.current)
    setPictures((held) => ({ ...held, [key]: (held[key] ?? []).filter((_one, index) => index !== at) }))
  }, [])

  const listing = useCallback(
    (next: readonly string[]) => {
      setPicked(next)
      chosenRef.current = next
      change({ chatAll: next.length === 0, chatProjects: next })
      shownRef.current = { kind: 'new' }
      setShown({ kind: 'new' })
      setTranscript(NO_TRANSCRIPT)
      window.geckit.chat.watching(undefined)
    },
    [change],
  )

  const setScope = useCallback((next: string) => listing(next === ALL ? [] : [next]), [listing])

  const alsoScope = useCallback(
    (root: string) => listing(chosenRef.current.includes(root) ? chosenRef.current.filter((one) => one !== root) : [...chosenRef.current, root]),
    [listing],
  )

  // Only the choices: the words are read when it sends, so what was edited meanwhile goes.
  const captureSend = useCallback((): SendFrom => {
    const { mode, model, provider, reasoning, prepared } = held.current
    return { shown: shownRef.current, root: rootRef.current, held: { mode, model, provider, reasoning, prepared } }
  }, [])
  const send = useCallback(
    (again?: string, said?: string, from?: SendFrom) => {
      const where = from === undefined ? rootRef.current : from.root
      const sentFrom = from?.shown ?? shownRef.current
      const key = keyOf(sentFrom)
      if (pendingSendsRef.current.has(key)) return
      const clearDraft = (): void => {
        draftEdits.current.set(key, (draftEdits.current.get(key) ?? 0) + 1)
        setDrafts((all) => ({ ...all, [key]: '' }))
      }
      // Later from a closed conversation: its words as they are now, its choices as they were.
      const now = from === undefined ? held.current : { ...held.current, ...from.held }
      if (now.prepared && !persistedDrafts.current.has(key)) return
      const original = again === undefined ? undefined : itemsRef.current.find((item): item is Extract<SessionItem, { kind: 'mine' }> => item.kind === 'mine' && item.id === again)
      if (again !== undefined && original === undefined) return
      const fromDraft = again === undefined && said === undefined
      // Words given here, as Continue gives them, go without touching what is typed in the field.
      const draft = now.drafts[key] ?? ''
      // A command after ! goes to the folder, not the assistant, so the comments wait for the message after it.
      const noted = fromDraft && !draft.trim().startsWith('!') ? now.comments[key] ?? NO_COMMENTS : NO_COMMENTS
      const text = original?.text ?? said ?? withComments(withTables(draft), noted, now.me, now.names)
      const carried = original !== undefined ? original.images ?? [] : fromDraft ? now.pictures[key] ?? [] : []
      // The path of a file still on its way to the host is not in the words yet; it goes once it is.
      if (fromDraft && (uploadsRef.current[key] ?? 0) > 0) return
      if (where === undefined || (text.trim() === '' && carried.length === 0)) return
      // A message that starts with ! is a command for the project folder, as in the terminal.
      const command = again === undefined && said === undefined && !now.prepared && text.trim().startsWith('!') ? text.trim().slice(1).trim() : undefined
      if (command !== undefined) {
        if (command === '') return
        clearDraft()
        setTrouble('')
        void window.geckit.chat
          .shell({ ...(sentFrom.kind === 'session' ? { session: sentFrom.id } : {}), provider: now.provider, root: where, command })
          .then((id) => {
            if (shownRef.current.kind === 'session' && shownRef.current.id === id) return
            open({ kind: 'session', id })
          })
          .catch((error: Error) => {
            setDrafts((all) => ({ ...all, [key]: all[key] === '' || all[key] === undefined ? text : all[key] }))
            setTrouble(error.message)
          })
        return
      }
      if (fromDraft) {
        clearDraft()
        setPictures((all) => ({ ...all, [key]: [] }))
        if (noted.length > 0) setComments((all) => ({ ...all, [key]: NO_COMMENTS }))
      }
      setTrouble('')
      const into = sentFrom
      const submission = now.settings.vpnIpCheck || now.prepared ? (into.kind === 'session' ? into.id : `${now.provider === 'claude' ? '' : `${now.provider}:`}pending-${crypto.randomUUID()}`) : undefined
      if (submission !== undefined) {
        pendingSendsRef.current.set(key, submission)
        setPendingSends((all) => new Map(all).set(key, submission))
      }
      const paused = into.kind === 'session' && sessionsRef.current.find((one) => one.id === into.id)?.goalPause !== undefined
      const message: SessionMessage = {
          ...(submission === undefined ? {} : { submission }),
          ...(into.kind === 'session' ? { session: into.id } : {}),
          root: where,
          provider: now.provider,
          ...(now.reasoning === undefined ? {} : { reasoning: now.reasoning }),
          mode: now.mode,
          text,
          ...(carried.length === 0 ? {} : { images: carried }),
          ...(now.model === '' ? {} : { model: now.model }),
          ...(again === undefined ? {} : { again }),
        }
      // A message typed into a paused goal is the person's deliberate Resume; automatic sends stay held.
      void (paused ? window.geckit.chat.resumeGoalSafeguard(into.id, message).then(() => into.id) : window.geckit.chat.send(message))
        .then(
          (id) => {
            if (shownRef.current.kind === 'session' && shownRef.current.id === id) {
              setFocusSeed((seed) => seed + 1)
              return
            }
            setDrafts((all) => ({ ...all, [id]: all[key] ?? '' }))
            setPictures((all) => ({ ...all, [id]: all[key] ?? [] }))
            setComments((all) => ({ ...all, [id]: all[key] ?? NO_COMMENTS }))
            if (keyOf(shownRef.current) === key) open({ kind: 'session', id })
          },
          (error: Error) => {
            if (fromDraft) {
              setDrafts((all) => ({ ...all, [key]: all[key] === '' || all[key] === undefined ? draft : all[key] }))
              setPictures((all) => ({ ...all, [key]: carried }))
              if (noted.length > 0) setComments((all) => ({ ...all, [key]: [...noted, ...(all[key] ?? NO_COMMENTS)] }))
            }
            setTrouble(error.message)
          },
        ).finally(() => {
          if (submission !== undefined && pendingSendsRef.current.get(key) === submission) {
            pendingSendsRef.current.delete(key)
            setPendingSends((all) => { const next = new Map(all); next.delete(key); return next })
          }
        })
    },
    [open],
  )

  const vpnHeld = useMemo(() => sessions.filter((one) => one.vpnHeld === true).length, [sessions])
  const startVpnHeld = useCallback(() => { setTrouble(''); void window.geckit.chat.retryVpn().catch((error: Error) => setTrouble(error.message)) }, [])
  const retrying = useRef(new Set<string>())
  const [retryingSessions, setRetryingSessions] = useState<ReadonlySet<string>>(new Set())
  const retry = useCallback(() => {
    const shown = shownRef.current
    if (shown.kind !== 'session' || retrying.current.has(shown.id)) return
    retrying.current.add(shown.id)
    setRetryingSessions(new Set(retrying.current))
    setTrouble('')
    void window.geckit.chat.retry(shown.id).then((id) => {
      if (id === undefined) return
      if (id === shown.id) {
        if (shownRef.current.kind === 'session' && shownRef.current.id === shown.id) setFocusSeed((seed) => seed + 1)
        return
      }
      setDrafts((all) => ({ ...all, [id]: all[shown.id] ?? '' }))
      setPictures((all) => ({ ...all, [id]: all[shown.id] ?? [] }))
      setComments((all) => ({ ...all, [id]: all[shown.id] ?? NO_COMMENTS }))
      if (shownRef.current.kind === 'session' && shownRef.current.id === shown.id) open({ kind: 'session', id })
    }).catch((error: Error) => setTrouble(error.message)).finally(() => { retrying.current.delete(shown.id); setRetryingSessions(new Set(retrying.current)) })
  }, [open])

  const ask = useCallback(
    (text: string, images: readonly SessionImage[] = []) => {
      const now = held.current
      const provider = assistantFor(now.settings)
      const model = providerModel(now.settings, provider)
      return window.geckit.chat
        .send({
          root: '',
          provider,
          ...preferredEffort(now.settings, provider),
          mode: now.mode,
          text,
          question: true,
          ...(images.length === 0 ? {} : { images }),
          ...(model === '' ? {} : { model }),
        })
        .then((id) => open({ kind: 'session', id }))
    },
    [open],
  )

  const startTask = useCallback(
    (root: string, text: string, checklist: TaskChecklist, images: readonly SessionImage[] = [], employeeId?: Employee['id'], tags: readonly string[] = [], made: TaskMade = {}) => {
      const now = held.current
      const provider = assistantFor(now.settings, root)
      const chosen = providerModel(now.settings, provider)
      const model = chosen === '' ? {} : { model: chosen }
      const carried = images.length === 0 ? {} : { images }
      return window.geckit.chat.send({ root, provider, ...(made.follows === undefined ? {} : { follows: made.follows }), ...(employeeId === undefined ? {} : { employeeId }), ...(tags.length === 0 ? {} : { tags }), ...(made.after === undefined || made.after.length === 0 ? {} : { linked: made.after.map((to) => ({ kind: 'after' as const, to })) }), ...preferredEffort(now.settings, provider), mode: now.mode, text, ...carried, ...model, ...(hasItems(checklist) ? { checklist: taskChecklist(checklist) } : {}) }).then((id) => {
        if (made.name !== undefined && made.name !== '') window.geckit.chat.rename(id, made.name)
        if (chosenRef.current.length > 0 && !chosenRef.current.includes(root)) {
          const next = [...chosenRef.current, root]
          chosenRef.current = next
          setPicked(next)
        }
        open({ kind: 'session', id })
      })
    },
    [open],
  )

  const planTask = useCallback((root: string, text: string, checklist: TaskChecklist, employeeId?: Employee['id'], tags: readonly string[] = [], made: TaskMade = {}) => {
    const now = held.current
    const provider = assistantFor(now.settings, root)
    const chosen = providerModel(now.settings, provider)
    return window.geckit.chat
      .schedule({ root, provider, ...(made.follows === undefined ? {} : { follows: made.follows }), ...(employeeId === undefined ? {} : { employeeId }), ...(tags.length === 0 ? {} : { tags }), ...(made.after === undefined || made.after.length === 0 ? {} : { linked: made.after.map((to) => ({ kind: 'after' as const, to })) }), ...preferredEffort(now.settings, provider), mode: now.mode, text, ...(chosen === '' ? {} : { model: chosen }), ...(hasItems(checklist) ? { checklist: taskChecklist(checklist) } : {}) })
      .then((id) => {
        if (made.name !== undefined && made.name !== '') window.geckit.chat.rename(id, made.name)
      })
  }, [])

  const clearDraft = useCallback((id: string) => {
    draftEdits.current.set(id, (draftEdits.current.get(id) ?? 0) + 1)
    setDrafts((held) => ({ ...held, [id]: '' }))
    setPictures((held) => ({ ...held, [id]: [] }))
  }, [])

  const showEarlier = useCallback(async () => {
    const now = shownRef.current
    if (now.kind !== 'session') return
    const first = itemsRef.current[0]
    if (first === undefined) return
    await window.geckit.chat.before(now.id, first.id).then((piece) => {
      if (shownRef.current !== now) return
      setTranscript((held) => {
        if (held.id !== now.id) return held
        const have = new Set(held.items.map((one) => one.id))
        return { ...held, items: [...piece.items.filter((one) => !have.has(one.id)), ...held.items] }
      })
      setEarlier({ id: now.id, left: piece.left })
    })
  }, [])

  const loadSteps = useCallback((run: Extract<SessionItem, { kind: 'steps' }>) => {
    const now = shownRef.current
    if (now.kind !== 'session') return
    void window.geckit.chat.steps(now.id, run.ids).then((found) => {
      if (shownRef.current !== now) return
      setTranscript((held) => held.id === now.id ? { ...held, items: held.items.flatMap((one) => (one.id === run.id ? found : [one])) } : held)
    })
  }, [])

  const stopShell = useCallback((item: string) => {
    if (shownRef.current.kind === 'session') window.geckit.chat.stopShell(shownRef.current.id, item)
  }, [])

  const typeShell = useCallback((item: string, text: string) => {
    if (shownRef.current.kind === 'session') window.geckit.chat.typeShell(shownRef.current.id, item, text)
  }, [])

  const toBackground = useCallback((item: string) => {
    if (shownRef.current.kind === 'session') window.geckit.chat.toBackground(shownRef.current.id, item)
  }, [])

  const stopTask = useCallback((task: string) => {
    if (shownRef.current.kind === 'session') window.geckit.chat.stopTask(shownRef.current.id, task)
  }, [])

  const [tasksShown, showTasks] = useState(false)
  const [compacting, setCompacting] = useState<'typed' | 'clicked' | undefined>()

  const clearTask = useCallback((task: string) => {
    if (shownRef.current.kind === 'session') window.geckit.chat.clearTask(shownRef.current.id, task)
  }, [])

  const answer = useCallback((card: string, said: CardAnswer | string) => {
    if (shownRef.current.kind !== 'session') return
    window.geckit.chat.answer(shownRef.current.id, card, said)
  }, [])

  // What the rows in the sidebar are given. Made once, so that typing in the
  // field draws the field and nothing else.
  const show = useCallback(
    (one: ChatSession) => {
      if (one.manager === true) { managerIds.current.add(one.id); return }
      // Opened from somewhere the list does not show: that project joins the ones it does.
      if (chosenRef.current.length > 0 && !chosenRef.current.includes(homeOf(one))) {
        const next = [...chosenRef.current, homeOf(one)]
        chosenRef.current = next
        setPicked(next)
      }
      open({ kind: 'session', id: one.id })
    },
    [open],
  )

  const goTo = useCallback(
    (id: string) => {
      const found = questionsRef.current.find((one) => one.id === id) ?? everyoneRef.current.find((one) => one.id === id)
      if (found !== undefined) {
        show(found)
        return
      }
      // Asked for before the list was read, as when a notification opens the window.
      void window.geckit.chat.list(undefined).then((all) => {
        const listed = all.find((one) => one.id === id)
        if (listed?.manager === true) { managerIds.current.add(listed.id); return }
        if (listed === undefined) open({ kind: 'session', id })
        else show(listed)
      })
    },
    [open, show],
  )

  useEffect(() => window.geckit.chat.onShow(goTo), [goTo])
  const dismiss = useCallback((session: string) => setNotices((held) => held.filter((one) => one.session !== session)), [])

  const waiting = useMemo(
    () => [...everyone.filter((one) => one.state === 'asks'), ...everyone.filter((one) => one.state === 'unread')],
    [everyone],
  )

  const rename = useCallback((id: string, title: string) => window.geckit.chat.rename(id, title), [])
  const setChecklist = useCallback((id: string, checklist: TaskChecklist, edit?: ChecklistEdit) => window.geckit.chat.setChecklist(id, checklist, edit), [])
  const [closing, setClosing] = useState<Closing | undefined>()
  /** Marks these tasks; closing one with open subtasks asks first, with them listed. */
  const mark = useCallback((target: string | readonly string[], status: SessionStatus | undefined) => {
    const ids: readonly string[] = typeof target === 'string' ? [target] : target
    if (status === 'done' || status === 'archived') {
      const subtasks = subtasksToClose(everyoneRef.current, ids)
      if (subtasks.length > 0) {
        setClosing({ ids, status, subtasks })
        return
      }
    }
    // Several at once may hold a parent and what it started, so each closes with those, whatever order they arrive in.
    for (const id of ids) window.geckit.chat.mark(id, status, ids.length > 1)
  }, [])
  const closeWithSubtasks = useCallback(() => {
    if (closing === undefined) return
    for (const id of closing.ids) window.geckit.chat.mark(id, closing.status, true)
    setClosing(undefined)
  }, [closing])

  const hide = useCallback(
    (id: string) => {
      window.geckit.chat.hide(id)
      if (shownRef.current.kind === 'session' && shownRef.current.id === id) open({ kind: 'new' })
    },
    [open],
  )

  const keep = useCallback((id: string, stays: boolean) => window.geckit.chat.keep(id, stays), [])
  const followParent = useCallback((id: string, on: boolean) => window.geckit.chat.followParent(id, on), [])

  const remove = useCallback(
    (ids: readonly string[]) => {
      void window.geckit.chat.remove(ids).then((gone) => {
        const shownNow = shownRef.current
        if (shownNow.kind === 'session' && gone.includes(shownNow.id)) open({ kind: 'new' })
      })
    },
    [open],
  )

  const terminal = useCallback((id: string) => {
    const where = sessionsRef.current.find((one) => one.id === id)?.root ?? rootRef.current
    if (where !== undefined) window.geckit.chat.terminal(id, where)
  }, [])

  const copyTerminal = useCallback((id: string) => {
    const where = sessionsRef.current.find((one) => one.id === id)?.root ?? rootRef.current
    if (where === undefined) return Promise.resolve(false)
    // On a host, the line a local terminal would type is that host's own; nothing here says `cd` into an address ssh does not read.
    const command = resumeCommand(id)
    const line =
      hostOf(where) === undefined
        ? Promise.resolve<string | undefined>(command === undefined ? undefined : `cd ${JSON.stringify(where)} && ${command}`)
        : window.geckit.hosts.resumeLine(where, id)
    // Handed over only once the line is on the clipboard: a host out of reach gives none, and the conversation stays here.
    return line
      .then(async (said) => {
        if (said === undefined) {
          setTrouble(`Could not reach ${hostName(where) ?? where} for the line that continues it`)
          return false
        }
        await navigator.clipboard.writeText(said)
        window.geckit.chat.handOver(id)
        return true
      })
      .catch(() => false)
  }, [])

  const letGo = useCallback((id: string) => window.geckit.chat.handOver(id), [])

  const startNew = useCallback(() => open({ kind: 'new' }), [open])

  return {
    employees: employees.view.employees,
    employeesById: employees.byId,
    tagsOf,
    settings,
    hosts,
    prompts,
    lineup,
    full: lineup.limit !== 0 && lineup.working >= lineup.limit,
    change,
    root,
    scope,
    sessions: visibleSessions,
    listed,
    listLoading,
    listProblem,
    listStatus: visibleListStatus,
    earlier: shown.kind === 'session' && earlier.id === shown.id ? earlier.left : 0,
    showEarlier,
    loadSteps,
    everyone,
    questions,
    waiting,
    notices: visibleNotices,
    shown,
    session,
    items,
    itemsFor,
    loadingTranscript: showingTranscript && (transcript.status === 'loading' || transcript.status === 'refreshing'),
    draft,
    comments: comments[keyOf(shown)] ?? NO_COMMENTS,
    pictures: pictures[keyOf(shown)] ?? NONE,
    trouble,
    checkingIp: session?.checkingIp === true || pendingSends.has(keyOf(shown)),
    retrying: shown.kind === 'session' && retryingSessions.has(shown.id),
    retry,
    uploading: (uploads[keyOf(shown)] ?? 0) > 0,
    account: (account?.provider ?? 'claude') === provider ? account : undefined,
    plan,
    plans,
    plansAt,
    models,
    mode,
    transport,
    provider,
    showProviders: enabled.length > 1,
    reasoning: pickedReasoning ?? '',
    setReasoning: (next) => {
      change(reasoningPreference(settings, provider, next))
      if (shownRef.current.kind === 'session') {
        const id = shownRef.current.id
        setNextChoices((all) => new Map(all).set(id, { ...all.get(id), reasoning: next }))
        if (session?.prepared === true) void window.geckit.chat.savePreparedDraft(id, { reasoning: next }).catch((error: Error) => setTrouble(error.message))
      }
    },
    model,
    working,
    focusSeed,
    chosen,
    setScope,
    alsoScope,
    choose: listing,
    setRoot: (next) => {
      if (scopeRef.current === ALL) setStarted(next)
      else setScope(next)
      setFocusSeed((seed) => seed + 1)
    },
    addProject: () => {
      void window.geckit.chat.addProject().then((picked) => {
        if (picked !== undefined) setScope(picked)
      })
    },
    forgetProject: (which) => {
      void window.geckit.chat.forgetProject(which)
      if (which === scopeRef.current) setScope(shownProjects(settings).find((one) => one !== which) ?? ALL)
    },
    open,
    show,
    goTo,
    dismiss,
    vpnHeld,
    startVpnHeld,
    startNew,
    setDraft,
    addFiles,
    addPictures,
    dropPicture,
    setMode: (next) => {
      change({ chatMode: next })
      if (shownRef.current.kind === 'session') {
        const id = keyOf(shownRef.current)
        setSessions((all) => all.map((one) => (one.id === id ? { ...one, mode: next } : one)))
        window.geckit.chat.mode(id, next)
      }
    },
    setModel: (next) => {
      const reset = isCodexProvider(provider) || wantedReasoning !== undefined
      const effort = reset ? { reasoning: '' as const } : {}
      change({ ...modelPreference(settings, provider, next), ...(reset ? reasoningPreference(settings, provider, '') : {}) })
      if (shownRef.current.kind === 'session') {
        const id = shownRef.current.id
        setNextChoices((all) => new Map(all).set(id, { ...all.get(id), model: next, ...effort }))
        if (session?.prepared === true) void window.geckit.chat.savePreparedDraft(id, { model: next, ...effort }).catch((error: Error) => setTrouble(error.message))
      }
    },
    setProvider: (next) => {
      if (shownRef.current.kind === 'new' && enabled.includes(next)) change({ chatProvider: next })
    },
    askModels: () => {
      askProviderModels()
      void readAccount(provider).then(setAccount, () => undefined)
    },
    send,
    captureSend,
    ask,
    startTask,
    clearDraft,
    keepComment,
    dropComment,
    planTask,
    say: (text: string) => {
      const where = rootRef.current
      if (where === undefined || shownRef.current.kind !== 'session') return
      const now = held.current
      void window.geckit.chat.send({
        session: shownRef.current.id,
        root: where,
        mode: now.mode,
        ...(now.reasoning === undefined ? {} : { reasoning: now.reasoning }),
        text,
        ...(now.model === '' ? {} : { model: now.model }),
      }).catch((error: Error) => setTrouble(error.message))
    },
    answer,
    stop: () => {
      const key = keyOf(shownRef.current)
      const pending = pendingSendsRef.current.get(key)
      if (pending !== undefined) {
        window.geckit.chat.stop(pending)
        return
      }
      if (shownRef.current.kind !== 'session') return
      window.geckit.chat.stop(shownRef.current.id)
    },
    unqueue: (queued) => {
      if (shownRef.current.kind === 'session') void window.geckit.chat.unqueue(shownRef.current.id, queued)
    },
    injectQueued: async (queued) => {
      if (shownRef.current.kind !== 'session') return
      const id = shownRef.current.id
      setTrouble('')
      try {
        await window.geckit.chat.injectQueued(id, queued)
      } catch (error) {
        if (shownRef.current.kind === 'session' && shownRef.current.id === id) setTrouble(error instanceof Error ? error.message : String(error))
      }
    },
    requeue: (queued, text) => {
      if (shownRef.current.kind === 'session') window.geckit.chat.requeue(shownRef.current.id, queued, text)
    },
    reorderQueued: (queued, target, after) => {
      if (shownRef.current.kind === 'session') window.geckit.chat.reorderQueued(shownRef.current.id, queued, target, after)
    },
    delegate: (queued, history) => {
      if (shownRef.current.kind !== 'session') return
      void window.geckit.chat.delegate(shownRef.current.id, queued, history).then((id) => {
        if (id !== undefined) open({ kind: 'session', id })
      })
    },
    stopShell,
    typeShell,
    toBackground,
    stopTask,
    clearTask,
    tasksShown,
    showTasks,
    compacting,
    setCompacting,
    rename,
    setChecklist,
    mark,
    closing,
    setClosing,
    closeWithSubtasks,
    hide,
    keep,
    followParent,
    remove,
    terminal,
    copyTerminal,
    letGo,
    refresh,
  }
}
