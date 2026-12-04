// A soft fade where the list slides under the header (plan R4/R16, #4289, #4642): the page colour at the top edge thinning to nothing over a few steps, so a line scrolled out is eased out and never sliced. No gradient library: stacked bands.
import { View } from 'react-native';
import { useTokens } from '../ds';
import { v2Id } from '../flag';

/** The opacity of each band from the edge inward. */
export const FADE_BANDS = [0.96, 0.8, 0.6, 0.4, 0.22, 0.08] as const;
/** The default depth of the fade, in points: three per band. */
export const FADE_DEPTH = FADE_BANDS.length * 3;

export function EdgeFade() {
  const tk = useTokens();
  return (
    <View testID={v2Id('edge-fade-top')} pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0 }}>
      {FADE_BANDS.map((opacity) => (
        <View key={opacity} style={{ height: FADE_DEPTH / FADE_BANDS.length, backgroundColor: tk.bg, opacity }} />
      ))}
    </View>
  );
}
