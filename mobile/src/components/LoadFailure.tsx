// What a chat page says when its read failed, under the Mac's reason: that it could not be loaded and a Retry, unless the chat does not exist (then there is nothing to retry).
import { Text, View } from 'react-native';
import { Button, useStyles } from './ui';

/** Nothing of the chat is here: what happened stands in the middle, where the page waited, with the way to try again under it. */
export function NothingLoaded({ why, retry }: { why: string; retry: () => void }) {
  const styles = useStyles();
  return (
    <View style={{ alignItems: 'center', gap: 4, marginTop: 24, paddingHorizontal: 32 }}>
      <Text style={[styles.heading, { textAlign: 'center' }]}>Could not load this chat</Text>
      <Text accessibilityRole="alert" style={[styles.muted, { textAlign: 'center' }]}>
        {why}
      </Text>
      <View style={{ marginTop: 12, minWidth: 128 }}>
        <Button secondary title="Retry" onPress={retry} />
      </View>
    </View>
  );
}

export function LoadFailure({
  empty,
  failed,
  lost,
  gone,
  retry,
}: {
  /** The page has no rows yet and the computer is there: it must not stay blank. */
  empty: boolean;
  /** The read failed (an error or the follow's own failure). */
  failed: boolean;
  /** The follow itself failed, so reading again is a Retry. */
  lost: boolean;
  /** The Mac said the chat does not exist. */
  gone: boolean;
  retry: () => void;
}) {
  const styles = useStyles();
  return (
    <>
      {empty && failed && !gone && (
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          Could not load this chat.
        </Text>
      )}
      {lost && !gone && <Button secondary title="Retry" onPress={retry} />}
    </>
  );
}
