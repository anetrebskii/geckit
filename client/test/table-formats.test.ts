import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('window', {})
const { asCsv, asMarkdown, asTsv } = await import('../src/renderer/src/chat/ContextMenus')

const rows = [
  ['Name', 'Note'],
  ['Acme, Inc.', 'said "yes"'],
  ['a|b', 'plain'],
]

describe('table formats', () => {
  it('copies tab-separated for spreadsheets', () => {
    expect(asTsv(rows)).toBe('Name\tNote\nAcme, Inc.\tsaid "yes"\na|b\tplain')
  })

  it('quotes CSV cells holding commas or quotes', () => {
    expect(asCsv(rows)).toBe('Name,Note\n"Acme, Inc.","said ""yes"""\na|b,plain')
  })

  it('escapes pipes in Markdown and puts the divider under the header', () => {
    expect(asMarkdown(rows)).toBe('| Name | Note |\n| --- | --- |\n| Acme, Inc. | said "yes" |\n| a\\|b | plain |')
  })
})
