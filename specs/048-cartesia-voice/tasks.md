# Cartesia voice tasks
- [x] T001 FR1 Define the desktop-only contract in client/src/shared/api.ts and preload/index.ts.
- [x] T002 US1 FR1–2, FR4 Implement guarded storage and synthesis in client/src/main/cartesia.ts and index.ts.
- [x] T003 US1 FR2, FR4 Add settings and preview in renderer/src/ui and SettingsDialog.tsx.
- [x] T004 US2 FR3, FR5 Add controlled playback to chat/Transcript.tsx.
- [x] T005 US1 US2 FR1–5 Verify with client/test/cartesia.test.ts, desktop UI review and project checks.

## Verification
All five requirements mapped to tasks before implementation. The full client run passed 2,637 tests with 11 skipped. After refining the prose filter and adding a key link, the four Cartesia tests, typecheck, lint and build passed. No live Cartesia call. See design.md for UI review limitations.

## Performance review
Needs measuring in Electron during playback. The memoized transcript turn keeps its existing props. No per-answer IPC on mount or synthesis during rendering. Only the settings form loads local setup on mount. Input updates stay in the form. Play creates audio on demand and releases the URL when done. No new list traversal, timer, animation or hover handler.

- [x] T006 US3 FR6 Share the verified downloader with Silero and expose desktop progress and retry.
- [x] T007 US3 FR7 Run local inference and finalize a single phrase at each speech endpoint.
- [x] T008 US3 FR6–7 Test resume, silence, pauses and the real model separately from offline fixtures.

## Silero verification
The desktop model downloader installed 2,327,524 bytes with the pinned SHA-256 in GeckIt Local. In a direct CPU test, 2.048 seconds of silence did not trigger an endpoint. A 2.785-second synthetic phrase triggered one after 896 ms of additional silence. An isolated Electron integration test passed the same recording through a synthetic media stream, the built worklet, preload and Silero IPC. With 250 ms initial padding it detected the end at 3.968 seconds. No physical microphone, live transcription or packaged installer was exercised.
The client build, typecheck and lint passed. The full suite passed 2,640 tests, skipping 11. The settings render test verifies the Silero section appears only in Voice mode. The detector batches four frames per IPC request, does no per-frame React rendering and stops with capture.

- [x] T009 US3 FR7–8 Keep the microphone active across turns, correlate final answers, stop by voice or button and test cancellation.

## Continuous mode verification
An isolated Electron test supplied two consecutive synthetic utterances to the same microphone stream. The built worklet and preload, Silero, Whisper and the conversation component were real. The agent and Cartesia were fixtures. Each turn was sent and played once. The third phrase, “Пожалуйста, выключи голосовой режим”, closed the stream without sending a message. In a separate run, clicking End voice mode while Whisper was pending stopped capture and discarded the late result. Physical microphone, echo on speakers, real agent and live Cartesia remain unverified.

Final verification passed typecheck, lint, build and 2,644 client tests (11 skipped). The oversized phrase test verifies that the next phrase is accepted without reopening the microphone.

- [x] T010 US3 FR9 Connect ManagerComposer and ManagerChat to VoiceConversation and verify local conversations, thread changes and channel exclusion.
- [x] T011 US3 FR10–12 Speak progress and incremental answers, show provisional speech and verify interruption and request limits.

## Manager and incremental speech verification
In isolated Electron, a synthetic stream through the worklet, Silero and Whisper showed partial words before submission. Two turns used one microphone and one newly created Manager session. For each turn, the Cartesia fixture received the progress sentence and the first answer sentence. Speech interrupted both seven-second clips before later sentences were requested. The typed draft survived. A separate switch to Slack during transcription discarded late results. Physical echo cancellation, a live Manager and Cartesia billing remain unverified.

Typecheck, lint and build passed. The full client suite passed 2,649 tests with 11 skipped after increasing the file descriptor limit for the settings watcher. Tests cover voiced progress, duplicate snapshots, request size, CLI results, stop commands and rolling previews.
