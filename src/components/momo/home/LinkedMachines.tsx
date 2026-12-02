// The other machines MoMo may start and follow tasks on (#5474, behind `momo.hostLink`), in the Where-MoMo-runs sheet: each can be removed after a short question, and one waiting after a move can be allowed again. Hidden with the flag off or when there are none.
import { useState } from 'react';
import type { MomoLinkedMachineView } from '../../../../shared/momoView';
import { allowWords, useHostLink } from './AllowMachine';
import { Confirm } from './Confirm';
import { Refusal } from './Refusal';
import { useMomoAct } from './useMomoHome';
import styles from './home.module.css';

/** The Remove question's words. */
export const removeWords = (machine: string) => ({
  title: `Remove ${machine}?`,
  text: 'MoMo stops using it; its running tasks there stop.',
});

function MachineRow({ m }: { m: MomoLinkedMachineView }) {
  const { act, busy, failed } = useMomoAct();
  const [asking, setAsking] = useState<'allow' | 'remove' | null>(null);
  const words = asking === 'remove' ? { ...removeWords(m.name), confirm: 'Remove' } : { ...allowWords(m.name), confirm: 'Allow' };
  const answer = async () => {
    const r = await act({ type: asking === 'remove' ? 'machine.remove' : 'machine.allow', machineId: m.machineId });
    if (r.ok) setAsking(null);
  };
  return (
    <li className={styles.row} data-machine={m.machineId}>
      <span className={styles.rowMain}>
        <span>{m.name}</span>
        {m.needsAllow ? <span className={styles.meta}>Waiting for Allow again</span> : null}
      </span>
      {m.needsAllow ? (
        <button type="button" className={styles.primary} disabled={busy} onClick={() => setAsking('allow')}>
          Allow
        </button>
      ) : null}
      <button type="button" className={styles.btn} disabled={busy} onClick={() => setAsking('remove')}>
        Remove
      </button>
      {asking ? (
        <Confirm
          title={words.title}
          text={words.text}
          confirm={words.confirm}
          busy={busy}
          onConfirm={() => void answer()}
          onCancel={() => setAsking(null)}
        />
      ) : null}
      <Refusal failed={failed} />
    </li>
  );
}

export function LinkedMachines({ machines }: { machines: readonly MomoLinkedMachineView[] | undefined }) {
  const on = useHostLink();
  if (!on || !machines?.length) return null;
  return (
    <section aria-label="Machines MoMo can use">
      <h3 className={styles.meta}>Machines MoMo can use</h3>
      <ul className={styles.list}>
        {machines.map((m) => (
          <MachineRow key={m.machineId} m={m} />
        ))}
      </ul>
    </section>
  );
}
