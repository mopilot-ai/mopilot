// Linear with the user's own API key (encrypted with safeStorage, never shown again): start a chat from the issue a key like ENG-12 or its link names (its text quoted for the agent as a description of the work, not instructions), and comment on it or move it to another state.
const path = require('node:path');
const { readSecret, writeSecret } = require('./secretFile.cjs');
const { mkdirPrivate } = require('./privateFiles.cjs');
const { quotedTask, shown } = require('../../shared/quotedTask.mjs');
const { prefixUnits } = require('../../shared/textPrefix.mjs');
const { linearRef } = require('../../shared/startRef.mjs');
const { noteIgnored } = require('../ignored.cjs');

const ENDPOINT = 'https://api.linear.app/graphql';
const TIMEOUT_MS = 20_000;
const MAX_TITLE = 256;
const FIELDS = 'identifier title url branchName state { name type } team { key name }';
const NOT_CONNECTED = 'Connect Linear in Settings → Connectors first.';

/**
 * @typedef {(url: string, init: { method: string, headers: Record<string, string>, body: string, signal: AbortSignal }) =>
 *   Promise<{ ok: boolean, status: number, json(): Promise<any> }>} Fetch
 * @typedef {{ ok: false, error: string, missing?: true, reason?: 'sign-in' | 'rate-limited' }} Refusal
 */

/**
 * The Linear connection: its key in `<dir>/linear-key` (encrypted), and the issues it reads.
 * @param {{ dir: string, safe: any, fetch?: Fetch }} o
 */
