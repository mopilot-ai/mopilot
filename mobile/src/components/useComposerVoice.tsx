// What a chat composer's mic opens: the voice note the computer transcribes, or, on a build that dictates on the phone, dictation with that note a switch away.
import { useMemo } from 'react';
import { dictator } from '../platform/dictation';
import type { Media } from '../platform/media';
import type { Owned } from '../remote/client';
import { DictationMenu } from './DictationMenu';
import { VoiceNote } from './VoiceNote';

export function useComposerVoice({
  media,
  request,
  draft,
  setDraft,
  onBusy,
}: {
  /** Photos, camera and voice notes; absent where the app has none, and then there is no mic. */
  media?: Media;
  request: Owned;
  draft: string;
  setDraft: (value: string | ((old: string) => string)) => void;
  onBusy: (busy: boolean) => void;
}) {
  const native = useMemo(() => dictator(), []);
  if (!media) return undefined;
  const note = (busy: (value: boolean) => void) => (
    <VoiceNote {...{ media, request }} caps={null} onBusy={busy} use={(t) => setDraft((old) => (old.trim() ? `${old.trim()} ${t}` : t))} />
  );
  if (!native) return note(onBusy);
  return (open: boolean) => <DictationMenu {...{ native, open, draft, setDraft, onBusy }} voice={note} />;
}
