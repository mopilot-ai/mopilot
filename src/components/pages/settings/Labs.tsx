// Settings > Labs: features that are built but not on for everyone, each with a switch (the list is shared/labs.mjs). Turning Bots off while one is working says what happens first.
import { useEffect, useState } from 'react';
import { Group, Row, Toggle } from './Controls';
import { native } from '../../../lib/native';
import { toastFailure } from '../../../store/core';
import { LABS_NOTE, labsRows } from '../../../../shared/labs.mjs';
import { useMollyState } from '../../bots/useMolly';
import { atWork } from '../../bots/parts';
import type { LabsRow } from '../../../lib/native/labs';

/** The one line shown before Bots go off while a bot is working; null when none is. */
export function offWarning(working: number): string | null {
  if (working === 0) return null;
  return `${working === 1 ? 'A bot is' : `${working} bots are`} working. Waits stop; running chats stay as chats.`;
}

const LOCKED = { server: 'Turned off by MoPilot.', developer: 'Set by a developer override.' } as const;

export function LabsSettings() {
  const [rows, setRows] = useState<LabsRow[] | null>(null);
  // the list is read again on any flag change: a server kill shows as locked at once, not only when Bots go on or off
  const [changes, setChanges] = useState(0);
  useEffect(() => native.flags.onChanged(() => setChanges((n) => n + 1)), []);
  const [asking, setAsking] = useState<string | null>(null);
  const { state } = useMollyState();
  // also one that waits on the owner: its chat is in the middle of a turn
  const working = state?.ok ? state.bots.filter(atWork).length : 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the flags only say when to read again
  useEffect(() => {
    let live = true;
    native.labs
      .list()
      .then((r) => live && setRows(r))
      .catch(toastFailure("Couldn't read Labs"));
    return () => {
      live = false;
    };
  }, [changes]);
  const set = (key: string, on: boolean) => {
    setAsking(null);
    return native.labs.set(key, on).then(setRows).catch(toastFailure("Couldn't change that"));
  };
  const on = Object.fromEntries((rows ?? []).map((r) => [r.key, r.on]));
  const shown = new Set(labsRows(on).map((f) => f.key));
  return (
    <>
      <p className="settings-sub">{LABS_NOTE}</p>
      <Group>
        {(rows ?? [])
          .filter((r) => shown.has(r.key))
          .map((r) => {
            const warn = asking === r.key ? offWarning(working) : null;
            return (
              <div key={r.key}>
                <Row title={r.name} desc={r.locked ? LOCKED[r.locked] : r.line}>
                  {r.restart && r.choice !== null && r.choice !== r.on && <span className="settings-sub">Restart to apply</span>}
                  <Toggle
                    on={r.on}
                    disabled={!!r.locked}
                    label={r.name}
                    onChange={(v) => {
                      if (!v && r.key === 'molly' && offWarning(working)) return setAsking(r.key);
                      return set(r.key, v);
                    }}
                  />
                </Row>
                {warn && (
                  <Row title={warn}>
                    <button className="btn-pill soft" onClick={() => setAsking(null)}>
                      Keep on
                    </button>
                    <button className="btn-pill" onClick={() => void set(r.key, false)}>
                      Turn off
                    </button>
                  </Row>
                )}
              </div>
            );
          })}
      </Group>
    </>
  );
}
