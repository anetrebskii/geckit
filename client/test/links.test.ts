import { describe, expect, it } from 'vitest'

import { linkName, linksIn, shortUrl, workItem } from '../src/shared/links'
import type { SessionItem } from '../src/shared/api'

describe('the links in a conversation', () => {
  it('lists what was said, the newest first and each once, and leaves out what tools printed', () => {
    const items: SessionItem[] = [
      { kind: 'mine', id: 'm1', text: 'Look at https://github.com/twins-ai/Twins-AI/issues/3914.' },
      { kind: 'did', id: 'd1', what: 'Ran curl', detail: 'https://example.com/noise' },
      {
        kind: 'theirs',
        id: 't1',
        text: 'Opened [PR #199](https://github.com/akva-it/aqua-crm/pull/199) for [#3914](https://github.com/twins-ai/Twins-AI/issues/3914), CI at <https://github.com/akva-it/aqua-crm/actions/runs/35706022733>',
      },
    ]
    expect(linksIn(items)).toEqual([
      { url: 'https://github.com/akva-it/aqua-crm/pull/199', text: 'PR #199' },
      { url: 'https://github.com/twins-ai/Twins-AI/issues/3914', text: '#3914' },
      { url: 'https://github.com/akva-it/aqua-crm/actions/runs/35706022733' },
    ])
  })

  it('lists once the addresses the list would show alike', () => {
    const items: SessionItem[] = [
      { kind: 'mine', id: 'm1', text: 'See https://github.com/o/formula-builder/pull/2248 and https://site.com/p' },
      { kind: 'theirs', id: 't1', text: 'Done: https://github.com/o/formula-builder/pull/2248/files, https://site.com/p/#top' },
    ]
    expect(linksIn(items).map((link) => link.url)).toEqual(['https://github.com/o/formula-builder/pull/2248/files', 'https://site.com/p/#top'])
  })

  it('says an address without what every address has', () => {
    expect(shortUrl('https://www.example.com/')).toBe('example.com')
    expect(shortUrl('https://github.com/akva-it/aqua-crm/pull/199')).toBe('github.com/akva-it/aqua-crm/pull/199')
  })
})

describe('what a conversation is about', () => {
  it('is the first tracker link in its first message', () => {
    expect(workItem('Review https://github.com/twins-ai/Twins-AI/pull/3908 then https://linear.app/formula/issue/FOR-1067')).toEqual({
      label: '#3908',
      url: 'https://github.com/twins-ai/Twins-AI/pull/3908',
      says: 'twins-ai/Twins-AI pull request 3908',
    })
    expect(workItem('Take [FOR-1067](https://linear.app/formula/issue/FOR-1067/publish-the-design-system), then #3914')).toEqual({
      label: 'FOR-1067',
      url: 'https://linear.app/formula/issue/FOR-1067/publish-the-design-system',
      says: 'FOR-1067',
    })
    expect(workItem('See https://acme.atlassian.net/browse/OPS-12.')?.label).toBe('OPS-12')
    expect(workItem('https://github.com/twins-ai/Twins-AI/issues/3914#issuecomment-1')?.says).toBe('twins-ai/Twins-AI issue 3914')
  })

  it('is nothing where the message names no tracker item it can open', () => {
    expect(workItem('Fix #3914 and look at https://github.com/twins-ai/Twins-AI')).toBeUndefined()
  })
})

describe('what a link is called in the details panel', () => {
  it('names GitHub by repository and number, file or commit, whatever the Markdown said', () => {
    expect(linkName({ url: 'https://github.com/formula-ga/formula-builder/pull/4805/files', text: '#4805' })).toEqual({ name: 'formula-builder #4805', site: 'github.com', github: true })
    expect(linkName({ url: 'https://github.com/twins-ai/Twins-AI/issues/3914' }).name).toBe('Twins-AI #3914')
    expect(linkName({ url: 'https://github.com/a/geckit/blob/main/client/src/chat/Chat.tsx#L10' }).name).toBe('geckit › Chat.tsx')
    expect(linkName({ url: 'https://github.com/a/geckit/commit/d4bf57db1234567' }).name).toBe('geckit @ d4bf57d')
    expect(linkName({ url: 'https://github.com/a/geckit' }).name).toBe('a/geckit')
    expect(linkName({ url: 'https://github.com/a/geckit/actions/runs/123' }).name).toBe('geckit › 123')
  })

  it('names any other link by its Markdown, then the end of its path, then its site', () => {
    expect(linkName({ url: 'https://www.forumhouse.ru/auth/register', text: 'Sign up' })).toEqual({ name: 'Sign up', site: 'forumhouse.ru', github: false })
    expect(linkName({ url: 'https://www.forumhouse.ru/auth/register' }).name).toBe('register')
    expect(linkName({ url: 'http://localhost:5199/' })).toEqual({ name: 'localhost:5199', site: 'localhost:5199', github: false })
    expect(linkName({ url: 'https://geckit-signal.web.app/browser?view=5ffd' }).name).toBe('browser')
  })
})
