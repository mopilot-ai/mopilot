// The code-pairing milestone of the Host acceptance run (scripts/host-accept/milestones/cp.mjs, `--milestone CP`, R2b of #5576), against a stand-in world: a Host that offers, asks, takes the person's proof, keeps controllers and relay links and revokes, a controller that types codes and connects through the relay, and a relay whose clock runs offers out. The steps' own checks are what is tested (W: a revoke that does not end access, connections off that still makes a code, a cancel and a cleanup that fail; B: the command line names CP; I: the real run is the VM's).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSteps, parseArgs } from '../scripts/host-accept.mjs';
import { MILESTONES, milestoneSteps } from '../scripts/host-accept/milestones/index.mjs';
import { CP_EARLY_STEPS, CP_STEPS, finishCodePair, wrongCode } from '../scripts/host-accept/milestones/cp.mjs';
import { lineClient } from '../scripts/host-accept/wire.mjs';
import { parseCode } from '../shared/host/codePair.mjs';

const HOST = 'a'.repeat(32);
const LINK = 'h_dtDtJaE9JU1jca98dsGO-g';
const FP = 'f'.repeat(64);
const SAFETY = '19667528804073237861';
const CODE = 'KPSW-ABCD';
/** The run's desktop client (this app's own key) and a second desktop that is not. */
const APP = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);

type Opts = {
  afterRevoke?: 'removed' | 'null' | 'throw' | 'connect';
  forgetLink?: boolean;
  offOffers?: boolean;
  offAdmits?: boolean;
  othersIn?: boolean;
  noCode?: boolean;
  helper?: 'ends' | 'quietCommit';
  finishFails?: boolean;
  emptyFiles?: boolean;
};

/** A stream that answers each request line with `answer`, and can push events. */
function stream(answer: (method: string, params: any, s: any) => object | null) {
  let push = (_: string) => undefined as unknown;
  let end = () => undefined as unknown;
  const s: any = {
    write(text: string) {
      const { id, method, params } = JSON.parse(text);
      const out = answer(method, params, s);
      if (out) setImmediate(() => push(`${JSON.stringify({ id, ...out })}\n`));
    },
    onData: (fn: (c: string) => void) => void (push = fn),
    kill: () => end(),
    closed: new Promise<void>((r) => (end = r)),
    event: (e: object) => setImmediate(() => push(`${JSON.stringify(e)}\n`)),
  };
  return s;
}

