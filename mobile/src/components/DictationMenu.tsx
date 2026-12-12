// What the composer's mic opens on a build that dictates on the phone: it starts listening at once, and a small switch picks the computer's transcription instead (the voice note), which needs the computer online.
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { Dictator } from '../platform/dictation';
import { useDictation } from '../remote/useDictation';
import { useNow } from '../remote/useNow';
import { useTheme } from '../theme';
import { OpenSettings } from './OpenSettings';
import { Segmented } from './Segmented';
import { Button, ErrorLine, useStyles } from './ui';

type Engine = 'phone' | 'computer';
/** The engine picked last, for this run of the app. */
export const dictationEngine: { picked: Engine } = { picked: 'phone' };

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

export function DictationMenu({
  native,
  open,
  draft,
  setDraft,
  voice,
  onBusy,
  preview = false,
}: {
  native: Dictator;
  /** the mic's menu is showing */
  open: boolean;
  draft: string;
  setDraft: (text: string) => void;
  /** the voice note the computer transcribes; it says when it holds the menu open */
  voice: (onBusy: (busy: boolean) => void) => ReactNode;
  /** Told while something is under way, so the menu holding this stays open. */
  onBusy?: (busy: boolean) => void;
  /** Shows the words here too, where the field they go into is hidden behind this. */
  preview?: boolean;
}) {
  const [engine, setEngine] = useState<Engine>(dictationEngine.picked);
  const [recording, setRecording] = useState(false);
  const { state, level, start, finish, cancel } = useDictation(native, draft, setDraft);
  const busy = state.phase === 'starting' || state.phase === 'listening' || state.phase === 'finishing';
  const held = engine === 'phone' ? busy : recording;
  useEffect(() => {
    onBusy?.(held);
  }, [held, onBusy]);
  // the mic is one tap: opening listens, closing stops
  useEffect(() => {
    if (!open) cancel();
    else if (dictationEngine.picked === 'phone') void start();
  }, [open, start, cancel]);
  const pick = useCallback(
    (next: Engine) => {
      cancel();
      dictationEngine.picked = next;
      setEngine(next);
    },
    [cancel],
  );
  return (
    <View style={{ gap: 8 }}>
      {engine === 'computer' ? (
        voice(setRecording)
      ) : (
        <OnPhone state={state} level={level} start={start} finish={finish} cancel={cancel} words={preview ? draft : ''} />
      )}
      {!held && (
        <Segmented
          selected={engine}
          items={[
            { key: 'phone', label: 'On this iPhone', onPress: () => pick('phone') },
            { key: 'computer', label: 'On your computer', onPress: () => pick('computer') },
          ]}
        />
      )}
    </View>
  );
}

function OnPhone({
  state,
  level,
  start,
  finish,
  cancel,
  words,
}: Pick<ReturnType<typeof useDictation>, 'state' | 'level' | 'start' | 'finish' | 'cancel'> & { words: string }) {
  const styles = useStyles();
  const theme = useTheme();
  const now = useNow(state.phase === 'listening' ? 1000 : 60_000);
  const again = () => void start();
  const line = (text: string) => (
    <Text accessibilityLiveRegion="polite" style={styles.muted}>
      {text}
    </Text>
  );
  return (
    <View style={{ gap: 8 }}>
      {!!words && <Text style={styles.muted}>{words}</Text>}
      {state.phase === 'idle' && <Button secondary title="Start dictating" onPress={again} />}
      {state.phase === 'starting' && line('Starting… answer the prompts if iOS asks.')}
      {state.phase === 'listening' && (
        <View style={styles.row}>
          <View
            importantForAccessibility="no"
            style={{ width: 10, aspectRatio: 1, borderRadius: 5, backgroundColor: theme.bad, opacity: 0.35 + 0.65 * level }}
          />
          {line(`Listening ${clock(Math.max(0, now - state.since))}`)}
          <View style={{ flex: 1 }} />
          <Button title="Stop dictating" onPress={finish} />
        </View>
      )}
      {state.phase === 'finishing' && line('Transcribing…')}
      {state.phase === 'paused' && (
        <>
          {line('Paused: another app is using the microphone.')}
          <View style={styles.row}>
            <Button title="Resume dictating" onPress={again} />
            <Button secondary title="Done" onPress={cancel} />
          </View>
        </>
      )}
      {state.phase === 'denied' && (
        <>
          <ErrorLine
            text={
              state.what === 'microphone'
                ? 'Allow microphone access for MoPilot to dictate.'
                : 'Allow Speech Recognition for MoPilot to dictate.'
            }
          />
          <OpenSettings />
        </>
      )}
      {state.phase === 'failed' && (
        <>
          <ErrorLine text={state.message} />
          <Button secondary title="Try again" onPress={again} />
        </>
      )}
    </View>
  );
}
