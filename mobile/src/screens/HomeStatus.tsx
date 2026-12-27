// What the home screen says about the account above the chat list: sign-in, loading, pairing, and one line while the Mac is away with nothing kept to show.
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { MobileRuntime, MobileSnapshot } from '../contracts';
import { Button, ErrorLine, Title, useStyles } from '../components/ui';
import { ErrorRecovery } from '../components/ErrorRecovery';
import { DevHostTag } from '../components/DevHostTag';
import { isOutOfSpace } from '../components/DiskFullCard';
import { traceLine } from '../launchTrace';
import { Welcome } from './Welcome';
import { NotificationsCard } from '../push/NotificationsCard';
import type { PushController, PushUi } from '../push/controller';
import { PairingCards, SHEET_GONE_MS } from '../components/PairingCards';
import { ConnectPaired, PairFirst, UnsentMessages } from '../components/ComputersSection';
import { queueCalls } from '../components/QueuedMessages';
import { awayFromMac } from '../macLink';
import { plainError } from '../pairingLog';
import { accountRecoveryMessage, accountRequiresSignIn } from '../accountRecovery';
import { PAIR_LOST_LINE } from '../pairLost';
import { isRemovedLine } from '../relayRefused';
import { REFUSAL_TEXT } from '../../../shared/remote/relayRefusal.mjs';

/** When the person last pressed Retry on a computer this phone cannot read, and how long that is remembered. */
let retriedAt = 0;
const TRIED_FOR_MS = 60_000;

/** An account with somewhere to show chats has the Chats header and its drawer; the other states (signing in, loading, an error) have neither. */
export const headed = (state: MobileSnapshot) => !!state.user && ['ready', 'offline', 'online'].includes(state.phase);

