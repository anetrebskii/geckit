# Hear an answer on desktop

## Settings
Open Settings, Voice mode, Cartesia voice. Explain that Play and Voice mode send answer text to Cartesia, previews send a sample and both use credits. API key is a password field. Get a Cartesia API key opens https://play.cartesia.ai/keys. Voice ID is optional and blank selects Skylar. Save stores locally and clears the key input. A blank key after setup keeps the saved one. Remove key clears setup. Preview voice uses the saved settings and a sample in Russian for Russian users, English otherwise. Disable preview while edits are pending. No network call on save.

## Chat
Play beside Copy on a completed assistant answer reads the prose on this computer. The accessible name names Cartesia. Without setup, explain where to add the key. Stop cancels loading or playback. Starting another clip in the window stops the old one. Leaving the surface releases playback. Do not change task state, focus or scroll. Keep microphone capture independent. No controls on phones.

## Feedback
Use native button keyboard navigation, visible focus and inline status or alerts. Keep the form in the existing scroll area. Give text feedback on storage, key, voice, credit, timeout or playback failures. Limit an explicit play to 5,000 characters to bound credit use and buffered audio. Refuse longer text visibly. Stop waiting for the provider after 60 seconds so a stalled connection releases the control. Never read skills or fenced code aloud.

## Continuous voice conversation
Use Voice mode beside Dictate in an open desktop conversation. Its accessible description explains automatic sending and Cartesia playback. Settings, Voice mode installs Silero VAD in the background and shows progress, ready or Retry. Entering the mode also installs it. Ordinary Dictate still fills a draft and ends manually.

While on, show microphone status and End voice mode. After 160 ms of speech and about 800 ms of quiet, send one spoken turn to this chat. Keep listening across pauses, answers, silence and recoverable errors. Read new progress messages and answer phrases for the matching spoken turn. Show recent words as provisional local captions. Only the final transcript goes to the chat. Typed drafts and attachments stay untouched. During work, allow spoken exit without answering approvals. The agent keeps working after exit. The active conversation owns the microphone. Suspend capture away from it. Ending the mode discards unfinished audio and late results. A setup failure offers Retry and End voice mode.

Say “выключи голосовой режим”, “заверши разговор” or “end voice mode” as a separate request. These are handled locally, even when the assistant is busy. Do not treat quoted instructions or a request about a different task as an exit.

While generating or playing speech, speaking again interrupts audio. Skip audio also cancels the rest of this reply. Keep listening. Each automatic request sends at most 160 characters, with no prefetch. Cartesia may charge for the current fragment. A standalone “стоп” during playback skips the rest and keeps listening. A new request interrupting speech follows normal chat delivery. Outside playback, ask the person to repeat when ready if the agent is busy. If an uninterrupted phrase reaches three minutes, discard that phrase to bound audio memory. Keep listening and accept the next phrase after a pause.

## Manager
In the desktop Manager panel and window, use the same Voice mode button beside Dictate. In New conversation the first phrase creates the conversation with the chosen model. Continue listening there. Switching threads releases the microphone and discards unfinished speech. Channel threads omit Voice mode because Manager posts replies back to those channels. Leave pending decisions to the existing controls.
