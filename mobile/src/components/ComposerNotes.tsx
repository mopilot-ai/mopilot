// The composer's lines about what a message is being given: a photo or video being got ready, why one was left out, why the microphone did not hear, and where the words are made on a build that offers both.
import { Linking } from 'react-native';
import type { Voice } from '../remote/useComposerVoice';
import type { Picking } from '../remote/usePicking';
import { t } from '../ui/i18n';
import { ComposerNote } from './ComposerNote';

/** iOS asks for a microphone or a camera once; after a refusal only its Settings give it. */
const settings = () => ({
  label: t('composer.openSettings'),
  onPress: () => void Linking.openSettings(),
});

/** Whether there is a line to draw: with none the composer has nothing at its top and may rest. */
export const hasNotes = (voice: Voice | undefined, picking: Picking | null | undefined): boolean =>
  !!voice?.error || !!(voice?.other && voice.phase !== 'idle') || !!picking?.doing || !!picking?.error;

export function ComposerNotes({ voice, picking }: { voice?: Voice; picking?: Picking | null }) {
  const doing = picking?.doing;
  return (
    <>
      {doing && (
        <ComposerNote
          busy
          text={doing.words}
          progress={doing.progress}
          action={doing.stop && { label: t('composer.cancel'), onPress: doing.stop }}
        />
      )}
      {picking?.error && <ComposerNote bad text={picking.error} action={picking.denied ? settings() : undefined} dismiss={picking.clear} />}
      {voice?.error && <ComposerNote bad text={voice.error} action={voice.denied ? settings() : undefined} dismiss={voice.clear} />}
      {voice?.other && voice.phase !== 'idle' && (
        <ComposerNote text={t('composer.listening')} action={{ label: voice.other.label, onPress: voice.other.pick }} />
      )}
    </>
  );
}
