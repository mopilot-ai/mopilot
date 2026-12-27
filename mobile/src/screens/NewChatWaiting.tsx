// New chat while the computer is not connected yet: the page the New chat capsule opens at once; it says why it cannot start and offers the fix here, and the app swaps in the real New chat when the connection is ready.
import { View } from 'react-native';
import type { MobileSnapshot } from '../contracts';
import { ErrorLine, useScreenInsets, useStyles } from '../components/ui';
import { Hero, HeroGlyph, PageBack, PageButton } from '../components/FirstRunParts';
import { PageHeader } from '../components/PageHeader';
import { newChatWaiting } from '../presentation/newChatWaiting';
import { useHardwareBack } from '../useHardwareBack';
import { useTranslation } from '../ui/i18n';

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
  // as New chat itself, this page stands outside the app's frame: it keeps clear of the status bar and the home indicator by itself
  const insets = useScreenInsets();
  const { t } = useTranslation();
  useHardwareBack(back, true);
  const cause = newChatWaiting(state);
  return (
    <View style={[styles.page, insets]}>
      <PageHeader left={<PageBack close onPress={back} />} />
      <View style={{ flex: 1, justifyContent: 'center', paddingBottom: 48, paddingHorizontal: 16, gap: 24 }}>
        <Hero glyph={<HeroGlyph name="square.and.pencil" glyph="✎" />} title={t('firstRun.newChat.headline')} line={cause.line}>
          <ErrorLine text={error} />
        </Hero>
      </View>
      <View style={{ gap: 10, paddingHorizontal: 16, paddingBottom: 12 }}>
        {cause.kind === 'unpaired' && <PageButton title={t('firstRun.wait.noComputer')} disabled={busy} onPress={pair} />}
        {cause.kind === 'idle' && <PageButton title={t('firstRun.wait.connect')} disabled={busy} onPress={() => connect(cause.pairId)} />}
        {(cause.kind === 'offline' || cause.kind === 'error') && (
          <>
            <PageButton title={t('firstRun.wait.tryAgain')} disabled={busy} onPress={() => connect(cause.pairId)} />
            <PageButton quiet title={t('firstRun.wait.computers')} onPress={computers} />
          </>
        )}
      </View>
    </View>
  );
}
