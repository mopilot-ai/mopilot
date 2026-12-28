// Connect your phone, and Add a device (the same dialog with a Phone and Computer switch): the one dialog every entry opens. Sign-in when it is missing (choosing Connect is the consent), the pairing QR with its code to copy, one Connect / Decline prompt with the safety number folded beside it, then it closes itself with a toast.
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { native } from '../../../lib/native';
import { ignoring, userError } from '../../../lib/ignored';
import { closeConnectPhone, usePairingDialog } from '../../../lib/phoneEntry';
import { useMoPilot } from '../../../lib/mopilot';
import type { RemoteSettingsState } from '../../../lib/native/remoteSettings';
import { groupSafety } from '../../../../shared/remote/safetyNumber.mjs';
import { REFUSAL_TEXT } from '../../../../shared/remote/relayRefusal.mjs';
import { Modal } from '../../ui/Modal';
import { PairingQr } from './PairingQr';

/** Pairing states after which the next QR starts by itself; a failure or a recovery state waits for the user. */
const RENEW = ['expired', 'declined', 'cancelled'];
/** How the last pairing ended, for a dialog opened after that: the new one starts clean. */
const ENDED = ['paired', 'failed', 'rejected'];
/** A phone is waiting on the person's answer or being saved: only Connect or Decline ends this, not a stray Escape. */
const HELD = ['confirming', 'finishing'];
/** A code lives two minutes: after this many in a row nobody is scanning, and a dialog left open stops showing secrets. */
export const MAX_RENEWALS = 10;

function Body({ text, error, children }: { text: ReactNode; error?: string; children?: ReactNode }) {
  return (
    <div className="connect-phone">
      <div className="settings-row-desc">{text}</div>
      {error && (
        <div className="settings-row-desc" role="alert">
          {error}
        </div>
      )}
      {children && <div className="acct-dialog-actions">{children}</div>}
    </div>
  );
}

/** The phone's own name from the prompt's line: a re-pair says `Replaces "old" with "new"`, and only the new one is who connected. */
function phoneName(shown: string): string {
  const swap = /^Replaces ".*" with "(.*)"$/s.exec(shown);
  return swap ? swap[1] : shown;
}

// loaded when it is needed: the dialog is part of the app's first load, and these settings controls are not
const Connected = lazy(() => import('./ConnectPhoneConnected').then((m) => ({ default: m.Connected })));
const ComputerCodePane = lazy(() => import('./ComputerCodePane').then((m) => ({ default: m.ComputerCodePane })));

