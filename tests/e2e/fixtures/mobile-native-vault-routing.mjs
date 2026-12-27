// What the native vault check asks of a pairing's snapshot and of pair-scoped routing. The app's own functions are handed in: the check's app runs it on a simulator
// before a release, and tests/mobileReleaseChecks.test.ts runs the same questions on every change (a renamed option was found by the release check only).

export function checkRouting({ createRelayRouting, phoneSnapshot }) {
  const projected = phoneSnapshot(
    {
      phase: 'error',
      generation: 1,
      user: null,
      pairs: [],
      selectedPair: null,
      safetyNumber: '123456',
      pendingPair: true,
      error: 'Disconnected',
      presence: {},
      reconnect: null,
      outbox: [],
    },
    'idle',
  );
  if (!projected.pairCleanup || projected.safetyNumber !== null) throw new Error('interrupted pairing still asks for confirmation');
  const committing = phoneSnapshot({ ...projected, phase: 'pairing', user: { id: 'native-check' }, safetyNumber: '123456' }, 'committing');
  if (!committing.pairingCommit || committing.pairCleanup || committing.safetyNumber !== '123456')
    throw new Error('active commit was offered cleanup');
  const finishing = phoneSnapshot({ ...committing, phase: 'pairing' }, 'idle', true);
  if (!finishing.pairingCommit || finishing.pairCleanup) throw new Error('final pairing read was offered cleanup');
  for (const ev of ['pair.removed', 'mailbox.dropped']) {
    let count = 0;
    const interrupted = () => count;
    const selected = {
      closed: false,
      close() {
        this.closed = true;
      },
      receive: async () => {},
    };
    const other = {
      closed: false,
      close() {
        this.closed = true;
      },
      receive: async () => {},
    };
    const route = createRelayRouting({
      channels: new Map([
        ['first', selected],
        ['second', other],
      ]),
      selectedPair: () => 'first',
      generation: () => 0,
      refreshPairs: async () => {},
      reconciliationError: () => {
        throw new Error('unexpected routing refresh failure');
      },
      broken: () => {
        count++;
      },
    });
    route.event({ ev, pair: 'second' });
    if (selected.closed || !other.closed || interrupted()) throw new Error('unrelated pair interrupted the selected computer');
    route.joining('joining');
    route.event({ ev, pair: 'unrelated' });
    if (interrupted()) throw new Error('unrelated pair interrupted pairing');
    route.event({ ev, pair: 'joining' });
    if (interrupted() !== 1) throw new Error('joining pair was not retired');
    route.reset();
    route.event({ ev, pair: 'joining' });
    if (interrupted() !== 1) throw new Error('retired joining pair was reused');
    route.event({ ev, pair: 'first' });
    if (!selected.closed || interrupted() !== 2) throw new Error('selected pair was not retired');
  }
}
