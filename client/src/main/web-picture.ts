import type { SessionImage } from '../shared/api'

/** The kinds a message carries, as `canShow` in the renderer reads them. */
const KINDS = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

/** Bigger than this is not read: the window draws a picture down to 1568 px, but only after it has all of it. */
const MOST_BYTES = 20_000_000

/**
 * A picture a pasted page or document points at, read on this computer: a window cannot read one from another site.
 * No cookies are sent, so a picture behind a sign-in is not read.
 */
export async function webPicture(url: unknown): Promise<SessionImage | undefined> {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return undefined
  const answer = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch(() => undefined)
  const media = answer?.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
  if (answer === undefined || !answer.ok || media === undefined || !KINDS.has(media)) return undefined
  // shortcut: an answer without a length is read whole before it is measured; stream it if that ever costs.
  if (Number(answer.headers.get('content-length') ?? 0) > MOST_BYTES) return undefined
  const bytes = Buffer.from(await answer.arrayBuffer().catch(() => new ArrayBuffer(0)))
  return bytes.length === 0 || bytes.length > MOST_BYTES ? undefined : { media, data: bytes.toString('base64') }
}
