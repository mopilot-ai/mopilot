// The one place under a chat's last message: what the agent does while nothing above shows it ("Thinking"), then copy, retry and what the chat changed; for a turn that stopped, why and the way on.
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { PAUSED_MS, shortDuration, type Tail } from '../presentation/workingLine';
import { useElapsed } from '../remote/useElapsed';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Tap } from '../ui/ds/Tap';
import { radii, size, spacing } from '../ui/ds/tokens';
import { useTranslation } from '../ui/i18n';
import { useCopied } from '../useCopied';
import { Icon } from './Icon';
import { Enter, SkipFirstEntrance } from './Motion';
import { QUIET_ROW } from './QuietRow';
import { StoppedNote } from './TurnNotes';

/** The place's height, the same whatever it says: what stands above it does not move when a turn begins or ends. */
const PLACE = 48;
const ACTION = { width: 40, height: size.smallButton, glyph: 18 } as const;

/** The line of a running turn. It stands where the next tool line will. */
function WorkingLine({ words, since }: { words: string; since: number | null }) {
  const theme = useTheme();
  const took = useElapsed(since);
  return (
    <Enter leave={false} glide={false}>
      <View accessible accessibilityLabel={words} style={{ minHeight: QUIET_ROW, justifyContent: 'center' }}>
        <Text numberOfLines={1} style={{ ...typo.subhead, color: theme.ink2, fontVariant: ['tabular-nums'] }}>
          {took === null ? words : `${words} · ${shortDuration(took)}`}
        </Text>
      </View>
    </Enter>
  );
}

/** Whether the words `key` stands for have stopped growing, and since when; words that were there when the chat opened stopped at a time nobody saw. */
function useRest(key: string): { since: number | null } | null {
  const [rest, setRest] = useState<{ key: string; since: number | null } | null>(null);
  const first = useRef(key);
  useEffect(() => {
    const since = first.current === key ? null : Date.now();
    const timer = setTimeout(() => setRest({ key, since }), PAUSED_MS);
    return () => clearTimeout(timer);
  }, [key]);
  return rest?.key === key ? rest : null;
}

function Working({ tail, grown, words, since, quiet }: { tail: Tail; grown: string; words: string; since: number | null; quiet: boolean }) {
  const { t } = useTranslation();
  const rest = useRest(grown);
  if (quiet) return <WorkingLine key="quiet" words={t('transcript.quiet')} since={null} />;
  // a running step says what is done, and a reply that grows says it itself
  if (tail.type === 'step' ? tail.running : tail.type === 'reply' && !rest) return null;
  return <WorkingLine key="thinking" words={words} since={tail.type === 'reply' ? rest!.since : since} />;
}

function Action({
  label,
  name,
  glyph,
  onPress,
}: {
  label: string;
  name: 'doc.on.doc' | 'checkmark' | 'arrow.clockwise';
  glyph: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4 }}
      style={{ width: ACTION.width, height: ACTION.height, alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name={name} glyph={glyph} size={ACTION.glyph} color={theme.ink2} />
    </Tap>
  );
}

function CopyAction({ copy }: { copy: () => Promise<boolean> }) {
  const { t } = useTranslation();
  const { copied, press } = useCopied(copy);
  return (
    <Action
      label={copied ? t('transcript.copied') : t('transcript.copyReply')}
      name={copied ? 'checkmark' : 'doc.on.doc'}
      glyph={copied ? '✓' : '⧉'}
      onPress={press}
    />
  );
}

export type Changed = { added: number; removed: number };

