// The small list a "⋯" opens off iOS: drawn over the whole screen beside the control that opened it, so nothing on the page covers it and every row takes its tap; it stays inside the screen and scrolls when it is longer; the scrim and the hardware back close it.
import { type ComponentRef, useRef, useState, type ReactNode } from 'react';
import { Modal, ScrollView, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Tap } from '../ui/ds/Tap';

/** Where the list goes in the window: under the control or over it, its right edge on the control's, no taller than the room there. */
export type MenuPlace = { top?: number; bottom?: number; right: number; maxHeight: number };

const GAP = 6;
const EDGE = 8;
/** Less room than this under the control (about six rows) opens the list over it, where there is more. */
const ROOM = 290;

/** `anchor` goes on the view that holds the control; `toggle` opens the list where that view is now, or closes it. */
export function useMenuPopover() {
  const anchor = useRef<ComponentRef<typeof View>>(null);
  const [place, setPlace] = useState<MenuPlace | null>(null);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const close = () => setPlace(null);
  const toggle = () => {
    if (place) return close();
    anchor.current!.measureInWindow((x: number, y: number, w: number, h: number) => {
      const right = Math.max(EDGE, width - x - w);
      const under = height - insets.bottom - EDGE - (y + h + GAP);
      const over = y - GAP - insets.top - EDGE;
      if (under < ROOM && over > under) setPlace({ bottom: height - y + GAP, right, maxHeight: over });
      else setPlace({ top: y + h + GAP, right, maxHeight: under });
    });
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
      <View style={[{ position: 'absolute', ...place }, style]}>
        <ScrollView bounces={false}>{children}</ScrollView>
      </View>
    </Modal>
  );
}
