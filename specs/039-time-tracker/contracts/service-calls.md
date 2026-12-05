# Contract: service calls

## `time:mark` (renderer and remote client -> service, fire and forget)

```ts
type TimeMarkInput =
  | { kind: 'typing'; phase: 'start' | 'end'; at: string; task: number; keys?: number }
  | { kind: 'dictation'; phase: 'start' | 'end'; at: string; task: number }
  | { kind: 'open'; phase: 'start' | 'end'; at: string; task: number; recovered?: true } // phone only
```

- `device` is never sent by the caller. Desktop main adds it from the platform; the remote link adds the device the client declared in `link:can`.
- Desktop `open` marks are not sent: the service derives them from `chat:watching`.
- The service validates the shape, adds `folder` on starts, and appends. Invalid input is dropped and reported through the error report, not thrown to the window.
- A remote client sends its outbox in order and waits for the acknowledgement of each batch: `time:marks` (`TimeMarkInput[]` -> `{ accepted: number }`).

## `time:today` (renderer -> service, request)

Returns `DayTotals` for the current local day (see [data-model.md](../data-model.md)), running spans counted to now. Asked on mount, each minute while visible, and on focus.

## `geckit time` (product CLI domain `time`)

```
geckit time [today|yesterday|YYYY-MM-DD] [--to YYYY-MM-DD] [--spans] [--messages]
```

- Default: today's totals, device split, per-task lines, message counts by `via`, skipped count. Wording in [UX section 7](../../../docs/ux/time-tracker.md).
- `--spans`: CSV with header `kind,task,device,folder,start,end,seconds,keys,recovered,source,via,by,name,chat,thread,id,manager,session,chars,link`.
- `--messages` with a range: one row per day, columns per `via`.
- Exit code 0 with "Nothing recorded on <date>." for an empty day; 2 with the bad-date sentence.

## Desktop main -> service

- `core:idle` answers with the idle seconds as well as the state.
- New core events `core:lock` and `core:suspend`, beside `core:resume`.
