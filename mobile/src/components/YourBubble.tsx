// The bubble of a message of yours, the same wherever the message is drawn: the computer's record of it, the copy that waits for the record, the phone's outbox and the computer's queue. They take each other's place without a move.
import type { ReactNode, Ref } from 'react';
import { View, type ViewProps, type ViewInstance } from 'react-native';
import { useTheme } from '../theme';
import { radii } from '../ui/ds/tokens';

/** The space inside the message's place, above the bubble: the pin at the top of the page and the bubble that rises there count it. */
export const BUBBLE_TOP = 6;
/** The space that sets a message of yours apart from what is above it; outside its place, so the pin does not count it. */
export const YOURS_ABOVE = 12;
/** How much of the page's width a bubble takes at most, as in Claude for iOS. */
export const BUBBLE_WIDTH = '84%';

export function YourBubble({
  wide = false,
  children,
  ...touch
}: Pick<ViewProps, 'onTouchStartCapture' | 'onTouchEnd' | 'onTouchCancel'> & {
  /** The bubble itself: the menu of a held message stands beside it. */
  ref?: Ref<ViewInstance>;
  /** Its text is being changed: the bubble keeps its full width while the words come and go. */
  wide?: boolean;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View
      {...touch}
      style={{
        alignSelf: 'flex-end',
        ...(wide ? { width: BUBBLE_WIDTH } : { maxWidth: BUBBLE_WIDTH }),
        marginTop: BUBBLE_TOP,
        marginBottom: 8,
        paddingHorizontal: 16,
        paddingVertical: 11,
        borderRadius: radii.floating,
        backgroundColor: theme.bubble,
      }}
    >
      {children}
    </View>
  );
}
