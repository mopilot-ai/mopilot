// "Allow MoMo to use <machine>" (#5474, behind `momo.hostLink`): a task's fix the app does itself once the owner agrees to what MoMo may do there; allowed, the task starts again if it is still failed. With the flag off the fix goes to the home as before.
import { useState, useSyncExternalStore } from 'react';
import { installedNative } from '../../../lib/native';
import { Confirm } from './Confirm';
import { Refusal } from './Refusal';
import { currentMomoView, useMomoAct } from './useMomoHome';

/** The machine an allow fix names (its id is `allow|<machine>|<agent>`, shared/momoTasks/view.ts `fixId`), or null for any other fix. */
export function allowTarget(fixId: string): string | null {
  const [action, machineId] = fixId.split('|');
  return action === 'allow' && machineId ? machineId : null;
}

/** Whether the app lets MoMo's home use other machines (`momo.hostLink`); a bridge without flags (an older preload) says no. */
export function useHostLink(): boolean {
  return useSyncExternalStore(
    (cb) => installedNative()?.flags?.onChanged(cb) ?? (() => undefined),
    () => installedNative()?.flags?.isEnabled('momo.hostLink') === true,
  );
}

/** The question's words: what MoMo may do on that machine, and no more than that. */
export const allowWords = (machine: string) => ({
  title: `Allow MoMo to use ${machine}?`,
  text: `MoMo can start and follow task sessions on ${machine}, in Ask for approval or read-only. Each task gets a new folder made for it.`,
});

/**
 * For one task's fix buttons: `take(fixId)` opens the question for an allow fix and answers true, or answers false and leaves the fix to its button;
 * `dialog` is the question while it is open, and why the last answer failed.
 */
export function useAllowMachine(taskId: string, machineName: string) {
  const on = useHostLink();
  const { act, busy, failed } = useMomoAct();
  const [asking, setAsking] = useState<string | null>(null);
  const take = (fixId: string) => {
    const machineId = on ? allowTarget(fixId) : null;
    if (machineId) setAsking(machineId);
    return machineId !== null;
  };
  const allow = async (machineId: string) => {
    if (!(await act({ type: 'machine.allow', machineId })).ok) return;
    setAsking(null);
    // the task starts again unless the home already started it when the machine was allowed
    if (currentMomoView()?.tasks.some((t) => t.id === taskId && t.failure)) await act({ type: 'task.retry', id: taskId });
  };
  const words = allowWords(machineName);
  const dialog = (
    <>
      {asking ? (
        <Confirm
          title={words.title}
          text={words.text}
          confirm="Allow"
          busy={busy}
          onConfirm={() => void allow(asking)}
          onCancel={() => setAsking(null)}
        />
      ) : null}
      <Refusal failed={failed} />
    </>
  );
  return { take, dialog, busy };
}
