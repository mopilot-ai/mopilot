# Dictation on the phone

Off unless a build sets `EXPO_PUBLIC_MOPILOT_DICTATION=1` (iOS only). The same variable adds the dictation wording of the microphone string. Every build carries the Speech Recognition permission string, because the module is linked either way and App Store Connect refuses a build that references the API without it (90683). Without the flag or the native module (`mobile/modules/mopilot-dictation`), the composer's mic opens the voice note the computer transcribes, as before.

- Tapping the mic listens at once. Words appear in the composer after what was already typed, and nothing is sent until you press Send. It works with the computer offline.
- Recognition runs on the iPhone only. A language iOS cannot recognize on the device is refused; audio is never sent to a server.
- A small switch under it picks **On your computer**, the voice note with the higher-quality transcription, which needs the computer online. The choice lasts while the app runs.
- States: starting (permission prompts), listening, transcribing (waiting up to 3 s for the last words), paused (a call or another app took the microphone, or the app left the screen; **Resume** goes on after the words so far), permission refused (**Open Settings**), failed (**Try again**).
- Typing, sending, closing the mic or leaving the chat ends dictation and keeps the words the field has.

The engine switch and the joining of the recognizer's restarted transcripts are adapted from Codync (Apache-2.0); see `scripts/third-party/codync-dictation.json` and the phone's Licences screen.
