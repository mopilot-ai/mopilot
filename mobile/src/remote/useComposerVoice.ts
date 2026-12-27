// One voice input for every composer: the note the computer turns into words or, on a build that dictates, the phone's own ear. What was said goes into the draft, where it can be changed before anything is sent.
import { useMemo, useRef, useState } from 'react';
import { dictator, type Dictator } from '../platform/dictation';
import type { Media } from '../platform/media';
import { t } from '../ui/i18n';
import type { Capabilities, Owned } from './client';
import { useDictation } from './useDictation';
import { type Meter, useMeter } from './useMeter';
import { type Recorder, useVoiceNote } from './useVoiceNote';

export type Voice = {
  /** `starting`: the microphone is opening (iOS may be asking); `working`: the words are being made. */
  phase: 'idle' | 'starting' | 'recording' | 'working';
  meter: Meter;
  start: () => void;
  /** Ends the recording: what was said becomes text in the draft. */
  finish: () => void;
  /** Drops it: the draft is what it was. */
  cancel: () => void;
  /** Why the last try failed, until `clear`. */
  error: string | null;
  /** iOS will not ask again: only its Settings give the microphone. */
  denied: boolean;
  clear: () => void;
  /** On a build with two ears: the way to the other one, which goes on listening in its place. */
  other?: { label: string; pick: () => void };
};

/** Stand in where the app has no microphone or the build no dictation of its own, so the hooks below are the same on every page. Without a microphone there is no voice to start: only a page that goes away asks it to stop. */
const NO_RECORDER = { cancelRecording: () => Promise.resolve() } as Recorder;
const NO_DICTATOR = { listen: () => () => undefined } as unknown as Dictator;

/** The ear picked last, for this run of the app. */
export const pickedEar: { on: 'phone' | 'computer' } = { on: 'phone' };

/** What the draft reads once words are added: after what is typed, on its own line of words. */
const after = (draft: string, said: string) => (draft.trim() ? `${draft.trim()} ${said}` : said);

export function useComposerVoice({
  media,
  request,
  caps = null,
  draft,
  setDraft,
}: {
  /** Photos, camera and the microphone; absent where the app has none, and then there is no voice. */
  media?: Media;
  request: Owned;
  caps?: Capabilities | null;
  draft: string;
  setDraft: (value: string | ((old: string) => string)) => void;
}): Voice | undefined {
  const native = useMemo(() => dictator(), []);
  const [phone, setPhone] = useState(!!native && pickedEar.on === 'phone');
  const note = useVoiceNote({ media: media ?? NO_RECORDER, request, caps, onText: (said) => setDraft((old) => after(old, said)) });
  const own = useDictation(native ?? NO_DICTATOR, draft, setDraft);
  const loud = useRef(0);
  loud.current = own.level;
  const ear = useMemo(() => ({ level: () => loud.current }), []);
  const meter = useMeter(ear, own.state.phase === 'listening');
  // the phone writes the words into the draft as they are said: dropping them puts back what stood there
  const before = useRef(draft);
  if (!media) return undefined;
  const listen = () => {
    before.current = draft;
    void own.start();
  };
  const change = (on: 'phone' | 'computer') => () => {
    pickedEar.on = on;
    setPhone(on === 'phone');
    if (on === 'phone') {
      void note.discard();
      listen();
    } else {
      own.cancel();
      void note.start();
    }
  };
  if (native && phone) {
    const { state } = own;
    const refused = state.phase === 'denied' ? t(state.what === 'microphone' ? 'composer.allowMic' : 'composer.allowSpeech') : null;
    const PHASES = { starting: 'starting', listening: 'recording', finishing: 'working' } as const;
    return {
      phase: PHASES[state.phase as keyof typeof PHASES] ?? 'idle',
      meter,
      start: listen,
      finish: own.finish,
      cancel: () => {
        own.cancel();
        setDraft(before.current);
      },
      error: state.phase === 'paused' ? t('composer.micTaken') : state.phase === 'failed' ? state.message : refused,
      denied: !!refused,
      clear: own.cancel,
      other: { label: t('composer.useComputer'), pick: change('computer') },
    };
  }
  return {
    phase: note.waiting ? 'starting' : note.phase === 'transcribing' ? 'working' : note.phase,
    meter: note.meter,
    start: () => void note.start(),
    finish: () => void note.stop(),
    cancel: () => (note.phase === 'transcribing' ? note.cancelTranscribing() : void note.discard()),
    error: note.error,
    denied: note.denied,
    clear: note.clear,
    ...(native ? { other: { label: t('composer.usePhone'), pick: change('phone') } } : {}),
  };
}
