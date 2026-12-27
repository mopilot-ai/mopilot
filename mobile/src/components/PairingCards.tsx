// What the home screen shows while a pairing is under way: a full page over it with the wait for the computer's Connect (the safety number a tap away), a pairing that is finishing, or one that failed, with Try again and Done.
import { useEffect, useState } from 'react';
import { Modal, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MobileSnapshot } from '../contracts';
import { useHardwareBack } from '../useHardwareBack';
import { PairingConfirm } from '../ui/support/PairingConfirm';
import { useTheme } from '../theme';
import { plainError } from '../pairingLog';

/** How long the pairing sheet takes to close, and this page before that sheet can open again. */
export const SHEET_GONE_MS = 500;

type Props = {
  state: MobileSnapshot;
  busy: boolean;
  cancel: () => void;
  /** Lets a failed attempt go and opens Add a computer. */
  again: () => void;
};

/** The pairing page, as a full-screen layer so it covers the home under it whatever the home's layout is. */
export function PairingCards({ state, busy, cancel, again }: Props) {
  const theme = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const phase = state.pairingCommit
    ? 'finishing'
    : state.pendingPair && state.pairCleanup
      ? 'failed'
      : state.pendingPair
        ? 'confirm'
        : null;
  // the pairing sheet is closing as this page opens: the system drops a modal presented in the middle of that, so it waits for the sheet to be gone
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!phase) return setReady(false);
    const timer = setTimeout(() => setReady(true), SHEET_GONE_MS);
    return () => clearTimeout(timer);
  }, [phase]);
  // back is Cancel pairing on the safety-number page, with no second question, from the moment the pairing shows (the page itself waits for the sheet); on the page of one that failed it is Done; a pairing that is finishing has no such control
  useHardwareBack(cancel, phase === 'confirm' || phase === 'failed');
  if (!phase || !ready) return null;
  return (
    <Modal visible animationType="fade" presentationStyle="fullScreen" onRequestClose={phase === 'finishing' ? undefined : cancel}>
      <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: top, paddingBottom: bottom }}>
        <PairingConfirm
          vm={{ phase, safetyNumber: state.safetyNumber ?? null, busy, why: plainError(state.error) }}
          onCancel={cancel}
          onAgain={again}
        />
      </View>
    </Modal>
  );
}
