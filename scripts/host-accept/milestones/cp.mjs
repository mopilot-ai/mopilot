// Milestone CP (pairing two Macs by a code, R2b of #5576): Mac B is the Host on the machine under test with `MOPILOT_HOST_CODE_PAIR=1`, Mac A is the app's controller side in this process (../codePair/controller.mjs), and a test relay with RENDEZVOUS on reaches both. The helper's strong path (code-pair-approve, a Secure Enclave key) is checked up to the system prompt and never past it: no automation answers a prompt. B offers a code, A types it, both show the same safety number, the run's own software key (enrolled as weak) allows it, A is a `controller` with a relay link, runs a turn on B's fake agent over the relay, is kept out while "Allow connections" is off and comes back when it is on, and loses its access when B revokes it. Then the failures: a wrong code, a no, and a code that runs out.
import { parseCode, formatCode, ALPHABET } from '../../../shared/host/codePair.mjs';
import { HOST_CLI } from '../../../electron/host/install.cjs';
import { chat, connect, expect, replyOf, session, until } from '../steps.mjs';
import { workFolder } from '../workFolder.mjs';
import { approvalKey, cliSession, phaseOf, setHostEnv } from '../codePair/hostSide.mjs';
import { within } from '../codePair/controller.mjs';

/** The Host's config folder on the machine (host/src/paths.mjs), where controllers.json and relay.json live. */
const CONFIG = '"${XDG_CONFIG_HOME:-$HOME/.config}/mopilot-host"';
/** How long the relay keeps an offer (relay/src/rendezvous.mjs OFFER_MS), and a little more. */
const OFFER_PAST_MS = 5 * 60_000 + 10_000;
/** How long B waits, at most, for the other Mac to get as far as the question. */
const CONFIRM_WAIT_MS = 60_000;

/** The run's pieces once CP0 made them. @param {any} ctx */
const cp = (ctx) => {
  expect(ctx.state.cp?.controller, 'The code-pairing setup (CP0, CP1) did not run.');
  return ctx.state.cp;
};
/** The pairing CP1 made. @param {any} ctx */
const paired = (ctx) => {
  const p = cp(ctx).paired;
  expect(p, 'Mac A was not paired (CP3 failed).');
  return p;
};

/** A JSON file of the Host's config folder on the machine ({} when it is not there). @param {any} ctx @param {string} name */
async function configFile(ctx, name) {
  const r = await ctx.m.run(`cat ${CONFIG}/${name} 2>/dev/null || echo '{}'`);
  return JSON.parse(r.stdout || '{}');
}

/** The same code with one character of its secret changed: the hint finds the offer, the proof fails. @param {string} code */
export function wrongCode(code) {
  const { hint, secret } = /** @type {{ hint: string, secret: string }} */ (parseCode(code));
  const last = ALPHABET[(ALPHABET.indexOf(secret[secret.length - 1]) + 1) % ALPHABET.length];
  return formatCode(hint, secret.slice(0, -1) + last);
}

/** B makes an offer on a CLI connection of its own (the offer is that connection's). @param {any} ctx */
async function offer(ctx) {
  const { relay } = cp(ctx);
  const cli = await cliSession(ctx);
  try {
    const made = await cli.request('host.codePair.offer', { relayUrl: relay.httpUrl, token: await relay.sign('acct-b', 'mac-b') });
    expect(parseCode(made.code), `The Host showed "${made.code}", which is no code.`);
    return { cli, ...made };
  } catch (error) {
    cli.close();
    throw error;
  }
}

/** A client taken off B's table by the CLI. @param {any} ctx @param {string} fingerprint */
async function removeClient(ctx, fingerprint) {
  const cli = await cliSession(ctx);
  try {
    return (await cli.request('host.clientRemove', { fingerprint })).removed;
  } finally {
    cli.close();
  }
}

/** The refusal an offer gets (its code), or `made a code` (that offer's connection is closed again). @param {any} ctx */
const offerOrRefusal = (ctx) =>
  offer(ctx).then(
    (o) => (o.cli.close(), 'made a code'),
    (/** @type {any} */ e) => e.code,
  );