function Panel({ held }: { held: { current: boolean } }) {
  const [state, setState] = useState<RemoteSettingsState | null>(null);
  const [error, setError] = useState('');
  const [image, setImage] = useState('');
  const fullView = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const renewals = useRef(0);
  const [stopped, setStopped] = useState(false);
  const revision = useRef(0);
  const mounted = useRef(true);
  const starting = useRef(false);
  const acting = useRef(false);
  const { signingIn } = useMoPilot();
  // a sign-in started here and still in the browser: closing the dialog ends it, and a cancelled one is no error
  const waiting = useRef(false);
  const cancelled = useRef(false);
  // the account this dialog switched phone access on for: another account signing in is switched on too
  const consent = useRef<string | null>(null);
  const device = useRef('');
  useEffect(() => {
    let active = true;
    mounted.current = true;
    let timer: ReturnType<typeof setTimeout>;
    let first = true;
    const read = async () => {
      const mine = ++revision.current;
      try {
        let next = await native.remoteSettings.state();
        if (first && next.visible && ENDED.includes(next.pairing?.state ?? '')) {
          await native.remoteSettings.cancel();
          next = await native.remoteSettings.state();
        }
        first = false;
        if (active && mine === revision.current) setState(next);
      } catch (e) {
        // a read that fails once the page is up changes nothing: the next one will tell
        if (first && active && mine === revision.current) setError(userError(e));
      }
      if (active) timer = setTimeout(read, 1000);
    };
    void read();
    return () => {
      active = false;
      mounted.current = false;
      revision.current++;
      clearTimeout(timer);
      if (waiting.current) void native.mopilot.cancelSignIn();
      void native.remoteSettings.cancel().catch(ignoring('cancel Mobile Remote pairing'));
    };
  }, []);
  const visible = state?.visible ? state : null;
  const pairing = visible?.pairing ?? null;
  const phase = pairing?.state;
  // a Mac the relay is turning away cannot register a code: the reason shows instead, and the code follows once it is let in
  const pairable = !!visible && visible.signedIn && visible.enabled && visible.running && !visible.locked && !visible.refusal;
  held.current = HELD.includes(phase ?? '');
  // the phone behind the last prompt names the toast; a renewed code is a new phone, so it starts blank
  if (pairing?.device) device.current = phoneName(pairing.device);
  else if (phase === 'waiting') device.current = '';
  // the gate closed while it was open: there is nothing left to show
  // a phone that scanned ends the full view: its prompt is what shows next
  useEffect(() => {
    if (HELD.includes(phase ?? '')) fullView.current = false;
  }, [phase]);
  const gone = state?.visible === false;
  useEffect(() => {
    if (gone) closeConnectPhone();
  }, [gone]);
  const begin = useCallback(async () => {
    starting.current = true;
    ++revision.current;
    try {
      await native.remoteSettings.begin();
    } catch (e) {
      if (mounted.current) setError(userError(e));
    } finally {
      starting.current = false;
    }
  }, []);
  // the QR is up as soon as it can be, and a lapsed one is replaced until nobody seems to be scanning. The last is not: a code
  // made then would wait unseen, and main refuses Show code another while one waits
  useEffect(() => {
    if (!pairable || error || stopped || starting.current || acting.current || (pairing && !RENEW.includes(pairing.state))) return;
    if (pairing && ++renewals.current > MAX_RENEWALS) return setStopped(true);
    void begin();
  }, [pairable, pairing, error, stopped, begin]);
  const recount = () => {
    renewals.current = 0;
    setStopped(false);
  };
  useEffect(() => {
    let active = true;
    setImage('');
    if (pairing?.qr)
      void QRCode.toDataURL(pairing.qr, { margin: 2, width: 720 }).then(
        (url) => {
          if (active) setImage(url);
        },
        (e) => {
          if (active) setError(userError(e));
        },
      );
    return () => {
      active = false;
    };
  }, [pairing?.qr]);
  const action = async (work: () => Promise<unknown>) => {
    ++revision.current;
    acting.current = true;
    try {
      setError('');
      await work();
    } catch (e) {
      if (mounted.current) setError(userError(e));
    } finally {
      acting.current = false;
    }
    // what the action did shows at once when it can be read, else at the next read
    const mine = ++revision.current;
    try {
      const next = await native.remoteSettings.state();
      if (mounted.current && mine === revision.current) setState(next);
    } catch (e) {
      ignoring('read Mobile Remote after an action')(e);
    }
  };
  const account = visible?.account ?? '';
  const enable = () => {
    consent.current = account;
    void action(() => native.remoteSettings.setEnabled(true));
  };
  const retry = () => {
    recount();
    if (!visible?.enabled) {
      // phone access is not on yet: it is switched on again, and the code follows
      setError('');
      enable();
    } else void action(begin);
  };
  // choosing Connect is the consent: phone access turns on by itself, once per account, as soon as someone is signed in
  useEffect(() => {
    if (!visible?.signedIn) return;
    // found already on: whoever turns it off while this dialog is open meant it
    if (visible.enabled) consent.current = account;
    else if (!error && consent.current !== account) enable();
  });
  const signIn = () => {
    cancelled.current = false;
    waiting.current = true;
    void action(async () => {
      try {
        const r = await native.mopilot.signIn();
        if (!r.ok && r.error) throw new Error(r.error);
      } catch (e) {
        if (!cancelled.current) throw e;
      } finally {
        waiting.current = false;
      }
    });
  };
  const cancelSignIn = () => {
    cancelled.current = true;
    void native.mopilot.cancelSignIn();
  };
  if (!visible) return error ? <Body text={<span role="alert">{error}</span>} /> : null;
  const close = closeConnectPhone;
  const answer = (allow: boolean) => () => action(() => native.remoteSettings.answer(allow));
  if (!visible.signedIn)
    return signingIn ? (
      <Body text="Finish in your browser…">
        <button className="btn sm" onClick={cancelSignIn}>
          Cancel
        </button>
      </Body>
    ) : (
      <Body text="Sign in to MoPilot on this Mac first. Use the same account on your phone." error={error}>
        <button className="btn primary sm" onClick={signIn}>
          Sign in to MoPilot
        </button>
      </Body>
    );
  if (visible.refusal && visible.running && phase !== 'confirming' && phase !== 'finishing' && phase !== 'paired')
    return (
      <Body text={<span role="alert">{REFUSAL_TEXT[visible.refusal]}</span>}>
        <button className="btn sm" onClick={close}>
          Close
        </button>
      </Body>
    );
  if (phase === 'confirming')
    return (
      <Body
        error={error}
        text={
          <>
            <strong>Connect {pairing?.device || 'this phone'}?</strong>
            <details>
              <summary>Safety number</summary>
              Same number on the phone: {groupSafety(pairing?.safetyNumber ?? '')}
            </details>
          </>
        }
      >
        <button className="btn sm" onClick={answer(false)}>
          Decline
        </button>
        <button className="btn primary sm" autoFocus onClick={answer(true)}>
          Connect
        </button>
      </Body>
    );
  if (error)
    return (
      <Body text={<span role="alert">{error}</span>}>
        <button className="btn sm" onClick={close}>
          Close
        </button>
        <button className="btn primary sm" onClick={retry}>
          Try again
        </button>
      </Body>
    );
  if (phase === 'uncertain' || phase === 'storage-locked' || visible.locked)
    return <Body text="Phone storage needs recovery. Restart MoPilot, then check your paired phones." />;
  // switched off from another window after this dialog switched it on: it stays off until the person says so
  if (!visible.enabled && consent.current === account && !acting.current && phase !== 'finishing' && phase !== 'paired')
    return (
      <Body text="Phone access is off.">
        <button className="btn primary sm" onClick={retry}>
          Turn on
        </button>
      </Body>
    );
  if (!visible.running) return <Body text="Starting…" />;
  if (phase === 'finishing') return <Body text="Connecting…" />;
  if (phase === 'paired')
    return (
      <Suspense fallback={null}>
        <Connected name={device.current || 'this phone'} close={close} />
      </Suspense>
    );
  if (phase === 'failed' || phase === 'rejected')
    return (
      <Body text="Couldn't pair that phone.">
        <button className="btn primary sm" onClick={retry}>
          Try again
        </button>
      </Body>
    );
  if (phase === 'elsewhere')
    return (
      <Body text="Pairing is open in another window.">
        <button className="btn primary sm" onClick={retry}>
          Show here
        </button>
      </Body>
    );
  if (stopped)
    return (
      <Body text="The code timed out.">
        <button className="btn primary sm" onClick={retry}>
          Show code
        </button>
      </Body>
    );
  if (!pairing?.qr) return <Body text="Starting…" />;
  // a new code on request: the one on show is withdrawn first, and the renewals count starts over. One at a time: the button is off while it works
  const refresh = () => {
    recount();
    setRefreshing(true);
    void action(async () => {
      // main withdraws the code only while nobody has scanned it: a phone that just did keeps its prompt
      if (await native.remoteSettings.cancel(true)) await native.remoteSettings.begin();
    }).finally(() => mounted.current && setRefreshing(false));
  };
  return (
    <PairingQr
      image={image}
      code={pairing.qr}
      account={visible.account ?? undefined}
      fullView={fullView}
      refreshing={refreshing}
      onRefresh={refresh}
    />
  );
}

