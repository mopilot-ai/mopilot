// Claude for iOS's round down-arrow above the composer: shown when a reply has grown past the fold of a view that does not follow it, with a small mark when a card needs an answer below.
import { View } from 'react-native';
import Animated, { cubicBezier, useReducedMotion } from 'react-native-reanimated';
import { dur, ease } from '../motion';
import { useTheme } from '../theme';
import { GlassButton } from '../ui/ds/Glass';
import { Icon } from './Icon';

/** The disc, and how far above the dock it stands. */
const DISC = 40;
const ABOVE = 16;
/** What it needs over the dock. */
export const JUMP_HEIGHT = DISC + ABOVE;

/** It grows into its place. The glass itself is never faded in: iOS does not install the material under a view that is not opaque yet. */
const grow = {
  animationName: { from: { transform: [{ scale: 0.6 }] }, to: { transform: [{ scale: 1 }] } },
  animationDuration: dur.base,
  animationTimingFunction: cubicBezier(...ease.enter),
};

export function JumpToLatest({ onPress, answer = false }: { onPress: () => void; answer?: boolean }) {
  const theme = useTheme();
  const still = useReducedMotion();
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: ABOVE, alignItems: 'center' }}>
      <Animated.View style={still ? null : (grow as object)}>
        {/* a card needs an answer below: the arrow says so, since the view will not move to it */}
        <GlassButton
          label={answer ? 'Jump to the latest message, an answer is waiting' : 'Jump to the latest message'}
          onPress={onPress}
          size={DISC}
          badge={answer}
        >
          <Icon name="arrow.down" glyph="↓" size={17} color={theme.ink} />
        </GlassButton>
      </Animated.View>
    </View>
  );
}
