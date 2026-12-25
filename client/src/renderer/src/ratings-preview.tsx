import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { SessionItem } from '../../shared/api'
import type { RatingKind } from '../../shared/ratings'
import './styles.css'

// Answer ratings against fixtures (docs/ux/answer-ratings.md): ?theme=dark, ?phone, ?fail makes saving fail.
const query = new URLSearchParams(location.search)
if (query.has('phone')) document.documentElement.classList.add('phone')
document.documentElement.dataset.theme = query.get('theme') === 'dark' ? 'dark' : 'light'
const noop = (): void => undefined
const at = Date.now() - 60_000
let rated: (answer: string, kind: RatingKind | null) => void = noop
Object.assign(window, { geckit: { platform: 'darwin', home: '/Users/alex', copy: noop, chat: {
  openLink: noop,
  rate: async (_id: string, answer: string, kind: RatingKind | null, reason?: string) => {
    await new Promise((done) => setTimeout(done, 150))
    if (query.has('fail')) throw new Error('fixture failure')
    document.body.dataset.rated = `${answer}:${kind ?? 'none'}:${reason ?? ''}`
    rated(answer, kind)
  },
} } })
const { Transcript } = await import('./chat/Transcript')
const dana = { name: 'Dana Fixture', email: 'dana@example.invalid' }
const sam = { name: 'Sam Fixture', email: 'sam@example.invalid' }
const start: readonly SessionItem[] = [
  { kind: 'mine', id: 'q1', text: 'Why does the build fail on Windows?', at },
  { kind: 'theirs', id: 'progress', phase: 'commentary', text: 'Reading the build script and the CI log.', at },
  { kind: 'theirs', id: 'a1', text: 'The path separator is hard-coded in `scripts/broker.sh`. I replaced it with `path.join` and the Windows job passes.', at },
  { kind: 'mine', id: 'q2', text: 'And the release notes?', at },
  { kind: 'theirs', id: 'a2', text: 'Release notes are written from the merged pull requests since the last tag.', at, ratings: [{ kind: 'up', by: dana }, { kind: 'up', by: sam }, { kind: 'down', by: sam }] },
  { kind: 'mine', id: 'q3', text: 'Summarize the open questions.', at },
  { kind: 'theirs', id: 'a3', text: 'Two questions are open: the signing identity for Windows, and whether Linux gets an AppImage.', at, ratings: [{ kind: 'up' }] },
]

function Preview(): React.JSX.Element {
  const [items, setItems] = useState(start)
  useEffect(() => {
    rated = (answer, kind) => setItems((now) => now.map((item) => {
      if (item.kind !== 'theirs' || item.id !== answer) return item
      const others = (item.ratings ?? []).filter((one) => one.by !== undefined)
      return { ...item, ratings: kind === null ? others : [...others, { kind }] }
    }))
  }, [])
  return <main className="talk talk-column" style={{ height: '100vh' }}>
    <button type="button" style={{ alignSelf: 'flex-start', margin: 8 }} onClick={() => { localStorage.removeItem('geckit.ratingsExplained'); location.reload() }}>Reset first-rating note</button>
    <Transcript at="fixture" items={items} working={false} onAnswer={noop} onAgain={noop} onFile={noop} onStopShell={noop} onTypeShell={noop} onBackground={noop} onContinue={noop} onRetry={noop} tasks={undefined} onTasks={noop} />
  </main>
}

createRoot(document.getElementById('root')!).render(<Preview />)