/** The two kinds of device that may control this Mac. The phone's code is made only while its side shows; a computer gets this Mac's own code to type. */
function DeviceSwitch({ held }: { held: { current: boolean } }) {
  const [kind, setKind] = useState<'phone' | 'computer'>('phone');
  return (
    <>
      <div className="conn-tabs" role="tablist" aria-label="Kind of device">
        {(['phone', 'computer'] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={kind === k}
            className={`ps-tab ${kind === k ? 'on' : ''}`}
            // a phone waiting on Connect or Decline is answered first
            onClick={() => !held.current && setKind(k)}
          >
            {k === 'phone' ? 'Phone' : 'Computer'}
          </button>
        ))}
      </div>
      {kind === 'phone' ? (
        <Panel held={held} />
      ) : (
        <Suspense fallback={null}>
          <ComputerCodePane />
        </Suspense>
      )}
    </>
  );
}

export function ConnectPhoneDialog() {
  const dialog = usePairingDialog();
  const held = useRef(false);
  const close = useCallback(() => {
    if (!held.current) closeConnectPhone();
  }, []);
  if (dialog === 'closed') return null;
  return (
    <Modal title={dialog === 'device' ? 'Add a device' : 'Connect your phone'} onClose={close}>
      {dialog === 'device' ? <DeviceSwitch held={held} /> : <Panel held={held} />}
    </Modal>
  );
}
