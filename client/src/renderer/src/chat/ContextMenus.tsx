import { useRef, useState } from 'react'
import type { JSX } from 'react'

import { Menu } from '../ui/Menu'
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

/** Plain text with the web addresses in it drawn as links. */
export function Linked({ text }: { readonly text: string }): JSX.Element {
  const parts: React.ReactNode[] = []
  let from = 0
  for (const found of text.matchAll(URLS)) {
    parts.push(text.slice(from, found.index), <WebLink key={found.index} href={found[0]}>{found[0]}</WebLink>)
    from = found.index + found[0].length
  }
  parts.push(text.slice(from))
  return <>{parts}</>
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
