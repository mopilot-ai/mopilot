// The usage ring in a header, as Claude for iOS draws it (#6224): a thin ring filled clockwise from the top by the used share, the figure in the middle. Drawn with two clipped half rings, since the app has no vector drawing.
import { View } from 'react-native';
import { Text } from 'react-native';
import type { RingFigure } from '../remote/usageGlance';
import { useTheme } from '../theme';
import { typo } from '../typography';

export const RING_SIZE = 28;
const STROKE = 2.5;

/** How far each half is turned for a ring filled `used` percent; the left half shows only past the middle. */
export function ringTurns(used: number): { right: number; left: number | null } {
  const sweep = (Math.min(100, Math.max(0, used)) / 100) * 360;
  return { right: 45 + Math.min(180, sweep), left: sweep > 180 ? sweep - 135 : null };
}

function Half({ side, turn, color }: { side: 'left' | 'right'; turn: number; color: string }) {
  const half = RING_SIZE / 2;
  return (
    <View style={{ position: 'absolute', top: 0, left: side === 'right' ? half : 0, width: half, height: RING_SIZE, overflow: 'hidden' }}>
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: side === 'right' ? -half : 0,
          width: RING_SIZE,
          height: RING_SIZE,
          borderRadius: half,
          borderWidth: STROKE,
          // two adjoining sides make half a ring, turned into the clipped side by as much as is filled
          borderLeftColor: color,
          borderBottomColor: color,
          borderTopColor: 'transparent',
          borderRightColor: 'transparent',
          transform: [{ rotate: `${turn}deg` }],
        }}
      />
    </View>
  );
}

/** The round ends of the filled arc: one at the top, one where it stops. */
function Cap({ used, color }: { used: number; color: string }) {
  const angle = (used / 100) * 2 * Math.PI;
  const r = (RING_SIZE - STROKE) / 2;
  const middle = RING_SIZE / 2 - STROKE / 2;
  return (
    <View
      style={{
        position: 'absolute',
        left: middle + r * Math.sin(angle),
        top: middle - r * Math.cos(angle),
        width: STROKE,
        height: STROKE,
        borderRadius: STROKE / 2,
        backgroundColor: color,
      }}
    />
  );
}

export function UsageRing({ figure }: { figure: RingFigure }) {
  const theme = useTheme();
  // an old figure is drawn quiet: it is what was last known, not a warning about now
  const color = figure.stale ? theme.ink3 : figure.level === 'full' ? theme.bad : figure.level === 'warn' ? theme.warn : theme.ink2;
  const turns = ringTurns(figure.used);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: RING_SIZE, height: RING_SIZE, alignItems: 'center', justifyContent: 'center' }}
    >
      <View style={{ position: 'absolute', inset: 0, borderRadius: RING_SIZE / 2, borderWidth: STROKE, borderColor: theme.line }} />
      {figure.used > 0 && (
        <>
          <Half side="right" turn={turns.right} color={color} />
          {turns.left !== null && <Half side="left" turn={turns.left} color={color} />}
          <Cap used={0} color={color} />
          <Cap used={figure.used} color={color} />
        </>
      )}
      <Text allowFontScaling={false} style={{ ...typo.caption, fontSize: figure.used >= 100 ? 9 : 11, color: theme.ink }}>
        {figure.used}
      </Text>
    </View>
  );
}
