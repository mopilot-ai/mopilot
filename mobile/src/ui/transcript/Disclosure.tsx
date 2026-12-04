// A block that opens and closes by height on the UI thread (plan R16, #4642): its content is measured once and the height follows one shared value, so nothing is cut and no frame is driven by React state. Reduce Motion cuts.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { dur, ease, useReducedMotionEnabled } from '../ds';

/** A move between two resting places, as the motion spec names it for a height: `dur.base` on `ease.snap`. */
const move = { duration: dur.base, easing: Easing.bezier(...ease.snap) };

export function Disclosure({ open, children, testID }: { open: boolean; children: ReactNode; testID?: string }) {
  const reduced = useReducedMotionEnabled();
  // the content is built the first time it opens, and stays built (only its height and opacity change)
  const [built, setBuilt] = useState(open);
  const progress = useSharedValue(open ? 1 : 0);
  const measured = useSharedValue(0);
  const first = useRef(true);
  useEffect(() => {
    if (open) setBuilt(true);
    // the first render is the resting state, not a move
    if (first.current) return void (first.current = false);
    progress.value = reduced ? (open ? 1 : 0) : withTiming(open ? 1 : 0, move);
  }, [open, reduced, progress]);
  const style = useAnimatedStyle(() => ({ height: progress.value * measured.value, opacity: progress.value, overflow: 'hidden' }));
  return (
    <Animated.View
      style={style}
      pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
    >
      {built ? (
        <Animated.View
          testID={testID}
          // pinned to the top of the clip, so the height can grow around a content that keeps its size
          style={{ position: 'absolute', left: 0, right: 0, top: 0 }}
          onLayout={(event) => {
            const height = event.nativeEvent.layout.height;
            // the first measure lands at once; later ones (a step joined while open) ease
            measured.value = reduced || measured.value === 0 ? height : withTiming(height, move);
          }}
        >
          {children}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}
