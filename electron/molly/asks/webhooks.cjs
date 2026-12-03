// Bot webhooks from the Mac's side: a hook is made for a bot on the account service (web/lib/botHooks.ts), whose secret URL is shown to the owner once; its calls wait there until this Mac picks them up with the account's session, each wakes the bot's automation for that hook (a notice in the intake), and only then is it acknowledged so it is not handed out again. Signed out, nothing is read.

const { noteIgnored } = require('../../ignored.cjs');

const PATH = '/api/desktop/bot-hooks';

const failure = (code, message) => Object.assign(new Error(message), { code });
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** @param {{ api: () => ((pathname: string, init?: object) => Promise<any>) | null }} o the account's authorized call, or null while signed out */
function createHookSource({ api }) {
  async function call(pathname, init = {}) {
    const send = api();
    if (!send) throw failure('signed_out', 'Sign in to MoPilot to use webhooks.');
    const r = await send(pathname, init);
    if (!r) throw failure('signed_out', 'Sign in to MoPilot to use webhooks.');
    /** @type {any} */
    let body = null;
    try {
      body = await r.json();
    } catch (error) {
      // an answer that is not JSON: a refusal says its status below; an accepted one is an error of its own
      if (r.ok) throw error;
      noteIgnored('read why the account service refused a webhook request', error);
    }
    if (!r.ok) throw failure('refused', `The account service refused (${body?.error ?? r.status}).`);
    return body;
  }
  return {
    name: 'webhook',
    /** A new hook for a bot: its id and the URL, which is never shown again. */
    async create(botId, name) {
      const b = await call(PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ botId, name }),
      });
      if (!record(b?.hook) || typeof b.hook.id !== 'string' || typeof b.url !== 'string')
        throw failure('refused', 'The account service did not make the webhook.');
      return { id: b.hook.id, url: b.url };
    },
    async remove(hookId) {
      await call(`${PATH}?id=${encodeURIComponent(hookId)}`, { method: 'DELETE' });
    },
    /** The calls waiting, as notices for the bots' automations. */
    async read() {
      const b = await call(`${PATH}/calls`);
      const notices = (Array.isArray(b?.calls) ? b.calls : [])
        .filter((c) => record(c) && typeof c.id === 'string' && typeof c.hookId === 'string')
        .map((c) => ({
          id: `hook:${c.id}`,
          callId: c.id,
          source: 'webhook',
          event: c.hookId,
          title: `Webhook "${String(c.name ?? '')}" was called`,
          url: null,
          body: String(c.body ?? ''),
        }));
      return { events: [], notices, cursor: null };
    },
    /** The calls that reached their bots. */
    async done(notices) {
      const ids = notices.map((n) => n.callId).filter(Boolean);
      if (ids.length)
        await call(`${PATH}/calls`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids }) });
    },
  };
}

module.exports = { createHookSource };
