# Cartesia voice design
2026-12-28. Ready for review.

[Desktop UX](../../docs/ux/cartesia-voice.md) and [interactive layout](../../docs/design/cartesia-voice.html).

| Story and requirement | Decision | Check |
| --- | --- | --- |
| US1 FR1, FR2, FR4 | Local key, optional voice and paid preview disclosure in Voice mode | Save, replace, reopen, preview, remove, failed save |
| US2 FR2–FR5 | Explicit answer action and stop beside Copy | Check silence, interruption, error and phone exclusion |

The real form in Chrome (2704 × 1424 capture) fit in light mode. API key input accepted dummy data. The browser debugger detached before Save. Dark mode, keyboard navigation, playback and subsequent layout adjustments including the key link remain unverified. No open design questions. Preserve existing tokens, keyboard focus, local desktop boundary and single active clip per window. Use a mock for paid synthesis in preview.

Alex requested a separate Voice mode section on 2026-12-28. The settings render test verifies that Voice mode opens the key form and Correct and dictation does not. The earlier Chrome review predates this move.

US3 FR6–FR8 adds a conversation control beside Dictate and installation progress above the voice form in the same prototype. Preserve manual dictation and its keyboard behavior. Test installation, threshold transitions, cancellation and offline behavior.

The explicit continuous conversation request supersedes the single-draft pause switch. See the continuous voice section of the desktop UX.

US3 FR9 reuses the same button and listening strip in Manager. Verify the first turn, draft preservation, thread changes and channel exclusion.

US3 FR10–12 uses the existing inline strip for provisional captions, listening state, Skip audio and End voice mode. The person can interrupt aloud. Check the request count before and after interruption.