function world(o: Opts = {}) {
  const w = {
    pid: 100,
    enrolled: false,
    open: false,
    app: '',
    added: [] as any[],
    removedOthers: [] as string[],
    helperRan: [] as string[],
    controllers: {} as Record<string, any>,
    links: [] as any[],
    offers: new Map<string, any>(),
    n: 0,
    typed: null as null | ((r: any) => void),
    aConn: null as any,
    closed: { relay: false, bridge: false, controller: false },
  };
  const ok = (result: object) => ({ result });
  const no = (code: string) => ({ error: code, code });
  const latest = () => [...w.offers.values()].at(-1);
  const host = (method: string, p: any, conn: any) => {
    if (method === 'host.hello') return ok({ features: ['codePair'], agreed: true });
    if (method === 'status') return ok({ running: true });
    if (method === 'host.codePair.status')
      return ok({ approval: w.enrolled ? { available: true, weak: true } : { available: false, reason: 'no_approval_helper' } });
    if (method === 'host.challenge') return ok({ hostId: HOST });
    if (method === 'host.auth') return !w.open && p.key !== w.app && !o.othersIn ? no('connections_off') : ok({});
    if (method === 'host.clientAdd') return w.added.push(p), ok({ fingerprint: OTHER });
    if (method === 'host.codePair.enrol') return (w.enrolled = true), ok({ enrolled: true, weak: true });
    if (method === 'host.codePair.offer') {
      if (!w.open && !o.offOffers) return no('connections_off');
      const offerId = `o${++w.n}`;
      w.offers.set(offerId, { offerId, conn, code: CODE });
      return ok({ offerId, code: CODE, expiresAt: 1 });
    }
    if (method === 'host.codePair.approvalText')
      return ok({ text: `mopilot-code-pair-approval-v1|${HOST}|${p.offerId}|${SAFETY}|x|x|x|${LINK}|1|1`, fields: { safety: SAFETY } });
    if (method === 'host.codePair.answer') {
      const offer = w.offers.get(p.offerId);
      if (!p.accept) {
        offer.conn.event({ event: 'codePair', offerId: p.offerId, phase: 'denied' });
        w.typed!({ ok: false, code: 'denied', cause: "The other Mac didn't allow it." });
        return ok({ accepted: false });
      }
      assert.match(p.approval.sig, /^[A-Za-z0-9+/]+=*$/, 'the answer carries a signature');
      w.controllers[FP] = { kind: 'controller', name: 'Mac A (accept)', link: LINK, addedBy: 'code', approval: { text: `x|${LINK}` } };
      w.links.push({ hostId: LINK });
      offer.conn.event({ event: 'codePair', offerId: p.offerId, phase: 'done' });
      w.typed!({ ok: true, id: `relay:${LINK}`, name: 'Studio', safety: SAFETY });
      return ok({ accepted: true, fingerprint: FP });
    }
    if (method === 'host.codePair.connections') {
      w.open = p.open;
      w.app = p.app;
      if (!p.open && !o.offAdmits) w.aConn?.kill();
      return ok({ open: p.open, cancelled: 0 });
    }
    if (method === 'host.relayStatus') return ok({ links: w.links.map((l) => ({ ...l, relay: 'open', session: 'closed' })) });
    if (method === 'host.clients')
      return ok({ clients: Object.keys(w.controllers).map((fingerprint) => ({ fingerprint, kind: 'controller' })) });
    if (method === 'host.clientRemove') {
      if (p.fingerprint !== FP) return w.removedOthers.push(p.fingerprint), ok({ removed: true });
      delete w.controllers[p.fingerprint];
      // the link stays as a tombstone (#5747), unless this Host forgets it
      w.links = o.forgetLink ? [] : w.links.map((l: any) => ({ ...l, retiredAt: 1 }));
      w.aConn?.kill();
      return ok({ removed: true });
    }
    return no(`unexpected ${method}`);
  };
  const file = (name: string) => {
    if (o.emptyFiles && Object.keys(w.controllers).length === 0) return '';
    return JSON.stringify(name === 'controllers.json' ? { controllers: w.controllers } : name === 'relay.json' ? { links: w.links } : {});
  };
  const m = {
    async run(c: string) {
      const out = (stdout: string, code = 0) => ({ code, stdout, stderr: '' });
      if (c.includes('[m]opilot-host.mjs serve')) return out(`${w.pid}\n`);
      if (c.includes('launchctl load')) {
        if (o.finishFails && c.includes('Delete :EnvironmentVariables:MOPILOT_HOST_CODE_PAIR"') && !c.includes('Add ')) return out('', 1);
        w.pid++;
        return out('');
      }
      if (c.includes('Print :EnvironmentVariables')) return out('MOPILOT_HOST_CODE_PAIR = 1\n');
      if (c.endsWith(".token'")) return out('tok\n');
      if (c.endsWith(' pair')) return o.noCode ? out('the Host is not running\n', 1) : out('Pairing code: 23AB-CDEF\n');
      if (c.includes('code-pair-approve')) {
        w.helperRan.push(c);
        if (c.includes(' enrol ')) return o.helper === 'ends' ? out('{"error":{"code":"not_approved"}}\n', 1) : out('', 142);
        if (c.endsWith(' abort')) return out('{"aborted":true}\n');
        if (c.endsWith(' commit')) return o.helper === 'quietCommit' ? out('', 1) : out('{"error":{"code":"no_key","message":""}}\n', 1);
        return out('');
      }
      if (c.startsWith('stat -f %Lp')) return out(o.helper === 'ends' ? '' : '600\n');
      if (c.startsWith('test -e')) return out('gone\n');
      const name = /mopilot-host"\/(\S+) 2>/.exec(c)?.[1];
      if (name) return out(file(name));
      return out('');
    },
    open: () => stream(host),
  };
  const relay = {
    httpUrl: 'http://127.0.0.1:1',
    sign: async () => 'account-token',
    skip: (ms: number) => {
      assert.ok(ms > 5 * 60_000);
      const offer = latest();
      offer.expired = true;
      offer.conn.event({ event: 'codePair', offerId: offer.offerId, phase: 'expired' });
    },
    close: async () => void (w.closed.relay = true),
  };
  const controller = {
    async addByCode(code: string) {
      const offer = latest();
      if (offer.expired) return { ok: false, code: 'bad_code', cause: "That code didn't work." };
      if (code !== offer.code) {
        offer.conn.event({ event: 'codePair', offerId: offer.offerId, phase: 'proving' });
        offer.conn.event({ event: 'codePair', offerId: offer.offerId, phase: 'expired' });
        return { ok: false, code: 'bad_code', cause: "That code didn't work." };
      }
      offer.conn.event({ event: 'codePair', offerId: offer.offerId, phase: 'confirm', name: 'Mac A (accept)', safety: SAFETY });
      return new Promise((r) => (w.typed = r));
    },
    async connect(_id: string) {
      const paired = Boolean(w.controllers[FP]);
      if (paired && !w.open && !o.offAdmits)
        throw Object.assign(new Error('Connections are off on this Mac.'), { code: 'connections_off' });
      if (!paired && o.afterRevoke === 'null') return null;
      if (!paired && o.afterRevoke === 'throw') throw new Error('This client is not paired.');
      if (!paired && (o.afterRevoke ?? 'removed') === 'removed')
        throw Object.assign(new Error('This client was removed.'), { code: 'unknown_client', details: { linkRemoved: true } });
      const s = stream((method, p, self) => {
        if (method === 'chat.start')
          self.event({ chatId: p.chatId, frame: { item: { t: 'assistant', text: `fake-acp: ${p.text}`, stopReason: 'end_turn' } } });
        return { result: {} };
      });
      if (paired) w.aConn = s;
      const c = lineClient(s);
      return Object.assign(c, { closed: s.closed });
    },
    close: () => void (w.closed.controller = true),
  };
  const ctx: any = {
    m,
    outDir: '/out',
    nonce: 'n1',
    state: { socket: '/s/host.sock', dataDir: '/home/admin/mopilot-host' },
    deps: {
      keySafe: {},
      helloParams: () => ({}),
      loadIdentity: (file: string) => ({ keyId: file.includes('-2') ? OTHER : APP, publicKey: `pk-${file}` }),
      authenticate: (request: (m: string, p: object) => Promise<any>, identity: any) => request('host.auth', { key: identity.keyId }),
      readFile: (f: string) => Buffer.from(`binary of ${f}`),
      codePair: {
        buildHelper: (b: { out: string; log: () => void }) => (b.log(), `${b.out}/code-pair-approve`),
        startRelay: async () => relay,
        bridge: async () => ({ gw: '192.168.64.1', close: async () => void (w.closed.bridge = true) }),
        controller: () => controller,
      },
    },
  };
  return { w, ctx };
}

