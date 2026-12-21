interface Run {
  readonly kind: 'same' | 'removed' | 'added'
  readonly text: string
}

const words = new Intl.Segmenter(undefined, { granularity: 'word' })

function tokens(text: string): string[] {
  return Array.from(words.segment(text), ({ segment }) => segment)
}

interface Match {
  readonly a: number
  readonly b: number
  readonly length: number
  readonly previous: Match | undefined
}

// Myers' shortest edit path. Bound the search for wholesale rewrites, even on very long prompts.
function align(old: string[], next: string[], start: number, end: number, limit: number): Match[] {
  const budget = 256
  const paths: { x: number; last: Match | undefined }[] = []
  paths[budget + 1] = { x: start, last: undefined }
  for (let edits = 0; edits <= budget; edits++) {
    for (let diagonal = -edits; diagonal <= edits; diagonal += 2) {
      const k = budget + diagonal
      const insert = diagonal === -edits || (diagonal !== edits && paths[k - 1]!.x < paths[k + 1]!.x)
      const path = paths[insert ? k + 1 : k - 1]!
      const a = path.x + (insert ? 0 : 1)
      const b = a - diagonal
      let length = 0
      while (a + length < end && b + length < limit && old[a + length] === next[b + length]) length++
      // A space between two replacements should not split a phrase into alternating edits.
      const last = length === 0 || (length === 1 && !old[a]!.trim()) ? path.last : { a, b, length, previous: path.last }
      paths[k] = { x: a + length, last }
      if (a + length >= end && b + length >= limit) {
        const matches: Match[] = []
        for (let match = last; match; match = match.previous) matches.push(match)
        return matches.reverse()
      }
    }
  }
  return []
}

export function revisionText(before: string, after: string): Run[] {
  const old = tokens(before)
  const next = tokens(after)
  const runs: Run[] = []
  function emit(kind: Run['kind'], text: string): void {
    if (text) runs.push({ kind, text })
  }

  let i = 0
  let end = old.length
  let limit = next.length
  while (i < end && old[i] === next[i]) i++
  while (i < end && i < limit && old[end - 1] === next[limit - 1]) {
    end--
    limit--
  }
  emit('same', old.slice(0, i).join(''))
  let j = i
  if (i < end && j < limit) {
    for (const { a, b, length } of align(old, next, i, end, limit)) {
      emit('removed', old.slice(i, a).join(''))
      emit('added', next.slice(j, b).join(''))
      emit('same', old.slice(a, a + length).join(''))
      i = a + length
      j = b + length
    }
  }
  emit('removed', old.slice(i, end).join(''))
  emit('added', next.slice(j, limit).join(''))
  emit('same', old.slice(end).join(''))
  return runs
}
