// The phone's direct Host setup, with its short-lived code and the target terminal's sealed reply.
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import type { DirectHosts } from '../remote/directHosts';
import { copyText } from '../platform/clipboard';
import { Button, ErrorLine, Field, useStyles } from './ui';

/** Why a reply did not connect, in plain words with the next move; a failure that names no known cause keeps the general line. */
const CAUSES: [RegExp, string][] = [
  [/expired/i, 'That code expired. Make a new code.'],
  [/pairing ended/i, 'That pairing ended. Make a new code.'],
  [/already in use/i, 'That code was already used. Make a new code.'],
  [/has not connected to the relay/i, 'The machine has not connected yet. Check that MoPilot Host is running there, then try again.'],
  [/not the reply|invalid host reply/i, 'That is not the reply to this code. Copy the whole reply from that terminal.'],
];
export const hostPairFailure = (error: unknown) =>
  CAUSES.find(([words]) => words.test(error instanceof Error ? error.message : ''))?.[1] ??
  'Could not connect. Check the reply and that Host is running, or make a new code.';

export function StandaloneHostPair({ direct, done }: { direct: DirectHosts; done: () => void }) {
  type Attempt = Awaited<ReturnType<typeof direct.phones.beginStandalonePair>>;
  const styles = useStyles();
  const [pair, setPair] = useState<Attempt | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const owner = useRef<{ transport: DirectHosts; controller: AbortController } | null>(null);
  const working = useRef(false);
  const copySequence = useRef(0);
  useEffect(() => {
    // A replaced transport cannot finish an attempt that belonged to the previous one.
    setPair(null);
    setReply('');
    setError(null);
    setCopyFailed(false);
    setCopied(false);
    setBusy(false);
    return () => {
      if (owner.current?.transport !== direct) return;
      owner.current.controller.abort();
      owner.current = null;
      working.current = false;
    };
  }, [direct]);

  async function begin() {
    if (working.current) return;
    owner.current?.controller.abort();
    const attempt = new AbortController();
    owner.current = { transport: direct, controller: attempt };
    working.current = true;
    setBusy(true);
    setError(null);
    setCopyFailed(false);
    setCopied(false);
    setPair(null);
    setReply('');
    try {
      const opened = await direct.phones.beginStandalonePair(attempt.signal);
      if (!attempt.signal.aborted) setPair(opened);
    } catch {
      if (!attempt.signal.aborted) setError('Could not prepare a direct link. Check your connection and try again.');
    } finally {
      if (!attempt.signal.aborted) {
        working.current = false;
        setBusy(false);
      }
    }
  }

  async function accept() {
    const attempt = owner.current?.controller;
    if (!pair || !attempt || working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      await pair.accept(reply.trim());
      if (!attempt.signal.aborted) done();
    } catch (failure) {
      if (!attempt.signal.aborted) setError(hostPairFailure(failure));
    } finally {
      if (!attempt.signal.aborted) {
        working.current = false;
        setBusy(false);
      }
    }
  }

  async function copy(code: string) {
    const attempt = owner.current;
    const sequence = ++copySequence.current;
    const ok = await copyText(code);
    if (attempt !== owner.current || sequence !== copySequence.current) return;
    setCopyFailed(!ok);
    setCopied(ok);
  }

  return (
    <View style={{ gap: 12 }}>
      <Text style={styles.text}>On the machine you want to add, start MoPilot Host and run mopilot-host enroll-phone.</Text>
      <ErrorLine text={error} />
      <ErrorLine text={copyFailed ? 'Could not copy the pairing code.' : null} />
      {pair && (
        <>
          <Text style={styles.muted}>Paste the one-time code into that terminal. Copy the reply it prints and paste it here.</Text>
          <Button title={copied ? 'Copied' : 'Copy one-time code'} secondary disabled={busy} onPress={() => void copy(pair.code)} />
          <Field placeholder="Paste Host reply" autoCapitalize="none" autoCorrect={false} value={reply} onChangeText={setReply} />
          <Button title="Connect directly" disabled={busy || !reply.trim()} onPress={() => void accept()} />
        </>
      )}
      <Button title={pair ? 'Make a new code' : 'Make a pairing code'} secondary={!!pair} disabled={busy} onPress={() => void begin()} />
    </View>
  );
}
