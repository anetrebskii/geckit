import type { ShortcutDraft } from '../../../shared/api'
import { kindOf } from '../../../shared/prompt-kinds'

/** A prompt left in the editor with changes not saved: what was typed, and the Scheduled date and time fields as they stood. */
export type KeptDraft = { readonly draft: ShortcutDraft; readonly once: string; readonly at: number }

// shortcut: kept in this window's localStorage like the composer's drafts, so another device does not see it; move to the service if drafts should follow Alex.
const KEY = 'promptDrafts'

/** A saved prompt's draft is kept by its id, and there is one unsaved new prompt per kind. */
export const draftKey = (given: Pick<ShortcutDraft, 'id' | 'at' | 'cron' | 'recurrence'>): string => given.id ?? `new:${kindOf(given)}`

/** Every kept draft by key; read once per render, not once per row. */
export function keptDrafts(): Record<string, KeptDraft> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, KeptDraft> } catch { return {} }
}

export const keptDraft = (key: string): KeptDraft | undefined => keptDrafts()[key]

export function keepDraft(key: string, kept: KeptDraft | undefined): void {
  const next = keptDrafts()
  if (kept === undefined) delete next[key]
  else next[key] = kept
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* the draft lives only while the editor is open */ }
}
