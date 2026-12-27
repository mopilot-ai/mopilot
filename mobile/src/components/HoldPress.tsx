// A choice that must be held (a high-risk approval, a payment): a fill sweeps it from the touch, a haptic marks the start and the confirm, and a short tap says to hold.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { dur, haptic } from '../motion';
import { typo } from '../typography';
import { Tap } from '../ui/ds/Tap';

/** How long a held choice is pressed before it counts: short, as the fill shows it from the first frame (the Mac's 1 s is for ⌘↩; a click answers there at once). */
export const HOLD_MS = 600;
/** How long the "hold" line stays after a short tap. */
export const HINT_MS = 2000;

/**
 * Answers `onConfirm` only after `HOLD_MS` held; the fill (`fill`, over `style`) grows from the touch and runs back on an
 * early release, which shows `hint` in place of the resting caption. VoiceOver's double tap is a plain press, so the long
 * press is offered as an action. `children` draws the label; the caption is drawn here.
 */
export function HoldPress({
  label,
  onConfirm,
  disabled,
  style,
  fill,
  captionStyle,
  hint,
  children,
}: {
  label: string;
  onConfirm: () => void;
  disabled: boolean;
  style: StyleProp<ViewStyle>;
  /** The label's colour: the fill is drawn in it, faint, so it reads on the light and the dark button alike. */
  fill: string;
  /** Absent: the label already says to hold (a 44 pt button has no room for a caption), and a short tap only sets the weight. */
  captionStyle?: StyleProp<TextStyle>;
  /** What a short tap shows ("Hold to allow"). */
  hint: string;
  children: ReactNode;
}) {
  const progress = useSharedValue(0);
  const [hinted, setHinted] = useState(false);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confirmed = useRef(false);
  const latest = useRef(onConfirm);
  latest.current = onConfirm;
  useEffect(
    () => () => {
      if (hintTimer.current) clearTimeout(hintTimer.current);
    },
    [],
  );
  const confirm = () => {
    confirmed.current = true;
    haptic.approve();
    latest.current();
  };
  const pressIn = () => {
    confirmed.current = false;
    setHinted(false);
    haptic.send(); // light: the press was felt
    progress.value = withTiming(1, { duration: HOLD_MS, easing: Easing.linear }, (finished) => {
      'worklet';
      if (finished) runOnJS(confirm)();
    });
  };
  const pressOut = () => {
    if (confirmed.current) return;
    progress.value = withTiming(0, { duration: dur.snap });
    setHinted(true);
    clearTimeout(hintTimer.current ?? undefined); // a second short tap starts the line's time over
    hintTimer.current = setTimeout(() => setHinted(false), HINT_MS);
  };
  const fillStyle = useAnimatedStyle(() => ({
    width: `${progress.value * 100}%`,
  }));
  return (
    // the fill is the press look, so the native button draws none
    <Tap
      feel="none"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Press and hold to confirm"
      accessibilityState={{ disabled }}
      accessibilityActions={[{ name: 'longpress' }]}
      onAccessibilityAction={() => latest.current()}
      disabled={disabled}
      onPressIn={pressIn}
      onPressOut={pressOut}
      style={[style, { overflow: 'hidden' }]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            backgroundColor: fill,
            opacity: 0.2,
          },
          fillStyle,
        ]}
      />
      <View pointerEvents="none" style={{ alignItems: 'center' }}>
        {children}
        {captionStyle ? <Text style={[captionStyle, hinted && typo.caption2Semibold]}>{hinted ? hint : 'Hold to confirm'}</Text> : null}
      </View>
    </Tap>
  );
}
