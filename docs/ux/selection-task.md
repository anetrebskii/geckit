---
type: spec
status: draft
owner: Alex
created: 2026-12-04
---

# UX: New task from selected text

Prototype: `docs/design/selection-task.html` (select any text in the transcript; light and dark).

## 1. Why

Reading a long answer, Alex spots one line that is its own piece of work: "Jay is stepping back...", "the sync script still fails on hosts". Today he copies it, presses the branch button, pastes, and writes what to do. The follow-up form (`follow-up-task.md`) already makes the task and links it to this chat; what is missing is a way in from the words themselves.

### Path to the result

- **Entry and result:** select text anywhere in a conversation's transcript. A small bar appears over the selection with **New task**. It opens the existing follow-up New task form with the cursor on an empty first line and the selection quoted below it. Start makes a child task of this chat, as the branch button does.
- **Readiness:** nothing to set up.
- **Decisions and order:** Alex writes what to do with the quote; everything else in the form is filled as for any follow-up (folder, employee, tags of the source).
- **Shape:** a floating bar of two buttons, then the existing form. No new form.
- **First use and return:** Esc or a click elsewhere hides the bar; the transcript is unchanged. Cancel in the form returns to the chat with the selection gone and nothing else touched.

## 2. What is added

| Surface | What appears | When seen |
|---|---|---|
| Transcript, new: selection bar | A pill over the end of the selection with four icon buttons: New task (branch icon, accent), Copy, Comment (speech bubble, `chat-comments.md`) and Export (download arrow) | A selection of at least 2 visible characters inside the transcript, mouse or keyboard released |
| New task form, existing | Sub-line "Follows up <source title>"; prompt = an empty first line with the cursor, a blank line, then the selection as a Markdown quote (`> `); Name placeholder = the first line written, or the quote's first line while nothing is | Opened from the bar |

The bar is the only new surface. It shows at half opacity and turns solid while the pointer is over it or a button has keyboard focus, so it does not cover the words being read. Its look matches the existing tooltip and menu tokens: `--menu` background, `--lift` shadow, 8 px radius, 28 px tall, 12 px text.

## 3. States

| State | When it happens | What the person sees | What to do |
|---|---|---|---|
| No selection | Default | The transcript | Select text |
| Bar shown | A selection ≥ 2 visible characters inside the transcript ends (mouseup, or Shift+arrows then 300 ms still) | The bar 8 px above the selection's first line, so no selected word is covered, centred across from where the pointer let go (the selection's end for a keyboard selection); below the last line when the first is scrolled out of view | New task, Comment, or Esc |
| Bar hidden by Esc | Esc pressed while the bar shows | The selection stays, the bar goes until the selection changes | Cmd+C, or select again |
| Form open | New task pressed | The follow-up form, the cursor on the first line, the quote below it | Write, Start or Cancel |
| Copied | Copy pressed | The check on Copy for 1.2 s, the bar and the selection kept; the clipboard holds the selection formatted (bold, lists, headings, links, code, tables) and as plain text, as Cmd+C gives | Paste in Slack, Docs, mail, or go on to New task |
| Commenting | Comment pressed | The comment field at the words, the selection cleared (`chat-comments.md`) | Write, Enter |
| Exporting | Export pressed | The system Save dialog, offering `<conversation title>.md`; the file holds the selection as Markdown (bold, italics, lists, headings, links, code blocks, quotes, tables); the bar and the selection kept | Save or Cancel |

The rest (Starting, Queued, Start failed) is the follow-up form's own, `follow-up-task.md` section 3.

## 4. Transitions

```mermaid
stateDiagram-v2
  direction LR
  state "No selection" as none
  state "Bar shown" as bar
  state "Hidden by Esc" as esc
  state "Form open" as form
  state "Commenting" as commenting
  none --> bar: select text
  bar --> none: click elsewhere / selection collapses
  bar --> bar: selection changes (bar moves)
  bar --> esc: Esc
  esc --> bar: selection changes
  bar --> form: New task / Cmd+N
  bar --> commenting: Comment
  form --> none: Cancel / Start
```

