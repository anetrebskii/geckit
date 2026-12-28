# Cartesia voice for desktop answers

Requested 2026-12-28. Draft for the working tree.

## User stories and acceptance
- US1 (P1) As a desktop user I can save my own Cartesia key, try a voice in my language and remove the key. Starting empty, save, reopen, preview and remove. The saved key never appears in the reopened form.
- US2 (P2) I can hear an answer from the current assistant on demand. With a saved key, play an answer, stop it and play another without overlapping audio. My transcript remains intact.

## Requirements
- FR1 Save and replace a protected credential and optional voice ID on this computer. Keep it out of exported settings, phone access and logs.
- FR2 Explain what goes to Cartesia and when credits are used. Playback is manual unless the user starts Voice mode. A preview uses a fixed sample.
- FR3 Speak final assistant prose and visible progress in Voice mode. Skip tool output, code blocks and skill footers. Offer stop during generation and playback.
- FR4 Give actionable, safe feedback for absent credentials, unavailable storage, invalid voices, exhausted credits or connectivity failures.
- FR5 Keep existing dictation, approvals and chat providers unchanged. No unattended microphone startup, phone playback or account creation.

## Success criteria
One explicit play produces at most one synthesis request. No synthesis on load or save. Removing the key prevents further requests. Zero saved key values returned to the UI. Tests run offline.

## US3 (P1) Talk until I explicitly stop
- FR6 Download Silero VAD in the background with progress and retry. Share concurrent requests and reuse verified files.
- FR7 Within a voice conversation, silence ends just one phrase. Send it to that chat, read the corresponding final answer and continue listening without another click.
- FR8 Exit by spoken request or button, cancel audio and discard late results. Keep drafts, approvals and unrelated chats separate. Ordinary dictation stays manual.
- FR9 Start Voice mode in an existing or new desktop Manager conversation. Keep it active after the first message creates the session. Keep channel threads out of automatic sending.
- FR10 Speak visible progress updates and completed phrases as they arrive during a spoken turn.
- FR11 Show provisional local captions while the person speaks. Send only the final transcript.
- FR12 Stop playback and further synthesis on interruption. Limit each automatic synthesis request to one short fragment. Keep the conversation open.
