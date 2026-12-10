import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'

/** Cookie names that carry a sign-in on most sites; only names are read, never values. */
const SIGN_IN = `(lower(name) like '%sess%' or lower(name) like '%auth%' or lower(name) like '%token%' or lower(name) in ('sid', 'ssid', 'li_at', 'ds_user_id', 'c_user', '__secure-3psid'))`

/** google.com.tr -> google.com.tr, dashboard.stripe.com -> stripe.com, a.b.co.uk -> b.co.uk. */
export function siteOf(host: string): string | undefined {
  const parts = host.replace(/^\./, '').toLowerCase().split('.')
  if (parts.length < 2 || parts.every((one) => /^\d+$/.test(one))) return undefined
  // shortcut: a short second-to-last label is taken as a public suffix (co.uk, com.tr); a public suffix list would be exact.
  const keep = parts.length > 2 && parts.at(-2)!.length <= 3 && parts.at(-1)!.length === 2 ? 3 : 2
  return parts.slice(-keep).join('.')
}

/** The sites a Camoufox profile holds an unexpired sign-in cookie for, sorted; a guess, since a cookie may be refused by its site. */
export function signedInSites(profile: string): readonly string[] {
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(join(profile, 'cookies.sqlite'), { readOnly: true })
    const rows = db.prepare(`select distinct host from moz_cookies where expiry > unixepoch() and ${SIGN_IN}`).all() as { host: string }[]
    return [...new Set(rows.map((row) => siteOf(row.host)).filter((site) => site !== undefined))].sort()
  } catch {
    return [] // no cookies yet, or the file is busy: nothing to say
  } finally {
    db?.close()
  }
}
