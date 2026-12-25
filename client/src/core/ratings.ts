import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { AnswerRecord, RatingRecord, RatingsLine } from '../shared/ratings'
import { raterOf } from '../shared/ratings'

/** Every final answer and every rating, one JSON line each, on this computer only. */
export const ratingsFile = (directory: string): string => join(directory, 'ratings.jsonl')

export function appendRating(directory: string, line: RatingsLine): void {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  appendFileSync(ratingsFile(directory), JSON.stringify(line) + '\n', { mode: 0o600 })
}

export function readRatings(directory: string): RatingsLine[] {
  let text: string
  try { text = readFileSync(ratingsFile(directory), 'utf8') } catch { return [] }
  return text.split('\n').flatMap((line) => {
    try {
      const one = JSON.parse(line) as RatingsLine
      return (one.type === 'answer' || one.type === 'rating') && typeof one.answer === 'string' ? [one] : []
    } catch { return [] }
  })
}

export interface JoinedAnswer { readonly answer: string; readonly session: string; readonly made?: AnswerRecord; readonly ratings: readonly RatingRecord[] }

/** Each answer with the ratings that hold now: the last line per rater, a taken-back one left out. */
export function joined(lines: readonly RatingsLine[]): JoinedAnswer[] {
  interface Gathered { session: string; made?: AnswerRecord; raters: Map<string, RatingRecord> }
  const all = new Map<string, Gathered>()
  for (const line of lines) {
    const one: Gathered = all.get(line.answer) ?? { session: line.session, raters: new Map() }
    all.set(line.answer, one)
    if (line.type === 'answer') one.made = line
    else one.raters.set(raterOf(line.by), line)
  }
  return [...all].map(([answer, { session, made, raters }]) => ({
    answer, session, ...(made === undefined ? {} : { made }),
    ratings: [...raters.values()].filter((one) => one.kind !== null),
  }))
}

export const RATINGS_USAGE = 'Usage: geckit ratings [--since <YYYY-MM-DD|<N>d>] [--rated] [--json]'

export function ratingsCommand(directory: string, args: readonly string[], now = Date.now()): { readonly code: number; readonly said: string } {
  let since = now - 30 * 86_400_000
  let json = false
  let rated = false
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--json') json = true
    else if (arg === '--rated') rated = true
    else if (arg === '--since') {
      const said = args[++index] ?? ''
      const days = /^(\d+)d$/.exec(said)?.[1]
      const date = /^\d{4}-\d{2}-\d{2}$/.test(said) ? Date.parse(`${said}T00:00:00`) : NaN
      if (days !== undefined) since = now - Number(days) * 86_400_000
      else if (Number.isFinite(date)) since = date
      else return { code: 2, said: RATINGS_USAGE }
    } else return { code: arg === '--help' ? 0 : 2, said: RATINGS_USAGE }
  }
  const answers = joined(readRatings(directory)).filter((one) => (one.made?.at ?? one.ratings[0]?.at ?? 0) >= since && (!rated || one.ratings.length > 0))
  if (json) return { code: 0, said: answers.map((one) => JSON.stringify({ ...one.made, answer: one.answer, session: one.session, ratings: one.ratings })).join('\n') }
  return { code: 0, said: summary(answers, since) }
}

function summary(answers: readonly JoinedAnswer[], since: number): string {
  const count = (list: readonly JoinedAnswer[], kind: 'up' | 'down'): number => list.reduce((sum, one) => sum + one.ratings.filter((rating) => rating.kind === kind).length, 0)
  const groups = (key: (one: JoinedAnswer) => readonly string[]): string[] => {
    const by = new Map<string, JoinedAnswer[]>()
    for (const one of answers) for (const name of key(one)) by.set(name, [...(by.get(name) ?? []), one])
    return [...by].sort(([, a], [, b]) => b.length - a.length).map(([name, list]) => `  ${name}  answers ${String(list.length)}  up ${String(count(list, 'up'))}  down ${String(count(list, 'down'))}`)
  }
  const reasons = new Map<string, number>()
  for (const one of answers) for (const rating of one.ratings) if (rating.reason !== undefined) reasons.set(rating.reason, (reasons.get(rating.reason) ?? 0) + 1)
  const ratedCount = answers.filter((one) => one.ratings.length > 0).length
  return [
    `Answers since ${new Date(since).toISOString().slice(0, 10)}: ${String(answers.length)}, rated ${String(ratedCount)} (up ${String(count(answers, 'up'))}, down ${String(count(answers, 'down'))})`,
    'By model:', ...groups((one) => [one.made === undefined ? 'unknown (answered before ratings were recorded)' : `${one.made.provider} ${one.made.model ?? 'default'}`]),
    'By skill:', ...groups((one) => one.made?.skills.map((skill) => `${skill.name}${skill.version === undefined ? '' : ` (${skill.kind === 'skill' ? 'v' : `${skill.kind} `}${skill.kind === 'sha256' ? skill.version.slice(0, 12) : skill.version})`}`) ?? []),
    ...(reasons.size === 0 ? [] : [`Down reasons: ${[...reasons].map(([reason, n]) => `${reason} ${String(n)}`).join(', ')}`]),
  ].join('\n')
}
