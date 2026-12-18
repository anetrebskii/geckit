import { createContext, useContext, useEffect, useState } from 'react'
import type { JSX } from 'react'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { Code } from './Code'
import { TableBox, WebLink, isWebLink } from './ContextMenus'
import { ProsePicture } from './ProsePicture'
import { pictureData, picturePath } from '../../../shared/pictures'
import { issuesIn } from '../../../shared/issues'
import { isRemote } from '../../../shared/hosts'
import { pathIn, pathOfLink, pathsIn } from '../../../shared/paths'
import { readSignIn } from '../../../shared/live-view'

/**
 * What the assistant said, drawn as the Markdown it wrote, tables and all.
 *
 * Built into React elements rather than into HTML, so nothing the assistant
 * echoes out of a file can become markup: a tag in the text is shown as the
 * text it is. Local pictures use the file bridge; remote pictures stay links.
 */

interface Node {
  type: string
  value?: string
  children?: Node[]
  data?: { hName: string; hProperties: { className: string[] } }
}

/** What pressing a file asks for. */
export type FileHow = 'open' | 'reveal' | 'menu'

export const OPENS = 'Open it. Cmd+click shows it in the Finder, right-click chooses what opens it.'
/** A file on a host has nothing here to reveal it in or hand it to: pressing it only reads it in this window. */
export const OPENS_ON_HOST = 'Open it, read here: a host has no Finder or application on this computer to open it in.'
/** What pressing a file promises, which differs for a project on a host. */
export const opensTitle = (root: string | undefined): string => (root !== undefined && isRemote(root) ? OPENS_ON_HOST : OPENS)

/** The project the paths in an answer are said from, and what pressing one does. */
export const Files = createContext<
  | {
      readonly root: string
      readonly onFile: (path: string, how: FileHow) => void
      /** The GitHub repository the project pushes to, which is what `#123` in an answer means. */
      readonly repo?: string
      /** The board's task with this number, which `T-142` in an answer opens; read when drawn, not kept. */
      readonly task?: (number: number) => { readonly id: string; readonly title: string } | undefined
      readonly onTask?: (id: string) => void
    }
  | undefined
>(undefined)

// Found once, a path stays found; one not there is asked again when it is next drawn or the window comes back to the front, as it may be written (or pulled) by then.
const there = new Set<string>()

function useThere(root: string | undefined, path: string): boolean {
  const key = `${root ?? ''}\n${path}`
  const [found, setFound] = useState<string | undefined>()
  useEffect(() => {
    if (root === undefined || there.has(key)) return
    let live = true
    const ask = (): void => {
      void window.geckit.chat.exists(root, path).then((is) => {
        if (!is) return
        there.add(key)
        window.removeEventListener('focus', ask)
        if (live) setFound(key)
      })
    }
    ask()
    window.addEventListener('focus', ask)
    return () => {
      live = false
      window.removeEventListener('focus', ask)
    }
  }, [root, path, key])
  return root !== undefined && (found === key || there.has(key))
}

/** A path the assistant wrote, drawn as a link when it is on disk. */
function Mention({
  path,
  code,
  children,
}: {
  readonly path: string
  readonly code: boolean
  readonly children: React.ReactNode
}): JSX.Element {
  const files = useContext(Files)
  const found = useThere(files?.root, path)
  const Tag = code ? 'code' : 'span'
  if (files === undefined || !found) return <Tag>{children}</Tag>
  return (
    <Tag
      className="file-link"
      role="link"
      tabIndex={0}
      title={opensTitle(files.root)}
      onClick={(event) => {
        // Letting go after selecting part of it is not a press.
        if (window.getSelection()?.isCollapsed === false) return
        files.onFile(path, event.metaKey ? 'reveal' : 'open')
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        files.onFile(path, 'menu')
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') files.onFile(path, 'open')
      }}
    >
      {children}
    </Tag>
  )
}

/** `#123` written about a project on GitHub, drawn as the link to it. */
function Issue({ said }: { readonly said: string }): JSX.Element {
  const files = useContext(Files)
  if (files?.repo === undefined) return <>{said}</>
  const href = `https://github.com/${files.repo}/issues/${said.slice(1)}`
  return (
    <a href={href} title={`${files.repo}${said} on GitHub`} onClick={open(href)}>
      {said}
    </a>
  )
}

/** `T-142` written about a task on this computer's board, drawn as the way to it; any other is plain text. */
function TaskLink({ said }: { readonly said: string }): JSX.Element {
  const files = useContext(Files)
  const found = files?.task?.(Number(said.slice(2)))
  if (found === undefined || files?.onTask === undefined) return <>{said}</>
  const onTask = files.onTask
  return (
    <button type="button" className="task-link" title={`Open ${said} ${found.title}`} onClick={() => onTask(found.id)}>
      {said}
    </button>
  )
}

const MENTION = 'mention'
const ISSUE = 'issue'
const TASK = 'task-ref'
const TASK_NUMBER = /\bT-\d+\b/g

