import { useEffect, useState } from 'react'
import { DRAG_PARTS } from '../../../shared/drag-parts'

interface Region { readonly left: number; readonly top: number; readonly width: number; readonly height: number; readonly drag: boolean }

const PARTS = DRAG_PARTS.join(', ')
// Soon enough to be there before a hand is, and at most ten times a second while an answer streams in.
const SETTLE = 100

/** The workspace's handles for moving the window, and the holes its buttons make in them, laid out again on this page: Electron takes them from a window's own page and never from a frame in it. */
export function DragRegions({ frame }: { readonly frame: React.RefObject<HTMLIFrameElement | null> }): React.JSX.Element {
  const [regions, setRegions] = useState<readonly Region[]>([])
  useEffect(() => {
    const around = frame.current
    const page = around?.contentWindow
    const doc = around?.contentDocument
    if (around === null || page === null || page === undefined || doc === null || doc === undefined) return
    let wait: ReturnType<typeof setTimeout> | undefined
    const read = (): void => {
      wait = undefined
      const from = around.getBoundingClientRect()
      const now = [...doc.querySelectorAll(PARTS)].flatMap((one): Region[] => {
        const kind = page.getComputedStyle(one).getPropertyValue('-webkit-app-region')
        if (kind !== 'drag' && kind !== 'no-drag') return []
        const box = one.getBoundingClientRect()
        return box.width === 0 || box.height === 0 ? [] : [{ left: from.left + box.left, top: from.top + box.top, width: box.width, height: box.height, drag: kind === 'drag' }]
      })
      setRegions((was) => (JSON.stringify(was) === JSON.stringify(now) ? was : now))
    }
    const soon = (): void => { wait ??= setTimeout(read, SETTLE) }
    soon()
    const watch = new MutationObserver(soon)
    watch.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] })
    page.addEventListener('resize', soon)
    doc.addEventListener('transitionend', soon)
    return () => {
      clearTimeout(wait)
      watch.disconnect()
      page.removeEventListener('resize', soon)
      doc.removeEventListener('transitionend', soon)
    }
  }, [frame])
  return <div aria-hidden="true">
    {regions.map(({ drag, ...box }, index) => <div key={index} className={drag ? 'drag' : 'no-drag'} style={{ position: 'fixed', pointerEvents: 'none', ...box }} />)}
  </div>
}
