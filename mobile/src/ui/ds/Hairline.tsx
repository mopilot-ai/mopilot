// The thin line between two rows. A view only as high as the line rounds away where it lands between two pixels, so this one is a point high, draws the line on its top edge, and takes no room.
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../theme';

/** `left` and `right` are how far it stays off the sides. */
export function Hairline({ left = 0, right = 0 }: { left?: number; right?: number }) {
  const theme = useTheme();
  return (
    <View
      pointerEvents="none"
      style={{
        height: 1,
        marginBottom: -1,
        marginLeft: left,
        marginRight: right,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.line,
      }}
    />
  );
}
