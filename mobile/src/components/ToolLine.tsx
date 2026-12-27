// The steps between two pieces of text as one quiet line ("Ran 3 commands, edited 2 files", "Running npm test · 24s"); a tap opens them in a sheet, each with the command it was and what came of it.
import { useState } from 'react';
import { Text, View } from 'react-native';
import { monoFamily } from '../fonts';
import { isKeptRun } from '../presentation/cachedBlocks';
import { stepDetail } from '../presentation/stepDetail';
import { underWay, type KeyedRow } from '../presentation/toolRuns';
import { runText, runWords, stepsTitle } from '../presentation/toolWords';
import { shortDuration } from '../presentation/workingLine';
import { useElapsed } from '../remote/useElapsed';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Tap } from '../ui/ds/Tap';
import { size, spacing } from '../ui/ds/tokens';
import { useTranslation } from '../ui/i18n';
import { BottomSheet } from './BottomSheet';
import { CodeBlock } from './CodeBlock';
import { Group } from './Grouped';
import { Chevron } from './Motion';
import { OnFirstOpen } from './OnFirstOpen';
import { QuietRow } from './QuietRow';
import { StepPicture, StepPictureProvider, useStepPictures } from './StepPicture';

/** `since`: when the phone saw the step that runs now begin; null when it did not. */
export function ToolLine({
  steps,
  running = false,
  since = null,
}: {
  steps: readonly KeyedRow[];
  running?: boolean;
  since?: number | null;
}) {
  const theme = useTheme();
  // the words are made here, so that they follow the phone's language
  useTranslation();
  const [open, setOpen] = useState(false);
  const busy = underWay(steps, running).length > 0;
  const { line, failed, bad } = runWords(steps, running);
  const took = useElapsed(busy ? since : null);
  // the screenshot the run took last stays in the transcript; the others are with their steps
  const shown = steps.findLast((step) => step.thumbnail);
  return (
    <View>
      <QuietRow
        line={line}
        bad={bad}
        label={runText(steps, running)}
        busy={busy}
        onPress={() => setOpen(true)}
        end={
          failed ? (
            <Text style={{ ...typo.subhead, color: theme.bad }}>{failed}</Text>
          ) : took !== null ? (
            <Text style={{ ...typo.subhead, color: theme.ink2, fontVariant: ['tabular-nums'] }}>{` · ${shortDuration(took)}`}</Text>
          ) : undefined
        }
      />
      {!!shown?.thumbnail && <StepPicture uri={shown.thumbnail} callId={shown.callId} />}
      <OnFirstOpen open={open}>
        <StepsSheet open={open} steps={steps} onClose={() => setOpen(false)} />
      </OnFirstOpen>
    </View>
  );
}

/** The steps of a run in their order. A run the phone kept from an earlier visit is its line only: its steps come with the computer's answer, and the open sheet then lists them. */
export function StepsSheet({ open, steps, onClose }: { open: boolean; steps: readonly KeyedRow[]; onClose: () => void }) {
  const theme = useTheme();
  const { t } = useTranslation();
  const kept = isKeptRun(steps);
  const pictures = useStepPictures();
  return (
    <BottomSheet open={open} title={kept ? runText(steps) : stepsTitle(steps)} onClose={onClose}>
      {kept ? (
        <Text style={{ ...typo.subhead, color: theme.ink2, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg }}>
          {t('transcript.stepsLater')}
        </Text>
      ) : (
        <StepPictureProvider {...pictures}>
          <Group>
            {steps.map((step) => (
              <Step key={step.key} step={step} alone={steps.length === 1} />
            ))}
          </Group>
        </StepPictureProvider>
      )}
    </BottomSheet>
  );
}

/** One step: the command as it was typed (or the agent's own words for it), how long it took or that it failed, and on a tap what it ran and what came back. A lone step shows that at once. */
function Step({ step, alone }: { step: KeyedRow; alone: boolean }) {
  const theme = useTheme();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { command, input, result } = stepDetail(step.detail);
  const words = runWords([step]);
  // "Ran npm test" says no more than the command does; the agent's own description of it does
  const typed = command && /^(?:Ran|Running) | failed$/.test(step.text) ? command.trim().split('\n')[0] : null;
  const did =
    step.state === 'failed' ? t('transcript.stepFailed') : step.state === 'running' ? null : step.ms ? shortDuration(step.ms) : null;
  const parts = [command, input, result].filter((part): part is string => !!part);
  const shown = parts.length > 0 && (alone || open);
  const title = (
    <>
      <Text
        numberOfLines={alone ? undefined : 1}
        style={{
          flex: 1,
          ...(typed ? { fontFamily: monoFamily(), ...typo.mono } : typo.subhead),
          color: words.bad ? theme.bad : theme.ink,
        }}
      >
        {typed ?? words.line}
      </Text>
      {!!did && <Text style={{ ...typo.footnote, color: step.state === 'failed' ? theme.bad : theme.ink2 }}>{did}</Text>}
    </>
  );
  const row = {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: size.sheetRow,
    paddingVertical: spacing.sm,
  } as const;
  return (
    <View style={{ paddingHorizontal: spacing.lg }}>
      {alone || !parts.length ? (
        <View accessible style={row}>
          {title}
        </View>
      ) : (
        <Tap
          feel="row"
          accessibilityRole="button"
          accessibilityLabel={[typed ?? words.line, did].filter(Boolean).join(', ')}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          style={row}
        >
          {title}
          <Chevron open={open} color={theme.ink2} />
        </Tap>
      )}
      {shown && (
        <View style={{ gap: spacing.sm, paddingBottom: spacing.md }}>
          {parts.map((part, i) => (
            <CodeBlock key={i === 0 ? 'asked' : 'result'} code={part} selectable />
          ))}
        </View>
      )}
      {!!step.thumbnail && <StepPicture uri={step.thumbnail} callId={step.callId} />}
    </View>
  );
}