/** The phase an offer ends in, waited for on its connection. @param {any} cli @param {string} offerId @param {string[]} phases @param {number} [ms] */
const endOf = async (cli, offerId, phases, ms = 30_000) =>
  (await cli.waitFor((/** @type {any} */ e) => phases.some((p) => phaseOf(cli, offerId, p)(e)), ms)).phase;

/** B's controllers by fingerprint (controllers.json). @param {any} ctx @returns {Promise<Record<string, any>>} */
const controllersOf = async (ctx) => (await configFile(ctx, 'controllers.json')).controllers ?? {};
/** B's relay links (relay.json). @param {any} ctx @returns {Promise<any[]>} */
const linksOf = async (ctx) => (await configFile(ctx, 'relay.json')).links ?? [];

/** "Allow connections" switched as the app on this Mac switches it (`host.codePair.connections`). @param {any} ctx @param {boolean} open */
async function switchConnections(ctx, open) {
  const cli = await cliSession(ctx);
  try {
    // this app's own key (the run's desktop client) is the one client off does not keep out
    const r = await cli.request('host.codePair.connections', { open, app: ctx.state.cp.app });
    expect(r.open === open, `B says connections are ${r.open ? 'on' : 'off'} after switching them ${open ? 'on' : 'off'}.`);
    return r;
  } finally {
    cli.close();
  }
}

/** What A gets when it tries to reach B: a connection (closed again), no tunnel, or the Host's refusal (and whether it says A's link was removed). @param {any} ctx @param {string} id @param {number} ms */
const attempt = (ctx, id, ms) =>
  cp(ctx)
    .controller.connect(id, { ms })
    .then(
      (/** @type {any} */ c) => (c ? (c.close(), 'connected') : 'no tunnel'),
      (/** @type {any} */ e) => `refused (${e.code ?? e.message}${e.details?.linkRemoved ? ', link removed' : ''})`,
    );

/** A turn of A on B's fake agent, on A's connection. @param {any} ctx @param {any} c @param {number} n @param {string} text */
async function turn(ctx, c, n, text) {
  const chatId = chat(ctx, n);
  await c.request('chat.subscribe', { chatId, epoch: 1, fromRev: 0 });
  await c.request('chat.start', { chatId, epoch: 1, key: `accept-${chatId}`, harness: 'acp:fake', text, cwd: workFolder(ctx.state) });
  const reply = (await c.waitFor(replyOf(chatId), 30_000)).frame.item;
  expect(reply.text === `fake-acp: ${text}`, `The reply was "${reply.text}".`);
  expect(reply.stopReason === 'end_turn', `The turn ended with ${reply.stopReason}.`);
  return reply.text;
}

/** Where the helper goes on the machine, and where its Secure Enclave key waits before `commit` (main.swift). */
const HELPER = '"$HOME/.mopilot-accept/code-pair-approve"';
const STAGED = '"$HOME/Library/Application Support/MoPilot/code-pair-approval.se.new"';
/** How long the helper's enrolment may wait at the system prompt before the run stops it (perl's alarm, exit 142). */
const PROMPT_WAIT_S = 20;

/**
 * What runs between the install (A3) and the setup's pairing (A5): the flag goes on, and the Host is told "Allow connections" is on with the run's desktop client as this app's own key, so A5 and A6 pair and use it as the app on this Mac would (a Host never told keeps every client out).
 * @type {{ id: string, title: string, fatal?: boolean, run: (ctx: any) => Promise<string | { skip: string }> }[]}
 */
