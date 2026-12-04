// The round buttons of the composer pill (attach, mic, stop), drawn with the copied composer's control look and touch box (plan R6).
import type { ReactNode } from 'react';
import { COMPOSER_CONTROL_HIT_SLOP, composerInputStyles } from '../../../vendor/orca/composer/input/composer-input-styles';
import { Tap } from '../ds/Tap';
import { feedback } from './theme';

/** A round control is 38 pt (small: 34 pt), with a hit box that reaches 44 pt (small: 44 pt less the gap its neighbours already hold). */
const SMALL_SIZE = 34;
const SMALL_HIT_SLOP = (44 - SMALL_SIZE) / 2;

export function RoundControl({
  label,
  onPress,
  disabled = false,
  strong = false,
  small = false,
  children,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** The ink-filled look of the send button (the Stop that replaces it). */
  strong?: boolean;
  /** A secondary control beside Send: the Stop of a running turn with a follow-up typed. */
  small?: boolean;
  children: ReactNode;
}) {
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={small ? SMALL_HIT_SLOP : COMPOSER_CONTROL_HIT_SLOP}
      dimTo={feedback.pressedOpacity}
      style={[
        strong ? composerInputStyles.sendButton : composerInputStyles.controlButton,
        small && { width: SMALL_SIZE, height: SMALL_SIZE },
        disabled && composerInputStyles.disabled,
      ]}
    >
      {children}
    </Tap>
  );
}
