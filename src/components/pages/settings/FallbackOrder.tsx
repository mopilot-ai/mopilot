// Settings → General: the fallback order, behind the shared.fallback.chain flag: whether a chat whose agent can't answer goes on by itself, and the agents or logins it goes through, in the user's order.
import { useEffect, useState } from 'react';
import { MAX_FALLBACK_STEPS, loginKey, savedFallbackSteps, type FallbackStep } from '../../../../shared/fallbackChain.mjs';
import { useFlag } from '../../../lib/flags';
import { createLatestLoader } from '../../../lib/latestLoader';
import { native } from '../../../lib/native';
import { setPrefs, toastFailure, useStore } from '../../../store/core';
import { Row, Select, Toggle } from './Controls';

type Option = FallbackStep & { label: string; paused?: true };
const PLACES = ['First fallback', 'Second fallback', 'Third fallback'];

function useOptions(shown: boolean) {
  const [options, setOptions] = useState<Option[]>([]);
  useEffect(() => {
    if (!shown) return;
    const loader = createLatestLoader(
      () => native.orchestration.fallbackOptions(),
      (found) => setOptions(found ?? []),
      toastFailure('Couldn’t list the agents'),
    );
    void loader.load();
    return () => loader.stop();
  }, [shown]);
  return options;
}

export function FallbackOrder() {
  const flag = useFlag('shared.fallback.chain');
  const on = useStore((s) => s.prefs.fallbackOn === true);
  const prefs = useStore((s) => s.prefs.fallbackChain);
  const options = useOptions(flag && on);
  if (!flag) return null;
  const steps = savedFallbackSteps({ fallbackChain: prefs });
  const choices = options.map((o) => ({ value: loginKey(o), label: o.label, ...(o.paused ? { description: 'Paused' } : {}) }));
  /** The order with place `i` set to the picked step, or removed. */
  const pick = (i: number, value: string) => {
    const found = options.find((o) => loginKey(o) === value);
    const next: (FallbackStep | undefined)[] = [...steps];
    next[i] = found && { harness: found.harness, account: found.account };
    setPrefs({ fallbackChain: savedFallbackSteps({ fallbackChain: next }) });
  };
  return (
    <>
      <Row
        title="Fallback order"
        desc="When a chat’s agent is out of usage, overloaded, signed out, won’t start or has lost its model, go on with the next one."
      >
        <Toggle on={on} onChange={(v) => setPrefs({ fallbackOn: v })} />
      </Row>
      {on &&
        PLACES.slice(0, Math.min(steps.length + 1, MAX_FALLBACK_STEPS)).map((title, i) => {
          const step = steps[i];
          const value = step ? loginKey(step) : '';
          // a saved step whose harness or login is gone stays visible, so it can be changed
          const gone = value && !choices.some((c) => c.value === value) ? [{ value, label: `${step.harness} (not available)` }] : [];
          // each agent or login holds one place
          const taken = new Set(steps.filter((_, n) => n !== i).map(loginKey));
          return (
            <Row key={title} title={title}>
              <Select
                value={value}
                options={[{ value: '', label: 'None' }, ...gone, ...choices.filter((c) => !taken.has(c.value))]}
                onChange={(v) => pick(i, v)}
              />
            </Row>
          );
        })}
    </>
  );
}
