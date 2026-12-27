// A Settings page: the back disc and the title stay put above a scrolling list that fades under them; content sits on the page colour in 16 pt groups.
import { useRef, type ReactNode } from 'react';
import { ScrollView, Text, View, type ScrollViewInstance } from 'react-native';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { EdgeBlur } from '../ui/ds/Fade';
import { useHardwareBack } from '../useHardwareBack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BackDisc } from './BackDisc';
import { GroupLookContext } from './Grouped';
import { HEADER_PAD, HEADER_ROW, LIST_GAP } from './PageHeader';
import { PAGE_LOOK } from './rowLayout';

/** The page edge and the room above and below the header row. */
export const PAGE_EDGE = 16;
/** The title stays on one line and grows with Dynamic Type only this far, so the fixed header never clips it (Claude's header does the same). */
const TITLE_SCALE_MAX = 1.3;
/** Space between the disc and the title. */
const TITLE_GAP = 12;
/** The fade over the list's end, above the home indicator, and the room the list keeps below its last card. */
const BOTTOM_FADE = 24;

/**
 * The page's frame. The header does not scroll with the list, so Back is always there; the list scrolls under it and is faded by the
 * edge blur. The title is one line that grows with Dynamic Type up to a cap. Android's back button does what the disc does.
 */
export function SettingsFrame({ title, back, children }: { title: string; back: () => void; children: ReactNode }) {
  const theme = useTheme();
  useHardwareBack(back);
  const scroller = useRef<ScrollViewInstance>(null);
  const head = HEADER_ROW;
  // the stack keeps its page clear of the home indicator; the list runs under it and fades there instead
  const { bottom } = useSafeAreaInsets();
  // the header comes first in the tree so Back and the title are the first things VoiceOver reads; it is drawn over the list
  return (
    <View style={{ flex: 1, isolation: 'isolate', backgroundColor: theme.bg, marginBottom: -bottom }}>
      <View pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: head, zIndex: 1 }}>
        <EdgeBlur edge="top" size={head} scroller={scroller}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: TITLE_GAP,
              paddingHorizontal: PAGE_EDGE,
              paddingVertical: HEADER_PAD,
            }}
          >
            <BackDisc onPress={back} />
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              maxFontSizeMultiplier={TITLE_SCALE_MAX}
              style={{ flex: 1, ...typo.calloutSemibold, color: theme.ink }}
            >
              {title}
            </Text>
          </View>
        </EdgeBlur>
      </View>
      <ScrollView
        ref={scroller}
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: head + LIST_GAP,
          paddingHorizontal: PAGE_EDGE,
          paddingBottom: BOTTOM_FADE + bottom,
        }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <GroupLookContext.Provider value={PAGE_LOOK}>{children}</GroupLookContext.Provider>
      </ScrollView>
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: bottom + BOTTOM_FADE }}>
        <EdgeBlur edge="bottom" size={bottom + BOTTOM_FADE} />
      </View>
    </View>
  );
}
