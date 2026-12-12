// The phone's vault storage for the full-stack rig (tests/support/mobileStack.ts): one SQLite row and device-only key held in memory.

type MemoryData = { value: string | null; key: string | null; tail: Promise<unknown> };

/**
 * The phone's SQLite row and device-only key, in memory; reusing it with a new runtime is an app restart.
 * `reopen()` is the OS killing the app: the old runtime keeps running in this process but can no longer change what is saved, and the
 * returned storage is what the next launch reads. `failWrites` makes saving fail (a full disk).
 */
export function memoryStorage(data: MemoryData = { value: null, key: null, tail: Promise.resolve() }) {
  let frozen = false;
  let failing = false;
  let failed = 0;
  return {
    /** How many saves failed while `failWrites` was on (a test waits for the one it provoked instead of for a fixed time). */
    failedWrites: () => failed,
    key: { get: async () => data.key, set: async (v: string) => void (data.key = v) },
    failWrites: (on: boolean) => void (failing = on),
    reopen() {
      frozen = true;
      return memoryStorage(data);
    },
    transaction<T>(fn: (row: { read: () => Promise<string | null>; write: (v: string) => Promise<void> }) => Promise<T>): Promise<T> {
      const run = data.tail.then(async () => {
        if (failing) {
          failed++;
          throw new Error('disk is full');
        }
        let next = data.value;
        const result = await fn({ read: async () => next, write: async (v) => void (next = v) });
        if (!frozen && next !== data.value) data.value = next;
        return result;
      });
      data.tail = run.catch(() => undefined);
      return run;
    },
  };
}