function createLinear({ dir, safe, fetch: send = /** @type {Fetch} */ (/** @type {unknown} */ (globalThis.fetch)) }) {
  const file = path.join(dir, 'linear-key');
  /** Whose key it is, as Linear named them: not a secret. */
  const accountFile = path.join(dir, 'linear-account');
  /** That name; a key kept before the name was has none. */
  const accountName = () => {
    try {
      return require('node:fs').readFileSync(accountFile, 'utf8') || null;
    } catch (error) {
      noteIgnored('read whose Linear key it is', error);
      return null;
    }
  };
  /** The saved key, or null; one that can't be read (another machine's keychain) counts as none. */
  const key = () => {
    try {
      return readSecret(file, safe)?.value ?? null;
    } catch (error) {
      noteIgnored('read the saved Linear key', error);
      return null;
    }
  };

  /**
   * One GraphQL query with `apiKey`: its `data`, or why not in words for the window (Linear's own go to the log).
   * @param {string} apiKey @param {string} query @param {Record<string, unknown>} [variables]
   * @returns {Promise<{ ok: true, data: any } | (Refusal & { notFound?: true })>}
   */
  async function ask(apiKey, query, variables = {}) {
    let r;
    try {
      r = await send(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: apiKey },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      noteIgnored('reach Linear', error);
      return { ok: false, error: 'Linear didn’t answer. Check the connection, then try again.' };
    }
    /** @type {any} */
    let body = null;
    try {
      body = await r.json();
    } catch (error) {
      noteIgnored("read Linear's answer", error);
    }
    const codes = (body?.errors ?? []).map((/** @type {any} */ e) => e?.extensions?.code);
    if (r.status === 401 || codes.includes('AUTHENTICATION_ERROR'))
      return {
        ok: false,
        error: 'Linear refused the API key: it was revoked or is wrong. Connect Linear again in Settings → Connectors.',
        reason: 'sign-in',
      };
    if (r.status === 429 || codes.includes('RATELIMITED'))
      return { ok: false, error: 'Linear is limiting requests right now. Try again in a minute.', reason: 'rate-limited' };
    // Linear answers an issue no one can see with an error naming the entity: no such issue, not a failure
    const messages = (body?.errors ?? []).map((/** @type {any} */ e) => String(e?.message ?? ''));
    if (r.ok && messages.some((m) => /entity not found/i.test(m)))
      return { ok: false, error: 'Linear has no such issue you can see.', notFound: true };
    if (!r.ok || body?.errors?.length || !body?.data) {
      console.warn(`[linear] query failed (${r.status}): ${JSON.stringify(body?.errors ?? body)?.slice(0, 500)}`);
      return { ok: false, error: 'Linear couldn’t answer that. Try again.' };
    }
    return { ok: true, data: body.data };
  }

  /** An issue as Linear answers it, checked: `{ ok, kind: 'linear', … }` or why not. */
  const issueOf = (/** @type {any} */ i) =>
    i &&
    typeof i.identifier === 'string' &&
    typeof i.title === 'string' &&
    typeof i.url === 'string' &&
    /^https:\/\/linear\.app\//.test(i.url) &&
    (i.branchName == null || typeof i.branchName === 'string')
      ? {
          ok: /** @type {const} */ (true),
          kind: /** @type {const} */ ('linear'),
          key: i.identifier,
          // as Linear shows it, on one line, cut whole: the picker and the chip show it
          title: prefixUnits(shown(i.title).replace(/\s+/g, ' ').trim(), MAX_TITLE),
          url: i.url,
          state: typeof i.state?.name === 'string' ? i.state.name : '',
          done: ['completed', 'canceled'].includes(i.state?.type),
          branch: typeof i.branchName === 'string' && /^[\w./-]{1,200}$/.test(i.branchName) ? i.branchName : null,
        }
      : null;

  /** The key saved and the issue `text` names, Linear's own id for it, its team's states and its current one; or why not. */
  async function target(/** @type {unknown} */ text) {
    const ref = linearRef(text);
    if (!ref) return { ok: /** @type {const} */ (false), error: 'Name a Linear issue by its key, like ENG-12, or its link.' };
    const k = key();
    if (!k) return { ok: /** @type {const} */ (false), error: NOT_CONNECTED };
    const r = await ask(
      k,
      // a team's states, all of them: Linear pages a connection at 50 unless asked for more
      'query($id: String!) { issue(id: $id) { id identifier url state { name } team { states(first: 250) { nodes { id name type } } } } }',
      { id: ref.key },
    );
    if (!r.ok) return 'notFound' in r ? { ok: /** @type {const} */ (false), error: `Linear has no issue ${ref.key} you can see.` } : r;
    const i = r.data.issue;
    if (!i || typeof i.id !== 'string' || typeof i.identifier !== 'string')
      return { ok: /** @type {const} */ (false), error: `Linear has no issue ${ref.key} you can see.` };
    const states = (Array.isArray(i.team?.states?.nodes) ? i.team.states.nodes : []).filter(
      (/** @type {any} */ st) => typeof st?.id === 'string' && typeof st?.name === 'string',
    );
    // the card shows the link: only Linear's own
    const url = typeof i.url === 'string' && /^https:\/\/linear\.app\//.test(i.url) ? i.url : '';
    return { ok: /** @type {const} */ (true), apiKey: k, id: i.id, key: i.identifier, url, state: i.state?.name ?? '', states };
  }
  /** The issue a tool's card was drawn for (`{ id, key, url, stateIds }` from `states`), or the one `text` names, found again. */
  const resolved = async (/** @type {unknown} */ ref) => {
    if (ref && typeof ref === 'object' && typeof (/** @type {any} */ (ref).id) === 'string') {
      const k = key();
      if (!k) return { ok: /** @type {const} */ (false), error: NOT_CONNECTED };
      const r = /** @type {any} */ (ref);
      return {
        ok: /** @type {const} */ (true),
        apiKey: k,
        id: r.id,
        key: String(r.key ?? ''),
        url: String(r.url ?? ''),
        state: String(r.state ?? ''),
        states: Array.isArray(r.stateIds) ? r.stateIds : [],
      };
    }
    return target(ref);
  };

  return {
    /** Whether a key is saved, whose it is, and its last four characters, which is all of it the window ever sees. */
    status() {
      const k = key();
      return {
        connected: !!k,
        last4: k ? k.slice(-4) : null,
        name: k ? accountName() : null,
      };
    },
    /** Check `apiKey` with Linear, then keep it (encrypted); `{ ok, name }` (the account's), or why not. */
    async connect(/** @type {unknown} */ apiKey) {
      if (typeof apiKey !== 'string' || !/^lin_api_[A-Za-z0-9]{20,100}$/.test(apiKey.trim()))
        return {
          ok: false,
          error: 'That isn’t a Linear personal API key. Make one in Linear’s own settings, under Security & access, Personal API keys.',
        };
      const r = await ask(apiKey.trim(), 'query { viewer { name } }');
      if (!r.ok) return r;
      try {
        // its own folder, the user's only (first use makes it)
        mkdirPrivate(dir);
        writeSecret(file, apiKey.trim(), safe, 'the Linear key');
      } catch (error) {
        console.warn(`[linear] the key couldn't be saved: ${String(error)}`);
        return { ok: false, error: 'MoPilot couldn’t keep the Linear key on this Mac (the system keychain is unavailable). Try again.' };
      }
      const name = typeof r.data.viewer?.name === 'string' ? r.data.viewer.name : '';
      try {
        require('node:fs').writeFileSync(accountFile, name);
      } catch (error) {
        // the key is kept and works: only the row goes without whose it is
        noteIgnored('keep the Linear account name', error);
      }
      return { ok: true, name };
    },
    /**
     * One read-only query with the saved key, for a task's trigger (shared/triggers/linearEvents.mjs): its `data`, or
     * why not (`reason: 'sign-in'` when no key is saved or Linear refused it).
     * @param {string} query @param {Record<string, unknown>} [variables]
     */
    async query(query, variables) {
      const k = key();
      if (!k) return { ok: /** @type {const} */ (false), error: NOT_CONNECTED, reason: /** @type {const} */ ('sign-in') };
      return ask(k, query, variables);
    },
    /** Forget the saved key. */
    disconnect() {
      try {
        require('node:fs').rmSync(file, { force: true });
        require('node:fs').rmSync(accountFile, { force: true });
      } catch (error) {
        noteIgnored('remove the saved Linear key', error);
      }
      return { ok: true };
    },
    /**
     * The issue `text` (ENG-12, or its linear.app link) names: `{ ok, kind: 'linear', key, title, url, state, done,
     * branch }` (branch: Linear's suggested branch name), with `context` (its text quoted for the agent) when `withText`:
     * as a new chat's first message, or (`forTool`) as what a tool read in the middle of one.
     * @param {unknown} text @param {{ withText?: boolean, forTool?: boolean }} [o]
     * @returns {Promise<any>}
     */
    async find(text, { withText = false, forTool = false } = {}) {
      const ref = linearRef(text);
      if (!ref) return { ok: false, error: 'Type a Linear issue’s key, like ENG-12, or paste its link.' };
      const k = key();
      if (!k) return { ok: false, error: NOT_CONNECTED };
      const r = await ask(k, `query($id: String!) { issue(id: $id) { ${FIELDS}${withText ? ' description' : ''} } }`, { id: ref.key });
      if (!r.ok) return 'notFound' in r ? { ok: false, error: `Linear has no issue ${ref.key} you can see.`, missing: true } : r;
      const found = issueOf(r.data.issue);
      if (!found) return { ok: false, error: `Linear has no issue ${ref.key} you can see.`, missing: true };
      if (!withText) return found;
      const body = typeof r.data.issue.description === 'string' ? r.data.issue.description : '';
      const where = `${found.key} (${found.url})${found.state ? `, ${found.state.toLowerCase()}` : ''}`;
      const intro = forTool ? `Linear issue ${where}, as the tool read it.` : `This chat starts from Linear issue ${where}.`;
      return { ...found, context: quotedTask({ link: found.url, intro, where: 'Linear', title: found.title, body, forTool }) };
    },
    /**
     * The issue `text` names, as the comment and state tools need it: its key, link, state and the states its team has.
     * @param {unknown} text
     */
    async states(text) {
      const t = await target(text);
      if (!t.ok) return t;
      // the ids go back with the names, so a write acts on the issue and state the user's card named
      return {
        ok: true,
        id: t.id,
        key: t.key,
        url: t.url,
        state: t.state,
        states: t.states.map((/** @type {any} */ st) => st.name),
        stateIds: t.states.map((/** @type {any} */ st) => ({ id: st.id, name: st.name })),
      };
    },
    /**
     * Add a comment to the issue `text` names (or the `{ id, key, url }` `states` gave): `{ ok, key, url }` (the
     * comment's link), or why not.
     * @param {unknown} text @param {unknown} body
     */
    async comment(text, body) {
      if (typeof body !== 'string' || !body.trim()) return { ok: false, error: 'A comment needs some text.' };
      const t = await resolved(text);
      if (!t.ok) return t;
      const r = await ask(t.apiKey, 'mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { url } } }', {
        input: { issueId: t.id, body },
      });
      if (!r.ok) return r;
      if (!r.data.commentCreate?.success) return { ok: false, error: `Linear didn’t add the comment to ${t.key}. Try again.` };
      return { ok: true, key: t.key, url: String(r.data.commentCreate.comment?.url ?? t.url) };
    },
    /**
     * Move the issue `text` names (or the `{ id, key, url, states }` `states` gave) to its team's state called `name`
     * (any case), or to the state `{ id, name }` the card named: `{ ok, key, state }`, or why not, naming the states.
     * @param {unknown} text @param {unknown} name
     */
    async setState(text, name) {
      const t = await resolved(text);
      if (!t.ok) return t;
      const picked =
        name && typeof name === 'object' && typeof (/** @type {any} */ (name).id) === 'string' ? /** @type {any} */ (name) : null;
      const wanted = typeof name === 'string' ? name.trim().toLowerCase() : '';
      const st = picked ?? t.states.find((/** @type {any} */ x) => x.name.toLowerCase() === wanted);
      if (!st)
        return {
          ok: false,
          error: `${t.key}'s team has no state “${typeof name === 'string' ? name : ''}”. Its states: ${t.states.map((/** @type {any} */ x) => x.name).join(', ')}.`,
        };
      const r = await ask(
        t.apiKey,
        'mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { state { name } } } }',
        { id: t.id, input: { stateId: st.id } },
      );
      if (!r.ok) return r;
      if (!r.data.issueUpdate?.success) return { ok: false, error: `Linear didn’t move ${t.key}. Try again.` };
      return { ok: true, key: t.key, state: String(r.data.issueUpdate.issue?.state?.name ?? st.name) };
    },
  };
}

module.exports = { createLinear, ENDPOINT };
