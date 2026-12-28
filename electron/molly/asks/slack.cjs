// Requests from Slack: each bot is its own Slack app, connected from this computer over Socket Mode with the tokens its owner pasted (kept sealed in the store). Each message to the app (a channel mention or a direct message) is acknowledged and handed to the intake at once; replies post as the bot in that thread. A dropped connection comes back with growing waits. No Electron imports: the sealing, fetch and WebSocket are injected.

const { slackEvent, isAppToken, isBotToken, isMemberId } = require('../../../shared/molly/slack.mjs');
const { userError } = require('../../../shared/userError.mjs');

const API = 'https://slack.com/api/';
/** The first wait after a dropped connection, doubling up to the longest. */
const RETRY_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;

const failure = (code, message) => Object.assign(new Error(message), { code });

/**
 * @param {{ fetch: (url: string, init: object) => Promise<any>, WebSocket: any, store: () => any, seal: (text: string) => string, unseal: (text: string) => string,
 *           push: (event: object) => Promise<unknown>, onError: (e: Error) => void, onChange?: () => void, missed?: (botId: string) => { channel: string, oldest: string }[],
 *           setTimer?: typeof setTimeout, clearTimer?: typeof clearTimeout }} o `missed`: the direct-message channels to catch up after a dropped connection
 */
