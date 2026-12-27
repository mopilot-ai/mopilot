// The screenshot a step took, under its row: small while you read on, full width on a tap (the Mac's full capture, when it has one), small again on another.
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Image, View } from 'react-native';
import { Tap } from '../ui/ds/Tap';
import { useTheme } from '../theme';
import { radii } from '../ui/ds/tokens';

/** How wide the small picture is, in points: a glance, as Claude shows a step's screenshot in its transcript. */
export const SMALL_WIDTH = 132;

/** Reads a step's full capture from the Mac by its call id; null when there is none, and the inline picture stays. */
type LoadPicture = (callId: string) => Promise<string | null>;
const Loader = createContext<LoadPicture | null>(null);
const Owner = createContext<string | undefined>(undefined);

/** The chat screen hands its way to the Mac's captures to every step picture below it. */
export function StepPictureProvider({ load, owner, children }: { load?: LoadPicture; owner?: string; children: ReactNode }) {
  return (
    <Loader.Provider value={load ?? null}>
      <Owner.Provider value={owner}>{children}</Owner.Provider>
    </Loader.Provider>
  );
}

/** What a sheet drawn over the page hands on, so that its pictures are read as those of the chat are. */
export function useStepPictures() {
  return { load: useContext(Loader) ?? undefined, owner: useContext(Owner) };
}

export function StepPicture(props: { uri: string; callId?: string }) {
  const owner = useContext(Owner);
  return <Capture key={JSON.stringify([owner, props.callId])} {...props} />;
}

function Capture({ uri, callId }: { uri: string; callId?: string }) {
  const theme = useTheme();
  const load = useContext(Loader);
  const [big, setBig] = useState(false);
  // the full capture once the Mac sent it (the inline thumbnail is small and heavily compressed); one ask per picture
  const [full, setFull] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!big || full || !load || !callId) {
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    const done = (picture: string | null) => {
      if (!live) return;
      if (picture) setFull(picture);
      setLoading(false);
    };
    void load(callId).then(done, () => done(null));
    return () => {
      live = false;
    };
  }, [big, full, load, callId]);
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={big ? 'Show the screenshot smaller' : 'Show the screenshot larger'}
      accessibilityState={{ busy: loading }}
      onPress={() => setBig((was) => !was)}
      style={{ marginTop: 2, marginBottom: 6, alignSelf: big ? 'stretch' : 'flex-start' }}
    >
      <Image
        source={{ uri: big && full ? full : uri }}
        accessibilityLabel="Screenshot"
        resizeMode="contain"
        style={{
          width: big ? '100%' : SMALL_WIDTH,
          aspectRatio: 16 / 10,
          borderRadius: radii.control,
          borderWidth: 1,
          borderColor: theme.line,
          backgroundColor: theme.fill,
        }}
      />
      {loading && (
        <View
          pointerEvents="none"
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}
        >
          <ActivityIndicator color={theme.ink2} />
        </View>
      )}
    </Tap>
  );
}
