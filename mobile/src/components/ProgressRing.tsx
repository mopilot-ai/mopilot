// A thin ring filled clockwise from the top: a share of something used or sent. Drawn with two clipped half rings, so it needs no drawing library and no frame-by-frame work.
import { View } from 'react-native';

/** How far each half is turned for a ring filled `used` percent; the left half shows only past the middle. */
export function ringTurns(used: number): { right: number; left: number | null } {
  const sweep = (Math.min(100, Math.max(0, used)) / 100) * 360;
  return { right: 45 + Math.min(180, sweep), left: sweep > 180 ? sweep - 135 : null };
}

type Look = { box: number; stroke: number; color: string };

function Half({ side, turn, box, stroke, color }: Look & { side: 'left' | 'right'; turn: number }) {
  const half = box / 2;
  return (
    <View style={{ position: 'absolute', top: 0, left: side === 'right' ? half : 0, width: half, height: box, overflow: 'hidden' }}>
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: side === 'right' ? -half : 0,
          width: box,
          height: box,
          borderRadius: half,
          borderWidth: stroke,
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
function Cap({ used, box, stroke, color }: Look & { used: number }) {
  const angle = (used / 100) * 2 * Math.PI;
  const r = (box - stroke) / 2;
  const middle = box / 2 - stroke / 2;
  return (
    <View
      style={{
        position: 'absolute',
        left: middle + r * Math.sin(angle),
        top: middle - r * Math.cos(angle),
        width: stroke,
        height: stroke,
        borderRadius: stroke / 2,
        backgroundColor: color,
      }}
    />
  );
}

/** Fills its parent's `box` by `box` square; `track` is the ring's empty part. */
export function ProgressRing({ used, track, ...look }: Look & { used: number; track: string }) {
  const turns = ringTurns(used);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ width: look.box, height: look.box }}
    >
      <View style={{ position: 'absolute', inset: 0, borderRadius: look.box / 2, borderWidth: look.stroke, borderColor: track }} />
      {used > 0 && (
        <>
          <Half side="right" turn={turns.right} {...look} />
          {turns.left !== null && <Half side="left" turn={turns.left} {...look} />}
          <Cap used={0} {...look} />
          <Cap used={used} {...look} />
        </>
      )}
    </View>
  );
}
