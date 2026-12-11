# Contract: service calls

## `time:mark` (renderer and remote client -> service, fire and forget)

```ts
type TimeMarkInput =
  | { kind: 'typing'; phase: 'start' | 'end'; at: string; session?: string; keys?: number }
  | { kind: 'dictation'; phase: 'start' | 'end'; at: string; session?: string }
  | { kind: 'open'; phase: 'start' | 'end'; at: string; session: string; recovered?: true } // phone only
```

- `device` is never sent by the caller. Desktop main adds it from the platform; the remote link adds the device the client declared in `link:can`.
- Desktop main reports the focused conversation, idle seconds and availability through local `desktop:time`. The service handles idle backdating and owns the open stretch. It tracks input marks separately by renderer window.
- Chat reports which conversation is actually visible through the shared renderer API. The service's existing transcript subscription remains independent of this visibility signal.
- The caller names only the conversation. The service adds `task` (its number) or `manager` (its thread id) from the session, `folder` on starts, validates the shape and appends. Invalid input is dropped and reported through the error report, not thrown to the window.
- A remote client keeps an outbox per paired computer. It sends marks in order and waits for the acknowledgement of each batch: `time:marks(marks, seen, live)` → `{ accepted: number }`. Batches contain up to 100 marks, `seen` is the phone's latest checkpoint, and `live` contains its open starts. An end carries its original start time as `began` so a phone can finish a stretch across service recovery. The existing full-access link negotiates `timeMarks` and declares a phone platform. The authenticated device supplies the pairing identity.

## `time:today` (renderer -> service, request)

Returns `DayTotals` for the current local day (see [data-model.md](../data-model.md)), running spans counted to now. Asked on mount, each minute while visible, on focus, and after a local `time:changed` notification. Remote clients have no report access through these calls.

## `time:activity` (local desktop Chat renderer -> service, request)

Takes 7 or 30 and optionally a local calendar end date in `YYYY-MM-DD`. Defaults to today and rejects future or invalid dates. Returns chronological `ActivityDay` entries with daily and per-channel message counts, per-task time and message totals, and the existing ranks. Missing days have zero totals. Activity asks on open, range change, end-date change or retry through the local desktop service connection.

## `geckit time` (local CLI)

```
geckit time [today|yesterday|YYYY-MM-DD] [--to YYYY-MM-DD] [--spans] [--messages]
```

- Default: today's totals, device split, per-task lines, message counts by `via`, skipped count. Wording in [UX section 7](../../../docs/ux/time-tracker.md).
- `--spans`: CSV with header `kind,session,task,manager,device,folder,start,end,seconds,keys,recovered,source,via,by,name,chat,thread,id,chars,link`.
- `--messages`: one CSV row per day, with a count column per `via`.
- Run on the computer where the log lives. The command reads files directly and works while the service is stopped.
- Exit code 0 with "Nothing recorded on <date>." for an empty day; 2 with the bad-date sentence.

## Desktop main -> service

- Main reports focus changes, five-minute idle transitions, lock, suspend and return through `desktop:time`. The local RPC socket owns its marks, and a window or socket closing ends its outstanding marks. The remote server does not close phone marks when its link drops.
