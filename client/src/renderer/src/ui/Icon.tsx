import { providerIconPath } from '../../../shared/providers'

/**
 * Every glyph in the application, drawn on one 16x16 grid at one weight.
 *
 * Colour comes from the parent through `currentColor`, so an icon is never
 * given a fill of its own and never carries the accent by itself.
 */

const PATHS: Record<string, string> = {
  claude: 'M8 2v12M2 8h12M3.8 3.8l8.4 8.4M3.8 12.2l8.4-8.4M5.7 2.5l4.6 11M2.5 5.7l11 4.6M2.5 10.3l11-4.6M5.7 13.5l4.6-11',
  codex: 'M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1ZM5 5.5 7.5 8 5 10.5M9 10.5h2',
  spellcheck: 'M2.5 12 5.5 4l3 8M3.6 9.3h3.8M9.5 10.6l1.6 1.7L14 8.3',
  mic: 'M8 2.5a2 2 0 0 1 2 2v3.5a2 2 0 0 1-4 0V4.5a2 2 0 0 1 2-2ZM4 8a4 4 0 0 0 8 0M8 12v2',
  chat: 'M13.5 9a2 2 0 0 1-2 2H6.2L3 13.5V4.5a2 2 0 0 1 2-2h6.5a2 2 0 0 1 2 2Z',
  settings: 'M6.82 3.76L7.03 2.18A5.9 5.9 0 0 1 8.97 2.18L9.18 3.76A4.4 4.4 0 0 1 10.17 4.17L11.43 3.2A5.9 5.9 0 0 1 12.8 4.57L11.83 5.83A4.4 4.4 0 0 1 12.24 6.82L13.82 7.03A5.9 5.9 0 0 1 13.82 8.97L12.24 9.18A4.4 4.4 0 0 1 11.83 10.17L12.8 11.43A5.9 5.9 0 0 1 11.43 12.8L10.17 11.83A4.4 4.4 0 0 1 9.18 12.24L8.97 13.82A5.9 5.9 0 0 1 7.03 13.82L6.82 12.24A4.4 4.4 0 0 1 5.83 11.83L4.57 12.8A5.9 5.9 0 0 1 3.2 11.43L4.17 10.17A4.4 4.4 0 0 1 3.76 9.18L2.18 8.97A5.9 5.9 0 0 1 2.18 7.03L3.76 6.82A4.4 4.4 0 0 1 4.17 5.83L3.2 4.57A5.9 5.9 0 0 1 4.57 3.2L5.83 4.17A4.4 4.4 0 0 1 6.82 3.76ZM8 9.9a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8Z',
  close: 'M4 4l8 8M12 4l-8 8',
  compose: 'M8 3H4a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V8M11.7 2.3a1 1 0 0 1 1.4 1.4L8.5 8.3 6.5 9l.7-2Z',
  globe: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2ZM2 8h12M8 2c1.7 1.6 2.5 3.6 2.5 6S9.7 12.4 8 14M8 2C6.3 3.6 5.5 5.6 5.5 8s.8 4.4 2.5 6',
  phone: 'M5.5 1.5h5a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1ZM7 12.5h2',
  display: 'M2.5 3h11a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM5.5 14h5M8 11.5V14',
  photo: 'M3 3.5h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1ZM2.5 11l3.2-3.2 2.6 2.6 2-2 3.2 3.2M10.5 6.2h.01',
  paperclip: 'M10.8 5.2 6 10a1.5 1.5 0 0 1-2.1-2.1l5.2-5.2a2.7 2.7 0 0 1 3.8 3.8l-6 6a3.8 3.8 0 0 1-5.4-5.4l5-5',
  undo: 'M3 8h7a3 3 0 0 1 0 6H6M3 8l3-3M3 8l3 3',
  copy: 'M6 6h6.5a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM10.5 4.5V3.5a1 1 0 0 0-1-1H3.5a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h1',
  check: 'M3 8.5 6.5 12 13 4.5',
  down: 'M4 6.5 8 10.5 12 6.5',
  up: 'M4 9.5 8 5.5 12 9.5',
  updown: 'M5 6 8 3l3 3M5 10l3 3 3-3',
  right: 'M6.5 4 10.5 8 6.5 12',
  left: 'M9.5 4 5.5 8 9.5 12',
  collapse: 'M5.5 2.5 8 5l2.5-2.5M5.5 13.5 8 11l2.5 2.5M3.5 8h9',
  expand: 'M5.5 5 8 2.5 10.5 5M5.5 11 8 13.5l2.5-2.5M3.5 8h9',
  plus: 'M8 3.5v9M3.5 8h9',
  minus: 'M3.5 8h9',
  home: 'M2.8 7.4 8 3l5.2 4.4M4.3 6.2v6.3a.8.8 0 0 0 .8.8h2V10h1.8v3.3h2a.8.8 0 0 0 .8-.8V6.2',
  folder: 'M2.5 4.5a1 1 0 0 1 1-1h2.8l1.5 1.7h4.7a1 1 0 0 1 1 1v6.3a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1Z',
  file: 'M5 2.5h3.8L12 5.7v6.8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1ZM8.5 2.5V6H12',
  search: 'M7 11.25a4.25 4.25 0 1 0 0-8.5 4.25 4.25 0 0 0 0 8.5ZM10.1 10.1l3.15 3.15',
  stop: 'M6 4.5h4A1.5 1.5 0 0 1 11.5 6v4a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 10V6A1.5 1.5 0 0 1 6 4.5Z',
  send: 'M8 13V3.5M8 3.5 4 7.5M8 3.5l4 4',
  play: 'M5.5 3.8v8.4a.6.6 0 0 0 .9.5l6.6-4.2a.6.6 0 0 0 0-1L6.4 3.3a.6.6 0 0 0-.9.5Z',
  trash: 'M3 4.5h10M6.2 4.5V3.2a.7.7 0 0 1 .7-.7h2.2a.7.7 0 0 1 .7.7v1.3M4.6 4.5l.7 8.2a1 1 0 0 0 1 .9h3.4a1 1 0 0 0 1-.9l.7-8.2',
  terminal: 'M3 4.5 6.5 8 3 11.5M8 12h5',
  tmux: 'M3 2.5h10a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1ZM3 5h10M8 5v8M4.5 3.8h.01M6.5 3.8h.01',
  more: 'M3.5 8m-1.15 0a1.15 1.15 0 1 0 2.3 0 1.15 1.15 0 1 0 -2.3 0M8 8m-1.15 0a1.15 1.15 0 1 0 2.3 0 1.15 1.15 0 1 0 -2.3 0M12.5 8m-1.15 0a1.15 1.15 0 1 0 2.3 0 1.15 1.15 0 1 0 -2.3 0',
  sliders: 'M2.5 4.5h11M2.5 11.5h11M5.5 2.5v4M10.5 9.5v4',
  sort: 'M3 4.5h10M3 8h7M3 11.5h4',
  board: 'M2.5 3.5h3.4v9H2.5zM6.3 3.5h3.4v6H6.3zM10.1 3.5h3.4v7.5h-3.4z',
  over: 'M2.5 2.5h11v11h-11zM5.5 5.5h5v5h-5z',
  below: 'M2.5 2.5h11v3.5h-11zM2.5 8.5h11v5h-11z',
  list: 'M2.5 4.5h11M2.5 8h11M2.5 11.5h11',
  sidebar: 'M2.5 3.5h11v9h-11zM9.5 3.5v9',
  spinner: 'M8 2.5a5.5 5.5 0 1 0 5.5 5.5',
  refresh: 'M13.4 8a5.4 5.4 0 1 1-5.4-5.4c1.51 0 2.96.6 4.04 1.64L13.4 5.6M13.4 2.6v3h-3',
  quote: 'M3 11.5c1.7-.5 2.6-1.8 2.6-3.7V4.5H3v3.3h2.6M9.4 11.5c1.7-.5 2.6-1.8 2.6-3.7V4.5H9.4v3.3H12',
  branch: 'M4.4 2.6v7.2M11.6 6.2a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6ZM4.4 13.4a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6ZM11.6 6.2a5.4 5.4 0 0 1-5.4 5.4',
  // A child task: an arrow going under, and a plus for making one; branch stays git's.
  child: 'M2.5 5.5v3a2.5 2.5 0 0 0 2.5 2.5h3.5M6.5 8.5l2.5 2.5-2.5 2.5M11.5 1.5v6M8.5 4.5h6',
  ahead: 'M8 12.5v-9M4.5 7 8 3.5 11.5 7',
  behind: 'M8 3.5v9M4.5 9 8 12.5 11.5 9',
  bolt: 'M9 2.5 4 9h4l-1 4.5L12 7H8Z',
  clock: 'M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM8 5v3.2l2.2 1.4',
  week: 'M2.5 3.5h11v9h-11zM2.5 6h11M6.2 6v6.5M9.8 6v6.5',
  calendar: 'M2.5 3.5h11v9h-11zM2.5 6h11M5.5 2v2.5M10.5 2v2.5M5 8.5h1M7.5 8.5h1M10 8.5h1M5 10.5h1M7.5 10.5h1',
  manager: 'M8 7a2.25 2.25 0 1 0 0-4.5A2.25 2.25 0 0 0 8 7ZM3.5 13.5c0-2.5 2-4.5 4.5-4.5s4.5 2 4.5 4.5M8 9l-.8 1.6L8 13l.8-2.4Z',
  team: 'M6 7.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM2.5 13c0-2 1.6-3.5 3.5-3.5S9.5 11 9.5 13M10.5 7.3a1.8 1.8 0 1 0 0-3.6M11.5 9.7c1.2.4 2 1.5 2 3.3',
  checklist: 'M2.5 4.5l1 1 2-2M7.5 4.5h6M2.5 8.5l1 1 2-2M7.5 8.5h6M3 12.5h2M7.5 12.5h6',
  key: 'M10 2.8a3.2 3.2 0 1 1-2.6 5.1L3 12.3V14h2v-1.5h1.5V11L8 9.5M10.6 5.4h.01',
  menu: 'M2.5 4.5h11M2.5 8h11M2.5 11.5h11',
  server: 'M3.5 2.5h9a1 1 0 0 1 1 1v2.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1ZM3.5 9.5h9a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1ZM5 4.75h.01M5 11.5h.01',
  keyboard: 'M3 4h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM4.6 6.6h.5M7.75 6.6h.5M10.9 6.6h.5M5.8 9.4h4.4',
  'keyboard-hide': 'M3 2.5h10a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1ZM4.6 4.9h.5M7.75 4.9h.5M10.9 4.9h.5M5.8 7.3h4.4M6 11.8l2 1.9 2-1.9',
  tag: 'M2.5 3.5v3.6a1 1 0 0 0 .3.7l5.9 5.9a1 1 0 0 0 1.4 0l3.1-3.1a1 1 0 0 0 0-1.4L7.3 3.3a1 1 0 0 0-.7-.3H3a.5.5 0 0 0-.5.5ZM5.2 5.7h.01',
  pin: 'M5.5 2.5h5M6.5 2.5v4L4.5 9.5h7l-2-3v-4M8 9.5v4',
  star: 'M8.00 2.70L9.50 6.44L13.52 6.71L10.43 9.29L11.41 13.19L8.00 11.05L4.59 13.19L5.57 9.29L2.48 6.71L6.50 6.44Z',
  eye: 'M1.8 8s2.3-4.3 6.2-4.3S14.2 8 14.2 8s-2.3 4.3-6.2 4.3S1.8 8 1.8 8ZM8 9.9a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8Z',
  hidden: 'M1.8 8s2.3-4.3 6.2-4.3S14.2 8 14.2 8s-2.3 4.3-6.2 4.3S1.8 8 1.8 8ZM8 9.9a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8ZM3 13 13 3',
  pencil: 'M10.4 3.3a1.5 1.5 0 0 1 2.2 2.1l-7 7-2.9.8.8-2.9ZM9.2 4.5l2.2 2.2',
  blocked: 'M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM4.1 4.1l7.8 7.8',
  done: 'M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM5.6 8.1l1.7 1.8 3.2-3.6',
  archived: 'M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM5.5 8h5',
  todo: 'M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM8 5v3l2 1.3',
  progress: 'M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM8 5a3 3 0 0 1 0 6Z',
  goal: 'M8 13.8a5.8 5.8 0 1 0 0-11.6 5.8 5.8 0 0 0 0 11.6ZM8 10.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  scan: 'M2.5 5.5v-2a1 1 0 0 1 1-1h2M10.5 2.5h2a1 1 0 0 1 1 1v2M13.5 10.5v2a1 1 0 0 1-1 1h-2M5.5 13.5h-2a1 1 0 0 1-1-1v-2M5 8h6',
  info: 'M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM8 7.3v4M8 4.9h.01',
  external: 'M9.5 2.5h4v4M13.5 2.5 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3',
  discord: 'M5.6 3.6c-1 .2-2 .5-2.9 1C1.8 6.6 1.4 8.9 1.6 11.6c1 .8 2.1 1.4 3.3 1.7l.8-1.4M10.4 3.6c1 .2 2 .5 2.9 1 .9 2 1.3 4.3 1.1 7-1 .8-2.1 1.4-3.3 1.7l-.8-1.4M5.6 3.6l.4.8c1.3-.3 2.7-.3 4 0l.4-.8M4.6 11.2c2.2 1 4.6 1 6.8 0M6 8.6h.01M10 8.6h.01',
  telegram: 'M14 2.6 1.9 7.3c-.5.2-.5.9 0 1l3 1 1.2 3.7c.1.4.6.5.9.2l1.7-1.6 3 2.2c.4.3.9.1 1-.4L14.6 3.2c.1-.4-.3-.8-.6-.6ZM4.9 9.3l6.6-4.2-4.9 4.8-.4 2.6',
  slack: 'M6 2.5 4.6 13.5M11.4 2.5 10 13.5M2.8 6h11M2.2 10h11',
  unlink: 'M8.9 4.3l1-1a2.6 2.6 0 0 1 3.7 3.7l-1 1M7.1 11.7l-1 1a2.6 2.6 0 0 1-3.7-3.7l1-1M5.5 2.5v1.8M2.5 5.5h1.8M10.5 13.5v-1.8M13.5 10.5h-1.8',
  link: 'M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2.1-2.1a2.6 2.6 0 0 0-3.7-3.7l-.8.8M9.4 6.6a2.6 2.6 0 0 0-3.7 0L3.6 8.7a2.6 2.6 0 0 0 3.7 3.7l.8-.8',
  select: 'M4 2.5h8a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 12V4A1.5 1.5 0 0 1 4 2.5ZM5.6 8.1l1.7 1.8 3.2-3.6',
}

const FILLED = new Set(['stop', 'more'])

export const hasIcon = (name: string): boolean => PATHS[name] !== undefined || providerIconPath(name) !== undefined

export function Icon({
  name,
  size = 14,
  className,
}: {
  readonly name: keyof typeof PATHS | string
  readonly size?: number
  readonly className?: string
}): React.JSX.Element | null {
  const path = PATHS[name] ?? providerIconPath(name)
  if (path === undefined) return null
  const filled = FILLED.has(name)
  // A spinner always turns, whatever it sits in.
  const classes = name === 'spinner' ? ['spinning', className].filter(Boolean).join(' ') : className
  const svg = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth={1.45}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...(classes === undefined ? {} : { className: classes })}
    >
      <path d={path} />
    </svg>
  )
  // Chromium turns an svg on the main thread, drawing the whole page again each frame, and a span on the compositor.
  return name === 'spinner' ? <span className="spinner-turn">{svg}</span> : svg
}
