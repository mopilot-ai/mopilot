// What a chat says under its header: the line of what failed, an action not confirmed yet, and while there is nothing to show, what the page waits for or the way to try again. Nothing at all most of the time.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { unconfirmedNotice, type Unconfirmable } from '../remote/unconfirmed';
import { LoadFailure, NothingLoaded } from './LoadFailure';
import { Notice } from './Notice';
import { ErrorLine, useStyles } from './ui';

/** A chat that is not there after this long says so: a spinner alone reads as a page that hangs. */
export const LONG_OPEN_MS = 10_000;

/** No loading text (a chat opens like Claude's): a quiet spinner says the page is not blank by mistake, and one that stands long says that too. */
function Opening() {
  const styles = useStyles();
  const theme = useTheme();
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), LONG_OPEN_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View style={{ alignItems: 'center', gap: 12, marginTop: 24 }}>
      <ActivityIndicator accessibilityLabel="Loading chat" color={theme.ink2} />
      {long && (
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          Taking longer than usual…
        </Text>
      )}
    </View>
  );
}

export function ChatTopStatus({
  error,
  lost,
  unconfirmed,
  loaded,
  displayed,
  saved,
  offline,
  gone,
  retry,
}: {
  error: string | null;
  lost: string | null;
  unconfirmed: Unconfirmable | null | undefined;
  /** the computer's rows are in */
  loaded: boolean;
  /** a transcript the chat can display */
  displayed: boolean;
  /** cached rows may already paint while the live connection follows the chat */
  saved: boolean;
  offline: boolean;
  gone: Parameters<typeof LoadFailure>[0]['gone'];
  retry: () => void;
}) {
  const styles = useStyles();
  const failure = error ?? lost;
  // the header says how the connection is; the page speaks only while it has no message to show
  const blank = !loaded && !failure && !displayed && !saved;
  if (!failure && !unconfirmed && !blank && !gone) return null;
  // no such chat and nothing of it here: nothing failed and nothing can be tried again, so it is said quietly where the page waited
  if (gone && !displayed)
    return (
      <Text accessibilityRole="alert" style={[styles.muted, { textAlign: 'center', paddingHorizontal: 32, marginTop: 24 }]}>
        {lost ?? error}
      </Text>
    );
  if (lost && !displayed && !saved && !offline && !unconfirmed) return <NothingLoaded why={error ?? lost} retry={retry} />;
  return (
    <View style={[styles.body, { padding: 16, paddingTop: 0, paddingBottom: 4, gap: 8 }]}>
      <ErrorLine text={failure} />
      {unconfirmed && <Notice {...unconfirmedNotice(unconfirmed)} />}
      {blank &&
        (offline ? (
          <Text accessibilityLiveRegion="polite" style={[styles.muted, { textAlign: 'center', marginTop: 24 }]}>
            Waiting for your computer…
          </Text>
        ) : (
          <Opening />
        ))}
      {/* never an empty body: until the Mac's rows (or the cached ones) are on screen, the page says what it is waiting for */}
      <LoadFailure empty={!displayed && !offline} failed={!!failure} lost={!!lost} gone={gone} retry={retry} />
    </View>
  );
}
