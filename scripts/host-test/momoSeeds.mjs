// TEST ONLY: the seeds the real-Host VM run (scripts/host-accept --milestone MOMO) hands to scripts/host-test/serve.mjs: a fake Gmail the notice service reads (the mail comes from a JSON file the run writes), a scripted reading model, a quiet-hours-free day, and a ticker that runs the notice pass every second. Nothing the shipped Host reaches imports this file (tests/hostTestBrain.invariant.test.ts).
import fs from 'node:fs';
import path from 'node:path';
import { createMemoryVersionStore } from '../../shared/momoNotice/memoryStore.ts';

/** The mail the run plants: `<MOMO_SEED_DIR>/mail.json`, an array of `{ threadId, from, subject, body }`. @param {string} dir */
const planted = (dir) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'mail.json'), 'utf8'));
  } catch {
    return [];
  }
};

/** @param {any} home @param {{ env: NodeJS.ProcessEnv }} ctx */
export default async function seeds(home, { env }) {
  const dir = env.MOMO_SEED_DIR ?? '/tmp';
  const log = (/** @type {string} */ line) => fs.appendFileSync(path.join(dir, 'seeds.log'), `${new Date().toISOString()} ${line}\n`);
  log('seeds: start');
  try {
    await home.prefs.change({ quietHours: null, brief: { zone: 'UTC' } });
  } catch (error) {
    log(`prefs: ${/** @type {any} */ (error)?.message}`);
  }
  const versions = createMemoryVersionStore();
  const mails = () =>
    Object.fromEntries(
      planted(dir).map((/** @type {any} */ m) => [
        m.threadId,
        {
          id: `m-${m.threadId}`,
          threadId: m.threadId,
          from: m.from ?? 'Ana <ana@acme.com>',
          to: ['me@example.com'],
          cc: [],
          subject: m.subject ?? `Subject ${m.threadId}`,
          date: new Date(Date.now() - 60_000).toISOString(),
          headers: { 'Authentication-Results': 'mx.google.com; dmarc=pass header.from=acme.com' },
          labels: ['INBOX'],
          body: m.body ?? 'Please confirm today.',
        },
      ]),
    );
  const client = {
    listThreads: async () => ({ threadIds: Object.keys(mails()) }),
    getThreadMeta: async (/** @type {string} */ id) => {
      const m = mails()[id];
      return { id, messages: [{ id: m.id, internalDate: String(Date.parse(m.date)), labelIds: m.labels }] };
    },
    getMail: async (/** @type {string} */ id) => mails()[id] ?? null,
    listEvents: async () => ({ events: [] }),
    calendarEtag: async () => 'e1',
  };
  home.provide('google', {
    reader: async () => ({ client, versions }),
    status: async () => ({ kind: 'connected_read_only', email: 'me@example.com', connectedAt: 1 }),
  });
  const notice = home.service('notice');
  notice.setModel({
    name: 'scripted',
    complete: async () => JSON.stringify({ verdict: 'tell_now', reason: 'Ana needs a yes today.', matterKey: 'gmail:x' }),
  });
  // the done-means check of a task: MoMo's brain, scripted to say the work is done (the fake agent's echo is not JSON, so the real brain path cannot answer it)
  if (home.seams)
    home.seams.askModel = async () => JSON.stringify({ met: true, reason: 'The agent said hello.', checked: 'the agents report' });
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const r = await notice.tick();
      if (r?.did || r?.decisions) log(`tick: ${JSON.stringify(r).slice(0, 200)}`);
    } catch (error) {
      log(`tick failed: ${/** @type {any} */ (error)?.message}`);
    } finally {
      busy = false;
    }
  }, 1000).unref();
  // one pending card, raised the way the gate's own seed does: a send after the chat has read outside content waits for an answer (the run does not return until it is answered, so it is not awaited)
  try {
    const gate = home.service('gate');
    await gate.taintFor('momo-seed').toolResult('outside');
    void gate
      .run(
        {
          chatId: 'momo-seed',
          origin: 'chat',
          tool: 'momo.seed',
          effect: 'send',
          scope: 'seed',
          args: { seed: true },
          summary: 'Send the seed message',
        },
        () => undefined,
      )
      .catch((/** @type {any} */ error) => log(`gate seed run: ${error?.message}`));
  } catch (error) {
    log(`gate seed: ${/** @type {any} */ (error)?.message}`);
  }
  // a second card whose action never ends once it is allowed: the first call raises the card; when the owner has allowed it, the call the chat would make next spends it (`resume`) and starts the action. A Host stopped while that action runs leaves an open intent, which the next start must record as uncertain (the run's MO9)
  try {
    const gate = home.service('gate');
    await gate.taintFor('momo-seed-hang').toolResult('outside');
    const request = {
      chatId: 'momo-seed-hang',
      origin: 'chat',
      tool: 'momo.hang',
      effect: 'send',
      scope: 'seed-hang',
      args: { hang: true },
      summary: 'Send the hanging message',
    };
    const first = await gate.run(request, () => undefined);
    const cardId = first?.card?.id;
    log(`hang: card ${cardId} (${first?.pending ? 'pending' : JSON.stringify(first).slice(0, 80)})`);
    let begun = false;
    let asking = false;
    if (cardId)
      setInterval(async () => {
        if (begun || asking) return;
        asking = true;
        try {
          const card = await gate.card(cardId);
          if (card?.status !== 'allowed') return;
          begun = true;
          log('hang: allowed, the action begins');
          await gate.resume(cardId, request, () => new Promise(() => undefined));
        } catch (error) {
          log(`gate hang resume: ${/** @type {any} */ (error)?.message}`);
        } finally {
          asking = false;
        }
      }, 500).unref();
  } catch (error) {
    log(`gate hang seed: ${/** @type {any} */ (error)?.message}`);
  }
  log('seeds: ready');
}
