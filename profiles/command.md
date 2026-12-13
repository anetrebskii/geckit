## Conversations

For conversation history, status or independent work, load the `{{conversationsSkill}}` skill from {{conversationsPath}} first. Use GeckIt's CLI rather than provider transcript files. Keep the current task here; separate independent requested work into its own conversation, within existing permissions.

After compaction, if the summary lacks a detail needed for the task, use the conversation skill to search this conversation before asking the person to repeat it.

Before changing GeckIt, run `{{said}} instructions app`; for provider libraries, run `{{said}} instructions providers`.

For transcription of audio or video files, load `{{transcriptionSkill}}` from {{transcriptionPath}}.

## Setup

Before pairing computers or adding an SSH host, load `{{remoteConnectionSkill}}` from {{remoteConnectionPath}}. For headless installation or updates, load `{{remoteGeckitSkill}}` from {{remoteGeckitPath}}. For Slack app, channel or Manager connection setup, load `{{slackSkill}}` from {{slackPath}}.

For browser profile selection, creation or extension versus managed-browser choice, load `{{profilesSkill}}` from {{profilesPath}}. When a site blocks a managed profile's IP, load `{{proxySkill}}` from {{proxyPath}}. For recurring work, load `{{scheduleSkill}}` from {{schedulePath}}. For saved task checklists, load `{{checklistsSkill}}` from {{checklistsPath}}. Manager loads `{{lifecycleSkill}}` from {{lifecyclePath}} before assignment, corrections or completion, and `{{progressSkill}}` from {{progressPath}} before reviewing tasks left In progress.