function createSlackAsks({
  fetch,
  WebSocket,
  store,
  seal,
  unseal,
  push,
  onError,
  onChange = () => undefined,
  missed = () => [],
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  /** @type {Map<string, { ws: any, timer: any, wait: number, status: { connected: boolean, team: string | null, error: string | null }, closing: boolean, dropped?: boolean }>} */
  const live = new Map();

  async function call(method, token, body = {}) {
    const r = await fetch(`${API}${method}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
    });
    const json = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
    if (!json?.ok) throw new Error(`Slack ${method}: ${json?.error ?? 'failed'}`);
    return json;
  }

  const keyOf = (botId) => `slack:${botId}`;
  /** A bot's saved connection, or null. */
  function saved(botId) {
    const sealed = store()?.setting.get(keyOf(botId));
    if (!sealed) return null;
    try {
      return JSON.parse(unseal(sealed));
    } catch (error) {
      onError(error);
      return null;
    }
  }
  const stateOf = (botId) => {
    let entry = live.get(botId);
    if (!entry)
      live.set(
        botId,
        (entry = { ws: null, timer: null, wait: RETRY_MS, status: { connected: false, team: null, error: null }, closing: false }),
      );
    return entry;
  };

  /** A connection's new state; the pages that show it read it again when it is another one. */
  function set(entry, status) {
    const next = { ...entry.status, ...status };
    const same = Object.entries(next).every(([key, value]) => entry.status[key] === value);
    entry.status = next;
    if (!same) onChange();
  }

  function retry(botId) {
    const entry = stateOf(botId);
    if (entry.closing) return;
    clearTimer(entry.timer);
    entry.timer = setTimer(() => void open(botId).catch(onError), entry.wait);
    entry.timer?.unref?.();
    entry.wait = Math.min(entry.wait * 2, RETRY_MAX_MS);
  }

  /** Opens the bot's Socket Mode connection with its saved tokens. */
  async function open(botId) {
    const conn = saved(botId);
    const entry = stateOf(botId);
    if (!conn) return;
    entry.closing = false;
    let url;
    try {
      url = (await call('apps.connections.open', conn.appToken)).url;
    } catch (error) {
      // the page says why in words; the raw reply goes to the log
      onError(error);
      set(entry, { connected: false, error: userError(error, { who: 'Slack' }) });
      retry(botId);
      return;
    }
    const ws = new WebSocket(url);
    entry.ws = ws;
    ws.addEventListener('message', (m) => {
      let envelope;
      try {
        envelope = JSON.parse(String(m.data));
      } catch {
        return;
      }
      if (envelope.envelope_id) ws.send(JSON.stringify({ envelope_id: envelope.envelope_id }));
      if (envelope.type === 'hello') {
        entry.wait = RETRY_MS;
        set(entry, { connected: true, team: conn.team ?? null, error: null });
        if (entry.dropped) {
          entry.dropped = false;
          void catchUp(botId, conn).catch(onError);
        }
      } else if (envelope.type === 'disconnect') ws.close();
      else if (envelope.type === 'events_api') {
        const event = slackEvent(envelope.payload, { botUserId: conn.botUserId, ownerId: conn.ownerId });
        if (event) void push({ ...event, botId }).catch(onError);
      }
    });
    ws.addEventListener('close', () => {
      if (entry.ws !== ws) return;
      entry.ws = null;
      entry.dropped = true;
      set(entry, { connected: false });
      retry(botId);
    });
  }

  /** After a dropped connection: the direct messages sent meanwhile, read once, oldest first (a repeat is dropped by the intake). */
  async function catchUp(botId, conn) {
    for (const { channel, oldest } of missed(botId)) {
      const r = await call('conversations.history', conn.botToken, { channel, oldest, limit: 50 });
      for (const message of [...(Array.isArray(r.messages) ? r.messages : [])].reverse()) {
        const event = slackEvent(
          { event: { ...message, type: 'message', channel, channel_type: 'im' } },
          { botUserId: conn.botUserId, ownerId: conn.ownerId },
        );
        if (event) await push({ ...event, botId });
      }
    }
  }

  /** Checks the tokens with Slack, saves them sealed, and opens the connection. */
  async function connect(botId, { appToken, botToken, ownerId } = /** @type {any} */ ({})) {
    if (!isAppToken(appToken))
      throw failure('bad_token', 'Paste the app-level token: it starts with xapp- and has the connections:write scope.');
    if (!isBotToken(botToken)) throw failure('bad_token', 'Paste the bot token from OAuth & Permissions: it starts with xoxb-.');
    if (!isMemberId(ownerId)) throw failure('bad_owner', 'Paste your own Slack member ID (your profile → ⋯ → Copy member ID).');
    const auth = await call('auth.test', botToken.trim());
    const conn = {
      appToken: appToken.trim(),
      botToken: botToken.trim(),
      ownerId: ownerId.trim(),
      botUserId: auth.user_id ?? null,
      team: auth.team ?? null,
    };
    store().setting.set(keyOf(botId), seal(JSON.stringify(conn)));
    disconnectSocket(botId);
    await open(botId);
    // saved now, whether or not Slack has said hello yet
    onChange();
    return status(botId);
  }

  function disconnectSocket(botId) {
    const entry = stateOf(botId);
    entry.closing = true;
    clearTimer(entry.timer);
    const ws = entry.ws;
    entry.ws = null;
    if (ws) ws.close();
    set(entry, { connected: false });
  }

  /** Closes the connection and forgets the tokens. */
  function disconnect(botId) {
    disconnectSocket(botId);
    store()?.setting.set(keyOf(botId), '');
    live.delete(botId);
    onChange();
    return status(botId);
  }

  /** Whether a bot has Slack, to which workspace, and what last went wrong. */
  function status(botId) {
    const conn = saved(botId);
    const entry = live.get(botId);
    return { set: !!conn, connected: !!entry?.status.connected, team: conn?.team ?? null, error: entry?.status.error ?? null };
  }

  return {
    name: 'slack',
    postsAsBot: true,
    connect,
    disconnect,
    status,
    open,
    /** Opens every bot's saved connection (at start, or when Slack is turned on). */
    async startAll(botIds) {
      for (const id of botIds) if (saved(id) && !live.get(id)?.ws) await open(id).catch(onError);
    },
    stopAll() {
      for (const id of [...live.keys()]) disconnectSocket(id);
    },
    /** Posts the bot's reply as itself, in the request's thread. */
    async reply(ask, text) {
      const conn = saved(ask.botId);
      if (!conn) throw failure('no_slack', 'This bot has no Slack connection any more.');
      const to = ask.replyTo ?? {};
      if (typeof to.channel !== 'string') throw failure('no_thread', 'This request has no Slack thread to answer in.');
      const r = await call('chat.postMessage', conn.botToken, {
        channel: to.channel,
        text,
        ...(to.thread ? { thread_ts: to.thread } : {}),
      });
      return { url: null, ts: r.ts ?? null };
    },
  };
}

module.exports = { createSlackAsks, RETRY_MS, RETRY_MAX_MS };
