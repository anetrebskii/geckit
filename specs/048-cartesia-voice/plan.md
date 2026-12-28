# Cartesia voice implementation

Follow [design](design.md) and its linked UX and layout. Desktop Electron only. Cartesia uses the built-in fetch API. Silero adds onnxruntime-web for inference. Use an optional local preload capability typed in shared/api.ts. Electron main guards the sender, encrypts credentials with OS-backed safeStorage and calls the fixed Cartesia endpoint. Keep credentials out of service settings and remote calls. Renderer plays one temporary WAV object URL at a time. Keep work out of transcript rendering. Test with fake storage and recorded response shapes, review UI against performance.md. Constitution I–VI satisfied.

US3 reuses Whisper's resumable model downloader. Main owns local ONNX inference. A microphone worklet collects 16 kHz mono samples for the desktop IPC bridge only during opted-in chat recordings. Silero uses 512 samples with 64 samples of context and per-recording recurrent state. Keep activation scoped to one open conversation. Use local stop-command recognition and a bounded audio buffer. ONNX Runtime Web provides local CPU inference on all desktop targets without separate native builds.

FR9 shares VoiceConversation between the two desktop composers. Use the selected Manager transcript and existing request receipts. Keep capture bound to the selected conversation through first-session creation.

FR10–12 reuses local Whisper for bounded, best-effort previews and final transcription. Follow the matching user turn and the assistant's visible text, filtering before splitting. Request one short phrase at a time with the existing Cartesia client. Wait for playback to finish before requesting more. Abort on speech onset and discard pending audio.
