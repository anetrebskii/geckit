import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
vi.stubGlobal('window', {})
const { Linked, asMarkdown, tablesIn } = await import('../src/renderer/src/chat/ContextMenus')
const { keepTable, namedTables, withPictures, withTables } = await import('../src/renderer/src/chat/paste')

describe('withPictures', () => {
  it('names each carried picture where it was and drops the ones not carried', () => {
    expect(withPictures('\nIntro\n\uE0000\uE000\nMiddle \uE0001\uE000 end\uE0002\uE000\n', ['[Image #2]', undefined, '[Image #3]'])).toBe(
      'Intro\n[Image #2]\nMiddle  end[Image #3]',
    )
  })
})

describe('tablesIn', () => {
  it('cuts out a table pasted between lines of text, with the blank lines around it', () => {
    const table = asMarkdown([
      ['Name', 'Plan'],
      ['a | b', ''],
      ['c', 'Pro'],
    ])
    expect(tablesIn(`Compare these:\n\n${table}\n\nWhich is cheaper?`)).toEqual([
      'Compare these:',
      [
        ['Name', 'Plan'],
        ['a | b', ''],
        ['c', 'Pro'],
      ],
      'Which is cheaper?',
    ])
  })

  it('keeps text right under a table and pads short rows', () => {
    expect(tablesIn('| a | b |\n|---|:-:|\n| 1 |\nthanks')).toEqual([
      [
        ['a', 'b'],
        ['1', ''],
      ],
      'thanks',
    ])
  })

  it('leaves text with bars but no divider alone', () => {
    expect(tablesIn('a | b\n---\nc')).toEqual(['a | b\n---\nc'])
    expect(tablesIn('plain')).toEqual(['plain'])
  })
})

describe('Linked with a table', () => {
  it('draws the table as a chip naming its header and size', () => {
    const html = renderToStaticMarkup(createElement(Linked, { text: 'See\n\n| Site | |\n| --- | --- |\n| https://a.io | 1 |' }))
    expect(html).toContain('See<span class="table-chip">')
    expect(html).toContain('<span class="table-chip-name">Site</span><span class="table-chip-size">Table · 1 row, 2 columns</span>')
  })
})

describe('table names in the field', () => {
  it('writes each named table out as Markdown on lines of its own when sent', () => {
    const first = keepTable([['a', 'b'], ['1', '2']])
    const second = keepTable([['c', 'd'], ['3', '4']])
    const draft = `Compare ${first} with\n${second} please [Table #999]`
    expect(namedTables(draft).map((one) => one.name)).toEqual([first, second])
    expect(withTables(draft)).toBe(
      'Compare\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nwith\n\n| c | d |\n| --- | --- |\n| 3 | 4 |\n\nplease [Table #999]',
    )
    expect(withTables('no tables  here ')).toBe('no tables  here ')
  })
})
