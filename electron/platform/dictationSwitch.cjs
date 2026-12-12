// macOS's Siri & Dictation switch, as on-device recognition last reported it: when it is off, SFSpeechRecognizer still
// says it is available and only a recognition fails ("Siri and Dictation are disabled"), so the failure is remembered
// and This Mac reads as blocked until the user goes to turn it on or the memory expires.
const { SPEECH_DISABLED } = require('../../shared/speech.mjs');

/** System Settings › Keyboard, where the Dictation switch is. */
const DICTATION_SETTINGS = 'x-apple.systempreferences:com.apple.Keyboard-Settings.extension';

/** How long a failure keeps This Mac blocked before it is tried again (the user may have turned Dictation on meanwhile). */
const DICTATION_OFF_MS = 10 * 60_000;

/** Apple's own answer for the switch: kLSRErrorDomain 201, or its text in English (other languages carry the code). */
function isDictationOff(error) {
  if (!error) return false;
  if (error.reason === 'speech_disabled') return true;
  const text = typeof error === 'string' ? error : String(error.message ?? '');
  return /siri and dictation are disabled|kLSRErrorDomain\D{0,12}201\b/i.test(text);
}

/** @param {{ now?: () => number, ttlMs?: number }} [o] */
function createDictationSwitch({ now = Date.now, ttlMs = DICTATION_OFF_MS } = {}) {
  let offAt = 0;
  return {
    /** Remembers a failure that says the switch is off; true when it did. */
    note(error) {
      if (!isDictationOff(error)) return false;
      offAt = now();
      return true;
    },
    off: () => offAt > 0 && now() - offAt < ttlMs,
    /** The user went to turn it on: the next dictation tries This Mac again. */
    clear() {
      offAt = 0;
    },
    /** A helper status with the remembered switch: This Mac's readiness then says why it is blocked. */
    status(s) {
      return s && typeof s === 'object' && this.off() ? { ...s, dictationOff: true } : s;
    },
  };
}

/** One switch for the app: every caller of the helper sees the same Mac. */
const dictationSwitch = createDictationSwitch();

module.exports = { createDictationSwitch, dictationSwitch, isDictationOff, DICTATION_SETTINGS, DICTATION_OFF_MS, SPEECH_DISABLED };
