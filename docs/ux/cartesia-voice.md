# Hear an answer on desktop

## Settings
Open Settings, Voice mode. A short header says what voice mode does and how to start and stop it. Below it, one card holds two rows, each with its own state on the right:

- **Speech detection** (Silero VAD, run by the GeckIt service where the conversations run, 2.3 MB once): Ready, Downloading with a percentage and a thin progress bar, or Download failed with Retry.
- **Cartesia voice**: Not set up or Connected. Not set up shows the form at once, led by a "Free to try" note: Cartesia's free plan includes monthly credits, enough to try voice mode at no cost, with Get a free API key opening https://play.cartesia.ai/keys. The form has API key (a password field), Voice ID (optional, blank selects Skylar) and Connect Cartesia. Connected says which voice reads replies and that each phrase uses credits, with Preview voice, Change key or voice (opens the same form with Save and Cancel; a blank key keeps the saved one) and Remove key. Fine print under the form: the key stays encrypted where your conversations run, and Preview, Play and voice mode send text to Cartesia.

Save stores locally and clears the key input. No network call on save. Preview voice uses the saved settings and a sample in Russian for Russian users, English otherwise.

## Chat
Play beside Copy on a completed assistant answer reads the prose aloud on this computer; Cartesia is asked by the GeckIt service where the conversations run. The accessible name names Cartesia. Without setup, explain where to add the key. Stop cancels loading or playback. Starting another clip in the window stops the old one. Leaving the surface releases playback. Do not change task state, focus or scroll. Keep microphone capture independent. No controls on phones.

## Feedback
Use native button keyboard navigation, visible focus and inline status or alerts. Keep the form in the existing scroll area. Give text feedback on storage, key, voice, credit, timeout or playback failures. Limit an explicit play to 5,000 characters to bound credit use and buffered audio. Refuse longer text visibly. Stop waiting for the provider after 60 seconds so a stalled connection releases the control. Never read skills or fenced code aloud.

## Continuous voice conversation
Use Voice mode beside Dictate in an open desktop conversation, on this computer or in a window connected to another computer (such as a headless server). The microphone and playback stay in the window; pause detection, transcription and Cartesia run on the service the window is connected to, so a remote computer adds network delay to each phrase. Its accessible description explains automatic sending and Cartesia playback. Settings, Voice mode installs Silero VAD in the background and shows progress, ready or Retry. Entering the mode also installs it. Ordinary Dictate still fills a draft and ends manually.

While on, show microphone status and End voice mode. After 160 ms of speech and about 800 ms of quiet, send one spoken turn to this chat. Keep listening across pauses, answers, silence and recoverable errors. Read new progress messages and answer phrases for the matching spoken turn. Show recent words as provisional local captions. Only the final transcript goes to the chat. Typed drafts and attachments stay untouched. During work, allow spoken exit without answering approvals. The agent keeps working after exit. The active conversation owns the microphone. Suspend capture away from it. Ending the mode discards unfinished audio and late results. A setup failure offers Retry and End voice mode. Pressing Voice mode with no Cartesia key does not fail: the composer shows a setup card, "Add a Cartesia key to talk", which says Cartesia's free plan lets the person try it at no cost, takes the key in place with Save and start, links Get a free API key, and offers Not now, which leaves voice mode. Save and start stores the key and starts listening at once.

Say “выключи голосовой режим”, “заверши разговор” or “end voice mode” as a separate request. These are handled locally, even when the assistant is busy. Do not treat quoted instructions or a request about a different task as an exit.

While generating or playing speech, speaking again interrupts audio. Skip audio also cancels the rest of this reply. Keep listening. Each automatic request sends at most 160 characters, with no prefetch. Cartesia may charge for the current fragment. A standalone “стоп” during playback skips the rest and keeps listening. A new request interrupting speech follows normal chat delivery. Outside playback, ask the person to repeat when ready if the agent is busy. If an uninterrupted phrase reaches three minutes, discard that phrase to bound audio memory. Keep listening and accept the next phrase after a pause.

## Manager
In the desktop Manager panel and window, use the same Voice mode button beside Dictate. In New conversation the first phrase creates the conversation with the chosen model. Continue listening there. Switching threads releases the microphone and discards unfinished speech. Channel threads omit Voice mode because Manager posts replies back to those channels. Leave pending decisions to the existing controls.
