// Add a computer: the camera opens at once with corner brackets for the computer's code, one tap of the system Paste button pairs a copied code, a pasted field is the way when neither works, and the steps (AddComputerSteps, with the Host tab) are a link away; a scan pairs at once.
import { useEffect, useRef, useState } from 'react';
import { useCameraPermissions } from 'expo-camera';
import { Linking, Share, Text, View } from 'react-native';
import { useTranslation } from '../ui/i18n';
import type { MobileRuntime } from '../contracts';
import { SheetFrame } from '../components/SheetFrame';
import { AddComputerSteps } from '../components/AddComputerSteps';
import { PasteCodeButton } from '../components/PasteCodeButton';
import { otherAccount, type CodeHint } from '../accountHint';
import { APP_STORE_URL, isPairingCode } from '../pairingCode';
import { Swap } from '../components/Swap';
import { Button, Card, ErrorLine, Field, useStyles } from '../components/ui';
import { PageButton } from '../components/FirstRunParts';
import { CameraOff, PairLink, PairPage, PastedCode, Viewfinder, codeFieldStyle } from '../components/PairingViews';
import { useTheme } from '../theme';
import { useHardwareBack } from '../useHardwareBack';
import {
  PAIR_TIMEOUT_MS,
  explained,
  failureOutcome,
  needsUpdate,
  pairFailure,
  pairMark,
  pairingReport,
  pairingSteps,
  timeoutSentence,
  type PairOutcome,
} from '../pairingLog';
import { onForeground } from '../platform/lifecycle';
import { connectedPairFor } from '../alreadyConnected';
import { typo } from '../typography';

