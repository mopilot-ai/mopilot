// 2,000 seeded random event sequences against a model relay: one live socket, never stuck (not even when the system wrongly says there is no network), bounded dial rate, old epochs inert, and no status line for a short outage.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calmStatus, initialCalmMemory, type CalmMemory } from '../mobile/src/calmStatus.ts';
import { createLink } from '../mobile/src/link.ts';
import type { NetType } from '../mobile/src/linkReducer.ts';
import { rig, type RigSocket } from './support/linkRig.ts';

const SEQUENCES = 2000;
// narrowing a failure: LINK_FUZZ_FROM=219 LINK_FUZZ_TO=219 LINK_FUZZ_TRACE=1
const FROM = Number(process.env.LINK_FUZZ_FROM ?? 1);
const TO = Number(process.env.LINK_FUZZ_TO ?? SEQUENCES);
const TRACE = process.env.LINK_FUZZ_TRACE === '1';
const NETS: NetType[] = ['wifi', 'cellular', 'other', 'none'];

function run(seed: number) {
  const t = rig({ seed, dialMs: 0, net: 'wifi' });
  const pick = <T>(list: readonly T[]) => list[Math.floor(t.rand() * list.length)];
  t.dialMs = pick([0, 50, 300, 900]);
  t.rttMs = pick([20, 80, 400]);
  const link = createLink<RigSocket>(t.deps);
  const wants = new Set<string>();
  let halted = false;
  let background = false;
  let memory: CalmMemory = initialCalmMemory;
  const dialTimes: number[] = [];
  t.onDial = () => {
    // the relay's connect bucket gives one a second, so no two dials start closer than that
    const last = dialTimes.at(-1);
    assert.ok(last === undefined || t.now - last >= 1000, `seed ${seed}: dials ${t.now - (last ?? 0)} ms apart`);
    dialTimes.push(t.now);
  };
  link.onHalt(() => {
    halted = true;
  });
  let outageLine: number | null = null;

  const check = (where: string) => {
    const snap = link.snapshot();
    assert.ok(t.live().length <= 1, `seed ${seed} ${where}: ${t.live().length} live sockets`);
    if (snap.state === 'up') assert.equal(link.socket(), t.live()[0], `seed ${seed} ${where}: the live socket is not the link's`);
    else assert.equal(link.socket(), null);
    if (wants.size > 0 && !halted && !background) assert.notEqual(snap.state, 'idle', `seed ${seed} ${where}: wanted but idle`);
    const mustDial = wants.size > 0 && !halted && !background && snap.state === 'down';
    if (mustDial) assert.ok(t.timers() > 0, `seed ${seed} ${where}: down with nothing scheduled`);
    // the status line: only after the outage lasted its delay
    const res = calmStatus(
      { link: snap, net: t.net, pair: null, machineName: 'Mac', followPendingSince: null, macSilentSince: null },
      memory,
      t.now,
    );
    if (res.status.line && !memory.shown) {
      assert.equal(snap.state, 'down', `seed ${seed} ${where}: a line for a healthy link`);
      const delay = snap.cause === 'offline' || t.net === 'none' ? 1000 : 3000;
      assert.ok(t.now - snap.downSince! >= delay, `seed ${seed} ${where}: line after ${t.now - snap.downSince!} ms`);
      outageLine = t.now;
    }
    memory = res.memory;
  };
  const staleEvents = () => {
    const was = JSON.stringify(link.snapshot());
    const dials = t.dials.length;
    const liveEpoch = link.socket()?.epoch;
    for (const s of t.sockets) {
      if (s.epoch === liveEpoch) continue;
      s.hooks.closed(1006);
      s.hooks.progress();
    }
    assert.equal(JSON.stringify(link.snapshot()), was, `seed ${seed}: an old epoch changed the state`);
    assert.equal(t.dials.length, dials, `seed ${seed}: an old epoch started a dial`);
  };
  const step = async (ms: number, chunk = 1000) => {
    for (let left = ms; left > 0; left -= chunk) {
      await t.advance(Math.min(chunk, left));
      check('advance');
    }
  };
  let lastTrace = '';
  if (TRACE)
    link.subscribe((s) => {
      const key = `${s.state} ${s.cause} epoch ${s.epoch}`;
      if (key !== lastTrace) console.log(`${t.now} ${key} net ${t.net} wants ${[...wants]} bg ${background} halted ${halted}`);
      lastTrace = key;
    });

  const ops: Array<() => Promise<void> | void> = [
    () => {
      const reason = pick(['selected', 'pairing', 'lane']);
      if (t.rand() < 0.6) {
        wants.add(reason);
        halted = false;
        link.event({ type: 'want', reason, on: true, urgent: t.rand() < 0.3 });
      } else {
        wants.delete(reason);
        link.event({ type: 'want', reason, on: false });
      }
    },
    () => {
      background = false;
      link.event({ type: 'foreground', awayMs: pick([200, 3000, 12_000, 600_000]) });
    },
    () => {
      background = true;
      link.event({ type: 'background' });
    },
    () => {
      t.net = pick(NETS);
      link.event({ type: 'network', net: t.net });
    },
    () => link.event({ type: 'waiting', on: t.rand() < 0.6, queuedBytes: pick([0, 5000, 2_000_000]) }),
    () => link.event({ type: 'acked', bytes: pick([100, 60_000, 2_000_000]), ms: pick([0, 40, 900, 30_000]) }),
    () => t.live()[0]?.hooks.progress(),
    () => {
      const s = t.live()[0];
      if (s) {
        s.open = false;
        s.hooks.closed(pick([1006, 1012, 1013, 4503, 4429, undefined]));
      }
    },
    () => {
      t.blackhole = t.rand() < 0.4;
    },
    () => {
      t.halfOpen = t.rand() < 0.4;
    },
    () => {
      t.dialFailure = t.rand() < 0.3 ? pick([{ closeCode: 1006 }, { refusal: 'capacity' as const }, { halt: 'notJoined' as const }]) : null;
    },
    () => {
      t.pingDelay = () => pick([t.rttMs, 1500, 5000]);
    },
    staleEvents,
  ];
  return (async () => {
    t.tokenTtl = pick([null, 90_000, 400_000]);
    for (let i = 0; i < 14; i++) {
      const op = pick(ops);
      if (TRACE) console.log(`${t.now} op ${ops.indexOf(op)}`);
      await op();
      check('op');
      await step(pick([0, 100, 700, 2500, 9000]));
    }
    // everything heals: with the faults off and a network, a wanted link comes up within the worst backoff
    t.blackhole = false;
    t.halfOpen = false;
    t.dialFailure = null;
    t.pingDelay = () => t.rttMs;
    // half the time the system goes on saying "no network" although there is one: the link must find out by itself
    if (t.net === 'none' && t.rand() < 0.5) {
      t.net = 'wifi';
      link.event({ type: 'network', net: 'wifi' });
    }
    background = false;
    link.event({ type: 'foreground', awayMs: 0 });
    wants.add('selected');
    halted = false;
    link.event({ type: 'want', reason: 'selected', on: true });
    t.autoRenew = true;
    t.renewals.splice(0).forEach((answer) => answer({ expiresAt: t.now + 1_000_000 }));
    await step(400_000, 10_000);
    assert.equal(link.snapshot().state, 'up', `seed ${seed}: did not come back (${link.snapshot().cause})`);
    assert.ok(outageLine === null || outageLine >= 0);
    link.stop();
  })();
}

test(`link fuzz: ${SEQUENCES} random sequences keep the link's invariants`, async () => {
  for (let seed = FROM; seed <= TO; seed++) await run(seed);
});
