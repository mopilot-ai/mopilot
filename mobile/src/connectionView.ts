// What the phone shows of its connection to the chosen computer: the phase the screens read and the calm words beside it. A gap nobody needs to hear about changes neither.
import { calmStatus, initialCalmMemory, isOutage, sameOutage, type CalmInput, type CalmMemory, type CalmStatus } from './calmStatus';

export interface ConnectionFacts extends CalmInput {
  /** The relay said the computer is there, on the socket that is open now. */
  there: boolean;
  /** The link stopped and waiting does not bring it back. */
  halted: boolean;
}
export interface ConnectionShown {
  phase: 'online' | 'offline';
  status: CalmStatus;
}

/** The person is being told that the computer cannot be used now; anything shorter stays between the phone and the relay. */
const told = ({ line, chip }: CalmStatus) => chip !== null || (line !== null && isOutage(line.kind));

export function createConnectionView(o: {
  facts(): ConnectionFacts;
  now(): number;
  setTimer(fn: () => void, ms: number): () => void;
  show(view: ConnectionShown): void;
}) {
  let memory: CalmMemory = initialCalmMemory;
  let phase: ConnectionShown['phase'] = 'offline';
  let cancel: (() => void) | null = null;
  const stop = () => {
    cancel?.();
    cancel = null;
  };
  function refresh() {
    stop();
    const now = o.now();
    const facts = o.facts();
    const next = calmStatus(facts, memory, now);
    memory = next.memory;
    if (facts.there) phase = 'online';
    // a computer that was there stays there for the screens until its absence has been told
    else if (facts.halted || told(next.status)) phase = 'offline';
    if (next.nextEvaluationAt !== null) cancel = o.setTimer(refresh, Math.max(0, next.nextEvaluationAt - now));
    o.show({ phase, status: next.status });
  }
  return {
    refresh,
    /** Another computer, or none: what was shown of the one before says nothing of it. The phone's own outage goes on (`cut`), and is one outage. */
    reset(cut: boolean) {
      stop();
      memory = cut ? sameOutage(memory) : initialCalmMemory;
      phase = 'offline';
    },
  };
}