/** What the chat changed, which opens the changes; without `open` (the figures a chat was left with, before the computer answers) it is shown and does nothing. */
function ChangesAction({ changes, open }: { changes: Changed; open?: () => void }) {
  const theme = useTheme();
  const { t } = useTranslation();
  const { added, removed } = changes;
  const lines = [added ? `+${added}` : '', removed ? `−${removed}` : ''].filter(Boolean).join(' ');
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={lines ? t('transcript.changesSaid', { added, removed }) : t('transcript.changes')}
      accessibilityState={{ disabled: !open }}
      disabled={!open}
      onPress={open}
      hitSlop={{ top: 4, bottom: 4, left: spacing.sm, right: spacing.sm }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: ACTION.height, marginLeft: 'auto' }}
    >
      <Text style={{ ...typo.subhead, color: theme.ink2, fontVariant: ['tabular-nums'] }}>
        {lines ? `${t('transcript.changes')} ${lines}` : t('transcript.changes')}
      </Text>
      <Icon name="chevron.right" glyph="›" size={11} color={theme.ink2} />
    </Tap>
  );
}

/** `title` and `reason` say that the turn stopped, where no row of the transcript does; `fix` is the one thing to do about it, `hint` what to do where no button can. */
export type Stopped = { title?: string; reason?: string | null; hint?: string | null; fix: { label: string; press: () => void } | null };

export type TurnEndProps = {
  /** `idle`: a message waits under the turn, so nothing is offered for the one before it. */
  state: 'working' | 'waiting' | 'done' | 'idle';
  /** Nothing has come from the running turn for a while: the line says so instead of claiming work. */
  quiet?: boolean;
  tail: Tail;
  /** Names the last words of the transcript: it changes whenever they grow. */
  grown: string;
  /** What the agent does while nothing else shows it. */
  words: string;
  /** When the phone saw the transcript's end last change; null when it did not. */
  since: number | null;
  stopped?: Stopped | null;
  copy?: () => Promise<boolean>;
  retry?: () => void;
  changes?: Changed | null;
  review?: () => void;
};

export function TurnEnd({ state, quiet = false, tail, grown, words, since, stopped, copy, retry, changes, review }: TurnEndProps) {
  const theme = useTheme();
  const { t } = useTranslation();
  return (
    <View style={{ minHeight: PLACE }}>
      {/* what is there as the chat opens is simply there; what comes later fades in */}
      <SkipFirstEntrance>
        {state === 'working' ? (
          <Working {...{ tail, grown, words, since, quiet }} />
        ) : state === 'waiting' ? (
          <WorkingLine key="waiting" words={t('transcript.waiting')} since={null} />
        ) : state === 'done' && stopped ? (
          <Enter key="stopped" leave={false} glide={false} style={{ gap: spacing.sm, alignItems: 'flex-start' }}>
            {!!stopped.title && <StoppedNote title={stopped.title} reason={stopped.reason ?? null} />}
            {!!stopped.hint && <Text style={{ ...typo.subhead, color: theme.ink2 }}>{stopped.hint}</Text>}
            {stopped.fix && (
              <Tap
                accessibilityRole="button"
                onPress={stopped.fix.press}
                hitSlop={4}
                style={{
                  minHeight: size.smallButton,
                  justifyContent: 'center',
                  paddingHorizontal: spacing.lg,
                  borderRadius: radii.pill,
                  backgroundColor: theme.fill,
                }}
              >
                <Text style={{ ...typo.subheadSemibold, color: theme.ink }}>{stopped.fix.label}</Text>
              </Tap>
            )}
          </Enter>
        ) : state === 'done' && (copy || retry || changes) ? (
          <Enter key="done" leave={false} glide={false}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
              {/* the first glyph stands on the text's edge, not its target */}
              <View style={{ flexDirection: 'row', marginLeft: (ACTION.glyph - ACTION.width) / 2 }}>
                {copy && <CopyAction copy={copy} />}
                {retry && (
                  <Enter leave={false} glide={false}>
                    <Action label={t('transcript.retry')} name="arrow.clockwise" glyph="↻" onPress={retry} />
                  </Enter>
                )}
              </View>
              {changes && <ChangesAction changes={changes} open={review} />}
            </View>
          </Enter>
        ) : null}
      </SkipFirstEntrance>
    </View>
  );
}
