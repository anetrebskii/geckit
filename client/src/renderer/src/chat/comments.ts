import { samePerson } from '../../../shared/account'
import type { Person } from '../../../shared/account'

/** Comments on words in a conversation, kept until the next message carries them (docs/ux/chat-comments.md). */

/** Where commented words stand: in the message with this id, `from` characters into its text. */
export interface CommentPlace {
  readonly item: string
  readonly words: string
  readonly from: number
  /** Whose message it is, how it begins and how many later ones of theirs begin the same, the heading above the words, and their table cell or the text around them, which tell the assistant which of the same words these are. Absent on comments kept by an earlier build. */
  readonly message?: string
  readonly whose?: 'user' | 'assistant'
  readonly later?: number
  readonly heading?: string
  readonly cell?: string
  readonly around?: string
}

/** Which words a comment is on, said so an assistant that sees only the text can find them. */
export function whereSaid({ message, whose, later = 0, heading, cell, around }: CommentPlace): string | undefined {
  if (message === undefined) return undefined
  const from = whose === undefined ? 'the' : whose === 'user' ? "the user's" : 'your'
  const others = later === 0 ? [] : [`not the ${later === 1 ? 'later one' : `${String(later)} later ones`} that begin${later === 1 ? 's' : ''} the same`]
  return [`In ${from} message that begins “${message}”`, ...others, ...(heading === undefined ? [] : [`under “${heading}”`]), ...(cell === undefined ? [] : [cell]), ...(around === undefined ? [] : [`at ${around}`])].join(', ')
}

export interface ChatComment {
  readonly id: string
  /** The words as Markdown quote lines, which is how they are sent. */
  readonly quote: string
  readonly text: string
  /** Who wrote it; absent at the computer itself while nobody is signed in. */
  readonly by?: Person
  /** Absent when the selection began outside any message: the comment is sent all the same, only not marked. */
  readonly place?: CommentPlace
}

/**
 * The message as it is sent: what was typed first, so a /command stays a
 * command, then each comment under where its words are and its quote. The
 * message itself says who sent it, so only a comment someone else wrote
 * carries a name.
 */
export function withComments(draft: string, comments: readonly ChatComment[], sender?: Person): string {
  const words = ({ by, text }: ChatComment): string => (by === undefined || samePerson(by, sender) ? text : `${by.name}: ${text}`)
  const whole = (comment: ChatComment): string => {
    const where = comment.place === undefined ? undefined : whereSaid(comment.place)
    return `${where === undefined ? '' : `${where}:\n\n`}${comment.quote}\n\n${words(comment)}`
  }
  const one = comments[0]
  if (one === undefined) return draft
  const said =
    comments.length === 1
      ? whole(one)
      : ['Address each of these comments:', ...comments.map((comment, at) => {
          const mark = `${String(at + 1)}. `
          return `${mark}${whole(comment).replace(/\n(?=.)/g, `\n${' '.repeat(mark.length)}`)}`
        })].join('\n\n')
  return [draft.trim(), said].filter((part) => part !== '').join('\n\n')
}

/** Where `words` are in `text`, the place nearest `from` when they are there more than once. */
export function nearest(text: string, words: string, from: number): number | undefined {
  if (words === '') return undefined
  const before = text.lastIndexOf(words, from)
  const after = text.indexOf(words, from)
  if (before < 0 || after < 0) return before < 0 && after < 0 ? undefined : Math.max(before, after)
  return from - before <= after - from ? before : after
}
