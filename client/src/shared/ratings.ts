import type { Actor, Person } from './account'

export type RatingKind = 'up' | 'down'

/** Why a 👎, as the menu offers it. */
export const RATING_REASONS = {
  wrong: 'Wrong',
  incomplete: 'Incomplete',
  ignored: 'Ignored instructions',
  long: 'Too long',
  unsafe: 'Unsafe action',
} as const
export type RatingReason = keyof typeof RATING_REASONS
export const ratingReason = (said: unknown): RatingReason | undefined => (typeof said === 'string' && Object.hasOwn(RATING_REASONS, said) ? said as RatingReason : undefined)

/** The rater's relation to the answer when they rated it. */
export type RatingRole = 'asker' | 'assignee' | 'other'

/** One person's current rating of one answer, as the conversation's note keeps it. */
export interface AnswerRating {
  readonly answer: string
  readonly kind: RatingKind
  readonly reason?: RatingReason
  readonly by: Actor
  readonly role: RatingRole
  readonly at: number
}

/** A rating as a client draws it: who, named on the way out; nobody for the computer itself with no account signed in. */
export interface ShownRating { readonly kind: RatingKind; readonly by?: Person }

/** How a final answer was made, written once when it finishes. Everything is as it was then. */
export interface AnswerRecord {
  readonly type: 'answer'
  readonly v: 1
  readonly at: number
  readonly session: string
  readonly answer: string
  readonly root: string
  readonly provider: string
  readonly model?: string
  readonly reasoning?: string
  readonly mode: string
  /** The assistant program's version, where it was known (`claude --version`). */
  readonly tool?: string
  readonly app?: { readonly version: string; readonly channel: string }
  readonly skills: readonly { readonly name: string; readonly version?: string; readonly kind: string; readonly inferred?: true }[]
  readonly employee?: string
  readonly manager?: true
  readonly asker?: Actor
  readonly turn?: { readonly ms: number; readonly tools: number; readonly cards: number }
  readonly cost?: { readonly amount: number; readonly currency?: string }
  readonly context?: { readonly used: number; readonly window?: number }
}

/** A rating given, changed or taken back (`kind` null). The last line per answer and rater is what holds. */
export interface RatingRecord extends Omit<AnswerRating, 'kind'> {
  readonly type: 'rating'
  readonly v: 1
  readonly session: string
  readonly kind: RatingKind | null
}

export type RatingsLine = AnswerRecord | RatingRecord

/** The same rater: one account, or one device where nobody is signed in. */
export const raterOf = ({ client, user }: Actor, current: (user: string) => string = (one) => one): string => (user === undefined ? `client ${client ?? ''}` : `user ${current(user)}`)