export const CP_EARLY_STEPS = [
  {
    id: 'CP0',
    title: 'CP Setup: B serves pairing by code, and Allow connections is on with the run’s desktop client as this app’s own key',
    fatal: true,
    async run(ctx) {
      // the Host is the one A3 installed: an approval key a run that was stopped before its cleanup left in its config folder goes (the Host reads it at each check)
      await ctx.m.run(`rm -f ${CONFIG}/approval-key.json`);
      const env = await setHostEnv(ctx, { MOPILOT_HOST_CODE_PAIR: '1' });
      // the key A5 pairs with (it loads the same file)
      ctx.state.identity = ctx.deps.loadIdentity(`${ctx.outDir}/identity.json`, ctx.deps.keySafe);
      ctx.state.cp = { app: ctx.state.identity.keyId };
      const on = await switchConnections(ctx, true);
      // the restart issued a new pairing code (the install's is no longer good): A5 pairs with a fresh one, as the installer gets it
      const pair = await ctx.m.run(`${HOST_CLI} pair`);
      const code = /Pairing code: ([A-Z0-9-]+)/.exec(pair.stdout)?.[1];
      expect(code, `The Host gave no new pairing code: ${pair.stderr.trim() || pair.stdout.trim()}`);
      ctx.state.code = code;
      return `Host env ${env}; Allow connections on (${on.open}), this app's key ${ctx.state.cp.app}; a fresh pairing code for A5`;
    },
  },
];

