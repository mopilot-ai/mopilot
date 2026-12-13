// The small list a "⋯" opens off iOS: drawn over the whole screen under the control that opened it, so nothing on the page covers it and every row takes its tap; the scrim and the hardware back close it.
import { type ComponentRef, useRef, useState, type ReactNode } from 'react';
import { Modal, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { Tap } from '../ui/ds/Tap';

/** Where the list goes in the window: under the control, its right edge on the control's. */
export type MenuPlace = { top: number; right: number };

const GAP = 6;
const EDGE = 8;

/** `anchor` goes on the view that holds the control; `toggle` opens the list where that view is now, or closes it. */
export function useMenuPopover() {
  const anchor = useRef<ComponentRef<typeof View>>(null);
  const [place, setPlace] = useState<MenuPlace | null>(null);
  const { width } = useWindowDimensions();
  const close = () => setPlace(null);
  const toggle = () => {
    if (place) return close();
    anchor.current!.measureInWindow((x: number, y: number, w: number, h: number) =>
      setPlace({ top: y + h + GAP, right: Math.max(EDGE, width - x - w) }),
    );
  };
  return { anchor, place, close, toggle };
}

/** Draws nothing while closed. `style` is the list's own look (its width, corners and colours). */
export function MenuPopover({
  place,
  close,
  style,
  children,
}: {
  place: MenuPlace | null;
  close: () => void;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  if (!place) return null;
  return (
    <Modal visible transparent statusBarTranslucent animationType="none" onRequestClose={close}>
      <Tap
        feel="none"
        accessibilityRole="button"
        accessibilityLabel="Close menu"
        onPress={close}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
      />
      <View style={[{ position: 'absolute', top: place.top, right: place.right }, style]}>{children}</View>
    </Modal>
  );
}
