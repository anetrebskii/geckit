# Skill tracking requirements

1. Each AI provider detects which skills the assistant uses.
2. Claude, Codex and third-party providers report usage through a common interface.
3. Distinguish confirmed use from inferred use. Reading a skill file alone does not confirm use.
4. Record the skill name, source and the first available identifier in this order.
   - **Skill version** — Use the top-level `version` in the loaded `SKILL.md` frontmatter, including integers such as `version: 1`. Preserve the declared value.
   - **Plugin version** — If the skill has no version, use the installed version of the plugin that supplied it. Label it `plugin`.
   - **Hash** — If neither version is available, use SHA-256 of the exact `SKILL.md` bytes at load time. Label it `sha256`. If the file is unavailable, report `unknown`.
5. Link each use to the conversation, message and job run that produced it.
6. Show skills and known versions below each final AI response on desktop and paired iOS and Android devices. Preserve the host's labels when reopening a conversation. Never resolve versions against the phone's files.
7. While work is in progress, Manager automatically adds each skill as soon as the provider reports it. Update the existing progress message in GeckIt and Slack without sending separate notifications. In the open mobile Manager chat, show the current thread's update until the answer arrives.
8. Group skills by job in Manager’s progress updates and final replies. List Manager’s own skills separately.
9. Include the complete skill list in the final reply in GeckIt and in the existing Slack thread when the job reports there.
10. Show each skill once per job. Count distinct invocations separately and ignore duplicate events, replays and delivery retries.
11. Save usage history locally for future analysis.
12. Preserve the identifier and its source at the time of use. Never substitute a later installation, a scheduled job version or a locally assigned revision number.

Document tracking and an analytics dashboard are outside the first release.