## 5. What stays silent

| State | Why it is not shown |
|---|---|
| Which message the quote came from | The task links to the whole chat already; the words are enough to find it |
| A selection outside the transcript (composer, side panel, card titles) | Those are not the chat's words; the native menu stays |

## 6. Thresholds and time

| Number | Value | Why so |
|---|---|---|
| Shortest selection | 2 visible characters | A single click-drag slip selects one; that is not a task |
| Keyboard selection settle | 300 ms | Shift+arrows extend the selection key by key; the bar must not jump on every step |
| Longest quote | 4,000 characters, then `> ...` | A whole answer selected stays a readable prompt; the full answer is in the linked chat |

## 7. Wording

| Element | Text |
|---|---|
| Primary button | Child-task icon (an arrow going under with a plus), name "Create child task from the selection", tooltip "Create child task from the selection (Cmd+N)"; Cmd+N (Ctrl+N) is New task's own shortcut, and while the bar shows it takes the selection |
| Copy button | Copy icon, name "Copy with formatting", tooltip "Copy with formatting (Cmd+C)"; a check and "Copied" for 1.2 s after it copied; the bar stays |
| Comment button | Speech-bubble icon, name and tooltip "Comment"; it took the place of Quote on 2026-12-24, since one comment sent alone is a quote with words under it |
| Export button | Download-arrow icon, name and tooltip "Export as Markdown" |
| Form sub-line | "Follows up <source title>" (unchanged) |
| Prompt | The cursor on an empty first line, a blank line, then `> <selection, each line prefixed>`; what Alex writes comes first and names the task; then the follow-up link block on Start, as `follow-up-task.md` section 7 |

## 8. Edge cases

- **Selection across messages:** allowed; quoted as one block, message boundaries as blank `>` lines.
- **Code block selected:** quoted inside a fenced block instead of `> `, so the code stays exact.
- **Selection scrolled out of view:** the bar hides and comes back when the selection is in view again.
- **Chat still working:** the bar works; the new task is a child either way.
- **Phone:** the native selection menu gets "New task" after Copy (fork, section 10); no custom bar, since iOS and Android draw their own.
- **Read-only transcripts (Hidden, search results):** no bar; New task needs a chat to follow up.

## 9. What is deliberately absent

| Not done | Why |
|---|---|
| "Add to checklist" | A checklist item is a goal for this chat, not a new task; worth its own decision, not this bar |
| Starting the task straight from the bar | A quote alone is not an instruction; one more line from Alex makes it one |
| An AI-written prompt from the selection | Slower and guesses intent; the form is one keystroke away |

## 10. Forks

### Bar or right-click menu

| Option | Verdict |
|---|---|
| Floating bar on selection | yes |
| Only an item in the context menu | no |

**Why:** the bar is seen the first time text is selected, so the feature teaches itself; a context-menu item stays unknown. Cost: something appears on every selection, which is why it holds four buttons at most (Export was added on request, 2026-12-16) and Esc dismisses it. Copy is there although Cmd+C does the same: few would guess Cmd+C keeps the formatting for Slack, and the bar is where it is found.

### Where the bar sits and what it says (Alex, 2026-12-04)

| Option | Verdict |
|---|---|
| Centred over the selection, both buttons labelled | no |
| At the selection's end, New task labelled, Quote an icon | no (first build) |
| Over the selection's end, icons only | no (covered the selection's earlier lines) |
| Above the first line, across from the pointer, icons only | yes |

**Why:** after a drag the pointer is at the selection's end, so the bar is next to it rather than across a long selection, and above it covers words already read, not the next line. Icons keep it small over the text; Alex chose them over the label, so the tooltip and the accent colour carry what New task is. Cost: a branch icon alone is learned from its tooltip, and a selection dragged right to left ends where the pointer started.

### Phone (open: Alex decides)

| Option | Verdict |
|---|---|
| "New task" in the native selection menu | yes, recommended |
| Nothing on the phone for now | no |

**Why:** the same move on both, and the native menu costs no new UI. Needs a Capacitor edit-menu item on iOS and a `ActionMode` item on Android.