/** Cuts `T-142` out of the sentences, as issues are. */
function tasksAsLinks() {
  const said = (text: string): Node[] => {
    const parts: Node[] = []
    let from = 0
    for (const found of text.matchAll(TASK_NUMBER)) {
      const at = found.index
      if (at > from) parts.push({ type: 'text', value: text.slice(from, at) })
      parts.push({ type: TASK, data: { hName: 'span', hProperties: { className: [TASK] } }, children: [{ type: 'text', value: found[0] }] })
      from = at + found[0].length
    }
    if (from < text.length) parts.push({ type: 'text', value: text.slice(from) })
    return parts
  }
  const walk = (node: Node): void => {
    if (node.children === undefined || ['link', 'linkReference', 'inlineCode', 'code', MENTION, ISSUE, TASK].includes(node.type)) return
    node.children = node.children.flatMap((child) => (child.type === 'text' && child.value !== undefined ? said(child.value) : [child]))
    for (const child of node.children) walk(child)
  }
  return walk
}

/** Cuts `#123` out of the sentences. Links and code are left as they are, as are the paths already cut out. */
function issuesAsLinks() {
  const said = (text: string): Node[] =>
    issuesIn(text).map((part) =>
      part.issue
        ? {
            type: ISSUE,
            data: { hName: 'span', hProperties: { className: [ISSUE] } },
            children: [{ type: 'text', value: part.text }],
          }
        : { type: 'text', value: part.text },
    )
  const walk = (node: Node): void => {
    if (node.children === undefined || ['link', 'linkReference', 'inlineCode', 'code', MENTION, ISSUE].includes(node.type)) {
      return
    }
    node.children = node.children.flatMap((child) =>
      child.type === 'text' && child.value !== undefined ? said(child.value) : [child],
    )
    for (const child of node.children) walk(child)
  }
  return walk
}

/** Cuts the paths out of the sentences, so each can be asked about on its own. Links and code are left as they are. */
function pathsAsMentions() {
  const said = (text: string): Node[] =>
    pathsIn(text).map((part) =>
      part.path
        ? {
            type: MENTION,
            data: { hName: 'span', hProperties: { className: [MENTION] } },
            children: [{ type: 'text', value: part.text }],
          }
        : { type: 'text', value: part.text },
    )
  const walk = (node: Node): void => {
    if (node.children === undefined || ['link', 'linkReference', 'inlineCode', 'code', MENTION].includes(node.type)) {
      return
    }
    node.children = node.children.flatMap((child) =>
      child.type === 'text' && child.value !== undefined ? said(child.value) : [child],
    )
    for (const child of node.children) walk(child)
  }
  return walk
}

function tagsAsText() {
  const walk = (node: Node): void => {
    if (node.type === 'html') node.type = 'text'
    for (const child of node.children ?? []) walk(child)
  }
  return walk
}

const open = (href: string | undefined) => (event: React.MouseEvent) => {
  event.preventDefault()
  if (href !== undefined) window.geckit.chat.openLink(href)
}

const COMPONENTS: Components = {
  a: ({ href, children }) => {
    const path = href === undefined ? undefined : pathOfLink(href)
    // A geckit: sign-in link carries what signs in, so it is not offered for copying.
    return path === undefined ? (
      href !== undefined && isWebLink(href) ? (
        <WebLink href={href}>{children}</WebLink>
      ) : (
        <a href={href} onClick={open(href)}>
          {children}
        </a>
      )
    ) : (
      <Mention path={path} code={false}>
        {children}
      </Mention>
    )
  },
  img: ({ src, alt }) => <ProsePicture src={typeof src === 'string' ? src : ''} alt={alt ?? ''} />,
  pre: ({ children }) => <Code>{children}</Code>,
  code: ({ className, children }) => {
    const path = typeof children === 'string' ? pathIn(children) : undefined
    return path === undefined ? (
      <code className={className}>{children}</code>
    ) : (
      <Mention path={path} code>
        {children}
      </Mention>
    )
  },
  span: ({ className, children }) => {
    if (className === MENTION && typeof children === 'string') {
      return (
        <Mention path={children} code={false}>
          {children}
        </Mention>
      )
    }
    if (className === ISSUE && typeof children === 'string') return <Issue said={children} />
    if (className === TASK && typeof children === 'string') return <TaskLink said={children} />
    return <span className={className}>{children}</span>
  },
  table: ({ children }) => <TableBox>{children}</TableBox>,
}

const PLUGINS = [remarkGfm, tagsAsText, pathsAsMentions, issuesAsLinks, tasksAsLinks]

/** Answers already made into elements, the newest kept, so a conversation opened again is not parsed again. */
const built = new Map<string, JSX.Element>()
const BUILT = 2000

export function Prose({ text }: { readonly text: string }): JSX.Element {
  let tree = built.get(text)
  built.delete(text)
  tree ??= Markdown({
    children: text,
    remarkPlugins: PLUGINS,
    components: COMPONENTS,
    urlTransform: (url, key) => {
      if (key === 'href' && url.startsWith('geckit:') && readSignIn(url) !== undefined) return url
      // A file:// link is opened as a file below, never navigated, so it is kept rather than emptied.
      if (key === 'href' && url.startsWith('file://')) return url
      if (key === 'src' && (picturePath(url) !== undefined || pictureData(url))) return url
      return defaultUrlTransform(url)
    },
  })
  if (text.length < 256 * 1024) built.set(text, tree)
  if (built.size > BUILT) built.delete(built.keys().next().value ?? '')
  return <div className="prose">{tree}</div>
}