/** @type {{ id: string, title: string, fatal?: boolean, run: (ctx: any) => Promise<string | { skip: string }> }[]} */
export const CP_STEPS = [
  {
    id: 'CP1',
    title: 'CP Setup: the test relay (RENDEZVOUS on) reaches both Macs, and the test’s own weak approval key is enrolled',
    fatal: true,
    async run(ctx) {
      expect(ctx.state.cp?.app, 'The code-pairing setup (CP0) did not run.');
      const relay = await ctx.deps.codePair.startRelay();
      ctx.state.cp.relay = relay;
      ctx.state.cp.bridge = await ctx.deps.codePair.bridge(ctx, relay);
      ctx.state.cp.controller = ctx.deps.codePair.controller({ dir: `${ctx.outDir}/mac-a`, relay, keySafe: ctx.deps.keySafe });
      const cli = await cliSession(ctx);
      try {
        const before = await cli.request('host.codePair.status', {});
        expect(before.approval?.reason === 'no_approval_helper', `Before enrolment B said ${JSON.stringify(before.approval)}.`);
        const hostId = (await cli.request('host.challenge', {})).hostId;
        const key = approvalKey();
        const enrolled = await cli.request('host.codePair.enrol', key.enrolment(hostId));
        expect(enrolled.enrolled && enrolled.weak, `The key was not enrolled: ${JSON.stringify(enrolled)}`);
        const after = await cli.request('host.codePair.status', {});
        expect(after.approval?.available, `After enrolment B said ${JSON.stringify(after.approval)}.`);
        Object.assign(ctx.state.cp, { key, hostId });
        return `relay ${relay.httpUrl} on this Mac and on the machine (through ${ctx.state.cp.bridge.gw}); the test's own software P-256 key enrolled (weak)`;
      } finally {
        cli.close();
      }
    },
  },
  {
    id: 'CP2',
    title:
      'CP Strong path up to the prompt: the helper stages a Secure Enclave key and stops at the system prompt; abort drops it; commit with nothing staged is no_key',
    async run(ctx) {
      const { hostId } = cp(ctx);
      const local = await ctx.deps.codePair.buildHelper({ out: `${ctx.outDir}/helper`, log: () => undefined });
      const put = await ctx.m.run(`mkdir -p "$HOME/.mopilot-accept" && cat > ${HELPER} && chmod 700 ${HELPER}`, ctx.deps.readFile(local));
      expect(put.code === 0, `The helper could not be put on the machine: ${put.stderr.trim()}`);
      try {
        // nobody answers the prompt: the helper waits there until the alarm stops it (or the system refuses it with no one to ask)
        const enrol = await ctx.m.run(`perl -e 'alarm shift; exec @ARGV' ${PROMPT_WAIT_S} ${HELPER} enrol ${hostId}`, undefined, {
          timeoutMs: (PROMPT_WAIT_S + 30) * 1000,
        });
        expect(!enrol.stdout.includes('"signature"'), `The helper made an enrolment with no one at the prompt: ${enrol.stdout.trim()}`);
        const how =
          enrol.code === 142 ? `held at the prompt until the ${PROMPT_WAIT_S} s timeout` : `ended ${enrol.code}: ${enrol.stdout.trim()}`;
        const mode = (await ctx.m.run(`stat -f %Lp ${STAGED} 2>/dev/null`)).stdout.trim();
        expect(mode === '600', `The staged key is ${mode ? `mode ${mode}` : 'not there'}, not a 0600 file.`);
        const aborted = await ctx.m.run(`${HELPER} abort`);
        expect(aborted.stdout.includes('"aborted":true'), `abort said ${aborted.stdout.trim()}`);
        const left = (await ctx.m.run(`test -e ${STAGED} && echo left || echo gone`)).stdout.trim();
        expect(left === 'gone', 'abort left the staged key.');
        const commit = await ctx.m.run(`${HELPER} commit`);
        const code = JSON.parse(commit.stdout.trim() || '{}').error?.code;
        expect(code === 'no_key', `commit with nothing staged said ${commit.stdout.trim()}`);
        return `enrol ${how}; staged Secure Enclave blob 0600; abort removed it; commit with nothing staged: no_key`;
      } finally {
        await ctx.m.run(`rm -f ${HELPER}`);
      }
    },
  },
  {
    id: 'CP3',
    title: 'CP B offers a code, A types it, both show the same safety number, and the test’s own weak key allows it',
    async run(ctx) {
      const { controller: a, key, hostId } = cp(ctx);
      const o = await offer(ctx);
      try {
        const typed = a.addByCode(o.code);
        const asked = await o.cli.waitFor(phaseOf(o.cli, o.offerId, 'confirm'), CONFIRM_WAIT_MS);
        const text = await o.cli.request('host.codePair.approvalText', { offerId: o.offerId });
        expect(text.fields.safety === asked.safety, 'The text to approve names another safety number than B shows.');
        const answered = await o.cli.request('host.codePair.answer', {
          offerId: o.offerId,
          accept: true,
          approval: key.approve(text.text, hostId),
        });
        expect(answered.accepted, `B did not accept: ${JSON.stringify(answered)}`);
        const got = await typed;
        expect(got.ok, `A's pairing ended: ${got.code} (${got.cause})`);
        expect(got.safety === asked.safety, `A shows ${got.safety}, B showed ${asked.safety}.`);
        expect(asked.name === 'Mac A (accept)', `B asked about "${asked.name}".`);
        await o.cli.waitFor(phaseOf(o.cli, o.offerId, 'done'), 10_000);
        cp(ctx).paired = { id: got.id, hostId: got.id.replace(/^relay:/, ''), fingerprint: answered.fingerprint };
        return `code ${o.code.slice(0, 4)}-…; B asked about "${asked.name}"; both show safety ${asked.safety}; A added "${got.name}" as ${got.id}`;
      } finally {
        o.cli.close();
      }
    },
  },
  {
    id: 'CP4',
    title: 'CP A is a controller on B: controllers.json carries the proof and the link, relay.json the link',
    async run(ctx) {
      const { fingerprint, hostId } = paired(ctx);
      const record = (await controllersOf(ctx))[fingerprint];
      expect(record?.kind === 'controller', `controllers.json has no controller ${fingerprint.slice(0, 12)}: ${JSON.stringify(record)}`);
      expect(record.link === hostId, `The controller's link is ${record.link}, not ${hostId}.`);
      expect(record.addedBy === 'code' && record.approval?.text?.includes(hostId), 'The record does not carry the approval of this link.');
      expect(
        (await linksOf(ctx)).some((/** @type {any} */ l) => l.hostId === hostId),
        `relay.json has no link ${hostId}.`,
      );
      const cli = await cliSession(ctx);
      try {
        const status = await until(
          async () =>
            (await cli.request('host.relayStatus', {})).links.find((/** @type {any} */ l) => l.hostId === hostId && l.relay === 'open'),
          { what: 'B’s relay link to be open', ms: 20_000 },
        );
        const clients = (await cli.request('host.clients', {})).clients;
        expect(
          clients.some((/** @type {any} */ c) => c.fingerprint === fingerprint && c.kind === 'controller'),
          'host.clients does not list A.',
        );
        return `controller "${record.name}" added by code with its approval; relay link ${hostId} (relay ${status.relay}, session ${status.session})`;
      } finally {
        cli.close();
      }
    },
  },
  {
    id: 'CP5',
    title: 'CP A runs a chat turn on B’s fake ACP agent through the relay',
    async run(ctx) {
      const { id } = paired(ctx);
      const started = Date.now();
      const c = await cp(ctx).controller.connect(id, { tap: ctx.trace?.tapFor() });
      expect(c, 'A’s relay tunnel to B did not come up.');
      cp(ctx).conn = c;
      const reply = await turn(ctx, c, 40, 'hello from Mac A');
      return `reply "${reply}" in ${Date.now() - started} ms over the relay tunnel (no SSH path)`;
    },
  },
  {
    id: 'CP6',
    title:
      'CP Allow connections off: A’s live connection is dropped, A is refused at auth (connections_off), B makes no code; on again, A gets back in',
    async run(ctx) {
      const { id } = paired(ctx);
      const live = cp(ctx).conn;
      expect(live, 'A has no live connection to B (CP5 failed).');
      // a second desktop identity, not this app's: paired while connections are on, kept out while they are off
      const other = ctx.deps.loadIdentity(`${ctx.outDir}/identity-2.json`, ctx.deps.keySafe);
      const cli = await cliSession(ctx);
      try {
        await cli.request('host.clientAdd', { publicKey: other.publicKey, kind: 'desktop', name: 'Second desktop (accept)' });
      } finally {
        cli.close();
      }
      const off = await switchConnections(ctx, false);
      const dropped = await within(
        live.closed.then(() => true),
        10_000,
      );
      expect(dropped, 'A’s live connection stayed open after connections went off.');
      const refused = await attempt(ctx, id, 20_000);
      expect(refused === 'refused (connections_off)', `With connections off A got: ${refused}.`);
      const made = await offerOrRefusal(ctx);
      expect(made === 'connections_off', `With connections off the offer got ${made}.`);
      const own = await session(ctx);
      try {
        expect((await own.request('status')).running, 'This app’s own client got no status while connections were off.');
      } finally {
        own.close();
      }
      const second = connect(ctx);
      const kept = await ctx.deps
        .authenticate((/** @type {string} */ m, /** @type {object} */ p) => second.request(m, p), other)
        .then(
          () => 'let in',
          (/** @type {any} */ e) => e.code,
        );
      second.close();
      expect(kept === 'connections_off', `With connections off a second desktop got: ${kept}.`);
      await switchConnections(ctx, true);
      await removeClient(ctx, other.keyId);
      const c = await cp(ctx).controller.connect(id, { tap: ctx.trace?.tapFor() });
      expect(c, 'A’s relay tunnel did not come up again after connections went on.');
      cp(ctx).conn = c;
      const reply = await turn(ctx, c, 41, 'back in');
      return `off (${off.cancelled} offers ended): the live connection was dropped, A ${refused}, the offer was refused (${made}), this app's own client stayed in, a second desktop got ${kept}; on: A back in, reply "${reply}"`;
    },
  },
  {
    id: 'CP7',
    title:
      'CP Revoking A on B ends its access: its connection closes, its record goes, its link is kept as a tombstone, and its next try hears it was removed',
    async run(ctx) {
      const { id, fingerprint, hostId } = paired(ctx);
      expect(await removeClient(ctx, fingerprint), 'B did not remove A.');
      const open = cp(ctx).conn;
      const closed = open
        ? await within(
            open.closed.then(() => true),
            10_000,
          )
        : 'none';
      expect(closed !== false, 'A’s open connection stayed open after the revoke.');
      await until(async () => !(await controllersOf(ctx))[fingerprint], { what: 'the controller record to go', ms: 10_000 });
      const again = await attempt(ctx, id, 10_000);
      expect(again !== 'connected', 'A could still connect and authenticate after the revoke.');
      expect(again === 'refused (unknown_client, link removed)', `A's next try was not told it was removed: ${again}.`);
      // B keeps A's relay link as a tombstone (#5747): retired in relay.json, which is what told A's next try that it was removed
      await until(async () => (await linksOf(ctx)).some((/** @type {any} */ l) => l.hostId === hostId && typeof l.retiredAt === 'number'), {
        what: 'the relay link to be kept as a tombstone',
        ms: 10_000,
      });
      return `the open connection ${closed === true ? 'closed' : 'was not open'}; controllers.json no longer names A, relay.json keeps its link as a tombstone; A's next try: ${again}`;
    },
  },
  {
    id: 'CP8',
    title: 'CP Wrong code: A says the code did not work, B never asks, nobody is added',
    async run(ctx) {
      const before = await controllersOf(ctx);
      const o = await offer(ctx);
      try {
        const got = await cp(ctx).controller.addByCode(wrongCode(o.code));
        expect(!got.ok && got.code === 'bad_code', `A typed a wrong code and got ${JSON.stringify(got)}.`);
        const end = await endOf(o.cli, o.offerId, ['expired', 'waiting', 'used_up', 'failed']);
        expect(!o.cli.events.some(phaseOf(o.cli, o.offerId, 'confirm')), 'B asked the person about a wrong code.');
        const after = await controllersOf(ctx);
        expect(Object.keys(after).length === Object.keys(before).length, 'A controller was added by a wrong code.');
        return `A: "${got.cause}"; B's offer went to ${end} without asking; no controller added`;
      } finally {
        // the offer is its connection's: closing it ends whatever is left of the offer
        o.cli.close();
      }
    },
  },
  {
    id: 'CP9',
    title: 'CP Deny: B says no, A is told so, nobody is added',
    async run(ctx) {
      const o = await offer(ctx);
      try {
        const typed = cp(ctx).controller.addByCode(o.code);
        await o.cli.waitFor(phaseOf(o.cli, o.offerId, 'confirm'), CONFIRM_WAIT_MS);
        const answered = await o.cli.request('host.codePair.answer', { offerId: o.offerId, accept: false });
        expect(answered.accepted === false, `B's no was taken as ${JSON.stringify(answered)}.`);
        const got = await typed;
        expect(!got.ok && got.code === 'denied', `A was told ${JSON.stringify(got)} after a no.`);
        await o.cli.waitFor(phaseOf(o.cli, o.offerId, 'denied'), 10_000);
        expect(Object.keys(await controllersOf(ctx)).length === 0, 'A controller is on B after a no.');
        return `A: "${got.cause}"; B's offer ended denied; no controller`;
      } finally {
        o.cli.close();
      }
    },
  },
  {
    id: 'CP10',
    title: 'CP Expiry: a code nobody typed runs out on B, and typing it later does not work',
    async run(ctx) {
      const o = await offer(ctx);
      try {
        cp(ctx).relay.skip(OFFER_PAST_MS);
        const end = await endOf(o.cli, o.offerId, ['expired', 'cancelled', 'failed'], 20_000);
        expect(end === 'expired', `B's offer ended ${end}, not expired.`);
        const got = await cp(ctx).controller.addByCode(o.code);
        expect(!got.ok && got.code === 'bad_code', `A typed a code that ran out and got ${JSON.stringify(got)}.`);
        return `B's offer expired once the relay's five minutes passed; A typing it later: "${got.cause}"`;
      } finally {
        o.cli.close();
      }
    },
  },
];

/** What CP0 made goes, whatever the steps did: A's connection and paths, the bridge, the relay, and the flag in the Host's plist. Answers a line for the report when the flag could not be taken out (else nothing). @param {any} ctx @returns {Promise<string>} */
export async function finishCodePair(ctx) {
  const s = ctx.state.cp;
  if (!s) return '';
  s.conn?.close();
  s.controller?.close();
  await s.bridge?.close();
  await s.relay?.close();
  try {
    await setHostEnv(ctx, { MOPILOT_HOST_CODE_PAIR: null });
    return '';
  } catch (error) {
    return `\n**Code pairing cleanup:** MOPILOT_HOST_CODE_PAIR could not be taken out of the Host's plist (${/** @type {Error} */ (error).message}); the uninstall removes the plist unless --keep.\n`;
  }
}
