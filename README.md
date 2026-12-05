<p align="center"><img src="docs/icon.svg" width="112" alt=""></p>

<h1 align="center">GeckIt, a Kanban board for Codex and Claude Code</h1>

<p align="center">Built by an engineer obsessed with personal productivity.</p>

Working with several Codex or Claude Code conversations at once? See which are working, which are waiting for you and which are done.

GeckIt puts Codex and Claude Code conversations on one Kanban board across your projects. Conversations can be employees with a role, and a Manager hands them work, including requests written in Slack, Telegram or Discord. It also corrects selected text and transcribes speech with a shortcut.

<p align="center">
  <a href="https://github.com/anetrebskii/geckit/releases/latest/download/GeckIt-arm64.dmg"><img src="docs/download-macos-arm.svg" height="48" alt="Download for macOS, Apple Silicon"></a>
  <a href="https://github.com/anetrebskii/geckit/releases/latest/download/GeckIt-x64.dmg"><img src="docs/download-macos-intel.svg" height="48" alt="Download for macOS, Intel"></a>
  <a href="https://github.com/anetrebskii/geckit/releases/latest/download/GeckIt-Setup.exe"><img src="docs/download-windows.svg" height="48" alt="Download for Windows"></a>
  <a href="https://github.com/anetrebskii/geckit/releases/latest/download/GeckIt.AppImage"><img src="docs/download-linux.svg" height="48" alt="Download for Linux, AppImage"></a>
</p>

<p align="center">Free, with the source public. Run Codex with your ChatGPT account or Claude Code with your Claude account. No API key.</p>

<p align="center">GeckIt is not made by or affiliated with Anthropic or OpenAI. Claude and Claude Code are trademarks of Anthropic.</p>

<a href="https://geckit.app/shots/demo.mp4">
  <img src="docs/video/geckit-light.webp" alt="A Slack request reaches the Manager, Researcher's card appears on the board and collects clinics, Writer asks which product to lead with, the answer is given and the clinics card moves to Done">
</a>

