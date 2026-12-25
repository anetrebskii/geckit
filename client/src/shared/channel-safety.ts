const SECRET = /\b(?:xox[abposr]-[\w-]{10,}|xapp-[\w-]{10,}|sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|[MNO][\w-]{23,27}\.[\w-]{6}\.[\w-]{27,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/

export const containsSecret = (text: string): boolean => SECRET.test(text)

export const SKILL_HEADING = '\n\nSkills used\n'

/** Split the observed-skills footer off a reply, so a client can draw it apart from the answer. */
export function skillsOf(text: string): { readonly text: string; readonly lines: readonly string[] } {
  const start = text.lastIndexOf(SKILL_HEADING + '- ')
  const lines = start < 0 ? [] : text.slice(start + SKILL_HEADING.length).split('\n')
  return lines.length && lines.every(line => line.startsWith('- ')) ? { text: text.slice(0, start), lines: lines.map(line => line.slice(2)) } : { text, lines: [] }
}

/** Reserve space for the observed skills when a channel caps the length of one reply. */
export function channelReply(text: string, limit: number): string {
  if (text.length <= limit) return text
  const start = text.lastIndexOf(SKILL_HEADING + '- ')
  const room = limit - (text.length - start)
  return start >= 0 && room > 0 ? text.slice(0, room - 1) + '…' + text.slice(start) : text.slice(0, limit)
}
