import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { pictureData, picturePath } from '../src/shared/pictures'
vi.stubGlobal('window', {})
const { Files, Prose } = await import('../src/renderer/src/chat/Prose')

describe('links in answers', () => {
  it('keeps valid sign-in links and filters other GeckIt URLs', () => {
    const url = 'geckit://signin?computer=remote&profile=cws-publisher&t=fixture_token_123456'
    const html = renderToStaticMarkup(createElement(Prose, {
      text: `[Sign in](${url}) [Pair](geckit://pair) [Invalid](geckit://signin?profile=example)`,
    }))
    expect(html).toContain(`href="${url.replaceAll('&', '&amp;')}"`)
    expect(html).not.toContain('href="geckit://pair')
    expect(html).not.toContain('href="geckit://signin?profile=')
  })
  it('opens a file:// link as a file instead of emptying it', () => {
    const html = renderToStaticMarkup(createElement(Prose, { text: '**[Report](file:///Users/a/report%20one.html)**' }))
    expect(html).not.toContain('<a')
    expect(html).toContain('<span>Report</span>')
  })
})

describe('pictures in answers', () => {
  it.each([['E:/probes/screen.png', 'E:/probes/screen.png'], ['file:///E:/screen%20one.png', 'E:/screen one.png'], ['/E:/screen.png', 'E:/screen.png'], ['/tmp/screen.png', '/tmp/screen.png'], ['shots/one.png', 'shots/one.png']])('accepts local path %s', (src, expected) => expect(picturePath(src)).toBe(expected))
  it.each(['https://example.com/image.png', '//example.com/image.png', 'javascript:alert(1)', 'data:text/html;base64,aGVsbG8='])('does not read a remote or executable source %s', (src) => expect(picturePath(src)).toBeUndefined())
  it('draws inline image data and preserves external pictures as links', () => {
    const local = renderToStaticMarkup(createElement(Prose, { text: '![Screen](data:image/png;base64,aGVsbG8=)' }))
    expect(local).toContain('<img')
    expect(local).toContain('src="data:image/png;base64,aGVsbG8="')
    const remote = renderToStaticMarkup(createElement(Prose, { text: '![Remote](https://example.com/screen.png)' }))
    expect(remote).not.toContain('<img')
    expect(remote).toContain('href="https://example.com/screen.png"')
  })
  it('preserves Windows picture paths through Markdown URL filtering', () => {
    const html = renderToStaticMarkup(createElement(Prose, { text: '![Screen](E:/probes/screen.png)' }))
    expect(html).toContain('href="E:/probes/screen.png"')
  })
  it('keeps executable markup and SVG data out of the image viewer', () => {
    expect(pictureData('data:image/svg+xml;base64,aGVsbG8=')).toBe(false)
    const html = renderToStaticMarkup(createElement(Prose, { text: '<script>alert(1)</script>\n\n![bad](javascript:alert)' }))
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('href="javascript:')
    expect(html).not.toContain('<img')
  })
})

describe('task numbers in answers', () => {
  it('opens a task said as T-142 and leaves a number that is no task here, or one in code, as text', () => {
    const value = { root: '/p', onFile: () => undefined, task: (number: number) => (number === 142 ? { id: 'a', title: 'Write tests' } : undefined), onTask: () => undefined }
    const html = renderToStaticMarkup(createElement(Files.Provider, { value }, createElement(Prose, { text: 'After T-142, not T-9 or `T-142`.' })))
    expect(html.match(/class="task-link"/g)).toHaveLength(1)
    expect(html).toContain('title="Open T-142 Write tests"')
    expect(html).toContain('T-9')
    expect(html).toContain('<code>T-142</code>')
  })
})
