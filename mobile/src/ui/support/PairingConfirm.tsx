// The pairing wait as a full page: "Waiting for your computer" with the safety number a tap away, a pairing that is finishing, or one that failed, with its reason; the handshake and number stay with the runtime.
import { View } from 'react-native';
import { PageBack, Hero, HeroGlyph, PageButton } from '../../components/FirstRunParts';
import { PageHeader } from '../../components/PageHeader';
import { SafetyDetail } from '../../components/SafetyDetail';
import { useStyles } from '../../components/ui';
import { useTranslation } from '../i18n';

export type PairingVM = {
  phase: 'confirm' | 'finishing' | 'failed';
  safetyNumber: string | null;
  busy: boolean;
  /** Why it brought no computer (declined there, timed out), in words for the person. */
  why?: string | null;
};

/** `onCancel` lets the attempt go, whatever became of it; `onAgain` does that and opens the camera for the next code. */
export function PairingConfirm({ vm, onCancel, onAgain }: { vm: PairingVM; onCancel: () => void; onAgain: () => void }) {
  const styles = useStyles();
  const { t } = useTranslation();
  const confirm = vm.phase === 'confirm';
  const laptop = <HeroGlyph name="laptopcomputer" glyph="▭" />;
  return (
    <View style={styles.page}>
      {/* back is Cancel while the computer has not answered; one that is finishing has no such control, and one that failed has its two ways on below */}
      <PageHeader left={confirm ? <PageBack onPress={onCancel} /> : undefined} />
      <View style={{ flex: 1, paddingHorizontal: 16, paddingTop: 86 }}>
        {vm.phase === 'finishing' && <Hero glyph={laptop} title={t('firstRun.pair.finishing')} />}
        {vm.phase === 'failed' && <Hero glyph={laptop} title={t('firstRun.pair.failed')} line={vm.why || t('firstRun.pair.failedBody')} />}
        {confirm && (
          <>
            <Hero glyph={laptop} title={t('firstRun.pair.waiting')} line={t('firstRun.pair.waitingBody')} />
            {!!vm.safetyNumber && (
              <View style={{ paddingTop: 48 }}>
                <SafetyDetail number={vm.safetyNumber} />
              </View>
            )}
          </>
        )}
      </View>
      <View style={{ paddingHorizontal: 16, paddingBottom: 24, gap: 10 }}>
        {confirm && <PageButton quiet title={t('firstRun.pair.cancel')} onPress={onCancel} />}
        {vm.phase === 'failed' && (
          <>
            <PageButton title={t('firstRun.wait.tryAgain')} disabled={vm.busy} onPress={onAgain} />
            <PageButton quiet title={t('firstRun.pair.done')} disabled={vm.busy} onPress={onCancel} />
          </>
        )}
      </View>
    </View>
  );
}
