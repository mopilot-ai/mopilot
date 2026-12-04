// New chat while the computer is not connected yet: the page the floating New session pill opens at once; it says why it cannot start and offers the fix here, and the app swaps in the real New chat when the connection is ready.
import { Text, View } from 'react-native';
import type { MobileSnapshot } from '../contracts';
import { Button, ErrorLine, useStyles } from '../components/ui';
import { GlassCircle } from '../components/Glass';
import { Icon } from '../components/Icon';
import { PageHeader } from '../components/PageHeader';
import { Spark } from '../components/Spark';
import { newChatWaiting } from '../presentation/newChatWaiting';
import { useHardwareBack } from '../useHardwareBack';
import { useTheme } from '../theme';
import { serifFamily } from '../fonts';
import { typo } from '../typography';
import { greeting } from './NewChat';

export function NewChatWaiting({
  state,
  busy,
  error,
  back,
  connect,
  pair,
  computers,
}: {
  state: MobileSnapshot;
  /** An action of the app is running (a connect): the buttons wait. */
  busy: boolean;
  /** What the last action said when it failed. */
  error: string | null;
  back: () => void;
  /** Connects the paired computer (the app's own action runner). */
  connect: (pairId: string) => void;
  /** Opens pairing; the page closes first. */
  pair: () => void;
  /** Opens the computers' settings. */
  computers: () => void;
}) {
  const styles = useStyles();
  const theme = useTheme();
  useHardwareBack(back, true);
  const cause = newChatWaiting(state);
  return (
    <View style={styles.page}>
      <PageHeader
        left={
          <GlassCircle label="Back" onPress={back}>
            <Icon name="chevron.left" glyph="‹" size={20} color={theme.ink} />
          </GlassCircle>
        }
      />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingHorizontal: 24 }}>
        <Spark size={44} />
        <Text accessibilityRole="header" style={{ fontFamily: serifFamily(), ...typo.title1, color: theme.ink, textAlign: 'center' }}>
          {greeting(state.user?.name)}
        </Text>
        <Text accessibilityLiveRegion="polite" style={[styles.muted, { textAlign: 'center' }]}>
          {cause.line}
        </Text>
        <ErrorLine text={error} />
        <View style={{ alignSelf: 'stretch', gap: 10 }}>
          {cause.kind === 'unpaired' && <Button title="Pair a computer" disabled={busy} onPress={pair} />}
          {cause.kind === 'idle' && <Button title="Connect" disabled={busy} onPress={() => connect(cause.pairId)} />}
          {(cause.kind === 'offline' || cause.kind === 'error') && (
            <>
              <Button title="Try again" disabled={busy} onPress={() => connect(cause.pairId)} />
              <Button secondary title="Computers" onPress={computers} />
            </>
          )}
        </View>
      </View>
    </View>
  );
}
