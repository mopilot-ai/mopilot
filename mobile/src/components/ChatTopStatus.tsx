// What a chat says above its list: the line of what failed, an action not confirmed yet, and while there is nothing to show, what the page waits for or the way to try again.
import { ActivityIndicator, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { unconfirmedNotice, type Unconfirmable } from '../remote/unconfirmed';
import { LoadFailure } from './LoadFailure';
import { Notice } from './Notice';
import { ErrorLine, useStyles } from './ui';

export function ChatTopStatus({
  error,
  lost,
  unconfirmed,
  loaded,
  displayed,
  saved,
  offline,
  reconnecting,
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
  reconnecting: boolean;
  gone: Parameters<typeof LoadFailure>[0]['gone'];
  retry: () => void;
}) {
  const styles = useStyles();
  const theme = useTheme();
  return (
    <View style={[styles.body, { padding: 16, paddingTop: 0, paddingBottom: 4, gap: 8 }]}>
      <ErrorLine text={error ?? lost} />
      {unconfirmed && <Notice {...unconfirmedNotice(unconfirmed)} />}
      {!loaded &&
        !(error ?? lost) &&
        (offline || reconnecting || (!displayed && !saved)) &&
        // no loading text (a chat opens like Claude's); a quiet spinner says the page is not blank by mistake
        (offline || reconnecting ? (
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            {offline ? 'Waiting for your computer…' : 'Reconnecting…'}
          </Text>
        ) : (
          <ActivityIndicator accessibilityLabel="Loading chat" color={theme.ink2} style={{ alignSelf: 'center', marginTop: 24 }} />
        ))}
      {/* never an empty body: until the Mac's rows (or the cached ones) are on screen, the page says what it is waiting for */}
      <LoadFailure empty={!displayed && !offline} failed={!!(error ?? lost)} lost={!!lost} gone={gone} retry={retry} />
    </View>
  );
}
