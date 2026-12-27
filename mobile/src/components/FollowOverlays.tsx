// What floats over a chat's list: the soft fade into the composer (Claude for iOS lets the text melt away above the box, not end in a hard edge), the round down-arrow while a pinned reply runs past the fold, and the ghost bubble that rises from the composer when a message is sent.
import { type ComponentProps, type RefObject, useSyncExternalStore } from 'react';
import { View } from 'react-native';
import { withAlpha } from '../presentation/wordFade';
import { useTheme } from '../theme';
import { JUMP_HEIGHT, JumpToLatest } from './JumpToLatest';
import { RiseGhost } from './RiseGhost';
import type { ArrowLevel, AwayStore } from '../remote/useFollowEnd';

/** The fade is this many bands of this many points, from clear at the top to the page's own colour at the composer. */
export const FADE_BANDS = 8;
export const FADE_BAND_HEIGHT = 4;

/** How opaque each band is: eased, so the text goes from ink to nothing without a visible step. */
export const FADE_ALPHAS = Array.from({ length: FADE_BANDS }, (_, i) => ((i + 1) / FADE_BANDS) ** 1.6);

export function ComposerFade() {
  const theme = useTheme();
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: FADE_BANDS * FADE_BAND_HEIGHT }}>
      {FADE_ALPHAS.map((alpha) => (
        <View key={alpha} style={{ height: FADE_BAND_HEIGHT, backgroundColor: withAlpha(theme.bg, alpha) }} />
      ))}
    </View>
  );
}

/** A boolean given as it is never changes: nothing to subscribe to. */
const never = () => () => undefined;
const levelOf = (away: boolean): ArrowLevel => (away ? 'away' : 'none');

export function FollowOverlays({
  scroller,
  away,
  ready = true,
  jump,
}: {
  scroller: ComponentProps<typeof RiseGhost>['scroller'] & RefObject<unknown>;
  /** The reply is past the fold: the arrow shows. */
  away: boolean | Pick<AwayStore, 'get' | 'subscribe'>;
  /** False until the chat has rows: no arrow before then. */
  ready?: boolean;
  jump: () => void;
}) {
  const store = typeof away === 'boolean' ? null : away;
  const level = useSyncExternalStore(store?.subscribe ?? never, store?.get ?? (() => levelOf(away === true)));
  return (
    <>
      <ComposerFade />
      <RiseGhost scroller={scroller} />
      {ready && level !== 'none' && <JumpToLatest onPress={jump} answer={level === 'answer'} />}
    </>
  );
}

/** The jump disc on the surface path: it stands over the dock's top edge and rides the keyboard with it. */
export function DockOverlays({
  away,
  ready = true,
  jump,
}: {
  away: Pick<AwayStore, 'get' | 'subscribe'>;
  ready?: boolean;
  jump: () => void;
}) {
  const level = useSyncExternalStore(away.subscribe, away.get);
  return (
    // on the dock's top edge, as high as the disc needs: iOS leaves out for VoiceOver what stands in a view without a height, though it is drawn and can be pressed
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: '100%', height: JUMP_HEIGHT }}>
      {ready && level !== 'none' && <JumpToLatest onPress={jump} answer={level === 'answer'} />}
    </View>
  );
}
