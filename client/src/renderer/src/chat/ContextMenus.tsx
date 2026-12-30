import { Fragment, useEffect, useRef, useState } from 'react'
import type { JSX } from 'react'
import { createPortal } from 'react-dom'

import { Icon } from '../ui/Icon'
import { Menu } from '../ui/Menu'
import { useBack } from '../phone-back'
import type { Choice } from '../ui/Menu'
import { ON_PHONE } from '../on-phone'
import { CopyButton } from './Code'

/** Where a right click opened a menu: the pointer, or the element itself when the keyboard opened it. */
export const menuAt = (event: React.MouseEvent): DOMRect =>
  event.clientX === 0 && event.clientY === 0 ? event.currentTarget.getBoundingClientRect() : new DOMRect(event.clientX, event.clientY, 0, 0)

const LINK_CHOICES: readonly Choice[] = [
  { value: 'open', label: 'Open' },
  { value: 'copy', label: 'Copy Link', divided: true },
  { value: 'markdown', label: 'Copy as Markdown' },
]

/** What a right click on a web link offers, the same wherever the link is. */
export function LinkMenu({ at, href, text, onClose }: { readonly at: DOMRect; readonly href: string; readonly text: string; readonly onClose: () => void }): JSX.Element {
  return (
    <Menu
      anchor={at}
      choices={LINK_CHOICES}
      onClose={onClose}
      onPick={(value) => {
        onClose()
        if (value === 'open') window.geckit.chat.openLink(href)
        else void navigator.clipboard.writeText(value === 'copy' ? href : `[${text === '' ? href : text}](${href})`)
      }}
    />
  )
}

/** A web link: its address on hover, and a right click to open or copy it. */
export function WebLink({ href, children }: { readonly href: string; readonly children: React.ReactNode }): JSX.Element {
  const [menu, setMenu] = useState<{ readonly at: DOMRect; readonly text: string }>()
  return (
    <>
      <a
        href={href}
        title={href}
        onClick={(event) => {
          event.preventDefault()
          window.geckit.chat.openLink(href)
        }}
        onContextMenu={(event) => {
          event.preventDefault()
          setMenu({ at: menuAt(event), text: event.currentTarget.textContent })
        }}
      >
        {children}
      </a>
      {menu === undefined ? null : <LinkMenu at={menu.at} href={href} text={menu.text} onClose={() => setMenu(undefined)} />}
    </>
  )
}

export const isWebLink = (href: string): boolean => /^(https?|mailto):/i.test(href)

// Trailing punctuation belongs to the sentence, not the address.
const URLS = /https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]]/g

function links(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = []
  let from = 0
  for (const found of text.matchAll(URLS)) {
    parts.push(text.slice(from, found.index), <WebLink key={found.index} href={found[0]}>{found[0]}</WebLink>)
    from = found.index + found[0].length
  }
  parts.push(text.slice(from))
  return parts
}

/** A table's rows as cells, the first as the header, with the web addresses in them drawn as links. */
export function TableRows({ rows }: { readonly rows: readonly (readonly string[])[] }): JSX.Element {
  return (
    <>
      <thead>
        <tr>{rows[0]?.map((cell, column) => <th key={column}><div className="table-cell">{links(cell)}</div></th>)}</tr>
      </thead>
      <tbody>
        {rows.slice(1).map((row, line) => (
          <tr key={line}>{row.map((cell, column) => <td key={column}><div className="table-cell">{links(cell)}</div></td>)}</tr>
        ))}
      </tbody>
    </>
  )
}

const counted = (count: number, one: string): string => `${String(count)} ${one}${count === 1 ? '' : 's'}`

/** What a table is called on its chip and over its popup: the header's cells, then how big it is. */
const tableNames = (rows: readonly (readonly string[])[]): { readonly name: string; readonly size: string } => ({
  name: rows[0]?.filter((cell) => cell !== '').join(', ') || 'Table',
  size: `${counted(Math.max(0, rows.length - 1), 'row')}, ${counted(rows[0]?.length ?? 0, 'column')}`,
})

