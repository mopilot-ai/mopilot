// Milestone MOMO (`--milestone MOMO`): MoMo's home on a real Host in a VM, over the wire the apps use (host.momo*): grant, home start, the main chat and a turn on the fake agent, the day's brief, the reads the screens make, and a begun move that is cancelled and one that is reclaimed. A step that needs a piece no wire call can reach on one machine (a Google source, a second Host) says SKIP with the reason, never a pass.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, session, until } from '../steps.mjs';
import { rpc } from './common.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const HOME = { homeId: 'home-accept-0001', name: 'accept-host' };

/** The error text of a refused request, or null when it was served. @param {any} ctx @param {string} method @param {any} [params] */
async function refusal(ctx, method, params) {
  try {
    await rpc(ctx, method, params);
    return null;
  } catch (e) {
    return String(/** @type {any} */ (e)?.message ?? e);
  }
}

/** The files a test-entry run needs beside the installed Host: the entry, the fake agent and the seeds, each with every relative module it loads. @param {string[]} entries */
function closure(entries) {
  const seen = new Set();
  const load = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"](\.[^'"]+)['"]/g;
  const visit = (/** @type {string} */ rel) => {
    if (seen.has(rel) || !fs.existsSync(path.join(ROOT, rel))) return;
    seen.add(rel);
    for (const m of fs.readFileSync(path.join(ROOT, rel), 'utf8').matchAll(load))
      visit(path.relative(ROOT, path.resolve(ROOT, path.dirname(rel), m[1])));
  };
  for (const e of entries) visit(e);
  return [...seen];
}

/** Switches the installed Host's service to the test entry (scripts/host-test/serve.mjs, MoMo's brain is the scripted agent, the seeds plant a fake Gmail), then waits for it. Only the VM's own service is changed. @param {any} ctx */
async function testEntry(ctx) {
  if (ctx.state.testEntry) return ctx.state.testEntry;
  const V = (await ctx.m.run('ls -d "$HOME"/.mopilot-host/versions/* | head -1')).stdout.trim();
  const seedDir = `${ctx.state.dataDir}/momo-seed`;
  // one tar stream, not a command per file: hundreds of `tart exec` calls in a row bring the VM down
  const files = closure(['scripts/host-test/serve.mjs', 'scripts/host-test/momoSeeds.mjs', 'tests/fixtures/fake-acp-agent.mjs']);
  const archive = execFileSync('tar', ['--no-xattrs', '-czf', '-', '-C', ROOT, ...files], {
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  });
  await ctx.m.run(`tar -xzf - -C "${V}"`, archive);
  await ctx.m.run(
    `mkdir -p "${seedDir}" && printf '%s' '[{"threadId":"t-ana-1","from":"Ana <ana@acme.com>","subject":"Contract: yes or no today","body":"Can you confirm the contract today?"}]' > "${seedDir}/mail.json"`,
  );
  const node = (await ctx.m.run('ls -d "$HOME"/.mopilot-host/runtime/*/bin/node | head -1')).stdout.trim();
  const unit = `[Service]\nExecStart=\nExecStart="${node}" "${V}/scripts/host-test/serve.mjs" serve --data-dir "${ctx.state.dataDir}" --seeds "${V}/scripts/host-test/momoSeeds.mjs"\nEnvironment=MOMO_SEED_DIR=${seedDir}\nEnvironment=MOMO_NOTICE_MODE=tell_now\nEnvironment=MOMO_NOTICE_EVERY_MS=0\n`;
  await ctx.m.run(
    'mkdir -p "$HOME/.config/systemd/user/mopilot-host.service.d" && cat > "$HOME/.config/systemd/user/mopilot-host.service.d/momo-test.conf"',
    Buffer.from(unit),
  );
  await ctx.m.run('systemctl --user daemon-reload && systemctl --user restart mopilot-host');
  const up = await until(
    async () => {
      try {
        await rpc(ctx, 'host.momoStatus', {});
        return true;
      } catch {
        return null;
      }
    },
    { what: 'the test-entry Host to answer', every: 1000, ms: 60_000 },
  );
  expect(up, 'the test-entry Host never answered');
  ctx.state.testEntry = { V, seedDir };
  return ctx.state.testEntry;
}

