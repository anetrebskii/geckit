/**
 * What is copied out of a conversation, in the two forms a paste chooses from.
 *
 * The HTML is the structure alone: bold, lists, headings, links, code and
 * tables, which Slack, Google Docs and mail all keep. None of this window's
 * look goes with it, so the paste takes the font and colours of wherever it
 * lands, and text copied in dark mode is not pasted white. The plain text is
 * for everywhere else.
 */

export interface Rich {
  readonly html: string
  readonly text: string
  /** The same structure written back as Markdown, for Export; worked out only when asked. */
  readonly markdown: () => string
}

const KEEP = new Set([
  'P', 'BR', 'DIV', 'STRONG', 'B', 'EM', 'I', 'DEL', 'S', 'CODE', 'PRE', 'UL', 'OL', 'LI',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'A', 'BLOCKQUOTE', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'HR',
])

/** The parts of the window that are not what was said. */
const CHROME = 'button, svg, img, .when, .pictures, .did, .thought, .card, .wrote, .note'

const MONO = 'font-family: Menlo, Consolas, monospace'
const CELL = 'border: 1px solid #ccc; padding: 4px 8px; text-align: left; vertical-align: top'
// Only what a paste would otherwise lose: Docs has no idea code is code, or that a table has lines.
const STYLE: Readonly<Record<string, string>> = {
  PRE: `${MONO}; white-space: pre-wrap`,
  CODE: MONO,
  TABLE: 'border-collapse: collapse',
  TH: CELL,
  TD: CELL,
}

function tidy(box: HTMLElement): void {
  for (const check of box.querySelectorAll('input[type=checkbox]')) {
    check.replaceWith(`${(check as HTMLInputElement).checked ? '[x]' : '[ ]'} `)
  }
  // A message typed with line breaks shows them by its style alone, which does not go with it.
  for (const said of box.querySelectorAll('.mine')) {
    const walk = document.createTreeWalker(said, NodeFilter.SHOW_TEXT)
    const texts: Text[] = []
    while (walk.nextNode() !== null) texts.push(walk.currentNode as Text)
    for (const text of texts) {
      const lines = text.data.split('\n')
      if (lines.length === 1) continue
      text.replaceWith(...lines.flatMap((line, at) => (at === 0 ? [line] : [document.createElement('br'), line])))
    }
  }
  // Deepest first, so what is unwrapped has already been tidied.
  for (const element of [...box.querySelectorAll('*')].reverse()) {
    if (!KEEP.has(element.tagName)) {
      element.replaceWith(...element.childNodes)
      continue
    }
    const href = element.tagName === 'A' ? element.getAttribute('href') : null
    const start = element.tagName === 'OL' ? element.getAttribute('start') : null
    for (const name of element.getAttributeNames()) element.removeAttribute(name)
    if (href !== null && /^(https?:|mailto:)/i.test(href)) element.setAttribute('href', href)
    if (start !== null) element.setAttribute('start', start)
    const style = STYLE[element.tagName]
    if (style !== undefined && !(element.tagName === 'CODE' && element.parentElement?.tagName === 'PRE')) {
      element.setAttribute('style', style)
    }
  }
}

/** The text as it reads, which needs it laid out: line breaks come from what is a block. */
function readText(box: HTMLElement): string {
  const shown = box.cloneNode(true) as HTMLElement
  // Plain text has no bullets of its own, so a list keeps its markers as text.
  for (const item of shown.querySelectorAll('li')) {
    const list = item.parentElement
    let depth = 0
    for (let at = list?.parentElement; at != null && at !== shown; at = at.parentElement) if (at.tagName === 'LI') depth += 1
    const index = list === null ? 0 : [...list.children].filter((one) => one.tagName === 'LI').indexOf(item)
    const from = Number(list?.getAttribute('start') ?? 1)
    item.prepend(`${'    '.repeat(depth)}${list?.tagName === 'OL' ? `${String(from + index)}.` : '-'} `)
  }
  shown.style.cssText = 'position: fixed; left: -100000px; top: 0; width: 800px'
  document.body.append(shown)
  const text = shown.innerText.replace(/\n{3,}/g, '\n\n').trim()
  shown.remove()
  return text
}