export function Pairing({
  runtime,
  back,
  timeoutMs = PAIR_TIMEOUT_MS,
  share = (message) => Share.share({ message }),
  now = Date.now,
  defaultName = 'Phone',
  account,
  userId,
  signOut,
  host = false,
  start = 'scan',
}: {
  runtime: MobileRuntime;
  back: () => void;
  timeoutMs?: number;
  share?: (message: string) => Promise<unknown>;
  now?: () => number;
  /** The name the form starts with: this phone's own (mobile/src/phoneName.ts). */
  defaultName?: string;
  /** Who this phone is signed in as, for the line that says the Mac uses another account. */
  account?: string | null;
  /** The id of that account: a computer whose code names another one is told at the scan. */
  userId?: string | null;
  /** Signs this phone out, so the other account can sign in (the fix for a computer on another account). */
  signOut?: () => void;
  /** The account has Host: the steps offer a Host tab. */
  host?: boolean;
  /** Where the sheet opens: the camera (the default), or the steps. */
  start?: 'steps' | 'scan';
}) {
  const styles = useStyles();
  const theme = useTheme();
  const { t } = useTranslation();
  // 'how' is the same steps, asked for on the camera's page: Back leads to the camera again, not out of the sheet
  const [stage, setStage] = useState<'steps' | 'scan' | 'how'>(start);
  const leave = stage === 'how' ? () => setStage('scan') : back;
  useHardwareBack(leave);
  const [qr, setQr] = useState('');
  const [name, setName] = useState(defaultName);
  const [scanning, setScanning] = useState(false);
  const [typing, setTyping] = useState(false);
  // the camera is asked for as the sheet opens: a person who opened the paste field meanwhile is not given the camera under it
  const typingNow = useRef(false);
  const openEntry = (open: boolean) => {
    typingNow.current = open;
    setTyping(open);
  };
  // the phone's name is the device's own unless the person opens Advanced and writes another
  const [advanced, setAdvanced] = useState(false);
  // the code was fine but this phone's MoPilot is too old for the computer: the fix is the App Store
  const [outdated, setOutdated] = useState(false);
  // the computer's code names another account than this phone's: nothing is paired, and the fix is on the screen
  const [other, setOther] = useState<CodeHint | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // the code is for the Mac this phone is connected to now: its name, said instead of pairing again
  const [already, setAlready] = useState<string | null>(null);
  // why the camera is not running: the system can still ask, only Settings can turn it on, or it would not start
  const [blocked, setBlocked] = useState<'ask' | 'settings' | null>(null);
  // a code was scanned and did not pair: the next one is the person's move, as the old one would be read again
  const [scanned, setScanned] = useState(false);
  const [, requestPermission] = useCameraPermissions();
  // where the attempt stands, for the log under the form; null before the first Connect
  const [log, setLog] = useState<{ outcome: PairOutcome; startedAt: number; endedAt: number | null } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // which attempt is current: Stop and a newer attempt retire the one before, whose late result is then ignored
  const attempt = useRef(0);
  // the camera reports the code in every frame while it is in view: only the first read of a scan pairs
  const read = useRef(false);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  // a camera that would not start is not retried by itself: the person chooses, from the viewfinder's button
  const unavailable = useRef(false);
  async function scan() {
    try {
      const permission = await requestPermission();
      if (permission.granted && !typingNow.current) {
        read.current = false;
        setBlocked(null);
        setScanned(false);
        setError(null);
        setScanning(true);
      } else if (!permission.granted) {
        const onlySettings = !permission.canAskAgain;
        setBlocked(onlySettings ? 'settings' : 'ask');
        // Settings is told on the camera-off page itself, not in a line
        setError(null);
      }
    } catch {
      setError(t('firstRun.pair.cameraFailed'));
    }
  }
  const scanNow = useRef(scan);
  scanNow.current = scan;
  // the camera starts once the person asks for it (Look for my computer): the first time the system asks here, after that it simply runs
  useEffect(() => void (stage === 'scan' && scanNow.current()), [stage]);
  // back from Settings: access may have been turned on
  useEffect(() => (blocked === 'settings' ? onForeground(() => void scanNow.current()) : undefined), [blocked]);
  async function pair(code = qr) {
    // a test's runtime may draw the sheet without a snapshot
    const same = connectedPairFor(code, runtime.snapshot?.());
    if (same) return setAlready(same.name?.trim() || 'This computer');
    const elsewhere = otherAccount(code, userId);
    if (elsewhere) {
      setScanning(false);
      setScanned(true);
      return setOther(elsewhere);
    }
    const startedAt = now();
    const mine = ++attempt.current;
    setBusy(true);
    setError(null);
    setOutdated(false);
    setLog({ outcome: 'running', startedAt, endedAt: null });
    clearTimeout(timer.current as never);
    timer.current = setTimeout(() => setLog({ startedAt, outcome: 'timeout', endedAt: now() }), timeoutMs);
    try {
      await runtime.pair(code, name);
    } catch (e: unknown) {
      // a failure that arrives after Stop, or after a newer attempt began, belongs to neither
      if (mine !== attempt.current) return;
      setError(pairFailure(e, account));
      setOutdated(needsUpdate(e));
      setLog({ startedAt, outcome: failureOutcome(e), endedAt: now() });
    } finally {
      if (mine === attempt.current) {
        clearTimeout(timer.current as never);
        setBusy(false);
      }
    }
  }
  /** The system Paste button handed over the copied text: a pairing code pairs at once, anything else says what to copy. */
  function pasteCode(text: string) {
    const code = text.trim();
    if (!isPairingCode(code)) return setError(t('firstRun.pair.notCode'));
    read.current = true;
    setScanning(false);
    setScanned(true);
    void pair(code);
  }
  /** Give up on an attempt that never answered, so the form can be used again. */
  async function stop() {
    clearTimeout(timer.current as never);
    try {
      await runtime.cancelPairing();
      ++attempt.current;
      setBusy(false);
      setLog(null);
      setError(null);
    } catch (e: unknown) {
      setError(pairFailure(e, account));
    }
  }
  // the attempt once it has ended (answered late, refused or timed out): what the report is made from
  const ended = log && log.endedAt !== null ? { outcome: log.outcome, elapsedMs: log.endedAt - log.startedAt } : null;
  const entering = typing;
  const action = { title: scanned ? t('firstRun.pair.scanAgain') : t('firstRun.pair.turnOn'), run: () => void scan() };
  if (already)
    return (
      <PairPage onBack={back} footer={<PageButton title={t('firstRun.pair.done')} onPress={back} />}>
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <Text accessibilityLiveRegion="polite" style={{ textAlign: 'center', ...typo.title2Semibold, color: theme.ink }}>
            {t('firstRun.pair.already', { name: already })}
          </Text>
        </View>
      </PairPage>
    );
  if (other)
    return (
      <PairPage
        onBack={back}
        footer={
          <>
            {signOut && (
              <PageButton
                title={other.who ? t('firstRun.pair.signOutAs', { name: other.who }) : t('firstRun.pair.signOutAnother')}
                onPress={signOut}
              />
            )}
            <PageButton
              quiet
              title={t('firstRun.pair.scanAnother')}
              onPress={() => {
                setOther(null);
                openEntry(false);
                setQr('');
                void scan();
              }}
            />
          </>
        }
      >
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <Text accessibilityLiveRegion="polite" style={{ textAlign: 'center', ...typo.title2Semibold, color: theme.ink }}>
            {`This computer uses ${other.who ?? 'a different MoPilot account'}.${account ? ` You're signed in as ${account}.` : ''}`}
          </Text>
        </View>
      </PairPage>
    );
  if (stage !== 'scan')
    return (
      <SheetFrame title="" onClose={leave} back>
        <AddComputerSteps account={account} host={host} direct={runtime.direct} lookForMac={() => setStage('scan')} done={back} />
      </SheetFrame>
    );
  // the camera is off and only Settings can turn it on: its own page, with the paste way beside it
  if (blocked === 'settings' && !entering && !busy)
    return (
      <CameraOff
        onBack={back}
        settings={() => void Linking.openSettings()}
        paste={() => (setScanning(false), openEntry(true), setError(null))}
      />
    );
  const pasted = isPairingCode(qr);
  return (
    <PairPage onBack={back}>
      <ErrorLine text={error} />
      {log?.outcome === 'otherAccount' && signOut && <Button title={t('firstRun.pair.signOutAnother')} onPress={signOut} />}
      {outdated && <Button title="Update MoPilot" onPress={() => void Linking.openURL(APP_STORE_URL).catch(() => undefined)} />}
      <Swap id={entering ? 'paste' : 'scan'} style={{ flexGrow: 1 }}>
        {entering ? (
          // the buttons end at the bottom like every page's, right above the keyboard while it is up; the field and its hint stay above, and the whole step scrolls where it does not fit
          <View style={{ flexGrow: 1, gap: 12 }}>
            <Text style={{ ...typo.subhead, color: theme.ink2, paddingTop: 16 }}>{t('firstRun.pair.pasteHint')}</Text>
            {pasted ? (
              <PastedCode clear={() => setQr('')} />
            ) : (
              <Field
                placeholder={t('firstRun.pair.pasteField')}
                value={qr}
                onChangeText={setQr}
                multiline
                autoCapitalize="none"
                // a typed code is not words: Android keyboards turn "ws" into "WS"
                autoCorrect={false}
                spellCheck={false}
                // the code is long: at the largest text sizes the field would fill the screen and push Connect out of reach, so it scrolls inside
                style={codeFieldStyle}
              />
            )}
            {advanced ? (
              <Field placeholder={t('firstRun.pair.phoneName')} value={name} onChangeText={setName} />
            ) : (
              <PairLink title={t('firstRun.pair.advanced')} onPress={() => setAdvanced(true)} />
            )}
            <View style={{ flex: 1 }} />
            <PageButton
              title={busy ? t('firstRun.pair.connecting') : t('firstRun.pair.connect')}
              disabled={busy || !qr.trim()}
              onPress={() => void pair()}
            />
            <PageButton
              quiet
              title={t('firstRun.pair.scanInstead')}
              onPress={() => {
                openEntry(false);
                setQr('');
                setError(null);
                if (!unavailable.current && !blocked) void scan();
              }}
            />
          </View>
        ) : (
          <View style={{ gap: 4, paddingTop: error ? 12 : 0 }}>
            <Viewfinder
              scanning={scanning}
              busy={busy}
              action={action}
              onMountError={() => {
                unavailable.current = true;
                setScanning(false);
                openEntry(true);
                setError(t('firstRun.pair.cameraFailed'));
              }}
              onScanned={(data) => {
                // every frame reports the code while it is in view: the first one pairs, the scanner closes
                if (read.current) return;
                read.current = true;
                setScanning(false);
                setScanned(true);
                void pair(data);
              }}
            />
            <Text style={{ textAlign: 'center', ...typo.title2Semibold, color: theme.ink, paddingTop: 20 }}>{t('firstRun.pair.scan')}</Text>
            <Text style={{ textAlign: 'center', ...typo.subhead, color: theme.ink2, paddingBottom: 16 }}>
              {t('firstRun.pair.scanHint')}
            </Text>
            {/* one tap pairs a copied code; the link below is the way where the system has no Paste button */}
            <PasteCodeButton onText={pasteCode} />
            <PairLink
              title={t('firstRun.pair.paste')}
              onPress={() => {
                setScanning(false);
                openEntry(true);
                setError(null);
              }}
            />
            <PairLink title={t('firstRun.pair.how')} onPress={() => setStage('how')} />
          </View>
        )}
      </Swap>
      {log && !explained(log.outcome) && (
        <View style={{ paddingTop: 16 }}>
          <Card>
            <ErrorLine text={log.outcome === 'timeout' ? timeoutSentence(timeoutMs) : null} />
            {pairingSteps(log.outcome).map((step) => (
              <Text key={step.name} style={styles.text}>
                {pairMark(step)} {step.name}
                {step.hint ? ` — ${step.hint}` : ''}
              </Text>
            ))}
            {ended && (
              <>
                <Text style={styles.muted}>The report lists these steps and the time, never the code.</Text>
                {log.outcome === 'timeout' && <Button title="Stop and try again" onPress={() => void stop()} />}
                <Button
                  secondary
                  title="Share report"
                  onPress={() => {
                    share(pairingReport(ended.outcome, ended.elapsedMs)).catch(() => undefined);
                  }}
                />
              </>
            )}
          </Card>
        </View>
      )}
    </PairPage>
  );
}
