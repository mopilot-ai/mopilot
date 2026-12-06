// A sideways scroller inside a reply (code, a table, a diff): its content sits on a pressable of its own, so it still scrolls inside a message that is itself pressable.
import type { ComponentProps, ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { Tap } from '../ds/Tap';

/**
 * Inside a message give it `onLongPress`: holding the touch also keeps the message's own long press from firing.
 * React Native stops a scroll view from scrolling while a view above it holds the touch, and a message is a long-press
 * wrapper. The pressable here is below the scroller, so it holds the touch instead and a drag still scrolls.
 * `onLongPress` is what a long press on the content opens; without one the press does nothing.
 */
export function Sideways({
  children,
  onLongPress,
  onTouchStartCapture,
  fill = false,
}: {
  children: ReactNode;
  onLongPress?: () => void;
  onTouchStartCapture?: ComponentProps<typeof ScrollView>['onTouchStartCapture'];
  /** The press covers the scroller's whole width, also beside content narrower than it. */
  fill?: boolean;
}) {
  const grow = fill ? { flexGrow: 1 } : undefined;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={grow} onTouchStartCapture={onTouchStartCapture}>
      <Tap feel="none" accessible={false} delayLongPress={350} onLongPress={onLongPress} style={grow}>
        {children}
      </Tap>
    </ScrollView>
  );
}
