// What stands in the composer's bar: the 36 pt discs (attach, dictate, send, stop), the model pill and the permission pill.
import type { ReactNode } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { permissionTone } from '../presentation/composerPills';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { hitSlopFor } from '../ui/ds/Glass';
import { Tap } from '../ui/ds/Tap';
import { size } from '../ui/ds/tokens';
import { t } from '../ui/i18n';
import { Icon } from './Icon';

/** The discs and the pills are this high (Claude's own); their target reaches 44. */
export const DISC = size.innerDisc;
/** A disc that stands beside a sheet's 48 pt field instead. */
export const BESIDE_FIELD = size.disc;

/** One round control: `ink` is the one primary action, `quiet` stands on a fill, `plain` is a glyph alone. `icon` is drawn in the colour the disc's state asks for. */
export function ComposerDisc({
  label,
  onPress,
  icon,
  tone = 'quiet',
  disabled = false,
  box = DISC,
}: {
  label: string;
  onPress: () => void;
  icon: (colour: string) => ReactNode;
  tone?: 'ink' | 'quiet' | 'plain';
  disabled?: boolean;
  /** The disc's diameter where it does not stand in the composer. */
  box?: number;
}) {
  const theme = useTheme();
  const ground = tone === 'plain' ? 'transparent' : tone === 'quiet' ? theme.fill : disabled ? theme.fill2 : theme.btn;
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={hitSlopFor(box)}
      onPress={onPress}
      style={{ width: box, height: box, borderRadius: box / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: ground }}
    >
      {icon(disabled ? theme.ink3 : tone === 'ink' ? theme.btnInk : theme.ink)}
    </Tap>
  );
}

/** The stop square's side, and the corner of it: SF Symbols' own stop glyph is heavier than the other glyphs of the bar. */
const STOP = { side: 12, corner: 3 };
/** The dot before a permission that is a warning. */
const DOT = 6;

/** The stop control's glyph: a square, or a spinner from the tap until the turn has ended. */
export const stopIcon = (stopping: boolean) => (colour: string) =>
  stopping ? (
    <ActivityIndicator color={colour} />
  ) : (
    <View style={{ width: STOP.side, height: STOP.side, borderRadius: STOP.corner, backgroundColor: colour }} />
  );

/** The model's name and a quieter second word (the effort, or what a move to another agent is doing). The name keeps its width; `said` is what a screen reader hears when a word is not drawn for want of room. */
export function ModelPill({
  model,
  detail,
  said = detail,
  onPress,
}: {
  model: string;
  detail?: string;
  said?: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={t('composer.modelPill', { value: [model, said].filter(Boolean).join(' ') })}
      hitSlop={{ top: hitSlopFor(DISC), bottom: hitSlopFor(DISC) }}
      onPress={onPress}
      style={{
        minHeight: DISC,
        borderRadius: DISC / 2,
        paddingHorizontal: 14,
        // only a name longer than the whole bar is cut
        flexShrink: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: theme.fill,
      }}
    >
      <Text numberOfLines={1} style={{ ...typo.subhead, color: theme.ink, flexShrink: 1 }}>
        {model}
      </Text>
      {!!detail && (
        <Text numberOfLines={1} style={{ ...typo.subhead, color: theme.ink2 }}>
          {detail}
        </Text>
      )}
    </Tap>
  );
}

/** What the agent may do without asking, shown only when it is not the usual: outlined, red with a dot for full access. Where the words do not fit it is the sign alone. */
export function PermissionPill({ id, label, words, onPress }: { id: string; label: string; words: boolean; onPress: () => void }) {
  const theme = useTheme();
  const tone = permissionTone(id);
  const ink = tone === 'bad' ? theme.bad : theme.ink;
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={t('composer.permissionPill', { value: label })}
      hitSlop={{ top: hitSlopFor(DISC), bottom: hitSlopFor(DISC) }}
      onPress={onPress}
      style={{
        minHeight: DISC,
        minWidth: DISC,
        borderRadius: DISC / 2,
        borderWidth: 1,
        borderColor: theme.line,
        paddingHorizontal: words ? 13 : 0,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
      }}
    >
      {words ? (
        <>
          {tone === 'bad' && <View style={{ width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: ink }} />}
          <Text numberOfLines={1} style={{ ...typo.subheadSemibold, color: ink }}>
            {label}
          </Text>
        </>
      ) : (
        <Icon name={tone === 'bad' ? 'exclamationmark.shield' : 'hand.raised'} glyph="✋" size={17} color={ink} />
      )}
    </Tap>
  );
}
