// The app's on-device dictation module (modules/mopilot-dictation, iOS only) with its events checked; null in a build without the flag and where the module is not linked (Android, the web preview, an older native build).
import { onDeviceDictationOn } from '../remote/dictationFlag';

export type Started = 'ok' | 'mic-denied' | 'speech-denied' | 'unavailable' | 'busy' | 'cancelled';
export type Heard = { run: number } & (
  | { type: 'words'; text: string; ends: boolean }
  | { type: 'level'; level: number }
  | { type: 'interrupted' }
  | { type: 'end'; failed: boolean }
);
export type Dictator = {
  /** Asks for the permissions it lacks, then listens; `run` comes back on everything heard. */
  start(run: number): Promise<Started>;
  /** Closes the microphone and waits for the last words, which end the run. */
  finish(): void;
  /** Drops the run: nothing more is heard. */
  cancel(): void;
  listen(listener: (heard: Heard) => void): () => void;
};

type Raw = {
  start(run: number): Promise<string>;
  finish(): void;
  cancel(): void;
  addListener(name: 'onDictation', listener: (event: Record<string, unknown>) => void): { remove(): void };
};

const STARTED: readonly string[] = ['ok', 'mic-denied', 'speech-denied', 'unavailable', 'busy', 'cancelled'];

function checked(event: Record<string, unknown>): Heard | null {
  const { run, type } = event;
  if (typeof run !== 'number') return null;
  if (type === 'words') return typeof event.text === 'string' ? { run, type, text: event.text, ends: event.ends === true } : null;
  if (type === 'level') return typeof event.level === 'number' ? { run, type, level: Math.min(1, Math.max(0, event.level)) } : null;
  if (type === 'interrupted') return { run, type };
  return type === 'end' ? { run, type, failed: event.failed === true } : null;
}

/** Where the native module is looked up (Expo registers each linked one on this global); a test puts its own here. */
export const nativeDictation: { load: () => Raw | null } = {
  load: () => (globalThis as { expo?: { modules?: Record<string, Raw | undefined> } }).expo?.modules?.MoPilotDictation ?? null,
};

export function dictator(): Dictator | null {
  if (!onDeviceDictationOn()) return null;
  const raw = nativeDictation.load();
  if (!raw) return null;
  return {
    start: async (run) => {
      const answer = await raw.start(run);
      return STARTED.includes(answer) ? (answer as Started) : 'unavailable';
    },
    finish: () => raw.finish(),
    cancel: () => raw.cancel(),
    listen: (listener) => {
      const subscription = raw.addListener('onDictation', (event) => {
        const heard = checked(event);
        if (heard) listener(heard);
      });
      return () => subscription.remove();
    },
  };
}
