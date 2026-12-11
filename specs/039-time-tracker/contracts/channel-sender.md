# Contract: message sender in the channel contract

Addition to `ChannelSend` (`client/src/main/channels/channel-api.ts:57`), version 2, optional:

```ts
/** Who wrote this message, as the channel identifies them: its own stable user id and the name shown now. Used for attribution and the time log; never permissions. */
readonly sender?: { readonly id: string; readonly name?: string }
```

- Built-in channels fill it: Slack `event.user`, Discord `message.author.id`, Telegram the sender on the incoming bot message. Slack and Discord pass the native ID as `id`. Telegram passes it as `messageId` alongside its existing delivery ID. Manager stores the native ID even when its internal delivery ID differs.
- Manager stores `sender` on its inbox message and hands it to the time log as `by` and `name`. Optional `timeSource` gives the native chat and thread IDs, message time, character count and permalink where available. The adapters capture the count before adding context or attachment descriptions.
- A library that does not set it keeps working; its messages are logged without `by`.
- `docs/channel-contract.md` and `docs/channel-libraries.md` gain the field.