/** A table over the window, as wide as it needs up to the window's edge, scrolled both ways inside. */
export function TablePopup({ rows, onClose }: { readonly rows: readonly (readonly string[])[]; readonly onClose: () => void }): JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  useBack(onClose, box)
  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [onClose])
  const { name, size } = tableNames(rows)
  return createPortal(
    <div className="dialog-scrim" onMouseDown={onClose}>
      <div ref={box} className="dialog table-dialog" role="dialog" aria-modal="true" aria-label={name} onMouseDown={(event) => event.stopPropagation()}>
        <header className="table-dialog-head">
          <div className="table-chip-text">
            <span className="table-chip-name">{name}</span>
            <span className="table-chip-size">{size}</span>
          </div>
          <button type="button" className="icon-button" aria-label="Close the table" title="Close" onClick={onClose}>
            <Icon name="close" size={14} />
          </button>
        </header>
        <div className="table-dialog-body prose">
          <TableBox>
            <TableRows rows={rows} />
          </TableBox>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** A table as a chip, as a file is in Slack: what it holds and how big, opened in a popup when pressed. */
export function TableChip({ rows, onRemove }: { readonly rows: readonly (readonly string[])[]; readonly onRemove?: () => void }): JSX.Element {
  const [open, setOpen] = useState(false)
  const { name, size } = tableNames(rows)
  return (
    <span className="table-chip">
      <button type="button" className="table-chip-open" title="Show the table" onClick={() => setOpen(true)}>
        <span className="table-chip-icon">
          <Icon name="table" size={16} />
        </span>
        <span className="table-chip-text">
          <span className="table-chip-name">{name}</span>
          <span className="table-chip-size">Table · {size}</span>
        </span>
      </button>
      {onRemove === undefined ? null : (
        <button type="button" className="icon-button table-chip-remove" aria-label="Take this table off" title="Take this table off" onClick={onRemove}>
          <Icon name="close" size={11} />
        </button>
      )}
      {open ? <TablePopup rows={rows} onClose={() => setOpen(false)} /> : null}
    </span>
  )
}

/** Plain text with the web addresses in it drawn as links, and the Markdown tables in it drawn as chips that open them. */
export function Linked({ text }: { readonly text: string }): JSX.Element {
  return (
    <>
      {tablesIn(text).map((part, index) =>
        typeof part === 'string' ? (
          <Fragment key={index}>{links(part)}</Fragment>
        ) : (
          <TableChip key={index} rows={part} />
        ),
      )}
    </>
  )
}

const PICTURE_CHOICES: readonly Choice[] = [
  { value: 'copy', label: 'Copy Image' },
  // A web view on the phone has nowhere to save a download to.
  ...(ON_PHONE ? [] : [{ value: 'save', label: 'Save Image As...' }]),
]

/** A picture as PNG, the one kind every clipboard takes. */
async function png(src: string): Promise<Blob> {
  const image = new Image()
  image.src = src
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  canvas.getContext('2d')?.drawImage(image, 0, 0)
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob === null ? reject(new Error('No picture')) : resolve(blob)), 'image/png'))
}

/** What a right click on a picture offers; `whole` gives it at full size, since the chat draws a smaller copy. */
export function PictureMenu({ at, whole, onClose }: { readonly at: DOMRect; readonly whole: () => Promise<string>; readonly onClose: () => void }): JSX.Element {
  return (
    <Menu
      anchor={at}
      choices={PICTURE_CHOICES}
      onClose={onClose}
      onPick={(value) => {
        onClose()
        void whole().then(async (src) => {
          if (value === 'copy') return navigator.clipboard.write([new ClipboardItem({ 'image/png': await png(src) })])
          const kind = /^data:image\/(\w+)/.exec(src)?.[1] ?? 'png'
          const link = document.createElement('a')
          link.href = src
          link.download = `picture.${kind === 'jpeg' ? 'jpg' : kind}`
          link.click()
        })
      }}
    />
  )
}

/** Right click on a picture: the menu's state and the handler that opens it. */
export function usePictureMenu(whole: () => Promise<string>): { readonly onContextMenu: (event: React.MouseEvent) => void; readonly menu: JSX.Element | null } {
  const [at, setAt] = useState<DOMRect>()
  return {
    onContextMenu: (event) => {
      event.preventDefault()
      setAt(menuAt(event))
    },
    menu: at === undefined ? null : <PictureMenu at={at} whole={whole} onClose={() => setAt(undefined)} />,
  }
}

