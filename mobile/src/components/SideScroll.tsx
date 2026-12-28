// A block wider than the page (a table, code) in a sideways scroll: its right edge fades out while more of it follows, so a cut line reads as "there is more".
import { useRef, useState, type ReactNode, type Ref } from 'react';
import { ScrollView, View, type StyleProp, type ViewStyle, type ViewInstance } from 'react-native';
import { withAlpha } from '../presentation/wordFade';

/** How wide the fade is, in points. */
export const SIDE_FADE = 24;

/** The fade as a style: from clear to `color` at the right edge. It takes no touch of its own. */
export const sideFade = (color: string, width: number = SIDE_FADE): ViewStyle =>
  ({
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    width,
    backgroundImage: `linear-gradient(to right, ${withAlpha(color, 0)} 0%, ${withAlpha(color, 0.8)} 60%, ${color} 100%)`,
  }) as ViewStyle;

export function SideScroll({
  ref,
  color,
  contentContainerStyle,
  onTouchStartCapture,
  children,
}: {
  /** the block as far as the page shows it */
  ref?: Ref<ViewInstance>;
  /** the colour behind the block, which the fade ends in */
  color: string;
  contentContainerStyle?: StyleProp<ViewStyle>;
  onTouchStartCapture?: () => void;
  children: ReactNode;
}) {
  const at = useRef({ box: 0, content: 0, x: 0 });
  const [more, setMore] = useState(false);
  const measure = (part: Partial<typeof at.current>) => {
    Object.assign(at.current, part);
    const { box, content, x } = at.current;
    // the state is the same for every step but the first and the last, and React draws nothing for the ones between
    setMore(box > 0 && content - box - x > 1);
  };
  return (
    // a view of its own, though it draws nothing: the menu of a held table is placed by it
    <View ref={ref} collapsable={false}>
      <ScrollView
        horizontal
        alwaysBounceHorizontal={false}
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onLayout={(e) => measure({ box: e.nativeEvent.layout.width })}
        onContentSizeChange={(content) => measure({ content })}
        onScroll={(e) => measure({ x: e.nativeEvent.contentOffset.x })}
        onTouchStartCapture={onTouchStartCapture}
        contentContainerStyle={contentContainerStyle}
      >
        {children}
      </ScrollView>
      {more && <View testID="side-fade" pointerEvents="none" style={sideFade(color)} />}
    </View>
  );
}
