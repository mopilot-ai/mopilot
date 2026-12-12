// What the new-chat page's Dictate sheet holds: the voice note the computer transcribes, or, on a build that dictates on the phone, dictation with the words shown in the sheet and that note a switch away.
import { useMemo } from 'react';
import { dictator } from '../platform/dictation';
import type { Media } from '../platform/media';
import type { Capabilities, Owned } from '../remote/client';
import { DictationMenu } from './DictationMenu';
import { VoiceNote } from './VoiceNote';

export function NewChatVoice({
  media,
  request,
  caps,
  text,
  setText,
  open,
  used,
}: {
  media: Media;
  request: Owned;
  caps: Capabilities | null;
  text: string;
  setText: (value: string | ((old: string) => string)) => void;
  open: boolean;
  /** the computer's transcript went into the field: the sheet is done with */
  used: () => void;
}) {
  const native = useMemo(() => dictator(), []);
  const note = (onBusy?: (busy: boolean) => void) => (
    <VoiceNote
      {...{ media, request, caps, onBusy }}
      use={(t) => {
        setText((old) => (old.trim() ? `${old.trim()} ${t}` : t));
        used();
      }}
    />
  );
  if (!native) return note();
  return <DictationMenu {...{ native, open }} draft={text} setDraft={setText} voice={note} preview />;
}