const ALL = [...CP_EARLY_STEPS, ...CP_STEPS];
const pick = (ids: string[]) => ALL.filter((s) => ids.includes(s.id)) as any;

test('B: CP tells the Host this app’s key after the install and before the setup pairs, then runs its own steps', () => {
  assert.equal(parseArgs(['--vm', 'mopilot-bench', '--milestone', 'CP']).milestone, 'CP');
  assert.deepEqual(
    milestoneSteps('CP').map((s: any) => s.id),
    ['A1', 'A2', 'A3', 'CP0', 'A5', 'A6', 'CP1', 'CP2', 'CP3', 'CP4', 'CP5', 'CP6', 'CP7', 'CP8', 'CP9', 'CP10'],
  );
  assert.ok(milestoneSteps('CP').every((s: any) => !s.id.startsWith('A') || s.fatal));
  assert.deepEqual(
    milestoneSteps('M4').map((s: any) => s.id),
    ['A1', 'A2', 'A3', 'A5', 'A6', 'S10'],
    'a milestone without early steps keeps the setup as it was',
  );
  assert.equal(MILESTONES.CP, CP_STEPS);
});

test('a wrong code keeps the hint and changes the secret', () => {
  const wrong = wrongCode(CODE);
  assert.equal(wrong.slice(0, 3), 'KPS');
  assert.notEqual(wrong, CODE);
  assert.ok(parseCode(wrong));
  assert.equal(wrongCode('KPSW-ABC9'), 'KPSW-ABCA', 'the last letter of the alphabet wraps');
});

