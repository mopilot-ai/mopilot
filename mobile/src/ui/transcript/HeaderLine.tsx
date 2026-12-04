// The line under the new chat header's title (plan R4): who runs the chat and where ("Codex · On build-box ·…") and a state dot that a long line never cuts off; a tap opens where it runs.
import { Text as NativeText, View } from 'react-native';
import { MIN_TARGET, typo, useTokens } from '../ds';
import { v2Id } from '../flag';
import { Tap } from '../ds/Tap';

/** The line's own height; the slop above and below brings its touch target to Apple's 44 points. */
const LINE = 28;

export function HeaderLine({
  line,
  online,
  label,
  onPress,
}: {
  line: string;
  online: boolean;
  /** What a screen reader hears for the dot and the place ("Runs on build-box, Connected"). */
  label: string;
  onPress: () => void;
}) {
  const tk = useTokens();
  const style = [typo.caption, { color: tk.ink2 }];
  return (
    <View testID={v2Id('header-line')} style={{ alignSelf: 'stretch', alignItems: 'center' }}>
      <Tap
        accessibilityRole="button"
        accessibilityLabel={`${line}. ${label}`}
        onPress={onPress}
        hitSlop={{ top: (MIN_TARGET - LINE) / 2, bottom: (MIN_TARGET - LINE) / 2 }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: LINE, maxWidth: '100%' }}
      >
        <NativeText numberOfLines={1} style={[style, { flexShrink: 1 }]}>
          {line}
        </NativeText>
        <NativeText style={[typo.caption, { color: online ? tk.ok : tk.ink3 }]}>{'●'}</NativeText>
      </Tap>
    </View>
  );
}
