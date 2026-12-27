// Records what main receives on one IPC channel and, when a spec asks, answers in main's place: how a spec reads where a press lands and makes one read fail.
import { isDeepStrictEqual } from 'node:util';
import { expect } from '@playwright/test';
import type { Harness } from './app';

/** `value` is answered as is; `throws` fails the call with that message. With neither, main's own handler answers. */
export type TapAnswer = { value: unknown } | { throws: string };
type Tap = { calls: unknown[][]; next: TapAnswer[]; fixed: TapAnswer | null };
type Taps = { __taps?: Record<string, Tap> };

export async function tapIpc(harness: Pick<Harness, 'app'>, channel: string, fixed: TapAnswer | null = null) {
  await harness.app.evaluate(
    ({ ipcMain }, [channel, fixed]) => {
      const g = globalThis as unknown as Taps;
      const handlers = (
        ipcMain as unknown as {
          _invokeHandlers: Map<string, (...a: unknown[]) => unknown>;
        }
      )._invokeHandlers;
      const real = handlers.get(channel as string)!;
      const tap: Tap = {
        calls: [],
        next: [],
        fixed: fixed as TapAnswer | null,
      };
      (g.__taps ??= {})[channel as string] = tap;
      ipcMain.removeHandler(channel as string);
      ipcMain.handle(channel as string, async (event, ...args) => {
        tap.calls.push(args);
        const answer = tap.next.shift() ?? tap.fixed;
        if (!answer) return real(event, ...args);
        if ('throws' in answer) throw new Error(answer.throws);
        return answer.value;
      });
    },
    [channel, fixed] as const,
  );
  const calls = () => harness.app.evaluate((_e, c) => (globalThis as unknown as Taps).__taps![c]!.calls, channel);
  /** how many calls earlier expectations have used up */
  let seen = 0;
  return {
    calls,
    once: (answer: TapAnswer) =>
      harness.app.evaluate((_e, [c, a]) => void (globalThis as unknown as Taps).__taps![c as string]!.next.push(a as TapAnswer), [
        channel,
        answer,
      ] as const),
    always: (answer: TapAnswer | null) =>
      harness.app.evaluate((_e, [c, a]) => void ((globalThis as unknown as Taps).__taps![c as string]!.fixed = a as TapAnswer | null), [
        channel,
        answer,
      ] as const),
    /** Waits for a call that no earlier expectation used, whose first arguments are these: a press that sends nothing fails. */
    async expectCall(args: unknown[]) {
      const want = JSON.stringify(args);
      const at = async () => (await calls()).findIndex((c, i) => i >= seen && isDeepStrictEqual(c.slice(0, args.length), args));
      await expect.poll(at, { message: `${channel} was not sent ${want}` }).toBeGreaterThanOrEqual(0);
      seen = (await at()) + 1;
    },
  };
}