/** A table's cells as text, a row each, the header row first. */
export const tableRows = (table: HTMLTableElement): string[][] =>
  Array.from(table.rows, (row) => Array.from(row.cells, (cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()))

/** Tab-separated, which every spreadsheet splits into cells on paste. */
export const asTsv = (rows: readonly (readonly string[])[]): string => rows.map((row) => row.join('\t')).join('\n')

export const asCsv = (rows: readonly (readonly string[])[]): string =>
  rows.map((row) => row.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(',')).join('\n')

export function asMarkdown(rows: readonly (readonly string[])[]): string {
  const line = (row: readonly string[]): string => `| ${row.map((cell) => cell.replace(/\|/g, '\\|')).join(' | ')} |`
  const [head = [], ...body] = rows
  return [line(head), line(head.map(() => '---')), ...body.map(line)].join('\n')
}

/** One line of a Markdown table split into its cells, on the bars a backslash does not escape. */
const cellsOf = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, '|'))

const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

/** Plain text cut into the Markdown tables in it, each as rows with the header first, and the text between them. */
export function tablesIn(text: string): (string | string[][])[] {
  const lines = text.split('\n')
  const parts: (string | string[][])[] = []
  let plain: string[] = []
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at] ?? ''
    const divider = lines[at + 1] ?? ''
    const head = cellsOf(line)
    if (!line.includes('|') || !divider.includes('|') || !DIVIDER.test(divider) || cellsOf(divider).length !== head.length) {
      plain.push(line)
      continue
    }
    // The blank lines around a table are its margin, not text.
    if (plain.at(-1) === '') plain.pop()
    if (plain.length > 0) parts.push(plain.join('\n'))
    plain = []
    const rows = [head]
    at += 2
    for (; at < lines.length && (lines[at] ?? '').includes('|') && (lines[at] ?? '').trim() !== ''; at++) {
      const cells = cellsOf(lines[at] ?? '')
      rows.push(head.map((_, index) => cells[index] ?? ''))
    }
    parts.push(rows)
    if (lines[at] !== '') at--
  }
  if (plain.length > 0) parts.push(plain.join('\n'))
  return parts
}

/** The table as HTML styled inline: Google Docs and mail read no stylesheet, and draw a bare table borderless and squeezed. */
export function pastedTable(table: HTMLTableElement): string {
  const copy = table.cloneNode(true) as HTMLTableElement
  copy.setAttribute('style', 'border-collapse: collapse; width: 100%')
  for (const cell of copy.querySelectorAll('th, td')) {
    cell.removeAttribute('class')
    cell.setAttribute('style', `border: 1px solid #c8c8c8; padding: 4px 8px; text-align: left; vertical-align: top${cell.tagName === 'TH' ? '; font-weight: bold; background: #f3f3f3' : ''}`)
  }
  return copy.outerHTML
}

/** Formatted for docs and mail, tab-separated for spreadsheets: each app takes the one it reads. */
function copyTable(table: HTMLTableElement): Promise<void> {
  return navigator.clipboard.write([
    new ClipboardItem({
      'text/html': new Blob([pastedTable(table)], { type: 'text/html' }),
      'text/plain': new Blob([asTsv(tableRows(table))], { type: 'text/plain' }),
    }),
  ])
}

const TABLE_CHOICES: readonly Choice[] = [
  { value: 'table', label: 'Copy Table' },
  { value: 'markdown', label: 'Copy as Markdown', divided: true },
  { value: 'csv', label: 'Copy as CSV' },
]

/** A table in an answer, with a button that copies it and a right click for the other formats. */
export function TableBox({ children }: { readonly children: React.ReactNode }): JSX.Element {
  const table = useRef<HTMLTableElement>(null)
  const [at, setAt] = useState<DOMRect>()
  return (
    <div
      className="prose-table-box"
      onContextMenu={(event) => {
        // A right click on a link in a cell keeps the link's own menu.
        if (event.defaultPrevented) return
        event.preventDefault()
        setAt(menuAt(event))
      }}
    >
      <div className="prose-table">
        <table ref={table}>{children}</table>
      </div>
      <CopyButton className="copy-table" title="Copy Table" copy={() => (table.current === null ? undefined : copyTable(table.current))} />
      {at === undefined ? null : (
        <Menu
          anchor={at}
          choices={TABLE_CHOICES}
          onClose={() => setAt(undefined)}
          onPick={(value) => {
            setAt(undefined)
            const shown = table.current
            if (shown === null) return
            if (value === 'table') void copyTable(shown)
            else void navigator.clipboard.writeText(value === 'csv' ? asCsv(tableRows(shown)) : asMarkdown(tableRows(shown)))
          }}
        />
      )}
    </div>
  )
}
