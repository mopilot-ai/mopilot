// The usage ring in a header, as Claude for iOS draws it (#6224): a thin ring filled clockwise from the top by the used share, the figure in the middle. Drawn with two clipped half rings, since the app has no vector drawing.
import { View } from 'react-native';
import { Text } from 'react-native';
import type { RingFigure } from '../remote/usageGlance';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { ProgressRing } from './ProgressRing';

export const RING_SIZE = 30;
const STROKE = 2.5;

export function UsageRing({ figure }: { figure: RingFigure }) {
  const theme = useTheme();
  // an old figure is drawn quiet: it is what was last known, not a warning about now
  const color = figure.stale ? theme.ink3 : figure.level === 'full' ? theme.bad : theme.accent;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: RING_SIZE, height: RING_SIZE, alignItems: 'center', justifyContent: 'center' }}
    >
      <View style={{ position: 'absolute', inset: 0 }}>
        <ProgressRing used={figure.used} box={RING_SIZE} stroke={STROKE} color={color} track={theme.line} />
      </View>
      <Text allowFontScaling={false} style={{ ...typo.caption, fontSize: figure.used >= 100 ? 9 : 11, color: theme.ink }}>
        {figure.used}
      </Text>
    </View>
  );
}
