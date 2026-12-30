# AI provider libraries

A library is a public GitHub repository that implements GeckIt's provider contract. Builtin Claude Code, builtin Codex, independent plugins and Claude's tmux transport all use that contract. GeckIt owns the board, renderer and IPC; the provider owns its AI integration.

## For users

1. Open **Settings > Assistants**, choose **Add assistant**, paste the repository URL and press **Add**.
2. Turn the new assistant on in the same list. Independent assistants have independent switches; installing a library does not replace Codex. Its row also carries **Apply update** and **Remove**, and a library that failed to load shows there with **Reinstall**.
3. Select the assistant and model in the composer. Check reported account limits in the status bar.

Several libraries can be attached. Their code runs with GeckIt's local access; add repositories you trust. Automatic updates check on startup and every 24 hours, then stage and validate a candidate. **Check now** checks manually. **Apply update** swaps one ready library while GeckIt stays open. New conversations use it immediately; active turns finish on the previous version, and the next message resumes with the new version. Each running version stays in its own immutable module snapshot so cached helper modules and current conversations do not mix.

**Remove** asks for confirmation, moves the installed repository to Trash and clears staged updates. The assistant disappears from new choices immediately. Restart to unload code already in memory. GeckIt retains conversation notes and native history. Reinstalling the same library in the current process requires a restart. Removal does not wait for update checks, and an in-flight update cannot restore the removed library.

## Start with the independent Codex example

[`examples/codex-provider`](../examples/codex-provider/README.md) contains a complete, standalone Codex Mirror library: manifest, editable provider adapter, copied Codex runtime, model overrides, build script, lockfile, built entry, license and fake-CLI test. Its own code launches and controls Codex, including its instruction setup.

Copy that directory into a new repository:

```sh
npm ci
npm run build
npm test
```

Change the identity in **both** `geckit-plugin.json` and `src/provider.mjs`; change the session prefix with it. Edit `src/codex-runtime.mjs` for protocol/AI behavior, `src/provider.mjs` for provider operations, and `src/model-overrides.mjs` for verified metadata. Commit the rebuilt `index.mjs` so GeckIt can install without executing scripts.

