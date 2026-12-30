import type { SessionImage } from '../../../shared/api'
import { asImage, canShow } from '../pictures'
import { asMarkdown, tableRows } from './ContextMenus'

/**
 * The cells of a table pasted from a spreadsheet, a document or a page, read from the clipboard's HTML. Only when the
 * paste is that one table, of at least two rows and two columns: one cell, or a table inside other text, stays text.
 */
export function pastedRows(html: string): string[][] | undefined {
  if (!/<table/i.test(html)) return undefined
  const page = new DOMParser().parseFromString(html, 'text/html')
  for (const unseen of page.querySelectorAll('style, script, meta, title')) unseen.remove()
  const tables = page.querySelectorAll('table')
  const table = tables[0]
  const words = (node: Node): string => (node.textContent ?? '').replace(/\s+/g, '')
  if (tables.length !== 1 || table === undefined || words(page.body) !== words(table)) return undefined
  const rows = tableRows(table)
  // Merged cells leave rows short; Markdown wants every row as wide as the header.
  const width = Math.max(...rows.map((row) => row.length))
  return rows.length < 2 || width < 2 ? undefined : rows.map((row) => [...row, ...Array<string>(width - row.length).fill('')])
}

/** Stands where a picture was in the pasted text until it has its name; a private-use character no page writes. */
const MARK = '\uE000'
const MARKS = /\uE000(\d+)\uE000/g

/** What is dropped before the text is read: what draws nothing, or would load or run something once on the page. */
const UNSEEN = 'script, style, link, meta, title, iframe, frame, frameset, object, embed, template, noscript, svg, math, video, audio'

/** An image drawn this small is an icon, an emoji or an avatar, not a picture worth sending. */
const ICON = 48

/**
 * A pasted page or document read as its text, with a mark where each picture was, and the pictures' addresses, up to
 * `most`. Undefined when it holds no picture that can be read, so the paste goes in as the clipboard's own text.
 */
export function pastedPictures(html: string, most: number): { readonly text: string; readonly sources: readonly string[] } | undefined {
  if (!/<img/i.test(html)) return undefined
  const page = new DOMParser().parseFromString(html, 'text/html')
  for (const unseen of page.querySelectorAll(UNSEEN)) unseen.remove()
  const sources: string[] = []
  for (const picture of page.querySelectorAll('img')) {
    const src = picture.getAttribute('src') ?? ''
    const drawn = Math.min(Number(picture.getAttribute('width') ?? ICON), Number(picture.getAttribute('height') ?? ICON))
    const wanted = sources.length < most && !(drawn < ICON) && (/^https?:\/\//i.test(src) || /^data:image\/[\w.+-]+;base64,/i.test(src))
    picture.replaceWith(wanted ? `${MARK}${String(sources.push(src) - 1)}${MARK}` : '')
  }
  if (sources.length === 0) return undefined
  // Bare elements: no handler, address or style of the pasted page comes onto this one.
  for (const element of page.body.querySelectorAll('*')) for (const name of element.getAttributeNames()) element.removeAttribute(name)
  // innerText reads paragraphs and line breaks as they are laid out, which it does only for an element on the page.
  const box = document.createElement('div')
  box.setAttribute('aria-hidden', 'true')
  box.style.cssText = 'position: fixed; left: -10000px; top: 0; width: 800px; opacity: 0; pointer-events: none'
  box.append(...document.importNode(page.body, true).childNodes)
  document.body.append(box)
  const text = box.innerText
  box.remove()
  return { text, sources }
}

/** The pasted text with each picture's name, `[Image #n]`, where it was; a picture not carried leaves nothing. */
export const withPictures = (text: string, names: readonly (string | undefined)[]): string =>
  text.replace(MARKS, (_all, at: string) => names[Number(at)] ?? '').trim()

const fileOf = (media: string, base64: string): File => new File([Uint8Array.from(atob(base64), (one) => one.charCodeAt(0))], 'picture', { type: media })

/** One pasted picture, read and drawn down for sending: from the page itself when it is inline, else by this computer. */
export async function pastedPicture(src: string, read: ((url: string) => Promise<SessionImage | undefined>) | undefined): Promise<SessionImage | undefined> {
  const inline = /^data:(image\/[\w.+-]+);base64,(.*)$/is.exec(src)
  const got = inline !== null ? { media: inline[1] ?? '', data: inline[2] ?? '' } : await read?.(src).catch(() => undefined)
  const file = got === undefined ? undefined : fileOf(got.media.toLowerCase(), got.data)
  return file === undefined || !canShow(file) ? undefined : asImage(file).catch(() => undefined)
}

/**
 * Tables pasted in this window, by the number their `[Table #n]` carries in the field. The field shows the short name,
 * and the message gets the table back as Markdown when it is sent.
 * shortcut: held in this window only, so a draft kept past a restart or opened in another window keeps the bare name;
 * move it into the draft's own state if that comes up.
 */
const pasted = new Map<number, string[][]>()
const NAMED = /\[Table #(\d+)\]/g

/** Keeps a pasted table and gives the name that stands for it in the field. */
export function keepTable(rows: string[][]): string {
  const number = pasted.size + 1
  pasted.set(number, rows)
  return `[Table #${String(number)}]`
}

/** The tables a draft names that this window holds, in the order they are named. */
export function namedTables(text: string): { readonly name: string; readonly rows: string[][] }[] {
  if (!text.includes('[Table #')) return []
  return [...text.matchAll(NAMED)].flatMap((found) => {
    const rows = pasted.get(Number(found[1]))
    return rows === undefined ? [] : [{ name: found[0], rows }]
  })
}

/** The draft with each table it names written out as Markdown, on lines of its own, a blank line apart from the text. */
export function withTables(text: string): string {
  if (namedTables(text).length === 0) return text
  const written = text.replace(/[ \t]*\n*[ \t]*\[Table #(\d+)\][ \t]*\n*/g, (found, number: string) => {
    const rows = pasted.get(Number(number))
    return rows === undefined ? found : `\n\n${asMarkdown(rows)}\n\n`
  })
  return written.trim()
}
