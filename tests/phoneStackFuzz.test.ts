// Random faults on the real stack (relay, Mac service, phone runtime in one process): seeded step lists, then every fault is lifted and the phone must be whole again: online, one socket, every message once and in order, every request ended, chat views equal the Mac's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startRelay, startMac, startPhone, until, sleep, phoneThread } from './support/mobileStack.ts';
import { CARD_CHOICES } from './support/remote-kit.ts';
import { waitFor } from './support/waitFor.ts';

// replay one seed alone: FUZZ_FROM=7 FUZZ_TO=7
const FROM = Number(process.env.FUZZ_FROM ?? 1);
const TO = Number(process.env.FUZZ_TO ?? 4);
// a fixed list of steps for shrinking: FUZZ_STEPS="send,halfOpen,macRestart"
const FORCED = process.env.FUZZ_STEPS ? process.env.FUZZ_STEPS.split(',') : null;
const SETTLE_MS = Number(process.env.FUZZ_SETTLE_MS ?? 45_000);

const unhandled: unknown[] = [];
process.on('unhandledRejection', (e) => void unhandled.push(e));

function rng(seed: number) {
  let a = seed * 2654435761 + 12345;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STEPS = [
  'send',
  'send3',
  'follow',
  'list',
  'answer',
  'macChange',
  'macCard',
  'halfOpen',
  'blackhole',
  'stall',
  'delay',
  'bandwidth',
  'network',
  'offline',
  'background',
  'deploy',
  'relayRestart',
  'slowAck',
  'macRestart',
  'macHoldOff',
  'macAsleep',
];

async function runSeed(seed: number) {
  const rand = rng(seed);
  const pick = <T>(l: readonly T[]) => l[Math.floor(rand() * l.length)];
  const between = (a: number, b: number) => Math.round(a + rand() * (b - a));
  const count = between(6, 12);
  const plan = FORCED ?? Array.from({ length: count }, () => pick(STEPS));
  const trace: string[] = [];
  const log = (s: string) => trace.push(`${String(Date.now() - t0).padStart(6)} ${s}`);
  const t0 = Date.now();
  const typed: string[] = [];
  const reached: string[] = [];
  let title = 'One';
  let counter = 0;
  const relay = await startRelay();
  const mac0 = await startMac(relay, {
    ops: {
      send: async (m: any) => (reached.push(`${m.chatId}:${m.text}`), {}),
      recent: async () => [{ id: 'c1', title, harness: 'codex', at: 1, project: null, pinned: false }],
    },
  });
  const phone = await startPhone(relay);
  await phone.pair(await mac0.qr());
  await until(() => phone.snap().pairs.length === 1 && phone.snap().safetyNumber === null, 'the pair to commit');
  const pairId = phone.snap().pairs[0].pairId;
  await phone.runtime.connect(pairId);
  mac0.known.add('c1');
  mac0.known.add('c2');
  let mac: any = mac0;
  const ctrs: number[] = [];
  (globalThis as any).__p2mCtrs = ctrs;

  // the phone's views, kept as an open chat and the list do
  let mirror: any = null;
  let listTitle: string | null = null;
  let lastCards: any = null;
  const requests: { what: string; at: number; done: boolean; error?: string }[] = [];
  const track = (what: string, p: Promise<any>) => {
    const r = { what, at: Date.now() - t0, done: false } as (typeof requests)[number];
    requests.push(r);
    return p.then(
      (v) => ((r.done = true), v),
      (e) => ((r.done = true), (r.error = String(e?.message ?? e)), undefined),
    );
  };
  const follow = () =>
    void track('chat.follow', phone.ask('chat.follow', { chatId: 'c1' })).then((v) => {
      if (v) mirror = phoneThread.snapshot(v);
    });
  const readList = () =>
    void track('chats.recent', phone.ask('chats.recent', {})).then((v) => {
      const row = (v?.chats ?? v)?.find?.((c: any) => c.id === 'c1');
      if (row) listTitle = row.title;
    });
  phone.runtime.onEvent((e: any) => {
    if (e.ev === 'session.patch' && e.chatId === 'c1' && mirror) mirror = phoneThread.update(mirror, e);
    if (e.ev === 'cards.changed' && e.chatId === 'c1') lastCards = e;
    if (e.ev === 'chats.changed') readList();
  });
  // what an open chat and the list do: read again when the connection may have missed something, and when an outage the person was told of ends
  let lastRelinks = phone.snap().relinks;
  let lastPhase = phone.snap().phase;
  phone.runtime.subscribe(() => {
    const s = phone.snap();
    const again =
      (s.relinks !== lastRelinks && lastPhase === 'online' && s.phase === 'online') || (lastPhase !== 'online' && s.phase === 'online');
    lastRelinks = s.relinks;
    lastPhase = s.phase;
    if (again) follow(), readList();
  });
  await phone.ask('chat.follow', { chatId: 'c1' }).then((v) => (mirror = phoneThread.snapshot(v)));
  readList();

  const lifts: (() => unknown)[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (ms: number, fn: () => unknown) => timers.add(setTimeout(fn, ms));
  let relayChain: Promise<unknown> = Promise.resolve();
  let macChain: Promise<unknown> = Promise.resolve();
  let holdUntil = 0;
  const send = () => {
    const text = `s${seed}-${++counter}`;
    const chat = rand() < 0.8 ? 'c1' : 'c2';
    typed.push(`${chat}:${text}`);
    phone.runtime.send(chat, text);
  };
  const doStep = (name: string) => {
    log(name);
    switch (name) {
      case 'send':
        return send();
      case 'send3':
        return send(), send(), send();
      case 'follow':
        return follow();
      case 'list':
        return readList();
      case 'answer':
        if (lastCards?.cards?.[0])
          void track(
            'card.answer',
            phone.ask('card.answer', { chatId: 'c1', cardId: lastCards.cards[0].id, rev: lastCards.rev, key: 'once' }),
          );
        return;
      case 'macChange': {
        title = `T${++counter}`;
        mac.state.patch('c1', { goal: `g${counter}` });
        mac.service.onChatsChanged(false);
        return;
      }
      case 'macCard': {
        const id = `a${++counter}`;
        mac.cards.c1 = [{ id, title: 'Run?', detail: 'ls', choices: CARD_CHOICES, version: `v${counter}` }];
        mac.state.patch('c1', { approvals: [{ id, method: 'x', params: {} }] });
        return;
      }
      case 'halfOpen':
        return phone.halfOpen();
      case 'blackhole':
        return (
          phone.link.blackholeNew(true),
          lifts.push(() => phone.link.blackholeNew(false)),
          later(between(1000, 8000), () => phone.link.blackholeNew(false))
        );
      case 'stall':
        return phone.link.stall(), later(between(1000, 6000), () => phone.link.release());
      case 'delay':
        return phone.link.delay(300), lifts.push(() => phone.link.delay(0));
      case 'bandwidth':
        return phone.link.bandwidth(40_000), lifts.push(() => phone.link.bandwidth(0));
      case 'network':
        return phone.networkChanged();
      case 'offline':
        return phone.goOffline(), later(between(1000, 9000), () => (phone.comeBack(), rand() < 0.5 && phone.networkChanged()));
      case 'background': {
        const ms = between(500, 8000);
        phone.background();
        later(ms, () => phone.foreground(ms));
        return;
      }
      case 'deploy':
        relayChain = relayChain.then(() => relay.deploy(between(0, 2000)));
        return;
      case 'relayRestart':
        relayChain = relayChain.then(() => relay.restart(between(0, 3000)));
        return;
      case 'slowAck':
        return relay.slowAck(2000), later(between(2000, 8000), () => relay.slowAck(0));
      case 'macRestart': {
        const down = between(0, 2000);
        macChain = macChain.then(async () => {
          mac = await mac.restart(down);
          mac.known.add('c1');
          mac.known.add('c2');
        });
        return;
      }
      case 'macHoldOff': {
        const ms = between(1000, 10_000);
        holdUntil = Math.max(holdUntil, Date.now() + ms);
        return mac.holdOff(ms);
      }
      case 'macAsleep': {
        const client = (mac.remote.channel as any)?.o?.relay;
        client?.setPresence('sleeping');
        later(between(1000, 8000), () => (mac.remote.channel as any)?.o?.relay?.setPresence('online'));
        return;
      }
    }
  };

  const fails: string[] = [];
  try {
    for (const name of plan) {
      try {
        doStep(name);
      } catch (e: any) {
        log(`step ${name} threw ${e?.message}`);
      }
      await sleep(between(0, 2000));
    }
    // lift every fault
    log('lift');
    for (const t of timers) clearTimeout(t);
    for (const l of lifts) l();
    phone.link.clear();
    phone.link.blackholeNew(false);
    phone.comeBack();
    relay.slowAck(0);
    phone.foreground(0);
    await relayChain;
    await macChain;
    // a held-off Mac lifts by itself when its time is over (a new holdOff would cut its socket again)
    if (holdUntil > Date.now()) await sleep(holdUntil - Date.now() + 50);
    for (const m of [mac]) (m.remote.channel as any)?.o?.relay?.setPresence('online');
    log('lifted');
    const liveSockets = () => phone.env.sockets.filter((w: any) => w.readyState === 0 || w.readyState === 1).length;
    const problems = () => {
      const out: string[] = [];
      const s = phone.snap();
      if (s.phase !== 'online') out.push(`phase ${s.phase}`);
      if (s.presence?.[pairId]?.state !== 'online') out.push(`presence ${JSON.stringify(s.presence?.[pairId])}`);
      if (liveSockets() !== 1) out.push(`${liveSockets()} sockets open`);
      // the outbox runs one pass per chat, so the order is the order typed within a chat
      for (const chat of ['c1', 'c2']) {
        const of = (l: string[]) => JSON.stringify(l.filter((x) => x.startsWith(`${chat}:`)));
        if (of(reached) !== of(typed)) out.push(`${chat} reached ${of(reached)} != typed ${of(typed)}`);
      }
      if (s.outbox.length) out.push(`outbox ${JSON.stringify(s.outbox.map((i: any) => [i.text, i.status, i.error]))}`);
      const hung = requests.filter((r) => !r.done);
      if (hung.length) out.push(`requests hang: ${hung.map((r) => `${r.what}@${r.at}`).join(' ')}`);
      const macState = mac.state.get('c1');
      if (!mirror) out.push('no chat mirror');
      else {
        if (mirror.session.goal !== macState.goal)
          out.push(`goal phone ${JSON.stringify(mirror.session.goal)} mac ${JSON.stringify(macState.goal)}`);
        if (mirror.rev !== macState.rev) out.push(`rev phone ${mirror.rev} mac ${macState.rev}`);
      }
      if (listTitle !== title) out.push(`list title phone ${listTitle} mac ${title}`);
      return out;
    };
    const end = Date.now() + SETTLE_MS;
    let last: string[] = problems();
    // clean for 2 s running, so a link that has not yet found out its trouble does not pass
    let cleanSince = last.length ? 0 : Date.now();
    while (Date.now() < end && (last.length || Date.now() - cleanSince < 2000)) {
      await sleep(250);
      last = problems();
      cleanSince = last.length ? 0 : cleanSince || Date.now();
    }
    fails.push(...last);
    if (last.length)
      fails.push(
        `state: phase ${phone.snap().phase} presence ${JSON.stringify(phone.snap().presence?.[pairId])} macRelay ${mac.relayState()} requests ${JSON.stringify(requests.filter((r) => !r.done))}`,
      );
    const hello = await phone.ask('machine.hello').then(
      () => null,
      (e: any) => `machine.hello after settle: ${e.message}`,
    );
    if (hello) fails.push(hello);
    // the phone's counters as the Mac saw them
    const distinct = [...new Set(ctrs)].sort((a, b) => a - b);
    const holes = distinct.filter((c, i) => i > 0 && c !== distinct[i - 1] + 1);
    if (holes.length)
      fails.push(
        `phone counters not contiguous: holes after ${holes.map((h) => h - 1).join(',')} (range ${distinct[0]}..${distinct.at(-1)})`,
      );
    const macRxNow = () => mac.remote.channel?.sessions?.get(pairId)?.rx?.state?.().ctr;
    // never read: told below with both counters
    await waitFor(() => macRxNow() === distinct.at(-1), 'the Mac to read the last frame').catch(() => undefined);
    const macRx = macRxNow();
    if (distinct.length && macRx !== distinct.at(-1)) fails.push(`mac rx ctr ${macRx} != last phone ctr ${distinct.at(-1)}`);
    if (unhandled.length)
      fails.push(
        `unhandled rejections: ${unhandled
          .splice(0)
          .map((e: any) => e?.message ?? e)
          .join('; ')}`,
      );
    const bad = requests.filter((r) => r.error !== undefined && !r.error.trim());
    if (bad.length) fails.push(`requests ended with an empty error: ${bad.map((r) => r.what).join(',')}`);
    console.log(
      `seed ${seed}: ${fails.length ? 'FAIL' : 'ok'} requests ${requests.length} errors ${
        requests
          .filter((r) => r.error)
          .map((r) => `${r.what}:${r.error}`)
          .join(' | ') || '-'
      }`,
    );
  } finally {
    for (const t of timers) clearTimeout(t);
    phone.runtime.disconnect();
    await mac.stop();
    await relay.server.close().catch(() => undefined);
    (globalThis as any).__p2mCtrs = undefined;
  }
  if (fails.length) assert.fail(`seed ${seed} steps ${plan.join(',')}\n${trace.join('\n')}\n${fails.join('\n')}`);
}

const REPEAT = Number(process.env.FUZZ_REPEAT ?? 1);
for (let seed = FROM; seed <= TO; seed++)
  for (let rep = 1; rep <= REPEAT; rep++)
    test(`stack fuzz seed ${seed} run ${rep}`, { timeout: 300_000 }, async () => {
      await runSeed(seed);
    });
