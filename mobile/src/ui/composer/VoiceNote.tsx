// A voice note in the rebuilt composer: Record voice note, a live meter with Stop and Close dictation, "Transcribing…", and the transcript handed to the field for editing; the media, request and transcription calls are today's (plan R6).
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { ErrorLine } from '../../components/ui';
import { OpenSettings } from '../../components/OpenSettings';
import { Waveform } from '../../components/Waveform';
import { AccessDenied } from '../../platform/accessDenied';
import type { Media } from '../../platform/media';
import { explain, transcribe, type Capabilities, type Owned } from '../../remote/client';
import { useMeter } from '../../remote/useMeter';
import { Cancelled } from '../../remote/upload';
import { copy, useCopyLanguage } from './copy';
import { Check, Mic, X } from './icons';
import { colors, feedback, radii, spacing, themedStyleSheet, typography, useMobileColorScheme } from './theme';
import { Tap } from '../ds/Tap';

type Phase = 'idle' | 'recording' | 'transcribing';

/** One round control of the recording bar. */
function Round({ label, onPress, children }: { label: string; onPress: () => void; children: React.ReactNode }) {
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      dimTo={feedback.pressedOpacity}
      style={local.round}
    >
      {children}
    </Tap>
  );
}

export function VoiceNoteV2({
  media,
  request,
  caps,
  use,
  onBusy,
}: {
  media: Media;
  request: Owned;
  caps: Capabilities | null;
  use: (text: string) => void;
  /** Told whether a recording or a transcription is under way, so a menu holding this stays open. */
  onBusy?: (busy: boolean) => void;
}) {
  useCopyLanguage();
  useMobileColorScheme();
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  // a refusal the system will not ask about again: the way forward is Settings
  const [denied, setDenied] = useState(false);
  const busy = phase !== 'idle';
  const meter = useMeter(media, phase === 'recording');
  useEffect(() => {
    onBusy?.(busy);
  }, [busy, onBusy]);
  const alive = useRef(true);
  const sending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      alive.current = false;
      sending.current?.abort();
      void media.cancelRecording().catch(() => {
        /* Nothing is recording after the view is gone. */
      });
    },
    [media],
  );
  const starting = useRef(false);
  const [waiting, setWaiting] = useState(false);
  async function start() {
    // a second tap while the microphone prompt or the recorder is still opening must not start another recording
    if (starting.current) return;
    starting.current = true;
    setWaiting(true);
    setError(null);
    setDenied(false);
    try {
      await media.startRecording();
      setPhase('recording');
    } catch (e) {
      setError(explain(e));
      setDenied(e instanceof AccessDenied);
    } finally {
      starting.current = false;
      setWaiting(false);
    }
  }
  async function stop() {
    setPhase('transcribing');
    const controller = new AbortController();
    sending.current = controller;
    try {
      const clip = await media.stopRecording();
      const result = await transcribe(request, clip, caps, controller.signal);
      // the words go to the field, where they can be edited before anything is sent (the transcript is never empty: transcribe refuses silence)
      if (alive.current) use(result.text);
    } catch (e) {
      if (alive.current && !(e instanceof Cancelled)) setError(explain(e));
    } finally {
      sending.current = null;
      if (alive.current) setPhase('idle');
    }
  }
  async function discard() {
    setPhase('idle');
    try {
      await media.cancelRecording();
    } catch (e) {
      setError(explain(e));
    }
  }
  return (
    <View style={local.box}>
      {phase === 'idle' && (
        <Tap
          accessibilityRole="button"
          accessibilityLabel={copy('composer.recordVoice')}
          accessibilityState={{ disabled: waiting }}
          disabled={waiting}
          onPress={() => void start()}
          dimTo={feedback.pressedOpacity}
          style={[local.record, waiting && { opacity: feedback.disabledOpacity }]}
        >
          <Mic size={18} color={colors.textPrimary} />
          <Text style={local.recordText}>{copy('composer.recordVoice')}</Text>
        </Tap>
      )}
      {phase === 'recording' && (
        <View style={local.bar}>
          <Round label={copy('composer.closeDictation')} onPress={() => void discard()}>
            <X size={16} color={colors.textPrimary} />
          </Round>
          <View style={local.meter}>
            <Waveform meter={meter} />
          </View>
          <Round label={copy('composer.voice.stop')} onPress={() => void stop()}>
            <Check size={16} color={colors.textPrimary} />
          </Round>
        </View>
      )}
      {phase === 'transcribing' && (
        <View style={local.bar}>
          <Text accessibilityLiveRegion="polite" style={local.status}>
            {copy('composer.transcribing')}
          </Text>
          <Round label={copy('composer.voice.cancelTranscription')} onPress={() => sending.current?.abort()}>
            <X size={16} color={colors.textPrimary} />
          </Round>
        </View>
      )}
      {waiting && <Text style={local.status}>{copy('composer.voice.starting')}</Text>}
      <ErrorLine text={error} />
      {denied && <OpenSettings />}
    </View>
  );
}

const local = themedStyleSheet(() => ({
  box: { gap: spacing.sm },
  record: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    backgroundColor: colors.composerControl,
    alignSelf: 'flex-start',
  },
  recordText: { color: colors.textPrimary, fontSize: typography.bodySize },
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  meter: { flex: 1 },
  round: {
    width: 40,
    minHeight: 40,
    aspectRatio: 1,
    borderRadius: radii.pill,
    backgroundColor: colors.composerControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  status: { color: colors.textSecondary, fontSize: typography.bodySize, flex: 1 },
}));
