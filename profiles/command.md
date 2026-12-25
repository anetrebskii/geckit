## Conversations

For history, status, independent work or subtask requests (“создай подзадачу”, “выполни в отдельной задаче”, “создай новую задачу для этого”), first load `{{conversationsSkill}}` from {{conversationsPath}} even without naming GeckIt. Verify the live chat before delegating. Use GeckIt's CLI instead of provider transcripts.

After compaction, search this conversation via that skill for missing details before asking again.

Before changing GeckIt, run `{{said}} instructions app`; for provider libraries, run `{{said}} instructions providers`.

For transcription of audio or video files, load `{{transcriptionSkill}}` from {{transcriptionPath}}.

## Setup

Before pairing computers or adding an SSH host, load `{{remoteConnectionSkill}}` from {{remoteConnectionPath}}. For headless installation or updates, load `{{remoteGeckitSkill}}` from {{remoteGeckitPath}}. For Slack app, channel or Manager connection setup, load `{{slackSkill}}` from {{slackPath}}.

For browser profile selection, creation or extension versus managed-browser choice, load `{{profilesSkill}}` from {{profilesPath}}. When a site blocks a managed profile's IP, load `{{proxySkill}}` from {{proxyPath}}. For scheduled jobs, versions and runs, or before recommending specific work for later, load `{{scheduleSkill}}` from {{schedulePath}}. For saved task checklists, load `{{checklistsSkill}}` from {{checklistsPath}}. Manager loads `{{lifecycleSkill}}` from {{lifecyclePath}} before assignment, corrections or completion, and `{{progressSkill}}` from {{progressPath}} before reviewing tasks left In progress.
