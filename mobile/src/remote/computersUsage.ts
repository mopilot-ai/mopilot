// The other computers' plan usage as the phone reads it through the Mac (machines.list, then machines.usage per machine), each on its own so one slow or old machine never holds up or fails the rest.
import { capabilities, explain, type Owned } from './client';
import { parseMachines } from './machines';
import { parseUsage, type UsageAccount } from './usage';

export type ComputerUsage = {
  id: string;
  name: string;
  /** `update`: its Host is older than this; `offline`: it does not answer; `failed`: it answered with `error` */
  state: 'loading' | 'ready' | 'offline' | 'update' | 'failed';
  accounts: UsageAccount[];
  error: string | null;
};

/** The Mac's refusal code; an owned request keeps the Mac's own error as its cause. */
function codeOf(error: unknown) {
  const e = error as { code?: unknown; cause?: { code?: unknown } } | null;
  return String(e?.cause?.code ?? e?.code ?? '');
}

async function readOne(request: Owned, c: ComputerUsage, refresh: boolean): Promise<ComputerUsage> {
  try {
    return { ...c, state: 'ready', accounts: parseUsage(await request('machines.usage', { id: c.id, refresh })) };
  } catch (error) {
    const code = codeOf(error);
    if (code === 'feature_missing') return { ...c, state: 'update' };
    if (code === 'offline') return { ...c, state: 'offline' };
    return { ...c, state: 'failed', error: explain(error) };
  }
}

/**
 * Reads every other computer's usage, publishing the whole list at each answer; null when the Mac offers none (an older
 * Mac, or the feature off). The returned function retires the read: nothing is published after it.
 */
export function readComputersUsage(request: Owned, refresh: boolean, publish: (computers: ComputerUsage[] | null) => void) {
  let live = true;
  const run = async () => {
    const caps = await capabilities(request);
    if (!caps.methods?.has('machines.usage')) return publish(null);
    const machines = parseMachines(await request('machines.list', {})).filter((m) => m.id !== 'local');
    if (!live) return;
    let list: ComputerUsage[] = machines.map((m) => ({
      id: m.id,
      name: m.name,
      state: m.status === 'offline' ? 'offline' : 'loading',
      accounts: [],
      error: null,
    }));
    publish(list);
    await Promise.all(
      list
        .filter((c) => c.state === 'loading')
        .map(async (c) => {
          const read = await readOne(request, c, refresh);
          if (!live) return;
          list = list.map((x) => (x.id === read.id ? read : x));
          publish(list);
        }),
    );
  };
  // a Mac that cannot list its machines leaves them out: this Mac's own usage says what is wrong with the connection
  run().catch(() => {
    if (live) publish(null);
  });
  return () => {
    live = false;
  };
}
