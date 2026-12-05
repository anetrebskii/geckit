# Contract: message sender in the channel contract

Addition to `ChannelSend` (`client/src/main/channels/channel-api.ts:57`), version 2, optional:

```ts
/** Who wrote this message, as the channel identifies them: its own stable user id and the name shown now. Used for attribution and the time log; never permissions. */
readonly sender?: { readonly id: string; readonly name?: string }
```

- Built-in channels fill it: Slack `event.user`, Discord `message.author.id`, Telegram the sender's user id (`request.actor`). Slack and Discord also pass the message's own `id` (`event.ts`, `message.id`), which `ChannelSend.id` already defines.
- Manager stores `sender` on its inbox message and hands it to the time log as `by` and `name`.
- A library that does not set it keeps working; its messages are logged without `by`.
- `docs/channel-contract.md` and `docs/channel-libraries.md` gain the field.
