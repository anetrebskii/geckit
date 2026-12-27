import type { ChatSession, TaskRef } from './api'

/**
 * Every kind of link between conversations, and what each does. A link is kept on the conversation it goes out of
 * (`from` on the one started, `after` on the one that waits); the other end is worked out when the list is built.
 * A new kind is one entry here: storage, the list, Manager, the CLI and the cards all read this table.
 */
export const LINK_KINDS = {
  /** Who started it: a conversation's `geckit start`, a request approved, a follow-up, Manager. */
  from: { out: 'Parent', in: 'Child', one: true, waits: false, loop: 'was started from', line: false, start: false },
  /** It starts once these are Done. */
  after: { out: 'Blocked by', in: 'Blocks', one: false, waits: true, loop: 'already waits for', line: true, start: 'what must be Done before this conversation starts. A conversation that waits is created at once and its message is kept until then' },
} as const satisfies { readonly [kind: string]: LinkRule }

export interface LinkRule {
  /** The words before the conversations it links to: "Blocked by T-140". */
  readonly out: string
  /** The words on the other end: "Blocks T-142". */
  readonly in: string
  /** At most one conversation at the other end. */
  readonly one: boolean
  /** It starts nothing while the other end is not Done; the link goes when it is, and holds when that one is deleted. */
  readonly waits: boolean
  /** Said when a link would make a loop: "T-2 already waits for T-1". */
  readonly loop: string
  /** Drawn as a line of its own on cards; `false` for a kind with its own (From and Started). */
  readonly line: boolean
  /**
   * What the kind means, as `geckit start`'s help and the skills say it, and so that start takes it as a flag and a JSON
   * field of its name (`--after`, `"after"`). False for `from`: a request's tasks are always started from the
   * conversation that asked, and taking it would let one name another.
   */
  readonly start: string | false
}

export type LinkKind = keyof typeof LINK_KINDS

export const LINK_KIND_NAMES = Object.keys(LINK_KINDS) as readonly LinkKind[]

export const isLinkKind = (kind: string): kind is LinkKind => Object.hasOwn(LINK_KINDS, kind)

/** The kinds `geckit start` takes. */
export type StartLinkKind = { [Kind in LinkKind]: (typeof LINK_KINDS)[Kind]['start'] extends string ? Kind : never }[LinkKind]

export const START_LINK_KINDS = LINK_KIND_NAMES.filter((kind): kind is StartLinkKind => LINK_KINDS[kind].start !== false)

/** The flag of each link kind `geckit start` takes: `--after`. */
export const linkFlag = (kind: StartLinkKind): string => `--${kind}`

/** The usage of the link flags: `[--after T-140,T-141]`. A flag starts one task, so it names tasks on the board only. */
export const LINK_USAGE = START_LINK_KINDS.map((kind) => `[${linkFlag(kind)} T-140,T-141]`).join(' ')

/** Each kind start takes, said for an agent: "`after`: what must be Done before this conversation starts...". */
export const START_LINKS_SAID = START_LINK_KINDS.map((kind) => `\`${kind}\`: ${String(LINK_KINDS[kind].start)}.`).join(' ')

/** A requested task's links, as `geckit start` says them: `T-140` for a task on the board, a number for an earlier task of the request. */
export type StartLinksSaid = { readonly [Kind in StartLinkKind]?: readonly (string | number)[] }

/** What a requested task was linked to once started, as `T-<n>`, in the field of each kind's name: `"after": ["T-7"]`. */
export type StartLinksAnswered = { readonly [Kind in StartLinkKind]?: readonly string[] }

/** An earlier task of the request it was to be linked to that the person refused, counted from 1; it is not linked to it. */
export interface RefusedLink {
  readonly kind: StartLinkKind
  readonly task: number
}

/** One link as kept: its kind and the conversation at the other end. */
export interface TaskLink {
  readonly kind: LinkKind
  readonly to: ChatSession['id']
}

/** A link as a row shows it: going out of this conversation, or coming in from another. */
export interface SessionLink extends TaskRef {
  readonly kind: LinkKind
  readonly way: 'out' | 'in'
}

/** Where a note keeps its links, and the fields earlier builds kept them in, read so their notes files keep them. */
export interface KeptLinks {
  readonly linked?: readonly TaskLink[]
  /** Earlier builds: who started it. */
  readonly parent?: string
  /** Earlier builds: the tasks it started after. */
  readonly after?: readonly string[]
}

/** The links a note keeps, with the fields of earlier builds folded in. */
export function noteLinks(note: KeptLinks | undefined): readonly TaskLink[] {
  if (note === undefined) return []
  const kept = note.linked ?? []
  const parent = note.parent === undefined || kept.some((one) => one.kind === 'from') ? [] : [{ kind: 'from' as const, to: note.parent }]
  const after = (note.after ?? []).filter((to) => !kept.some((one) => one.kind === 'after' && one.to === to)).map((to) => ({ kind: 'after' as const, to }))
  return parent.length === 0 && after.length === 0 ? kept : [...kept, ...parent, ...after]
}

/** The note with its links in one list and the fields of earlier builds gone; the same object when there was nothing to move. */
export function withNoteLinks<Note extends KeptLinks>(note: Note): Note {
  return note.parent === undefined && note.after === undefined ? note : withLinked(note, noteLinks(note))
}

/** The note keeping exactly these links, in the one list. */
export function withLinked<Note extends KeptLinks>(note: Note, linked: readonly TaskLink[]): Note {
  const { parent: _parent, after: _after, linked: _linked, ...rest } = note
  return { ...rest, ...(linked.length === 0 ? {} : { linked }) } as Note
}

/** The note's links with those of one kind replaced. */
export const relinked = <Note extends KeptLinks>(note: Note, kind: LinkKind, to: readonly ChatSession['id'][]): Note =>
  withLinked(note, [...noteLinks(note).filter((one) => one.kind !== kind), ...to.map((one) => ({ kind, to: one }))])

/** This conversation's links of one kind, one way. */
export const linksOf = (session: Pick<ChatSession, 'linked'>, kind: LinkKind, way: SessionLink['way']): readonly SessionLink[] =>
  (session.linked ?? []).filter((one) => one.kind === kind && one.way === way)

/** The conversation that started this one. An older service sends only `parent`, so that is read where no links came. */
export const parentOf = (session: Pick<ChatSession, 'linked' | 'parent'>): ChatSession['id'] | undefined =>
  session.linked === undefined ? session.parent : linksOf(session, 'from', 'out')[0]?.id

/** The links it waits on: of every kind that holds it until the other end is Done. */
export const waitingLinks = (session: Pick<ChatSession, 'linked'>): readonly SessionLink[] =>
  (session.linked ?? []).filter((one) => one.way === 'out' && LINK_KINDS[one.kind].waits)

/** Done and Archived close a task; anything else leaves it open. */
export const closedStatus = (status: string | undefined): boolean => status === 'done' || status === 'archived'

/**
 * Every task started under this one, at any depth, that is still open, a parent before what it started.
 * A closed task's own subtasks are looked at too; each task is read once, so a loop of links ends.
 */
export function openSubtasks<Task extends { readonly id: string; readonly status?: string }>(id: string, childrenOf: (id: string) => readonly Task[]): Task[] {
  const open: Task[] = []
  const seen = new Set([id])
  const walk = (parent: string): void => {
    for (const child of childrenOf(parent)) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
      if (!closedStatus(child.status)) open.push(child)
      walk(child.id)
    }
  }
  walk(id)
  return open
}