/** Bold, italic or struck words, the marks kept off the spaces at either end, as Markdown requires. */
function marked(mark: string, words: string): string {
  const [, before = '', inner = '', after = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(words) ?? []
  return inner === '' ? words : `${before}${mark}${inner}${mark}${after}`
}

const block = (text: string): string => `\n\n${text}\n\n`
const settled = (text: string): string => text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()

function listOf(list: Element): string {
  const from = Number(list.getAttribute('start') ?? 1)
  return [...list.children].filter((item) => item.tagName === 'LI').map((item, at) => {
    const marker = list.tagName === 'OL' ? `${String(from + at)}.` : '-'
    // A nested list follows its item's words directly, so the list stays tight.
    const lines = settled(markdownOf(item)).replace(/\n\n(?=(?:-|\d+\.) )/g, '\n').split('\n')
    return `${marker} ${lines.map((line, n) => (n === 0 || line === '' ? line : `${' '.repeat(marker.length + 1)}${line}`)).join('\n')}`
  }).join('\n')
}

function tableOf(table: Element): string {
  const rows = [...table.querySelectorAll('tr')].map((row) => [...row.children].map((cell) => settled(markdownOf(cell)).replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|')))
  const width = Math.max(0, ...rows.map((row) => row.length))
  const line = (cells: readonly string[]): string => `| ${Array.from({ length: width }, (_, at) => cells[at] ?? '').join(' | ')} |`
  const [head, ...rest] = rows
  return head === undefined ? '' : [line(head), line(Array<string>(width).fill('---')), ...rest.map(line)].join('\n')
}

/** Markdown of the tidied structure: only the elements KEEP lets through reach here. */
function markdownOf(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/\s+/g, ' ')
  if (!(node instanceof Element)) return [...node.childNodes].map(markdownOf).join('')
  const inner = (): string => [...node.childNodes].map(markdownOf).join('')
  const tag = node.tagName
  if (tag === 'BR') return '\n'
  if (tag === 'STRONG' || tag === 'B') return marked('**', inner())
  if (tag === 'EM' || tag === 'I') return marked('*', inner())
  if (tag === 'DEL' || tag === 'S') return marked('~~', inner())
  if (tag === 'CODE') return `\`${node.textContent ?? ''}\``
  if (tag === 'PRE') return block(`\`\`\`\n${(node.textContent ?? '').replace(/\n$/, '')}\n\`\`\``)
  if (tag === 'A') return node.hasAttribute('href') ? `[${inner()}](${node.getAttribute('href') ?? ''})` : inner()
  if (/^H[1-6]$/.test(tag)) return block(`${'#'.repeat(Number(tag[1]))} ${settled(inner())}`)
  if (tag === 'HR') return block('---')
  if (tag === 'BLOCKQUOTE') return block(settled(inner()).split('\n').map((line) => (line === '' ? '>' : `> ${line}`)).join('\n'))
  if (tag === 'UL' || tag === 'OL') return block(listOf(node))
  if (tag === 'TABLE') return block(tableOf(node))
  if (tag === 'P' || tag === 'DIV') return block(inner())
  return inner()
}

function rich(box: HTMLElement): Rich {
  tidy(box)
  const text = readText(box)
  return { html: box.innerHTML, text, markdown: () => settled(markdownOf(box)) }
}

/**
 * What is selected inside `within`, with the elements it sits in, so text
 * selected inside a code block is still code and a list item still a list.
 */
export function richSelection(selection: Selection | null, within: HTMLElement): Rich | undefined {
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) return undefined
  const range = selection.getRangeAt(0)
  if (!within.contains(range.commonAncestorContainer)) return undefined
  const picked = range.cloneContents()
  for (const chrome of picked.querySelectorAll(CHROME)) chrome.remove()
  let held: Node = picked
  const start = range.commonAncestorContainer
  // Words taken out of one bullet are words, not a bullet: no whole item is in
  // the selection, so the list it sits in is left off and nothing prepends "- ".
  const inside = picked.querySelector('li') === null
  for (let at = start instanceof Element ? start : start.parentElement; at !== null && at !== within; at = at.parentElement) {
    if (inside && (at.tagName === 'LI' || at.tagName === 'UL' || at.tagName === 'OL')) continue
    const shell = at.cloneNode(false)
    shell.appendChild(held)
    held = shell
  }
  const box = document.createElement('div')
  box.append(held)
  return rich(box)
}

/** Whole elements as they are drawn, such as the pieces of one answer. */
export function richOf(elements: readonly Element[]): Rich {
  const box = document.createElement('div')
  for (const element of elements) {
    const copy = element.cloneNode(true) as Element
    for (const chrome of copy.querySelectorAll(CHROME)) chrome.remove()
    box.append(copy)
  }
  return rich(box)
}
