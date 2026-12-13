# Plan
Follow [design](design.md). Persist a boolean preference. Use live provider spend signals and service timers. Retain eligible drivers until the deadline. Recheck state and VPN before dispatch. Expose an optional deadline on ChatSession and a deadline-scoped skip over the existing renderer contract. Test with fake time and drivers, without contacting providers.

Call the held driver’s compact() method. Drivers can complete via a promise or normal turn events. Only providers that implement a native slash command may declare compactCommand. Never send an ordinary prompt as a fallback.
