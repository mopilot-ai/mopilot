// The phone connection scenario matrix on the real stack: one row per scenario, printing when the phone showed the fault (detect), when a new socket carried an answered request (recover) and the words a person saw meanwhile. A row's bound is its design target plus room for a loaded machine; lower it when the phone gets faster, never loosen it.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { startRelay, sleep, until } from './support/mobileStack.ts';
import { connected, measure, probe, type Measured } from './support/phoneLinkKit.ts';

const { onRelinked } = await import(new URL('../mobile/src/remote/relinked.ts', import.meta.url).href);

type Row = { id: string; name: string; target: string; boundMs: number; result?: Measured; note?: string };
const rows: Row[] = [];
after(() => {
  console.log('\nSCENARIO TABLE (ms from the fault)');
  for (const r of rows)
    console.log(
      `  #${r.id.padEnd(4)} ${r.name.padEnd(44)} detect=${String(r.result?.detectMs ?? 'never').padStart(6)} recover=${String(r.result?.recoverMs ?? 'timeout').padStart(6)} bound=${r.boundMs} words=${r.result?.words.join(' ') || 'none'} target: ${r.target}${r.note ? ` | ${r.note}` : ''}`,
    );
});

/** One scenario: a paired online phone at production timing, the fault, and the baseline assertions. */
function scenario(
  id: string,
  name: string,
  target: string,
  boundMs: number,
  run: (ctx: Awaited<ReturnType<typeof connected>> & { relay: Awaited<ReturnType<typeof startRelay>>; row: Row }) => Promise<Measured>,
  phoneOpts: Parameters<typeof connected>[2] = {},
  macOpts: Parameters<typeof connected>[1] = {},
) {
  test(`#${id} ${name}`, { timeout: 120_000 }, async () => {
    const row: Row = { id, name, target, boundMs };
    rows.push(row);
    const relay = await startRelay();
    const ctx = await connected(relay, macOpts, phoneOpts);
    await sleep(400);
    try {
      row.result = await run({ ...ctx, relay, row });
    } finally {
      // every row's phone is the same device: one left running would take the next row's place on its relay
      ctx.phone.runtime.disconnect();
      ctx.mac.stop();
    }
    assert.notEqual(row.result.recoverMs, null, 'the phone recovers');
    assert.ok(row.result.recoverMs! <= boundMs, `recovered after ${row.result.recoverMs} ms, bound ${boundMs} ms`);
  });
}

