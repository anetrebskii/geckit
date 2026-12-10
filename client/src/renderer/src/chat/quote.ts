/** Longest quote taken from a selection; the rest is in the chat the task links to. */
const LONGEST = 4000

/** Text selected in the transcript as Markdown quote lines, code kept as its fenced block inside the quote. */
export function quoteOf(text: string): string {
  const cut = text.length > LONGEST ? `${text.slice(0, LONGEST)}\n...` : text
  return cut.replace(/\n{3,}/g, '\n\n').trim().split('\n').map((line) => (line === '' ? '>' : `> ${line}`)).join('\n')
}
