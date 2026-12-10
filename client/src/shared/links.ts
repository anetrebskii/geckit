import type { SessionItem, WorkItem } from './api'

export interface Link {
  readonly url: string
  /** What the Markdown link said, where it said something other than the address. */
  readonly text?: string
}

const NAMED = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g
const BARE = /https?:\/\/[^\s<>"'`)\]]+/g
const TRAILING = /[.,;:!?]+$/

/** The web links the person or Claude wrote, the newest first and each once, without what tools printed. */
export function linksIn(items: readonly SessionItem[]): Link[] {
  return linksInText(items.flatMap((item) => (item.kind === 'mine' || item.kind === 'theirs' ? [item.text] : [])))
}

/** The same, from what was said as plain text, oldest first. */
export function linksInText(texts: readonly string[]): Link[] {
  const found = new Map<string, Link>()
  for (const said of [...texts].reverse()) {
    for (const [, text = '', url = ''] of said.matchAll(NAMED)) {
      const had = found.get(url)
      if (had === undefined || had.text === undefined) found.set(url, text === url ? { url } : { url, text })
    }
    for (const [bare] of said.matchAll(BARE)) {
      const url = bare.replace(TRAILING, '')
      if (!found.has(url)) found.set(url, { url })
    }
  }
  // Addresses that differ only past what the list shows (`/pull/1` and `/pull/1/files`, an `#anchor`) are one link to the person.
  const shown = new Set<string>()
  return [...found.values()].filter((link) => {
    const { name, site } = linkName(link)
    const key = `${site} ${name}`
    if (shown.has(key)) return false
    shown.add(key)
    return true
  })
}

/** An address as short as it can be said: no scheme, no `www.`, no slash at the end. */
export function shortUrl(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
}

/** What a link is called in a list: a GitHub pull request, issue, file or commit by repository and number, otherwise what the Markdown said, otherwise the last part of its path; and the site it is on. */
export function linkName(link: Link): { readonly name: string; readonly site: string; readonly github: boolean } {
  let address: URL
  try { address = new URL(link.url) } catch { return { name: link.text ?? shortUrl(link.url), site: '', github: false } }
  const site = address.host.replace(/^www\./, '')
  const parts = address.pathname.split('/').filter(Boolean).map((part) => { try { return decodeURIComponent(part) } catch { return part } })
  if (site === 'github.com' && parts.length >= 2) {
    const [owner = '', repo = '', kind, ...rest] = parts
    const name = kind === 'pull' || kind === 'issues' ? `${repo} #${rest[0] ?? ''}`
      : kind === 'commit' ? `${repo} @ ${(rest[0] ?? '').slice(0, 7)}`
      : (kind === 'blob' || kind === 'tree') && rest.length > 1 ? `${repo} › ${rest.at(-1) ?? ''}`
      : kind === undefined ? `${owner}/${repo}`
      : `${repo} › ${parts.at(-1) ?? ''}`
    return { name, site, github: true }
  }
  return { name: link.text ?? parts.at(-1) ?? site, site, github: false }
}

const GITHUB = /https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(issues|pull)\/(\d+)/
const LINEAR = /https:\/\/linear\.app\/[\w-]+\/issue\/([A-Z][A-Z0-9]*-\d+)[^\s)>\]]*/
const JIRA = /https:\/\/[\w-]+\.atlassian\.net\/browse\/([A-Z][A-Z0-9]*-\d+)/
const GITLAB = /https?:\/\/[^\s/<>"'`]+\/[\w./-]+\/-\/(merge_requests|issues)\/(\d+)(?![\w-])/

/** The first tracker link in a message. */
export function workItem(text: string): WorkItem | undefined {
  return workItemsInText(text)[0]
}

/** Canonical tracker URLs: original subject first, related items in last-mention order. */
export function workItemsInText(text: string): WorkItem[] {
  const matches = [GITHUB, LINEAR, JIRA, GITLAB]
    .flatMap((pattern) => [...text.matchAll(new RegExp(pattern.source, 'g'))])
    .sort((one, other) => one.index - other.index)
  const found = new Map<string, WorkItem>()
  for (const match of matches) {
    const [url, first = '', repo, kind, number] = match
    const repeated = found.get(url)
    if (repeated !== undefined) {
      if (url !== found.keys().next().value) {
        found.delete(url)
        found.set(url, repeated)
      }
      continue
    }
    if (number !== undefined) {
      found.set(url, { label: `#${number}`, url, says: `${first}/${repo ?? ''} ${kind === 'pull' ? 'pull request' : 'issue'} ${number}` })
    } else if (first === 'merge_requests' || first === 'issues') {
      let destination: URL
      try { destination = new URL(url) } catch { continue }
      if (destination.username || destination.password) continue
      const path = destination.pathname.split('/-/')[0]?.slice(1) ?? ''
      found.set(url, { label: `${first === 'merge_requests' ? '!' : '#'}${repo ?? ''}`, url, says: `${destination.host}/${path} ${first === 'merge_requests' ? 'merge request' : 'issue'} ${repo ?? ''}` })
    } else found.set(url, { label: first, url, says: first })
  }
  return [...found.values()]
}