export const MOMO_STEPS = [
  {
    id: 'MO1',
    title: 'MOMO/1 No grant: host.momoStatus is unknown; a grant and a start make a running home at epoch 1',
    async run(ctx) {
      ctx.state.since = (await ctx.m.run("date '+%Y-%m-%d %H:%M:%S'")).stdout.trim();
      const before = await refusal(ctx, 'host.momoStatus', {});
      expect(before && /Unknown request/.test(before), `host.momoStatus without a grant answered: ${before}`);
      const g = await rpc(ctx, 'host.momoGrant', { account: 'accept-account', features: ['momo'] });
      expect(g.granted === true, `host.momoGrant answered ${JSON.stringify(g)}`);
      const s = await rpc(ctx, 'host.momoHomeStart', HOME);
      expect(s.home?.leaseEpoch === 1 && s.home?.state === 'running', `home start answered ${JSON.stringify(s).slice(0, 300)}`);
      const st = await rpc(ctx, 'host.momoStatus', {});
      expect(st.home?.state === 'running', `status after start: ${JSON.stringify(st).slice(0, 300)}`);
      return `grant ok; home ${HOME.homeId} running at epoch ${s.home.leaseEpoch}`;
    },
  },
  {
    id: 'MO2',
    title: 'MOMO/2 The main chat is made on Claude Code and a turn reaches an end: a reply, or the real cause it could not run',
    async run(ctx) {
      const made = await rpc(ctx, 'host.momoChat', { harness: 'claude' }).catch((/** @type {any} */ e) => ({
        error: String(e?.message ?? e),
      }));
      if (made.error && /not installed|not signed in/i.test(made.error))
        return {
          skip: `the machine has no signed-in Claude Code, and no fake exists for MoMo's brain (the fake ACP agent is refused by design): the Host said "${made.error}"`,
        };
      expect(!made.error, `host.momoChat refused Claude Code: ${made.error}`);
      const chatId = made.chatId ?? made.chat?.chatId;
      expect(typeof chatId === 'string', `host.momoChat answered ${JSON.stringify(made).slice(0, 300)}`);
      ctx.state.momoChat = chatId;
      const c = await session(ctx);
      try {
        await c.request('chat.subscribe', { chatId, epoch: 1, fromRev: 0 });
        const key = 'key-accept0001';
        const sent = await c
          .request('chat.send', { chatId, epoch: 1, key, text: 'hello MoMo' })
          .catch((/** @type {any} */ e) => ({ error: String(e?.message ?? e) }));
        if (sent.error && /not installed|not signed in/i.test(sent.error))
          return {
            skip: `the machine has no signed-in Claude Code, and no fake exists for MoMo's brain (the fake ACP agent is refused by design): the Host said "${sent.error}"`,
          };
        expect(!sent.error, `chat.send on MoMo's chat refused: ${sent.error}`);
        // the Host has no Claude login, so the turn ends with its real cause (or a reply when a login exists)
        const end = await c.waitFor(
          (/** @type {any} */ e) =>
            e.chatId === chatId &&
            (e.frame?.item?.t === 'assistant' || e.frame?.item?.t === 'error' || e.frame?.item?.event?.kind === 'turnEnd'),
          30_000,
        );
        const turn = await rpc(ctx, 'host.momoTurn', { turnId: key });
        return `chat ${chatId}; turn ${key} is ${turn.state}; the stream ended with ${JSON.stringify(end.frame.item).slice(0, 220)}`;
      } finally {
        c.close();
      }
    },
  },
  {
    id: 'MO3',
    title: 'MOMO/3 The scheduler runs with the home: host.momoBriefNow fires the brief and host.momoStatus says what the day did',
    async run(ctx) {
      const before = await rpc(ctx, 'host.momoStatus', {});
      const r = await rpc(ctx, 'host.momoBriefNow', {}).catch((/** @type {any} */ e) => ({ error: String(e?.message ?? e) }));
      expect(!r.error, `host.momoBriefNow refused: ${r.error}`);
      const after = await until(
        async () => {
          const s = await rpc(ctx, 'host.momoStatus', {});
          return JSON.stringify(s) !== JSON.stringify(before) ? s : null;
        },
        { what: 'the status to change after the brief', every: 500, ms: 30_000 },
      );
      return `brief answered ${JSON.stringify(r).slice(0, 160)}; status changed (${JSON.stringify(after.daily ?? after).slice(0, 200)})`;
    },
  },
  {
    id: 'MO4',
    title: 'MOMO/4 The reads the screens make are served: cards, notes, rules, memory, notices',
    async run(ctx) {
      const reads = /** @type {[string, any][]} */ ([
        ['host.momoCards', {}],
        ['host.momoNotes', {}],
        ['host.momoRules', {}],
        ['host.momoMemory', { op: 'list' }],
        ['host.momoNotice', { op: 'cards' }],
      ]);
      for (const [m, p] of reads) {
        const e = await refusal(ctx, m, p);
        expect(e === null, `${m} refused: ${e}`);
      }
      return `${reads.length} reads served`;
    },
  },
  {
    id: 'MO6',
    title: 'MOMO/6 A move begun is fenced: the home reads as moving, Cancel puts the same epoch back to running',
    async run(ctx) {
      const moveId = 'move-accept0001';
      const begun = await rpc(ctx, 'host.momoMove', { op: 'begin', moveId });
      const moving = await rpc(ctx, 'host.momoStatus', {});
      expect(moving.home?.state === 'moving', `status during a move: ${JSON.stringify(moving.home).slice(0, 200)}`);
      await rpc(ctx, 'host.momoMove', { op: 'cancel', moveId });
      const back = await rpc(ctx, 'host.momoStatus', {});
      expect(back.home?.state === 'running' && back.home?.leaseEpoch === 1, `after Cancel: ${JSON.stringify(back.home).slice(0, 200)}`);
      return `begin answered ${JSON.stringify(begun).slice(0, 120)}; Cancel put epoch ${back.home.leaseEpoch} back to running`;
    },
  },
  {
    id: 'MO7',
    title: 'MOMO/7 Reclaim: an owner who confirms takes a stuck home back at a higher epoch',
    async run(ctx) {
      const moveId = 'move-accept0002';
      await rpc(ctx, 'host.momoMove', { op: 'begin', moveId });
      const r = await rpc(ctx, 'host.momoMove', { op: 'reclaim', moveId, ownerConfirmed: true, target: 'unreachable' });
      const st = await rpc(ctx, 'host.momoStatus', {});
      expect(st.home?.state === 'running' && st.home.leaseEpoch > 1, `after Reclaim: ${JSON.stringify(st.home).slice(0, 200)}`);
      return `reclaim answered ${JSON.stringify(r).slice(0, 120)}; home running at epoch ${st.home.leaseEpoch}`;
    },
  },
];