test('the whole journey passes against a Host that does what the design says, and the cleanup closes everything', async () => {
  const { w, ctx } = world();
  ctx.trace = { tapFor: () => undefined, begin: () => undefined, finish: async () => '' };
  const rows = await runSteps({ steps: ALL, ctx });
  assert.deepEqual(
    rows.map((r: any) => `${r.id}:${r.status}`),
    ['CP0', 'CP1', 'CP2', 'CP3', 'CP4', 'CP5', 'CP6', 'CP7', 'CP8', 'CP9', 'CP10'].map((id) => `${id}:PASS`),
    JSON.stringify(rows.filter((r: any) => r.status !== 'PASS')),
  );
  assert.match(
    rows[0].detail,
    /MOPILOT_HOST_CODE_PAIR = 1; Allow connections on \(true\), this app's key a{64}; a fresh pairing code for A5$/,
  );
  assert.equal(w.app, APP, 'the Host was told the run’s desktop key is this app’s own');
  assert.equal(ctx.state.code, '23AB-CDEF', 'A5 pairs with the code issued after the restart');
  assert.match(rows[1].detail, /the test's own software P-256 key enrolled \(weak\)/);
  assert.match(
    rows[2].detail,
    /held at the prompt until the 20 s timeout; staged Secure Enclave blob 0600; abort removed it; commit with nothing staged: no_key/,
  );
  assert.ok(w.helperRan.at(-1)!.startsWith('rm -f '), 'the helper is removed from the machine');
  assert.match(rows[3].detail, /both show safety 19667528804073237861/);
  assert.match(rows[5].detail, /fake-acp: hello from Mac A/);
  assert.match(
    rows[6].detail,
    /live connection was dropped, A refused \(connections_off\), the offer was refused \(connections_off\), this app's own client stayed in, a second desktop got connections_off; on: A back in, reply "fake-acp: back in"/,
  );
  assert.deepEqual(w.added, [{ publicKey: 'pk-/out/identity-2.json', kind: 'desktop', name: 'Second desktop (accept)' }]);
  assert.deepEqual(w.removedOthers, [OTHER], 'the second desktop goes once the row is done');
  assert.match(rows[7].detail, /relay.json keeps its link as a tombstone; A's next try: refused \(unknown_client, link removed\)/);
  assert.equal(await finishCodePair(ctx), '');
  assert.deepEqual(w.closed, { relay: true, bridge: true, controller: true });
});

test('W: a Host that keeps the revoked Mac connected fails CP7; one that still makes a code with connections off fails CP6', async () => {
  const { ctx } = world({ afterRevoke: 'connect', offOffers: true, emptyFiles: true });
  const rows = await runSteps({ steps: ALL, ctx });
  const by = Object.fromEntries(rows.map((r: any) => [r.id, r]));
  assert.equal(by.CP6.status, 'FAIL');
  assert.match(by.CP6.detail, /the offer got made a code/);
  assert.equal(by.CP7.status, 'FAIL');
  assert.match(by.CP7.detail, /could still connect/);
  assert.equal(by.CP8.status, 'PASS');
});

test('W: a Host that forgets the revoked Mac’s link, or leaves its next try unanswered or refused without saying it was removed, fails CP7', async () => {
  for (const [o, why] of [
    [{ forgetLink: true }, /the relay link to be kept as a tombstone/],
    // a relay.json with no links at all (B wrote it empty) is no tombstone either
    [{ emptyFiles: true }, /the relay link to be kept as a tombstone/],
    [{ afterRevoke: 'null' }, /was not told it was removed: no tunnel/],
    [{ afterRevoke: 'throw' }, /was not told it was removed: refused \(This client is not paired\.\)/],
  ] as const) {
    const { ctx } = world(o as Opts);
    const rows = await runSteps({ steps: pick(['CP0', 'CP1', 'CP3', 'CP7']), ctx });
    assert.equal(rows[3].status, 'FAIL', JSON.stringify(o));
    assert.match(rows[3].detail, why);
  }
});

test('W: a Host that lets a second desktop in while off fails the connections row', async () => {
  const { ctx } = world({ othersIn: true });
  const rows = await runSteps({ steps: pick(['CP0', 'CP1', 'CP3', 'CP5', 'CP6']), ctx });
  assert.match(rows[4].detail, /With connections off a second desktop got: let in\./);
});

test('W: steps without their setup say so, the revoke without an open connection still checks, and the cleanup survives a Host that will not restart', async () => {
  const bare = world();
  const alone = await runSteps({ steps: CP_STEPS.filter((s) => s.id !== 'CP1') as any, ctx: bare.ctx });
  assert.deepEqual(
    alone.filter((r: any) => !/\(CP0, CP1\) did not run/.test(r.detail)),
    [],
  );
  const first = await runSteps({ steps: pick(['CP1']), ctx: bare.ctx });
  assert.match(first[0].detail, /\(CP0\) did not run/);
  assert.equal(await finishCodePair(bare.ctx), '');

  const early = world();
  await runSteps({ steps: pick(['CP0']), ctx: early.ctx });
  assert.equal(await finishCodePair(early.ctx), '', 'only the early step ran: no relay to close');

  const { w, ctx } = world({ finishFails: true });
  const unpaired = await runSteps({ steps: pick(['CP0', 'CP1', 'CP4']), ctx });
  assert.match(unpaired[2].detail, /was not paired \(CP3 failed\)/);
  const rows = await runSteps({ steps: pick(['CP3', 'CP7']), ctx });
  assert.deepEqual(
    rows.map((r: any) => r.status),
    ['PASS', 'PASS'],
  );
  assert.match(rows[1].detail, /was not open.*refused \(unknown_client, link removed\)/);
  assert.match(
    await finishCodePair(ctx),
    /MOPILOT_HOST_CODE_PAIR could not be taken out of the Host's plist \(The Host's environment could not be set/,
  );
  assert.deepEqual(w.closed, { relay: true, bridge: true, controller: true });
});

test('W: a refusal while the offer is made closes its connection', async () => {
  const { ctx } = world();
  await runSteps({ steps: pick(['CP0', 'CP1']), ctx });
  ctx.state.cp.relay.sign = async () => {
    throw new Error('no account');
  };
  const rows = await runSteps({ steps: pick(['CP3']), ctx });
  assert.match(rows[0].detail, /no account/);
});

test('W: a helper that ends at the prompt with nothing staged, and a commit that says nothing, fail the strong-path row; a Host that keeps A in while off fails the connections row', async () => {
  const ends = world({ helper: 'ends' });
  const a = await runSteps({ steps: pick(['CP0', 'CP1', 'CP2']), ctx: ends.ctx });
  assert.match(a[2].detail, /The staged key is not there, not a 0600 file/);
  assert.ok(ends.w.helperRan.at(-1)!.startsWith('rm -f '), 'the helper is removed even when the row fails');
  const quiet = world({ helper: 'quietCommit' });
  const b = await runSteps({ steps: pick(['CP0', 'CP1', 'CP2']), ctx: quiet.ctx });
  assert.match(b[2].detail, /commit with nothing staged said $/);
  const keeps = world({ offAdmits: true });
  const c = await runSteps({ steps: pick(['CP0', 'CP1', 'CP3', 'CP5', 'CP6']), ctx: keeps.ctx });
  assert.match(c[4].detail, /stayed open after connections went off/);
  const none = world();
  const d = await runSteps({ steps: pick(['CP0', 'CP1', 'CP3', 'CP6']), ctx: none.ctx });
  assert.match(d[3].detail, /no live connection to B \(CP5 failed\)/);
});

test('W: a Host that gives no new pairing code after the restart fails the early step', async () => {
  const { ctx } = world({ noCode: true });
  const rows = await runSteps({ steps: pick(['CP0']), ctx });
  assert.match(rows[0].detail, /gave no new pairing code: the Host is not running/);
});
