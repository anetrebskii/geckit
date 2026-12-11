export const typingGap = 30_000
const credit = 2_000

export interface TypingStretch {
  readonly first: number
  readonly last: number
  readonly keys: number
}

export function typingKey(previous: TypingStretch | undefined, at: number): TypingStretch {
  return previous === undefined || at - previous.last >= typingGap
    ? { first: at, last: at, keys: 1 }
    : { ...previous, last: at, keys: previous.keys + 1 }
}

export const typingEnd = (one: TypingStretch): number => one.last + credit