/** `run` is the app's action runner (busy state, errors for the current account only). */
export function HomeStatus({
  state,
  runtime,
  busy,
  error,
  run,
  push,
  pushUi,
  devEndpoints,
  pair,
  signOut,
  listed = false,
  uninvited = false,
  hasDirectHost = false,
}: {
  state: MobileSnapshot;
  runtime: MobileRuntime;
  busy: boolean;
  error: string | null;
  run: (fn: () => Promise<void>) => Promise<void>;
  push?: PushController;
  pushUi: PushUi;
  devEndpoints?: { relayUrl: string; accountOrigin: string };
  pair: () => void;
  /** Leaves the account (the app's own sign-out), for an error that only signing in again clears. */
  signOut: () => void;
  /** The chat list is drawn under this (online, or kept from before the Mac went away). */
  listed?: boolean;
  /** The account service says this account has no Mobile Remote. */
  uninvited?: boolean;
  /** A direct Host already counts as a computer even if the phone has never paired with a Mac. */
  hasDirectHost?: boolean;
}) {
  const styles = useStyles();
  // a Retry that ends on the same line says so, so a repeat is not mistaken for nothing happening; the Retry's own connect leaves this screen
  // (it is not drawn while the phone is offline), so the time of the Retry is kept outside it and ends with another error or a minute (the Retry's own connect reaches online before the next frame is refused again, so an online phase does not end it)
  const [, redraw] = useState(0);
  useEffect(() => {
    if (state.phase === 'error' && state.error !== PAIR_LOST_LINE) retriedAt = 0;
  }, [state.phase, state.error]);
  const tried = Date.now() - retriedAt < TRIED_FOR_MS;
  const why = error ?? state.error;
  const keepAccount = !!state.user && !accountRequiresSignIn(why);
  const retryPair = state.pairs.find((p) => p.pairId === state.selectedPair) ?? (state.pairs.length === 1 ? state.pairs[0] : undefined);
  const away = awayFromMac(state);
  // while the phone connects by itself there is nothing to press: at every start the card stood over the kept list until the first word of the connection
  const connectable =
    !!state.user && state.phase === 'ready' && !state.resuming && state.pairs.length > 0 && !state.pendingPair && !state.pairingCommit;
  // the app's name heads the waiting states, where no Chats header does; an account with no computer has its own empty state instead
  const named = !headed(state) && state.phase !== 'signedOut' && !(state.user && state.pairs.length === 0);
  // under the header what stands here is on the list's own 16 pt margins and starts right away; without it the page leaves room around
  return (
    <View style={{ paddingHorizontal: headed(state) ? 16 : 24, paddingTop: headed(state) ? 0 : 20, gap: 16 }}>
      {named && <Title>MoPilot</Title>}
      {named && <Text style={styles.muted}>Your chats, connected to your computer.</Text>}
      {devEndpoints && <DevHostTag host={new URL(devEndpoints.accountOrigin).host} trace={traceLine()} />}
      {/* while the Mac is away its reason is on its row in Settings › Computers, not on the home page, but a removed computer has no row left; a phone out of space has the home's card */}
      <ErrorLine text={(away && !isRemovedLine(why)) || isOutOfSpace(why) ? null : accountRecoveryMessage(plainError(why))} />
      {state.phase === 'loading' && (
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          Loading your account…
        </Text>
      )}
      {state.catchingUp && (
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          Catching up with your computer…
        </Text>
      )}
      <ErrorRecovery
        /* a removed computer is not a fault of this phone or its sign-in: the line above gives the way back */
        failed={state.phase === 'error' && !isRemovedLine(why)}
        signedIn={!!state.user}
        busy={busy}
        preserveAccount={keepAccount}
        retry={
          keepAccount && state.user
            ? retryPair
              ? () => {
                  retriedAt = Date.now();
                  redraw((n) => n + 1);
                  void run(() => runtime.connect(retryPair.pairId));
                }
              : state.pairs.length
                ? undefined // several computers: the person picks one below
                : () => void run(() => runtime.start())
            : () => void run(() => runtime.start())
        }
        signOut={signOut}
      />
      {tried && !busy && state.phase === 'error' && state.error === PAIR_LOST_LINE && (
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          Tried again just now: still the same.
        </Text>
      )}
      {/* a computer this phone cannot catch up with: only that computer is paired again, the account stays */}
      {state.phase === 'error' && state.error === PAIR_LOST_LINE && retryPair && (
        <Button
          title="Pair again"
          disabled={busy}
          onPress={() =>
            void run(async () => {
              await runtime.unpair(retryPair.pairId);
              pair();
            })
          }
        />
      )}
      {state.phase === 'error' &&
        keepAccount &&
        state.user &&
        !retryPair &&
        state.pairs.map((saved) => (
          <Button
            key={saved.pairId}
            secondary
            title={`Reconnect ${saved.name?.trim() || 'Computer'}`}
            disabled={busy}
            onPress={() => void run(() => runtime.connect(saved.pairId))}
          />
        ))}
      {state.phase === 'signedOut' && <Welcome busy={busy} signIn={() => run(() => runtime.signIn())} />}
      {push && <ErrorLine text={pushUi.notice} />}
      {/* asked once a computer is connected, when a notification can mean something; pairing comes first */}
      {push && state.user && state.phase === 'online' && pushUi.step === 'explain' && (
        <View style={headed(state) && { paddingTop: 12 }}>
          <NotificationsCard push={push} step={pushUi.step} busy={pushUi.busy} />
        </View>
      )}
      <PairingCards
        state={state}
        busy={busy}
        cancel={() => {
          void run(() => runtime.cancelPairing());
        }}
        again={() =>
          void run(async () => {
            await runtime.cancelPairing();
            // the page closes first: the system drops a sheet opened in the middle of that, and this part of the home may be another by then
            setTimeout(() => runtime.snapshot().user && pair(), SHEET_GONE_MS);
          })
        }
      />
      {state.user &&
        !state.pendingPair &&
        !state.pairingCommit &&
        state.phase !== 'online' &&
        state.pairs.length === 0 &&
        !hasDirectHost &&
        (uninvited ? (
          <Text
            style={[styles.muted, { paddingTop: 8 }]}
          >{`MoPilot on your phone isn't available for ${state.user.email ?? 'this account'} yet.`}</Text>
        ) : (
          <PairFirst pair={pair} />
        ))}
      {connectable && (
        <ConnectPaired
          state={state}
          busy={busy}
          connect={(pairId) => {
            void run(() => runtime.connect(pairId));
          }}
        />
      )}
      {/* the relay turned this phone away: the Mac may well be there, so the page says what is true, over a kept chat list too */}
      {away && state.refusal && (
        <Text accessibilityRole="alert" style={[styles.muted, { paddingTop: 8 }]}>
          {REFUSAL_TEXT[state.refusal]}
        </Text>
      )}
      {away && !state.refusal && !listed && (
        <Text style={[styles.muted, { paddingTop: 8 }]}>Your chats show here once your computer is connected again.</Text>
      )}
      <UnsentMessages state={state} runtime={runtime} queue={queueCalls(runtime)} />
    </View>
  );
}
