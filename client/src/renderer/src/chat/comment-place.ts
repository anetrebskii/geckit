import { type CommentPlace, nearest } from './comments'

const elementOf = (node: Node): Element | null => (node instanceof Element ? node : node.parentElement)
const flat = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ')
const short = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most).trimEnd()}…` : text)
const textFrom = (range: Range, set: (part: Range) => void): string => {
  const part = range.cloneRange()
  set(part)
  return part.toString()
}

/** The cells with selected words in them: a triple click ends its range at the start of the next cell, which has none. */
const cellsIn = (range: Range, table: HTMLTableElement): HTMLTableCellElement[] =>
  Array.from(table.querySelectorAll<HTMLTableCellElement>('td, th')).filter((cell) => {
    if (!range.intersectsNode(cell)) return false
    const part = document.createRange()
    part.selectNodeContents(cell)
    if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0) part.setStart(range.startContainer, range.startOffset)
    if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0) part.setEnd(range.endContainer, range.endOffset)
    return part.toString().trim() !== ''
  })

function cellSaid(cell: HTMLTableCellElement, table: HTMLTableElement): string {
  const row = cell.parentElement as HTMLTableRowElement
  const named = (what: string, number: number, name: string): string => `${what} ${String(number)}${name === '' ? '' : ` (“${short(name, 40)}”)`}`
  const column = named('column', cell.cellIndex + 1, flat(table.tHead?.rows[0]?.cells[cell.cellIndex]?.textContent).trim())
  return row.parentElement === table.tHead ? `the header of ${column}` : `${named('row', row.sectionRowIndex + 1, flat(row.cells[0]?.textContent).trim())}, ${column}`
}

const BLOCKS = 'li, p, pre, h1, h2, h3, h4, h5, h6'

/** What was said in one turn, without the sender's name over it. */
function wordsOf(item: Element): { readonly said: Element; readonly whole: Range } {
  const said = item.querySelector(':scope > .mine, :scope > .theirs') ?? item
  const whole = document.createRange()
  whole.selectNodeContents(said)
  const sender = said.querySelector(':scope > .mine-by')
  if (sender !== null) whole.setStartAfter(sender)
  return { said, whole }
}

/** How a message begins, read block by block: the text of a table's cells runs together without a space. */
function beginning(item: Element): string {
  const { said, whole } = wordsOf(item)
  const blocks = Array.from(said.querySelectorAll(`${BLOCKS}, td, th`)).filter((one) => one.querySelector(BLOCKS) === null)
  return short((blocks.length === 0 ? flat(whole.toString()) : blocks.map((one) => flat(one.textContent).trim()).join(' ')).trim(), 80)
}

/** What tells these words from the same words elsewhere: their message, heading, and cell or surrounding text. */
function around(range: Range, item: HTMLElement): Pick<CommentPlace, 'message' | 'whose' | 'later' | 'heading' | 'cell' | 'around'> {
  const at = elementOf(range.startContainer) ?? item
  const { said, whole } = wordsOf(item)
  const text = whole.toString()
  const heading = flat(Array.from(said.querySelectorAll('h1, h2, h3, h4, h5, h6')).filter((one) => !one.contains(at) && (one.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).at(-1)?.textContent).trim()
  const message = beginning(item)
  const kind = said.matches('.mine') ? 'mine' : said.matches('.theirs') ? 'theirs' : undefined
  // The end of a conversation is loaded first, so every later message is here to be counted, however old this one is.
  const later = kind === undefined ? 0 : Array.from(item.closest('.transcript')?.querySelectorAll(`[data-item]:has(> .${kind})`) ?? []).filter((one) => (item.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && beginning(one) === message).length
  const known = { message, ...(kind === undefined ? {} : { whose: kind === 'mine' ? 'user' as const : 'assistant' as const }), ...(later === 0 ? {} : { later }), ...(heading === '' ? {} : { heading: short(heading, 80) }) }

  const table = at.closest('table')
  const cells = table === null ? [] : cellsIn(range, table)
  const first = cells[0]
  const last = cells.at(-1)
  if (table !== null && first !== undefined && last !== undefined) {
    const tables = Array.from(said.querySelectorAll('table'))
    const which = tables.length > 1 ? `table ${String(tables.indexOf(table) + 1)} of ${String(tables.length)}, ` : ''
    return { ...known, cell: `${which}${first === last ? '' : 'from '}${cellSaid(first, table)}${first === last ? '' : ` to ${cellSaid(last, table)}`}` }
  }

  const words = range.toString()
  const block = at.closest(BLOCKS) ?? said
  const part = whole.cloneRange()
  if (block !== said) part.selectNodeContents(block)
  const before = flat(textFrom(part, (one) => { one.setEnd(range.startContainer, range.startOffset) }))
  const after = block.contains(range.endContainer) ? flat(textFrom(part, (one) => { one.setStart(range.endContainer, range.endOffset) })) : ''
  // A whole paragraph is all in the quote already.
  const context = before.trim() === '' && after.trim() === '' ? [] : [`“${before.length > 60 ? '…' : ''}${before.slice(-60)}[${short(flat(words).trim(), 80)}]${short(after, 60)}”`]
  // The same sentence can be there twice as well.
  const times = words === '' ? 0 : text.split(words).length - 1
  const nth = times < 2 ? [] : [`occurrence ${String(textFrom(whole, (one) => { one.setEnd(range.startContainer, range.startOffset) }).split(words).length)} of ${String(times)} in that message`]
  const near = [...context, ...nth].join(', ')
  return { ...known, ...(near === '' ? {} : { around: near }) }
}

/** Where a selection stands, kept so the same words can be found again once the transcript is drawn anew. */
export function placeOf(range: Range): CommentPlace | undefined {
  const item = elementOf(range.startContainer)?.closest<HTMLElement>('[data-item]')
  const id = item?.dataset.item
  if (item == null || id === undefined) return undefined
  const lead = document.createRange()
  lead.setStart(item, 0)
  lead.setEnd(range.startContainer, range.startOffset)
  return { item: id, words: range.toString(), from: lead.toString().length, ...around(range, item) }
}

/** The same words in the transcript as it is drawn now, or nothing when they are not in it any more. */
export function rangeOf(box: HTMLElement, place: CommentPlace): Range | undefined {
  const item = box.querySelector(`[data-item="${CSS.escape(place.item)}"]`)
  if (item === null) return undefined
  // A selection may run on into the messages after the one it began in.
  const most = (item.textContent ?? '').length + place.words.length
  const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  walk.currentNode = item
  const nodes: Text[] = []
  let text = ''
  while (text.length < most && walk.nextNode() !== null) {
    const node = walk.currentNode as Text
    nodes.push(node)
    text += node.data
  }
  const start = nearest(text, place.words, place.from)
  if (start === undefined) return undefined
  const end = start + place.words.length
  const range = document.createRange()
  let passed = 0
  for (const node of nodes) {
    const past = passed + node.data.length
    if (start >= passed && start < past) range.setStart(node, start - passed)
    if (end > passed && end <= past) {
      range.setEnd(node, end - passed)
      return range
    }
    passed = past
  }
  return undefined
}
