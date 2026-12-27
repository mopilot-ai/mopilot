// Stands in for main's answer on single IPC channels, so a page can be put in a state a runner cannot produce, and
// records what each press sent. Answers are data; `{ fail: 'why' }` rejects the call.
import type { Harness } from './app';

export function stand(h: Pick<Harness, 'app'>, answers: Record<string, unknown>) {
  return h.app.evaluate(({ ipcMain }, all) => {
    const g = globalThis as any;
    g.__sent ??= [];
    for (const [channel, answer] of Object.entries(all)) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (_e, ...args) => {
        g.__sent.push([channel, ...args]);
        const fail = (answer as { fail?: string } | null)?.fail;
        if (fail) throw new Error(fail);
        return answer;
      });
    }
  }, answers);
}

/** The arguments of every call a stood channel has had. */
export function sent(h: Pick<Harness, 'app'>, channel: string) {
  return h.app.evaluate(
    (_e, c) => (((globalThis as any).__sent ?? []) as unknown[][]).filter((x) => x[0] === c).map((x) => x.slice(1)),
    channel,
  );
}

/** Records calls on channels whose real handler still answers. */
export function spy(h: Pick<Harness, 'app'>, channels: string[]) {
  return h.app.evaluate(({ ipcMain }, all) => {
    const g = globalThis as any;
    g.__sent ??= [];
    for (const channel of all) {
      const real = (ipcMain as any)._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (e, ...args) => {
        g.__sent.push([channel, ...args]);
        return real(e, ...args);
      });
    }
  }, channels);
}