The public [Codex Mirror repository](https://github.com/anetrebskii/geckit-codex-mirror) is the installation example. Both Codex and Mirror can list the same native conversations under distinct GeckIt IDs. Both share the native Codex history/account; deleting a native conversation affects both. The processes and provider implementations are independent.

For a Claude-backed assistant that runs through tmux, see the separate [Claude tmux repository](https://github.com/anetrebskii/geckit-claude-tmux). GeckIt lists it as its own assistant and namespaces its GeckIt session IDs; the library carries its own copy of GeckIt's Claude code for account, models and native history. The updated library reads plan limits through `/usage` once initially, then only after a successfully sent message since the previous check and the randomized 15-30 minute cooldown. Quiet polling returns cached limits.

## AI-readable build guidance

Installed commands provide self-contained guidance without opening an AI session:

```sh
geckit instructions providers
geckit instructions app
```

The Local copy uses `geckit-local`. With no topic, `instructions` returns the provider guide. These commands work from the built CLI and do not depend on documentation files being installed beside the app. GeckIt's generated AI instructions point to them.

## Repository layout and manifest

```text
geckit-plugin.json  # metadata and API version
index.mjs          # prebuilt ESM entry, committed
src/               # editable implementation
test/              # fake transport tests
package.json
package-lock.json
README.md
LICENSE
```

```json
{
  "apiVersion": 1,
  "entry": "index.mjs",
  "provider": {
    "id": "plugin:my-provider",
    "family": "plugin:my-provider",
    "name": "My Provider",
    "shortName": "My AI",
    "icon": "my-provider",
    "iconPath": "M2 2h12v12H2z",
    "browser": "none",
    "loginCommand": "my-ai login",
    "planName": "",
    "resumeCommand": "my-ai resume {id}",
    "localOnly": true,
    "instructions": "own"
  }
}
```

| Field | Meaning |
|---|---|
| `id`, `family` | Matching `plugin:<lowercase-slug>` for an independent assistant |
| `name`, `shortName`, `icon` | Provider-owned display identity |
| `iconPath` | Optional SVG path on the 16x16 grid, at most 2048 characters |
| `browser` | `none`, `claude` or `codex` |
| `loginCommand` | Sign-in command shown when authentication is needed |
| `planName` | Subscription name; empty when other account types are accepted |
| `resumeCommand` | Optional terminal handover; `{id}` becomes a shell-quoted native ID |
| `localOnly` | Provider cannot run on an SSH host |
| `runtime` | Optional `codex` compatibility for existing reasoning/goal controls; not required for generic quotas or pricing |
| `instructions` | `own` for an independent switch, `claude`/`codex` for shared global instructions |
| `modes` | Optional `[{ "mode": "manual" \| "auto" \| "plan", "says": "..." }]`: the modes the composer offers, in order, each explained in the provider's own words. Omit a mode the backend cannot honor. Absent offers all three with GeckIt's generic text. Map each to the backend's real equivalent in `create`/`hold` |

Every installed library is exposed as its own assistant identity and enabled independently alongside builtin assistants. The existing `claude-tmux` manifest keeps `family: claude` and `transport: tmux` for compatibility with its provider implementation; GeckIt exposes it as `plugin:claude-tmux`, with its own assistant and session IDs, and implements Claude account, model and native-history operations from its own copy of GeckIt's Claude code, and plan limits from `/usage` in its own tmux session. It does not replace builtin Claude.

A complete `list(roots, include, partial)` result replaces the previous rows for the requested projects. Reject a failed read, including an unavailable history service. If some pages or projects are missing, call `partial?.()` before returning the rows available. GeckIt keeps omitted cards and retries automatically. An empty array means the read succeeded and found no conversations. Hosts without the third argument cannot distinguish partial results, so reject incomplete reads on those hosts.

Claude Code (tmux) supports an optional second `list(roots, include)` argument. Apply `include(nativeId)` before reading summaries. When the host supplies it, return the eligible summaries promptly and implement `listBackgroundTasks(rows)` so the host can request background-task status in batches after listing. That method returns native IDs with task arrays. An empty array confirms there are no tasks and an omitted ID keeps the previous observation. Calls without `include` retain the original inline behavior for older hosts.

Legacy manifests with `family: codex` and `replaces: codex` are also normalized to their own `plugin:<slug>` assistant identity. The field no longer replaces builtin Codex. New libraries should use a matching `plugin:<slug>` id and family.

### Provider icons

Use the provider’s recognizable brand mark when one is available. Preserve its silhouette and render it in one color with `currentColor` so it follows the light and dark themes. Fit the mark into the shared 16×16 SVG viewport and record its source beside the asset. Claude Code (tmux) uses the Claude mark inside a terminal frame.

A library can reference a built-in icon by its `icon` key or supply a monochrome SVG path in `iconPath` under its own key. GeckIt uses the built-in mark when a key matches both.

## Public contract

Import types from [`plugin-api.ts`](../client/src/main/sessions/plugin-api.ts). It re-exports the actual contract and domain types; there is no second hand-maintained interface.

`index.mjs` exports `create(context)`, returning a complete `LlmProvider` or a promise for it. The optional context contains a scoped logger; existing `create()` factories remain compatible. GeckIt gives a library nothing of its builtin providers: every method, including limits and instructions, is implemented inside the library. Code a library needs from GeckIt is copied into it, as `client/scripts/export-codex-runtime.mjs` and `client/scripts/export-claude-runtime.mjs` do for the two examples. Avoid import/create-time AI requests because GeckIt loads update candidates while the current implementation is still in use.

### Local diagnostic logs

Plugin logging is implemented in the current working tree; using it requires an updated GeckIt build. Detailed backend events also require updated libraries. Each library gets `<userData>/provider-logs/plugin-<slug>.jsonl`, plus `.jsonl.1` for the previous file. Each file is bounded to 2 MiB. Logging is local and does not upload diagnostics.

On macOS, the installed app uses `~/Library/Application Support/geckit/provider-logs/`; development uses `geckit-local/provider-logs/`. Windows uses `%APPDATA%/geckit/provider-logs/` and Linux normally uses `~/.config/geckit/provider-logs/`, subject to the app's configured user-data directory.

Follow the Claude tmux log after loading the updated app and library:

```sh
tail -F "$HOME/Library/Application Support/geckit/provider-logs/plugin-claude-tmux.jsonl"
```

Count actual `/usage` deliveries by filtering `"event":"usage.command.sent"`. Read the `.1` file too for rotated history. `limits.host.requested` means GeckIt asked a library for limits; it does not mean the backend was contacted. Tmux records `usage.check.started/completed/failed/skipped`, including check IDs, new-message counts, next allowed check time and skip reasons (`no-new-messages`, `cooldown`, `in-flight`). Codex Mirror records `limits.backend.requested/completed/failed` around actual account-limit RPCs. OpenCode records `limits.cache.returned` with `backendCheck: false`, plus server/request/turn outcomes.

Authors can import `PluginContext`, `PluginLogger`, `PluginLogLevel` and `PluginLogFields` from `plugin-api.ts`:

```js
export function create(context = {}) {
  const log = (level, event, fields) => context.log?.write(level, event, fields)
  log('info', 'provider.created')
  // Implement the complete provider using your own backend.
}
```

`context.log.path` gives the file path. `write(level, event, fields?)` accepts `debug`, `info`, `warn` or `error` and scalar fields (string, finite number, boolean or null). Each JSON line has `at` (ISO timestamp), `level`, `plugin`, `event`, and `fields`. The host adds `loadId` and `loadKind` so candidate validation, repository loads and active snapshots remain distinguishable across concurrent versions. Writes are serialized across those versions, asynchronous and nonfatal. An unavailable data directory disables logging without blocking the library.

Use event names and diagnostic counts/status/timing. Do not log prompts, answers, tool arguments, attachments, credentials, headers or raw backend bodies. The host filters sensitive field names and recognizable secrets, but plugin authors must avoid collecting content in the first place. Updated libraries should accept no context on older hosts and treat missing logging as a no-op.

| Area | Methods / fields |
|---|---|
| Identity | `LlmProviderInfo`, manifest fields above |
| Capabilities | `available`, `localOnly`, `subscriptionOnly`, `images`, `remoteControl`, `nativeGoals`, `idleMs`, `waitForExit`, optional `compacts` |
| Account/catalog | `account`, `program`, `models`, `limits`, optional `signIn` |
| History | `list`, `search`, `hidden`, `has`, `read`, optional `recent`, `links`, `delete` |
| Conversations | `create`, `fork`, `hold`, `rename`, `remote` |
| Goals | `goal`, `setGoal`, `clearGoal` |
| Tools | `correct` |
| Instructions/lifecycle | `setInstructions`, `dispose` |

A library may offer `recent(root, id, count)` so desktop Chat can display recent items while `read` loads the full transcript. Return items in transcript order for GeckIt to fold and limit to `count` display rows. Return `undefined` when there is no separate recent page.

Implement every method. Unsupported optional features return `undefined`, empty lists or the contract's empty result; advertise only supported capabilities. `subscriptionOnly` controls GeckIt's API-key guard. `hold` returns a `Driver` with `send`, `answer`, `stop`, `end` and optional live permission/control/detach operations.

### Sign in

`account()` may return `expiresAt`, the Unix milliseconds when the sign-in itself ends unless the person signs in again (Claude Code's `loginExpiresAt`). GeckIt warns in the app and the channels 24 hours before it.

The optional `signIn()` starts the assistant's own sign-in on this computer and resolves once its page link is known, with a `ProviderSignIn` (import it from `plugin-api.ts`):

| Field | Meaning |
|---|---|
| `link` | The page that signs the person in, opened in any browser, on any device |
| `show` | A code to type on that page, for a device sign-in such as `codex login --device-auth`; nothing comes back |
| `asksCode` | The page gives a code that GeckIt passes back with `enter(code)`, as `claude auth login` asks "Paste code here" |
| `done` | Resolves when signed in, rejects with the tool's own reason |
| `cancel()` | Stops waiting and ends the tool |

GeckIt runs one sign-in at a time per assistant and stops waiting after 15 minutes. It calls `signIn` from the app's Sign in sheet and when a Slack, Telegram or Discord thread asked while the assistant was signed out; the person there gets a sealed GeckIt page for the code, so it never appears in the thread. Report a turn that failed for want of a sign-in as `{ kind: 'ended', how: 'signedOut', text }`, not `failed`: that is what offers the sign-in. Without `signIn`, GeckIt keeps telling the person to run `loginCommand` in a terminal. The design is [assistant sign-in](ux/assistant-sign-in.md).

### Session identity and persistence

Return `plugin:<slug>:<native-id>` from `create`, `list` and `fork`. Translate it back only at the native CLI/API boundary. Rewrite `started.session` into the same namespace. GeckIt routes reads, messages, permissions and controls by this prefix. Keep `read` and `list` consistent after restart, including context/cost fields when persisted by your backend.

### Models and prices

`models(root?)` returns `ProviderModel[]` (the existing `ClaudeModel` shape). Required fields: `value` (selection token), `name` (display name). Optional metadata:

| Field | Meaning / unit |
|---|---|
| `id` | Exact resolved model ID |
| `version` | Model version, separate from CLI version |
| `says`, `isDefault`, `disabled` | Description, default status, unavailable model |
| `contextWindow`, `maxOutputTokens` | Token capacity and maximum generated output |
| `reasoning`, `defaultReasoning` | Supported reasoning options and default |
| `supportsAdaptiveThinking`, `supportsFastMode`, `supportsAutoMode` | True/false only when known; absence is unknown |
| `pricing` | Rates in `currency` per **million tokens** |

`pricing` has `currency` (ISO currency code), optional `input`, `output`, `cacheRead`, `cacheWrite`, and optional `source`/`asOf`. Zero is a reported free rate. Missing is unknown. Supply verified rates and provenance; GeckIt does not infer current vendor prices. Rates do not calculate a conversation bill from context occupancy.

`program()` returns `{ version, from?, path? }` for the CLI. Existing names remain supported; public aliases `ProviderModel`, `ProviderAccount`, `ProviderProgram` are available to new authors.

### Quotas, context and events

`limits(models)` returns `ProviderLimits`:

```js
{
  windows: new Map([['exact-model-id', 200000]]),
  quotas: [
    { id: 'daily', name: 'Daily requests', used: 25, limit: 100, unit: 'requests', resetsAt: 1900000000000 },
    { id: 'weekly', name: 'Week', part: 0.42 }
  ]
}
```

`part` is a fraction, 0..1. Alternatively provide `used`/`limit`/`unit`. `resetsAt` and `measuredAt` are Unix **milliseconds**. IDs must be stable and unique per quota. `account().usage` may return the same quotas plus `measuredAt` for account-based integrations.

For a remaining balance, use `remaining` and `unit`, for example `{ id: 'credits', name: 'Credits', remaining: 1200, unit: 'credits' }`. GeckIt displays `1,200 credits left`. Do not put a balance in `used`, or infer a percentage without a known allowance. If no quota figures are available, `unavailableReason` in `limits()` or `account().usage` can explain why; it is displayed only when there are no quota rows.

API v1 legacy `plan` (Claude five-hour/seven-day windows) and `limits` (Codex primary/secondary windows) still normalize automatically. Codex legacy reset timestamps are seconds; the generic fields above are milliseconds. Provider/model measurements are isolated, concurrent requests coalesce, and the backend caches for one minute. Visible windows refresh every five minutes and on focus. Failed polling retains the previous successful measurement.

The optional `taskUsage(roots, { from, to, take, skip }, include?)` reports recorded tokens per task within the requested local project roots. Each task ID identifies a conversation. Builtin Codex, builtin Claude, and Claude tmux include subordinate usage when native records identify the parent. `from` and `to` are Unix milliseconds. Include the start and exclude the end.

Apply `include` to task IDs before sorting and paging. Return `{ items, hasMore }` ordered by descending `totalTokens`, with ties ordered by task ID. `take` is between 1 and 100, and `skip` is a nonnegative offset. Items contain `id`, `root`, `inputTokens`, `cachedInputTokens`, `cacheWriteInputTokens`, `outputTokens`, and `totalTokens`. Cached reads and writes are part of `inputTokens`.

Return an empty page when the provider supports usage and no recorded task matches. GeckIt returns `null` if the library omits this method. API version 1 supports both cases.

Context capacity comes from model metadata, measured `windows`, persisted conversation data, or a live `spend.window`. Live conversation capacity takes precedence. Unknown remains omitted, not zero.

Stream through `hear({ items, gone, signals })`; items are upserted by ID and `gone` removes provisional items. The [`Signal` contract](../client/src/main/sessions/heard.ts) covers started/model/reasoning, progress, permission requests/resolution, tasks, goals, usage and completion:

```js
hear({ items: [], gone: [], signals: [
  { kind: 'spend', used: 12000, window: 200000, cost: 0.25, currency: 'USD', costKind: 'api-equivalent' },
  { kind: 'usage', usage: { quotas: [{ id: 'daily', name: 'Daily requests', used: 26, limit: 100 }], measuredAt: Date.now() } }
] })
```

`spend.cost` is cumulative for the current driver run; GeckIt combines runs. `costKind` is `billed` or `api-equivalent` (legacy default); `currency` defaults to USD for existing plugins. Context used is occupancy, not total billable tokens. A provider's usage event does not change another provider's plan. Emit `ended` once per turn and call `left()` when the driver exits. When the account's usage limit stops a turn, end it with `{ kind: 'ended', how: 'limit', resetsAt }`, `resetsAt` in Unix milliseconds where the backend says when the limit ends, omitted otherwise; do not report it as `failed`. GeckIt then shows the limit on the conversation, and a Manager on that library tells its channel threads when people can write again and resumes after `resetsAt`.

### Skill usage

Send a `skill` signal for each successful invocation before `ended`. Use a distinct ID stable across replays within a session. For an observed instruction file read, set `inferred: true`. Skip failed calls, discovery and mentions.

```js
hear({ items: [], gone: [], signals: [
  { kind: 'skill', use: { id: call.id, name: 'review', source: call.skillPath, version: 2 } }
] })
```

The optional [SkillReport fields](../client/src/main/sessions/skill-events.ts) describe what was loaded. Supply the top-level `SKILL.md` version, otherwise the installed `pluginVersion`, otherwise the exact file's hex `sha256`. Provide a file path or tool name as `source`, never credentials or file contents. The host can read local skill metadata and stores unavailable versions as unknown. Keep the provider transcript unchanged. GeckIt attaches the list to the final answer.

The host stores `skillRuns` in each conversation's entry in `sessions.json`. Each run links the turn and final reply IDs to the observed invocations. Count entries in `uses` for invocation totals, filtering `inferred` as needed. Manager's `jobs` refer to worker or earlier Manager turns. Its saved display lines preserve the delivered summary and do not count as new invocations.

### Background activity

`ProviderRow.tasks` may expose existing `BackgroundTask` records during `list()` discovery without starting or holding a driver. Live `task` signals and discovered tasks merge by `observedAt` (Unix milliseconds), then `ended` or `started`. Terminal confirmation wins ties; only newer evidence can resume the same task. Keep stable native task IDs.

Statuses include `running`, `asks`, `unknown`, `completed`, `failed` and `stopped`. Emit `asks` only for a known input/permission request; stale or unavailable evidence is `unknown`, never a fabricated stop. Optional `activity` (`tool`, `browser`, `computer`) and `activityTool` expose tool names, without tool arguments or page contents. Timestamped running/asking helper evidence expires after two minutes; command and monitor tasks keep their own lifecycle.

Helpers aggregate into their parent state across Desktop and Manager sessions list/show. This does not enable foreground `canInject`. `canStopTasks` reflects a live driver's actual `control` method; a requested stop remains nonterminal until provider confirmation.

### Messages during active work

The live `Driver` may implement `inject(text, images?, before?): Promise<void>`, with the same arguments as `send`. GeckIt then offers **Send now** on ordinary queued messages while that driver is working and no approval or question is pending. Normal Send continues to queue messages. Capability comes from the running driver's method, so an old library or an active driver from an earlier library version is not assumed to support injection.

Resolve when the transport accepts the message; this does not claim the model has already applied it. Reject when no turn is active, input is unsafe, or submission fails. Preserve text, images and preceding command output. Do not start a replacement turn, interrupt work, bypass a native approval, or emit a synthetic `begun`/`ended` for this operation. GeckIt keeps the selected queued entry until acceptance, disables competing queue actions during submission, and retains its position on failure. There is no automatic retry or stop-and-restart fallback.

Builtin Codex uses `turn/steer` with `expectedTurnId`. Builtin Claude submits stream-json user input with `priority: "next"`; Claude applies it after current tool calls. The updated external Claude tmux library types input and presses Enter while work continues. Provider libraries without `inject` remain compatible with API v1 and keep the existing queue behavior.

### Compaction

Optional. Manager compacts its own conversation when its context reaches the Manager setting "Compact conversation at" (default 240,000 tokens). To take part, a library sets `compacts: true` and its live `Driver` implements `compact(): Promise<void>`:

- GeckIt calls it only while the conversation is idle and is a Manager conversation.
- Summarise the conversation in place, keeping the same conversation ID.
- Resolve once compaction has finished and the conversation is idle again; reject with a short reason when it was refused or failed. The conversation must stay usable either way.
- Emit no `begun`/`ended` signals for it and send no model message on GeckIt's behalf beyond what compaction itself needs. The next turn's `spend.used` reports the smaller context.

A library without `compacts`, or with it and no `compact` on its running driver, is never asked; the Manager setting then says the assistant can't compact conversations. Do not rely on GeckIt sending the text `/compact`: it does that only for its built-in Claude Code and Codex.

### Instructions and lifecycle

`setInstructions(enabled, browserNames)` installs/removes only the files/references the library owns. `instructions: own` gives a separate switch. A library without this method gets a setup that does nothing.

`dispose()` releases only your own connections/processes. Bundle dependencies into the committed ESM entry; Node builtins and Electron can remain external. GeckIt never runs repository scripts or installs dependencies.

## Verification and maintenance

- Run build and fake-CLI tests in the standalone example. They prove AI calls use copied code, IDs round-trip, metadata/quotas arrive, output streams, permission replies work, Stop works and owned resources close.
- Change GeckIt's host contract: run typecheck, lint, provider/session/plugin/CLI tests, desktop and mobile builds.
- Change visible UI: mount actual components and app styles in Chrome; click through complete, partial, unavailable/loading and long-list states in both themes at desktop/phone sizes. Follow [performance checklist](performance.md).
- Keep source, lockfile, built entry and provenance together. GeckIt validates IDs and method signatures at load time; optional metadata is backward compatible under API v1.

Host organization: shared model/usage types in `shared/api.ts`, display normalization in `shared/provider-usage.ts` and `shared/model-details.ts`, scoped measurement cache in `main/sessions/provider-usage.ts`, quota display in `chat/ProviderUsage.tsx`.
