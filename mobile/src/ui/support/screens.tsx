// The support pages wired to the phone's data: the troubleshoot run and the connection log; the old screens' hooks and rules stay underneath.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { MobileSnapshot } from '../../contracts';
import { SettingsFrame } from '../../components/SettingsFrame';
import { cutOff } from '../../calmStatus';
import { copyText } from '../../platform/clipboard';
import { type Machine } from '../../remote/machines';
import { useCopied } from '../../useCopied';
import { t, useLanguage } from './adapters';
import { connectionLog, type ConnectionLogStore } from './connectionLog';
import { ConnectionLogView } from './ConnectionLogView';
import { checksReport, runChecks, toLineMachine, unnamed, type Check, type Diagnosis, type SupportInput } from './supportModel';
import { TroubleshootView } from './Troubleshoot';

/** What the phone knows for the checklist, from the runtime's snapshot and its network. */
export function supportInput(state: MobileSnapshot, online: boolean, machine?: Machine): SupportInput {
  const pair = state.pairs.find((p) => p.pairId === (state.selectedPair ?? state.pairs[0]?.pairId));
  const lost = cutOff(state);
  return {
    online,
    signedIn: !!state.user,
    relay: state.phase === 'error' || lost ? 'down' : state.phase === 'online' || (pair && state.presence[pair.pairId]) ? 'ok' : 'unknown',
    mac: {
      name: pair?.name?.trim() || 'your Mac',
      paired: !!pair,
      presence: (pair && !lost && state.presence[pair.pairId]?.state) || null,
    },
    host: machine ? toLineMachine(machine) : null,
    hostName: machine?.name,
  };
}

const useLines = (log: ConnectionLogStore) => useSyncExternalStore(log.subscribe, log.lines);

/** Troubleshoot: the steps show one after another, the failing one named, and each run writes one line to the log. */
export function TroubleshootScreen({
  read,
  back,
  openLog,
  log = connectionLog,
  now = Date.now,
  stepMs = 250,
}: {
  read: () => SupportInput;
  back: () => void;
  openLog: () => void;
  log?: ConnectionLogStore;
  now?: () => number;
  stepMs?: number;
}) {
  useLanguage();
  const [shown, setShown] = useState<{
    checks: Check[];
    diagnosis: Diagnosis | null;
    running: boolean;
  }>({ checks: [], diagnosis: null, running: false });
  const { copied, press: copy } = useCopied(() => copyText(checksReport(shown.checks)));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const run = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    const facts = read();
    const at = now();
    const { checks, diagnosis } = runChecks(facts, at);
    const step = (n: number) => {
      const done = n >= checks.length;
      setShown({
        checks: checks.slice(0, n),
        diagnosis: done ? diagnosis : null,
        running: !done,
      });
      if (done) log.add(diagnosis.kind === 'ok' ? 'ok' : 'bad', t('log.check', { text: runChecks(unnamed(facts), at).diagnosis.title }));
      else timer.current = setTimeout(() => step(n + 1), stepMs);
    };
    step(1);
  }, [read, now, log, stepMs]);
  useEffect(() => {
    run();
    return () => void (timer.current && clearTimeout(timer.current));
  }, [run]);
  return (
    <SettingsFrame title={t('troubleshoot.title')} back={back}>
      <TroubleshootView
        checks={shown.checks}
        diagnosis={shown.diagnosis}
        running={shown.running}
        copied={copied}
        onRun={run}
        onOpenLog={openLog}
        onCopy={copy}
      />
    </SettingsFrame>
  );
}

/** The connection log page. */
export function ConnectionLogScreen({ back, log = connectionLog }: { back: () => void; log?: ConnectionLogStore }) {
  useLanguage();
  const lines = useLines(log);
  const { copied, press } = useCopied(() => copyText(log.report()));
  return (
    <SettingsFrame title={t('log.title')} back={back}>
      <ConnectionLogView lines={lines} copied={copied} onCopy={press} />
    </SettingsFrame>
  );
}
