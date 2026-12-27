// Scenario helpers over the mobile full-stack rig: a paired, online phone, and a measurement of how long a fault takes to show and to heal.
import { sleep, startMac, startPhone, until, type Relay } from './mobileStack.ts';

/** A Mac and a phone paired and online, following chat `c1`. */
export async function connected(
  relay: Relay,
  macOpts: Parameters<typeof startMac>[1] = {},
  phoneOpts: Parameters<typeof startPhone>[1] = {},
) {
  const mac = await startMac(relay, macOpts);
  const phone = await startPhone(relay, phoneOpts);
  await phone.pair(await mac.qr());
  await until(() => phone.snap().pairs.length === 1 && phone.snap().safetyNumber === null, 'the pair to commit');
  const pairId = phone.snap().pairs[0].pairId;
  await phone.runtime.connect(pairId);
  mac.known.add('c1');
  await phone.ask('chat.follow', { chatId: 'c1' });
  return { mac, phone, pairId };
}

type Phone = Awaited<ReturnType<typeof startPhone>>;

/** One request to the Mac: how long it took, or the error and how long it took to come. */
export async function probe(phone: Phone, ms = 5000): Promise<{ ok: boolean; ms: number; error?: string }> {
  const t = Date.now();
  try {
    await Promise.race([phone.ask('machine.hello'), sleep(ms).then(() => Promise.reject(new Error('no answer')))]);
    return { ok: true, ms: Date.now() - t };
  } catch (e: any) {
    return { ok: false, ms: Date.now() - t, error: e.message };
  }
}

export type Measured = {
  /** Milliseconds from the fault to the first moment the phone was not plainly online (null when it never showed). */
  detectMs: number | null;
  /** Milliseconds from the fault to a new socket carrying an answered request (null when it did not heal in time). */
  recoverMs: number | null;
  opens: number;
  mints: number;
  /** Every distinct phase the phone showed, in order. */
  phases: string[];
  /** The connection words a person saw and when (`reconnecting@3010`), `-` where they went. */
  words: string[];
};

/**
 * Applies `fault`, then watches the phone until a socket opened after the fault carries an answered request.
 * `heal` runs `healAt` ms after the fault (the relay returns, the Mac wakes). `expectSocket: false` when the socket has no reason to change;
 * `awayFirst` when the computer itself is what goes, so an answer before the phone heard of that does not count. Prints one line per run.
 */
export async function measure(
  label: string,
  phone: Phone,
  pairId: string,
  fault: () => unknown,
  o: { within?: number; heal?: () => unknown; healAt?: number; expectSocket?: boolean; awayFirst?: boolean } = {},
): Promise<Measured> {
  const opens0 = phone.opened();
  const mints0 = phone.env.mint.calls;
  const t0 = Date.now();
  const phases: string[] = [];
  const words: string[] = [];
  let shown = '-';
  let detectMs: number | null = null;
  const off = phone.runtime.subscribe(() => {
    const s = phone.snap();
    if (phases.at(-1) !== s.phase) phases.push(s.phase);
    const says = [s.calm?.line?.kind, s.calm?.chip?.kind].filter(Boolean).join('+') || '-';
    if (says !== shown) words.push(`${says}@${Date.now() - t0}`);
    shown = says;
    if (detectMs === null && (s.phase !== 'online' || s.selectedPair !== pairId)) detectMs = Date.now() - t0;
  });
  await fault();
  if (o.heal) setTimeout(() => void o.heal!(), o.healAt ?? 0).unref();
  let recoverMs: number | null = null;
  const end = t0 + (o.within ?? 60_000);
  let left = !o.awayFirst;
  while (Date.now() < end) {
    await sleep(25);
    const s = phone.snap();
    left ||= s.presence[pairId]?.state !== 'online';
    if (
      left &&
      (o.expectSocket === false || phone.opened() > opens0) &&
      s.phase === 'online' &&
      s.selectedPair === pairId &&
      (await probe(phone)).ok
    ) {
      recoverMs = Date.now() - t0;
      break;
    }
  }
  off();
  const result = { detectMs, recoverMs, opens: phone.opened() - opens0, mints: phone.env.mint.calls - mints0, phases, words };
  console.log(
    `BASELINE ${label}: detect=${detectMs ?? 'never'}ms recover=${recoverMs ?? 'timeout'}ms opens+${result.opens} mints+${result.mints} phases=${phases.join('>')} words=${words.join(' ') || 'none'}`,
  );
  return result;
}
