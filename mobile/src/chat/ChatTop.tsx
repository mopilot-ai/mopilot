// What lies over the top of a chat: its header, which the text passes under and fades behind, and below it what the chat has to say, on the page's colour. Together they are the list's top inset.
import { type ReactNode, type RefObject, useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme';
import { EdgeBlur, systemEdgeAvailable } from '../ui/ds/Fade';
import { useSurface } from '../ui/ds/useSurface';
import { useLargeText } from '../useLargeText';
import { HEADER_ROW, LIST_GAP } from '../components/PageHeader';

/**
 * How far below the header the system's edge is asked to end. It blurs on for some points past that: asked to end where our own gradient does, it blurred the
 * message that rests at the top after a send. So the lines under the title are as faint as under Claude's own header, and that message is sharp.
 */
const SYSTEM_EDGE = 6;

/** The heights of the two parts, for the list's inset. Before the first layout the header has its usual height, so the first frame already stands right. */
export function useTopInset() {
  const { top } = useSafeAreaInsets();
  const [bar, setBar] = useState<number | null>(null);
  const [said, setSaid] = useState(0);
  const head = bar ?? top + HEADER_ROW;
  return { head, setBar, setSaid, inset: head + said };
}

export function ChatTop({
  size,
  scroller,
  header,
  children,
}: {
  size: ReturnType<typeof useTopInset>;
  /** The list, whose own edge effect draws the blur. */
  scroller: RefObject<unknown>;
  header: ReactNode;
  /** An error, what the page waits for: nothing most of the time. */
  children?: ReactNode;
}) {
  const theme = useTheme();
  const { top } = useSafeAreaInsets();
  // a faded edge is not enough behind the title where the system does not blur it, nor where the large sizes make the header tall
  const { solid } = useSurface();
  const large = useLargeText();
  const own = large || !systemEdgeAvailable(solid);
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1 }}>
      <EdgeBlur edge="top" size={size.head + (own ? LIST_GAP : SYSTEM_EDGE)} scroller={scroller}>
        <View
          pointerEvents="box-none"
          onLayout={(event) => size.setBar(event.nativeEvent.layout.height)}
          style={{ paddingTop: top, backgroundColor: own ? theme.bg : undefined }}
        >
          {header}
        </View>
      </EdgeBlur>
      <View onLayout={(event) => size.setSaid(event.nativeEvent.layout.height)} style={{ marginTop: size.head, backgroundColor: theme.bg }}>
        {children}
      </View>
    </View>
  );
}