A request in Slack reaches the Manager, who hands it to Researcher. Writer asks one question before drafting, gets an answer, and the finished task moves to Done. [Play it as a video](https://geckit.app/shots/demo.mp4).

The iPhone app is on [TestFlight](https://testflight.apple.com/join/7B7vbk2e). It is in Apple's review now, so the link opens once the review passes.

## Board

Working in terminal tabs, it is easy to miss a conversation that is waiting for you. GeckIt shows Codex and Claude Code conversations as cards on one board, across projects.

<picture>
  <img src="docs/screenshots/board-light.png" alt="The board: conversations from three projects as cards in To do, In progress, Done and Archived, with the employee on each card">
</picture>

- Four columns: To do, In progress, Done and Archived. A card is dragged from one to the next, To do is ordered by hand, In progress puts what needs you first, and Done is grouped by the day a card was closed. View options in the top bar shows any of them, one or several.
- A card shows its project, whether the assistant is working or waiting for you, its goal and links from the conversation.
- New task starts a conversation in a project, with an optional goal, or plans it in To do without sending. The assistant keeps working until the goal holds, then the card shows Goal reached and stays where it is.
- All projects on one board, or one project at a time with Cmd+K.
- Cmd+click or Shift+click picks several cards, and they are moved, hidden or deleted together. Hidden conversations are behind their own button in the top bar.
- A conversation keeps its process for ten minutes after it answers; the card's menu lets it go sooner, and the next message takes it up again from its file.
- A quick chat (Cmd+Shift+N) is a question outside any project. It is not put on the board.

### Search

Find the conversation where something was decided without remembering which project it was in. The field at the top of the board (Cmd+P) finds a conversation by its title, its project or anything said in it.

<picture>
  <img src="docs/screenshots/search-light.png" alt="The search field at the top of the board with conversations found by what was said in them">
</picture>

### Profiles

Keep work and your own projects apart. A profile is a set of projects, for example one for work and one for your own. The board, search, New task and shortcuts show only the projects of the profile in use.

<picture>
  <img src="docs/screenshots/profiles-light.png" alt="Settings, Profiles: All projects, Work and Side projects">
</picture>

## Team

Give work to employees instead of to a list of chats. An employee is an assistant with a name, a role and its own instructions, and every task it does stays in its history.

<picture>
  <img src="docs/screenshots/team-light.png" alt="Team: Manager, Researcher, Writer, Assistant and Analyst, with Researcher's tasks and rules open">
</picture>

- Team lists the employees with their open tasks. Each one has its shortcuts, tasks, rules and the conversations it can read back.
- The Manager is a conversation that hands work to employees, follows it and answers you. Write to it in GeckIt, or connect Slack, Telegram or Discord in Settings, Channels, and write to it there.
- Each Slack thread or Telegram chat is its own Manager thread, and the Manager's answer goes back to where you asked.

<picture>
  <img src="docs/screenshots/manager-light.png" alt="The Manager chat: a request from Slack #sales, handed to Researcher and then to Writer">
</picture>

## Conversations

In a new local conversation, the card shows the opening line immediately. GeckIt asks the conversation's assistant for a short title based on the full opening message in a separate text request. A manual name takes precedence, including one entered while that request is running. If the assistant cannot supply a title, the opening line stays on the card. SSH conversations are named on their existing path.

To change how titles are written, ask GeckIt to edit `skills/session-title/SKILL.md` in its service data folder. GeckIt creates this file on first use and reads your edits for each new conversation.

Press a card and the conversation opens over the board. Work with Codex or Claude Code there instead of switching between terminal tabs.

<picture>
  <img src="docs/screenshots/board-open-light.png" alt="A card opened over the board: Researcher's conversation collecting dental clinics, still working">
</picture>

- Ctrl+Tab switches between conversations as it works in VS Code between files.
- A conversation opens over the board, or below it: a button in its head keeps the board as a strip across the top, as tall as you drag it, with the conversation under it.
- A notification when AI has finished its job, so you never miss it waiting for you. On Windows the count of conversations waiting for you is on the taskbar icon and the window flashes for a question, and a sound can be turned on in Settings.
- The status bar shows usage limits, context size, cost and git information.
- @ picks a file or folder from the project, a message starting with ! runs a command, Up brings back your past message, images can be pasted or dropped in.
- Choose a mode and model under the message field. Codex uses its own permission checks. Claude Code also supports MCP servers, Claude in Chrome and Remote Control, which continues the conversation on claude.ai or in the Claude app.
- Background jobs run alongside the conversation.

<picture>
  <img src="docs/screenshots/background-light.png" alt="The Background window: a dev server and a test watch running, a finished command, and a helper agent">
</picture>

- The Board/List switch at the left of the top bar shows the conversations as a list, grouped by project, with favorites at the top and Cmd+1... between them.

<picture>
  <img src="docs/screenshots/list-light.png" alt="The list view: conversations grouped by project in a sidebar, with favorites at the top">
</picture>

## Browser, secrets and checklists

Employees work on websites in your own Chrome, in the tabs you are signed in to, through the GeckIt Browser extension. Every browser step is in the conversation, with a picture of the page it saw.

<picture>
  <img src="docs/screenshots/browser-light.png" alt="A conversation with its browser steps: Google Maps searched, clinic websites opened, and a screenshot of one clinic's page">
</picture>

When a task needs a password or an API key, the conversation sends you a link. You type the value on that page, it is encrypted there for your computer, and the conversation uses it by name without ever seeing it. Settings, Secrets lists what is kept and where each is used.

<p align="center">
  <img src="docs/screenshots/secret-light.png" width="300" alt="The secret page on an iPhone: a CRM login asked for by a task, with where it will be used">
</p>

A task's goal can be a checklist: results in order, each checked by a command, by evidence shown in the conversation, or by you. GeckIt sets one item at a time as the goal, and an item for a person stops the task until you press Approve.

<picture>
  <img src="docs/screenshots/checklist-light.png" alt="A task with its checklist open: two items passed, Drafts approved waiting for Approve, and Approved emails sent next">
</picture>

## Screen recording

Show the bug instead of typing a description of it. Press Cmd+Alt+R, show the problem on the screen and say what is wrong. GeckIt writes down what you said and keeps frames of what you showed.

<picture>
  <img src="docs/screenshots/record-screen-light.png" alt="Recording the screen: the capsule over a web page with a broken filter bar">
</picture>

Then Ask sends it to your selected assistant as a question, or Make a task finds the project and starts a task there with a goal.

<p>
  <picture>
    <img src="docs/screenshots/record-choosing-light.png" width="49%" alt="After recording: what was said, two frames, and Cancel, Ask and Make a task">
  </picture>
  <picture>
    <img src="docs/screenshots/record-planned-light.png" width="49%" alt="The planned task: Start in trailmap, with the words and the goal">
  </picture>
</p>

The New task form has Record the screen too: the recording fills the form.

## Say it

Start or stop work without typing, from any app. Press Cmd+Alt+G and say what to do: start a task in a project, write to a conversation, stop it, mark it done. GeckIt shows what it understood and does it when you agree.

<picture>
  <img src="docs/screenshots/say-light.png" width="340" alt="Say it: two actions heard, Start in pinch with a goal and Mark Release notes for 0.9 as done">
</picture>

## Shortcuts

The prompt you type every morning, typed once. A shortcut is a saved prompt for a project, with a goal, a mode and a model. Run it from the board (Cmd+J) or the menu bar, or give it a timetable: every day, every weekday, every week or a cron line. A timed shortcut runs while GeckIt is open.

<picture>
  <img src="docs/screenshots/shortcuts-light.png" alt="Shortcuts: Morning triage every weekday, Dependency updates every Monday, and Release notes run by hand">
</picture>

## Phone

Your chats on your iPhone, with full control over them: the board, every conversation, the commands waiting for an answer, new tasks and shortcuts. It is made to be fast on a slow network: the app opens on what it already has and loads only the end of a conversation.

AI asks you to do something on the computer? No need to go back to it: you can control your Mac from the phone. A finger moves the Mac's pointer, a tap clicks, two fingers scroll, and a double tap zooms in.

<p align="center">
  <img src="docs/video/geckit-iphone-light.webp" width="400" alt="On the iPhone: the chats, only trailmap's picked, a chat opened and answered once, and Chrome's Allow button on the Mac pressed from the phone with the Mac's screen as a trackpad">
</p>

The board shows the chats of every project, then only trailmap's. A chat is opened and gets one reply. Claude runs the tests and asks for a button only a person can press: Chrome on the Mac wants to show notifications. The Mac's screen opens on the phone, and the pointer is moved to Allow.

Turn on Phone in Settings and scan the code with the GeckIt app. The phone connects to the Mac over WebRTC. The iPhone app is on [TestFlight](https://testflight.apple.com/join/7B7vbk2e), in Apple's review for now.

## Correct and Transcribe

Fix a message or dictate it without leaving the app you write in.

<p>
  <picture>
    <img src="docs/screenshots/correct-light.png" width="49%" alt="The Correct tab with a message to fix and the Grammar, Improve, Translate, Explain and Custom buttons">
  </picture>
  <picture>
    <img src="docs/screenshots/transcribe-light.png" width="49%" alt="The Transcribe tab recording, with past transcriptions under it">
  </picture>
</p>

- **Correct.** Select text anywhere and press Cmd+C+D. GeckIt corrects the grammar, improves, translates or explains it.
- **Transcribe.** Press Cmd+Alt+V, speak, and the text is pasted where you were typing. Audio files can be transcribed too, and you choose the microphone.

<picture>
  <img src="docs/screenshots/voice-light.png" width="340" alt="The dictation capsule Cmd+Alt+V opens">
</picture>

On Windows and Linux the shortcuts use Ctrl instead of Cmd.

## Claude Code knows about GeckIt

GeckIt adds a short guide to `~/.claude`, so Claude Code knows about the board, goals and cards. On macOS and Linux it also installs a `geckit` command that says what was done: `geckit sessions --today`, `geckit sessions --favorites`, and `geckit show <id>` with when the card was created and each time it moved. One setting turns both off.

## Install

Download it from [Releases](https://github.com/anetrebskii/geckit/releases/latest): a dmg for Apple Silicon or Intel Macs, an installer for Windows, an AppImage for Linux. It updates itself from the Stable channel, the release marked Latest. Settings, Version switches it to Development, which gets every build from main.

Chat and Correct need either Codex, signed in with your ChatGPT account, or [Claude Code](https://code.claude.com/docs/en/overview), signed in with your Claude account. Transcribe, screen recording and Say it hear speech on the computer with Whisper, and need no key: the model, about 570 MB, downloads the first time you dictate.

The Windows installer is not signed, so SmartScreen warns about it: More info, then Run anyway. It installs for your user only, into `%LOCALAPPDATA%\Programs\geckit`, without administrator rights.

For Claude Code, do not keep the same conversation open in GeckIt and a terminal at once: two `claude` processes would write to the same history file.

## Codex and Claude Code policies

### Codex

GeckIt runs the Codex CLI on your computer. Sign in with your ChatGPT account. Codex handles its own permission checks. GeckIt follows [OpenAI's Usage Policies](https://openai.com/policies/usage-policies/) when it runs Codex.

### Claude Code

Checked against Anthropic's terms on September 28, 2026.

GeckIt follows the rules Anthropic sets for apps that run Claude Code:

- It runs the `claude` you installed, as Anthropic publishes it.
- You sign in with Claude Code's own login. GeckIt does not read, keep or send your credentials or tokens, and cannot sign anybody in.
- An API key or another provider set in your environment is left out when GeckIt starts `claude`, so every conversation runs on your own plan.
- There is no GeckIt server between you and Anthropic. `claude` talks to Anthropic from your computer or your host, and the phone reaches it only through your computer.

Your account is under your own agreement with Anthropic, and Anthropic decides how it is enforced. Please respect it:

- Use your own account. Do not share one plan between people.
- Keep to your own work. Pro and Max limits assume "ordinary, individual usage", so do not run conversations for other people or sell access to them.
- On a host, sign in to `claude` there yourself, with your own account.
- Settings, Conversations working at once, is 6 by default. Many conversations working for hours is not what a plan's limits assume.
- Follow the [Usage Policy](https://www.anthropic.com/legal/aup) and the [Consumer Terms](https://www.anthropic.com/legal/consumer-terms).

The rules for apps built on Claude Code are on the [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) page. Anthropic changes them from time to time, and GeckIt cannot answer for how they are enforced.

## Build from source

Node 22 or later. The service/desktop separation is currently available in the working checkout; it has not been published in a release yet.

### Desktop

Quit an older GeckIt copy using the same data directory before the first start of this build. From the repository root:

```bash
cd client
npm ci
npm run build
npm start
```

The build includes the headless service. Desktop starts it when absent and reconnects when it is already running. Closing desktop leaves tasks and schedules running in the service. Source builds use their own `geckit-local` data directory by default.

For development with hot reload, run:

```bash
npm run dev
```

To create a desktop installer for the current platform, run `npm run package` from `client/`. Artifacts are written to `client/release/build/`; the command does not publish them.

### Headless service and CLI

Build from the repository root:

```bash
cd client
npm ci
npm run build:service
```

Copy the entire `client/out/service/` directory to a machine with Node 22 or later. No Electron, display server or runtime npm installation is required. Install and sign in to the provider CLI separately as the user running the service.

For example, after placing the bundle in `/opt/geckit/service/` and creating a private data directory writable by that user:

```bash
node /opt/geckit/service/service.js --data /var/lib/geckit
```

In another terminal under the same OS account:

```bash
GECKIT_DATA=/var/lib/geckit node /opt/geckit/service/cli.js service status
GECKIT_DATA=/var/lib/geckit node /opt/geckit/service/cli.js service help
```

Use an OS service manager to keep the process running after logout. See [the installation and operating guide](docs/headless-service.md) for desktop data selection, CLI commands, secret storage, stopping/updating the service and a Linux systemd example. Desktop and CLI connect locally under the same OS account; connecting desktop across the network to a VM is not implemented.

## License

[Functional Source License 1.1](LICENSE), MIT Future License (FSL-1.1-MIT). Use it, change it and share it for anything, work included, except a commercial product or service that competes with GeckIt. Each version becomes MIT two years after its release. The GeckIt name and the gecko icon are not part of the license. Versions up to 1.21 were released under MIT with an attribution condition and stay under it.

## CLI configuration

Ordinary configuration commands support a registered computer through `--host <id-or-name>` (`--computer` remains compatible). Read [CLI usage and MCode-only configuration](docs/cli.md), [coverage and native boundaries](docs/cli-coverage.md), and [verification](specs/026-unified-host-cli/verification.md). This branch implementation requires compatible source and target services; it does not imply released support.