scenario('2', 'resume after 1 s, socket half-open (C)', '<= 1000 ms', 40_000, ({ phone, pairId }) =>
  measure('2 resume 1 s half-open', phone, pairId, () => (phone.halfOpen(), phone.leaveFor(1000))),
);
scenario('3a', 'resume after 5 s, socket dead (B)', '<= 600 ms, nothing drawn', 15_000, ({ phone, pairId }) =>
  measure('3a resume 5 s dead', phone, pairId, () => (phone.halfOpen(), phone.leaveFor(5000))),
);
scenario('3b', 'resume after 10 min, socket dead (B)', '<= 600 ms, nothing drawn', 15_000, ({ phone, pairId }) =>
  measure('3b resume 10 min dead', phone, pairId, () => (phone.halfOpen(), phone.leaveFor(600_000))),
);
scenario(
  '4',
  'half-open in front, idle, request at +1 s (A)',
  'request answered <= 3500 ms; detect <= 11500 ms',
  45_000,
  async ({ phone, pairId, row }) => {
    let late: Awaited<ReturnType<typeof probe>> | null = null;
    const result = await measure('4 half-open idle', phone, pairId, () => {
      phone.halfOpen();
      setTimeout(() => void probe(phone, 40_000).then((r) => (late = r)), 1000).unref();
    });
    await until(() => late, 'the request asked at +1 s to end', 45_000);
    row.note = `request at +1 s: ${(late as any).ok ? 'answered' : `failed (${(late as any).error})`} after ${(late as any).ms} ms`;
    console.log(`BASELINE 4 ${row.note}`);
    return result;
  },
);
scenario('5', 'Wi-Fi to cellular, old socket dead (D)', '<= 600 ms', 15_000, ({ phone, pairId }) =>
  measure('5 network change', phone, pairId, () => (phone.halfOpen(), phone.networkChanged())),
);
scenario('6', 'airplane 8 s, network event on return (E)', '<= 300 ms after return', 20_000, ({ phone, pairId }) =>
  measure('6 airplane with event', phone, pairId, () => phone.goOffline(), {
    healAt: 8000,
    heal: () => (phone.comeBack(), phone.networkChanged()),
  }),
);
scenario('7', 'airplane 8 s, no network event (E2)', '<= 5000 ms after return', 40_000, ({ phone, pairId }) =>
  measure('7 airplane no event', phone, pairId, () => phone.goOffline(), { healAt: 8000, heal: () => phone.comeBack() }),
);
scenario('8', 'airplane 6 s at 300 ms RTT (K2)', 'not worse than today', 20_000, ({ phone, pairId }) => {
  phone.link.delay(300);
  return measure('8 airplane slow link', phone, pairId, () => phone.goOffline(), {
    healAt: 6000,
    heal: () => (phone.comeBack(), phone.networkChanged()),
  });
});
/** A chat of long rows: its first page fills a frame (about 200 KB). */
const longChat = {
  ops: {
    items: async (_id: string, n: number) => ({
      itemsShape: 'rows',
      items: Array.from({ length: n }, (_, i) => ({ role: 'assistant', text: `${i}${'x'.repeat(40_000)}` })),
    }),
  },
};
/** Opens the long chat at 40 kB/s: how long the page took and how many sockets it cost. */
async function openLongChat(phone: Awaited<ReturnType<typeof connected>>['phone'], row: Row): Promise<Measured> {
  phone.link.bandwidth(40_000);
  const opens0 = phone.opened();
  const t = Date.now();
  const page = await phone.ask('chat.follow', { chatId: 'c1', items: 30 });
  const ms = Date.now() - t;
  const opens = phone.opened() - opens0;
  row.note = `${Math.round(JSON.stringify(page).length / 1000)} KB, ${opens} new sockets`;
  console.log(`BASELINE ${row.id} ${ms} ms, ${row.note}`);
  phone.link.clear();
  return { detectMs: null, recoverMs: ms, opens, mints: 0, phases: [], words: [] };
}
scenario(
  '8b',
  'a 200 KB page at 40 kB/s',
  'the time it takes, on one socket',
  15_000,
  async ({ phone, row }) => {
    const result = await openLongChat(phone, row);
    assert.equal(result.opens, 0, 'a page on its way is not a dead socket');
    return result;
  },
  {},
  longChat,
);
scenario(
  '8c',
  'the same from a relay that announces nothing',
  'gets there',
  60_000,
  ({ phone, row }) => (phone.link.hide('incoming'), openLongChat(phone, row)),
  {},
  longChat,
);
scenario('9', 'request round trip on a 300 ms link (K)', 'unchanged: one request, no extra hello', 10_000, async ({ phone, row }) => {
  phone.link.delay(300);
  await probe(phone);
  const p = await probe(phone);
  row.note = `request ${p.ms} ms`;
  console.log(`BASELINE 9 request round trip on 300 ms link: ${p.ms} ms, hellos sent ${phone.sent().filter((t) => t === 'hello').length}`);
  assert.ok(p.ok && p.ms >= 280);
  return { detectMs: null, recoverMs: p.ms, opens: 0, mints: 0, phases: [], words: [] };
});
scenario('10', 'link stalled 6 s then released (L)', 'recovered <= 300 ms after release; chip at 3 s', 20_000, ({ phone, pairId }) =>
  measure('10 stall 6 s', phone, pairId, () => (phone.link.stall(), phone.networkChanged()), {
    healAt: 6000,
    heal: () => phone.link.release(),
  }),
);
scenario('11', 'new socket black-holed, network event at 3 s (M)', '<= 400 ms after the event', 15_000, ({ phone, pairId }) =>
  measure('11 black hole', phone, pairId, () => (phone.link.blackholeNew(), phone.halfOpen(), phone.networkChanged()), {
    healAt: 3000,
    heal: () => (phone.link.blackholeNew(false), phone.networkChanged()),
  }),
);
scenario('12', 'relay deploy (1012), back at once (F)', 'invisible; recovered <= 1100 ms', 8_000, ({ phone, pairId, relay }) =>
  measure('12 relay deploy 0 s', phone, pairId, () => relay.deploy(0)),
);
scenario(
  '12b',
  'relay restart without a close code, back at once (F)',
  'invisible; recovered <= 1100 ms',
  8_000,
  ({ phone, pairId, relay }) => measure('12b relay restart 0 s', phone, pairId, () => relay.restart(0)),
);
scenario('13', 'relay down 5 s (F2)', '<= 2000 ms after the relay is back', 30_000, ({ phone, pairId, relay }) =>
  measure('13 relay down 5 s', phone, pairId, () => relay.restart(5000), { within: 60_000 }),
);
scenario('14', 'Mac quits, back after 8 s (G)', '<= 42 ms after the Mac is back', 30_000, ({ phone, pairId, mac }) =>
  measure('14 Mac quit 8 s', phone, pairId, () => void mac.restart(8000), { expectSocket: false, awayFirst: true }),
);
scenario('15', 'Mac sleeps 8 s (H)', 'same; Asleep at 0 s', 30_000, ({ phone, pairId, mac }) => {
  const client = (mac.remote.channel as any).o.relay;
  return measure('15 Mac sleep 8 s', phone, pairId, () => client.setPresence('sleeping'), {
    healAt: 8000,
    heal: () => client.setPresence('online'),
    expectSocket: false,
  });
});
scenario('16', 'slow relay receipt (2 s) on a request', 'not a link fault', 20_000, async ({ phone, relay, row }) => {
  relay.slowAck(2000);
  const p = await probe(phone, 15_000);
  row.note = `request ${p.ok ? 'answered' : 'failed'} after ${p.ms} ms`;
  console.log(`BASELINE 16 ${row.note}`);
  relay.slowAck(0);
  return { detectMs: null, recoverMs: p.ms, opens: 0, mints: 0, phases: [], words: [] };
});
scenario(
  '17',
  'token renewal fails on a healthy socket, 12 s (I)',
  'no change; renewal retried in place',
  45_000,
  async ({ phone, pairId, row }) => {
    // a 3 s relay token makes the renewal timer fire about 1 s after the fault starts
    phone.mint.failNext = 1000;
    const fails = phone.mint.calls;
    const result = await measure('17 renewal fails 12 s', phone, pairId, () => sleep(12_000), { expectSocket: false });
    row.note = `mint calls ${phone.mint.calls - fails}, opens ${result.opens}`;
    assert.equal(result.opens, 0, 'the socket was never given up');
    phone.mint.failNext = 0;
    return { ...result, recoverMs: result.recoverMs! - 12_000 };
  },
  { tokenTtl: 3 },
);
scenario(
  '24',
  'Mac restarts while a chat is followed (cursors lower)',
  'next follow answer applies, later patches arrive',
  20_000,
  async ({ phone, pairId, mac, row }) => {
    // as an open chat does (useFollowedTranscript): read again when the connection may have missed something
    const off = onRelinked(phone.runtime, () => void phone.ask('chat.follow', { chatId: 'c1' }).catch(() => undefined));
    for (let n = 1; n <= 3; n++) mac.state.patch('c1', { approvals: [{ id: `a${n}`, method: 'x', params: {} }] });
    await sleep(150);
    const before = (await phone.ask('chat.follow', { chatId: 'c1' })).rev;
    let again: any;
    const result = await measure('24 Mac restart', phone, pairId, async () => void (again = await mac.restart(0)), { expectSocket: false });
    const patches = phone.eventsOf('session.patch').length;
    again.state.patch('c1', { approvals: [{ id: 'later', method: 'x', params: {} }] });
    await sleep(1500);
    off();
    const delivered = phone.eventsOf('session.patch').length > patches;
    row.note = `rev ${before} before; a patch after the restart ${delivered ? 'reached' : 'did not reach'} the phone`;
    console.log(`BASELINE 24 ${row.note}`);
    assert.ok(delivered, 'a chat that is open goes on after the Mac restarted');
    return result;
  },
);
scenario('30', 'relay deploy while the Mac needs 10 s to return', 'no chip for 12 s', 45_000, ({ phone, pairId, relay, mac }) =>
  measure('30 deploy, Mac back in 10 s', phone, pairId, () => (mac.holdOff(10_000), relay.deploy(0)), { within: 80_000 }),
);