export const MOMO_TEST_STEPS = [
  {
    id: 'MO2t',
    title:
      'MOMO/2t The main chat takes a turn on the scripted brain (test entry only): a reply arrives and host.momoTurn reads it as settled',
    async run(ctx) {
      await testEntry(ctx);
      const made = await rpc(ctx, 'host.momoChat', { harness: 'acp:scripted' });
      const chatId = made.chatId ?? made.chat?.chatId;
      expect(typeof chatId === 'string', `host.momoChat answered ${JSON.stringify(made).slice(0, 300)}`);
      ctx.state.momoChatId = chatId;
      const c = await session(ctx);
      try {
        await c.request('chat.subscribe', { chatId, epoch: 1, fromRev: 0 });
        const key = 'key-accept0002';
        await c.request('chat.send', { chatId, epoch: 1, key, text: 'hello MoMo' });
        const reply = await c.waitFor((/** @type {any} */ e) => e.chatId === chatId && e.frame?.item?.t === 'assistant', 30_000);
        const turn = await until(
          async () => {
            const t = await rpc(ctx, 'host.momoTurn', { turnId: key });
            return t.state && t.state !== 'unknown' ? t : null;
          },
          { what: 'host.momoTurn to know the turn', every: 500 },
        );
        return `chat ${chatId}; reply ${JSON.stringify(reply.frame.item).slice(0, 120)}; turn ${key} is ${turn.state}`;
      } finally {
        c.close();
      }
    },
  },
  {
    id: 'MO5a',
    title: 'MOMO/5a A planted mail from Ana becomes a notice matter (fake Gmail, scripted model; the mode is tell-now)',
    async run(ctx) {
      await testEntry(ctx);
      const got = await until(
        async () => {
          const d = await rpc(ctx, 'host.momoNotice', { op: 'decisions' });
          return d.decisions?.length ? d : null;
        },
        { what: 'a notice decision for the planted mail', every: 1000, ms: 45_000 },
      );
      const cards = await rpc(ctx, 'host.momoNotice', { op: 'cards' });
      return `${got.decisions.length} decision(s): ${JSON.stringify(got.decisions[0]).slice(0, 220)}; notice cards: ${JSON.stringify(cards).slice(0, 200)}`;
    },
  },
  {
    id: 'MO5b',
    title: 'MOMO/5b A task on a basic agent (the scripted one) is refused with the reason: it cannot be held to asking first',
    async run(ctx) {
      await testEntry(ctx);
      const st = await rpc(ctx, 'host.momoStatus', {});
      const created = await rpc(ctx, 'host.momoTasks', {
        op: 'create',
        title: 'Say hello',
        doneMeans: 'The agent has said hello.',
        where: { machineId: st.home.homeId, harness: 'acp:scripted' },
      });
      // the product rule: a task nobody can hold to "asking first" does not run on a basic agent, and it says so; the positive task run needs a real signed-in Claude Code or Codex (not verified here)
      const said = JSON.stringify(created);
      expect(
        /can't be limited to asking first\. Pick Claude Code or Codex\./.test(said) &&
          (created.code === 'refused' || created.item?.state === 'failed'),
        `host.momoTasks create on a basic agent answered ${said.slice(0, 400)}`,
      );
      return `refused as the rule says (${created.item ? `task ${created.item.state}` : 'create refused'}): ${said.match(/[A-Za-z]+ can't be limited to asking first\. Pick Claude Code or Codex\./)?.[0]}. A task that runs and settles needs a real signed-in Claude Code or Codex: not verified`;
    },
  },
  {
    id: 'MO5c',
    title:
      'MOMO/5c A card the gate raised (the gate seed) is listed, approved with the approval.send intent, and gone from the waiting list',
    async run(ctx) {
      await testEntry(ctx);
      const listed = await until(
        async () => {
          const c = await rpc(ctx, 'host.momoCards', {});
          return c.cards?.some((/** @type {any} */ x) => JSON.stringify(x).includes('seed message')) ? c : null;
        },
        { what: 'the seed card', every: 1000, ms: 30_000 },
      );
      const card = listed.cards.find((/** @type {any} */ x) => JSON.stringify(x).includes('seed message'));
      // the owner's tap on the card's button: the approval intent through the home's registry (a paired device with a live grant)
      const r = await rpc(ctx, 'host.momoLaneIntent', { intent: { kind: 'approval.send', id: card.id } });
      expect(r.ok === true, `approval.send answered ${JSON.stringify(r).slice(0, 300)}`);
      const after = await rpc(ctx, 'host.momoCards', {});
      expect(
        !(after.cards ?? []).some((/** @type {any} */ x) => x.id === card.id && x.status === 'pending'),
        `the card is still waiting: ${String(JSON.stringify((after.cards ?? []).find((/** @type {any} */ x) => x.id === card.id)))
          .replace(/"(body|fields|attachments|recipients)":(\[[^\]]*\]|"[^"]*"),?/g, '')
          .slice(0, 600)}`,
      );
      return `card ${card.id} (${card.summary ?? ''}) approved with the approval.send intent (host.momoLaneIntent): ${JSON.stringify(r).slice(0, 160)}`;
    },
  },
  {
    id: 'MO9',
    title:
      'MOMO/9 A Host killed while an allowed action runs: after the restart the open intent is recorded as uncertain, with a cut-short row',
    async run(ctx) {
      await testEntry(ctx);
      const listed = await until(
        async () => {
          const c = await rpc(ctx, 'host.momoCards', {});
          return c.cards?.find((/** @type {any} */ x) => JSON.stringify(x).includes('hanging message') && x.status === 'pending') ?? null;
        },
        { what: `the hanging card (cards: ${JSON.stringify(await rpc(ctx, 'host.momoCards', {})).slice(0, 700)})`, every: 1000, ms: 8_000 },
      );
      const allowed = await rpc(ctx, 'host.momoLaneIntent', { intent: { kind: 'approval.send', id: listed.id } });
      expect(allowed.ok === true, `approval.send answered ${JSON.stringify(allowed).slice(0, 300)}`);
      // the action runs now (it never ends): the card says it is in use, and its intent line is open in the audit log
      await until(
        async () =>
          (await rpc(ctx, 'host.momoCards', {})).cards?.some((/** @type {any} */ x) => x.id === listed.id && x.status === 'consumed'),
        {
          what: `the allowed action to start (the card: ${JSON.stringify(
            (await rpc(ctx, 'host.momoCards', {})).cards?.find((/** @type {any} */ x) => x.id === listed.id),
          )
            .replace(/"(body|fields|attachments|recipients)":(\[[^\]]*\]|"[^"]*"),?/g, '')
            .slice(0, 500)})`,
          every: 500,
          ms: 20_000,
        },
      );
      const before = (await ctx.m.run('systemctl --user show -p MainPID --value mopilot-host')).stdout.trim();
      await ctx.m.run('systemctl --user kill -s KILL mopilot-host');
      const up = await until(
        async () => {
          const pid = (await ctx.m.run('systemctl --user show -p MainPID --value mopilot-host')).stdout.trim();
          if (!pid || pid === '0' || pid === before) return null;
          await rpc(ctx, 'host.momoStatus', {});
          return pid;
        },
        { what: 'the Host to come back after SIGKILL', every: 1000, ms: 90_000 },
      );
      const cut = await until(
        async () => {
          const r = await rpc(ctx, 'host.momoRows', {});
          return (r.rows ?? []).find((/** @type {any} */ x) => String(x.id).startsWith('cutshort:')) ?? null;
        },
        { what: 'a cut-short row', every: 1000, ms: 30_000 },
      );
      const cards = await rpc(ctx, 'host.momoCards', {});
      const mine = (cards.cards ?? []).find((/** @type {any} */ x) => x.id === listed.id);
      expect(
        /cut short|uncertain|may or may not/i.test(JSON.stringify(cut)),
        `the row does not say the action was cut short: ${JSON.stringify(cut).slice(0, 300)}`,
      );
      ctx.state.cutRow = cut.id;
      return `Host pid ${before} killed with SIGKILL while the allowed action ran; pid ${up} came back; row ${cut.id}: ${JSON.stringify(cut).slice(0, 260)}; the card after: ${JSON.stringify(mine ?? null).slice(0, 220)}`;
    },
  },
  {
    id: 'MO8',
    title: 'MOMO/8 Two Hosts: a move from this Host to a second one on the same machine completes, and the old home is fenced',
    async run(ctx) {
      const { moveHome } = await import('../../../shared/momoMove.mjs');
      const { V } = await testEntry(ctx);
      const dataB = '$HOME/momo-b';
      const node = (await ctx.m.run('ls -d "$HOME"/.mopilot-host/runtime/*/bin/node | head -1')).stdout.trim();
      await ctx.m.run(`systemctl --user stop 'momo-host-b*' 2>/dev/null; rm -rf ${dataB}; mkdir -p ${dataB}`);
      await ctx.m.run(
        `systemd-run --user --unit=momo-host-b-${ctx.nonce} --collect "${node}" "${V}/scripts/host-test/serve.mjs" serve --data-dir ${dataB}`,
      );
      const base = (await ctx.m.run(`echo ${dataB}`)).stdout.trim();
      /** the same run, aimed at the second Host */
      const B = { ...ctx, state: { ...ctx.state, socket: `${base}/host.sock`, dataDir: base } };
      const code = await until(
        async () => {
          const log = (
            await ctx.m.run(
              `journalctl --user -u momo-host-b-${ctx.nonce} --no-pager -o cat 2>&1 | grep -o "Pairing code: [A-Za-z0-9-]*" | tail -1`,
            )
          ).stdout;
          return log.replace('Pairing code: ', '').trim() || null;
        },
        { what: 'the second Host to print a pairing code', every: 1000, ms: 60_000 },
      );
      const c = await (await import('../steps.mjs')).connect(B);
      let bId = '';
      try {
        bId = (await ctx.deps.pairWith((/** @type {string} */ m, /** @type {object} */ p) => c.request(m, p), ctx.state.identity, code))
          .hostId;
      } finally {
        c.close();
      }
      expect(typeof bId === 'string' && bId, 'the second Host gave no host id');
      const grant = await rpc(B, 'host.momoGrant', { account: 'accept-account', features: ['momo'] });
      expect(grant.granted === true, `the second Host's grant: ${JSON.stringify(grant)}`);
      const wire = (/** @type {any} */ x) => ({
        call: (/** @type {string} */ op, /** @type {object} */ p = {}) => rpc(x, 'host.momoMove', { op, ...p }),
      });
      const rowsBefore = (await rpc(ctx, 'host.momoRows', {})).rows ?? [];
      const epochBefore = (await rpc(ctx, 'host.momoStatus', {})).home.leaseEpoch;
      const steps = /** @type {string[]} */ ([]);
      const moved = /** @type {any} */ (
        await moveHome({
          moveId: 'move-accept0008',
          from: wire(ctx),
          to: wire(B),
          target: { homeId: bId, name: 'accept-host-b' },
          fromName: HOME.name,
          step: (/** @type {string} */ x) => steps.push(x),
        })
      );
      expect(moved.ok === true, `the move answered ${JSON.stringify(moved).slice(0, 400)} after ${steps.join(',')}`);
      expect(moved.leaseEpoch === epochBefore + 1, `the new home runs at epoch ${moved.leaseEpoch}, the old one was at ${epochBefore}`);
      const onB = await rpc(B, 'host.momoStatus', {});
      expect(onB.home?.state === 'running', `the second Host after the move: ${JSON.stringify(onB.home).slice(0, 200)}`);
      const onA = await rpc(ctx, 'host.momoStatus', {});
      expect(onA.home?.state !== 'running', `the old Host still says it runs: ${JSON.stringify(onA.home).slice(0, 200)}`);
      // the fence: every write the old Host is asked for is refused, with the word of where MoMo went
      /** @type {Record<string, string>} */
      const outcome = {};
      const attempt = async (/** @type {string} */ what, /** @type {() => Promise<any>} */ go) => {
        outcome[what] = await go().then(
          (/** @type {any} */ v) =>
            v === 'not-home'
              ? 'refused: not-home'
              : v?.ok === false
                ? `refused: ${String(v.cause).slice(0, 80)}`
                : `ACCEPTED ${JSON.stringify(v).slice(0, 110)}`,
          (/** @type {any} */ e) => `refused ${e?.code ?? ''}: ${String(e?.message ?? e).slice(0, 80)}`,
        );
      };
      await attempt('turn', async () => {
        const chat = ctx.state.momoChatId;
        const k = await session(ctx);
        try {
          return await k.request('chat.send', { chatId: chat, epoch: 1, key: 'key-fenced0001', text: 'after the move' });
        } finally {
          k.close();
        }
      });
      await attempt('lane intent', () => rpc(ctx, 'host.momoLaneIntent', { intent: { kind: 'approval.deny', id: 'none' } }));
      await attempt('brief now', () => rpc(ctx, 'host.momoBriefNow', {}));
      await attempt('prefs', () => rpc(ctx, 'host.momoPrefs', { brief: { zone: 'UTC' } }));
      await attempt('new chat', () => rpc(ctx, 'host.momoChat', { harness: 'acp:scripted' }));
      await attempt('notice', () => rpc(ctx, 'host.momoNotice', { op: 'cards' }));
      const must = ['turn', 'lane intent', 'brief now', 'prefs', 'new chat', 'notice'].filter((k) => outcome[k].startsWith('ACCEPTED'));
      expect(must.length === 0, `the old Host took a write after the move: ${JSON.stringify(outcome)}`);
      const refused = outcome;
      const revoke = (
        await ctx.m.run(
          `journalctl --user -u mopilot-host --since "${ctx.state.since}" --no-pager -o cat 2>&1 | grep -c "could not settle a Google revoke" || true`,
        )
      ).stdout.trim();
      outcome['google revoke log lines'] = revoke;
      expect(revoke === '0', `the Host log has ${revoke} line(s) "could not settle a Google revoke"`);
      ctx.state.moved = { B, rowsBefore, bId };
      return `moved at epoch ${moved.leaseEpoch} through ${steps.join(', ')}; old home ${onA.home?.state}${onA.home?.movedTo ? ` (moved to ${onA.home.movedTo.name})` : ''}; refused on the old Host: ${JSON.stringify(refused).slice(0, 500)}`;
    },
  },
  {
    id: 'MO10',
    title: 'MOMO/10 What was written on the old Host is readable on the new one after the move, and the new home takes a chat of its own',
    async run(ctx) {
      const m = ctx.state.moved;
      expect(m, 'MO8 did not move the home, so there is nothing to read');
      const after = (await rpc(m.B, 'host.momoRows', {})).rows ?? [];
      const ids = new Set(after.map((/** @type {any} */ r) => r.id));
      const missing = m.rowsBefore.filter((/** @type {any} */ r) => !ids.has(r.id)).map((/** @type {any} */ r) => r.id);
      expect(m.rowsBefore.length > 0, 'the old Host had no rows to carry');
      expect(missing.length === 0, `rows written on the old Host are missing on the new one: ${missing.join(', ')}`);
      const chat = await rpc(m.B, 'host.momoChat', { harness: 'acp:scripted' });
      expect(chat.chatId ?? chat.chat?.chatId, `the new home made no chat: ${JSON.stringify(chat).slice(0, 200)}`);
      return `${m.rowsBefore.length} row(s) written on the old Host are readable on the new one (${m.rowsBefore
        .map((/** @type {any} */ r) => r.id)
        .join(', ')
        .slice(0, 200)}); the new home made its own chat ${chat.chatId ?? chat.chat?.chatId}`;
    },
  },
];
