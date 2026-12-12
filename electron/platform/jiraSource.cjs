// Jira (Cloud, Server or Data Center) with the user's own token, encrypted with safeStorage and never shown again: start a chat from an issue's link (its text quoted for the agent as a description of the work, not instructions), and comment on an issue or move it through a transition.
const fs = require('node:fs');
const path = require('node:path');
const { readSecret, writeSecret } = require('./secretFile.cjs');
const { mkdirPrivate } = require('./privateFiles.cjs');
const { quotedTask, shown } = require('../../shared/quotedTask.mjs');
const { prefixUnits } = require('../../shared/textPrefix.mjs');
const { noteIgnored } = require('../ignored.cjs');

const TIMEOUT_MS = 20_000;
const MAX_TITLE = 256;
const NOT_CONNECTED = 'Connect Jira in Settings → Connectors first.';
/** An issue key: its project key (a letter, then letters, digits or _; Server and Data Center allow long ones) and number. */
const KEY = /^[A-Z][A-Z0-9_]{0,49}-[1-9]\d{0,8}$/;

/**
 * @typedef {(url: string, init: { method: string, headers: Record<string, string>, body?: string, redirect: 'error', signal: AbortSignal }) =>
 *   Promise<{ ok: boolean, status: number, json(): Promise<any> }>} Fetch
 * @typedef {{ site: string, email: string, token: string }} Connection
 */

/** Jira's own pages a user may paste for their site: everything from them on is the page, not the site. */
const PAGE = /\/(?:browse|projects|secure|plugins|issues)(?:\/.*)?$/;

/**
 * A Jira site as the user typed it, as its https base: the origin, plus the path a Server or Data Center install is
 * under (https://corp.example/jira). A Cloud page pasted for its site leaves its own path off. Null if not https.
 */
function siteOf(/** @type {unknown} */ text) {
  if (typeof text !== 'string') return null;
  try {
    const u = new URL(text.trim());
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    // Jira Cloud is always at its origin; a Server or Data Center install may be under a path, before its own pages
    const base = u.hostname.endsWith('.atlassian.net') ? '' : u.pathname.replace(PAGE, '').replace(/\/+$/, '');
    return `${u.origin}${base}`;
  } catch {
    return null;
  }
}

/**
 * The issue key `text` names on `site`: a key like ENG-12 (only where `bare` allows it: a bare key is Linear's too in
 * a new chat's search), or that site's /browse/ENG-12 link. Null otherwise.
 * @param {unknown} text @param {string} site @param {{ bare?: boolean }} [o]
 */
function jiraKey(text, site, { bare = false } = {}) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  // Jira shows keys in upper case and finds them in any
  if (bare && KEY.test(t.toUpperCase())) return t.toUpperCase();
  if (!t.startsWith(`${site}/browse/`)) return null;
  const key = t
    .slice(site.length + '/browse/'.length)
    .replace(/[/?#].*$/, '')
    .toUpperCase();
  return KEY.test(key) ? key : null;
}

/**
 * The Jira connection: its site and token in `<dir>/jira-connection` (encrypted), and the issues it reads and changes.
 * @param {{ dir: string, safe: any, fetch?: Fetch }} o
 */
function createJira({ dir, safe, fetch: send = /** @type {Fetch} */ (/** @type {unknown} */ (globalThis.fetch)) }) {
  const file = path.join(dir, 'jira-connection');
  /** The saved connection, or null; one that can't be read (another machine's keychain) counts as none. */
  const saved = () => {
    try {
      const v = readSecret(file, safe)?.value;
      const c = v ? JSON.parse(v) : null;
      return c && typeof c.site === 'string' && typeof c.token === 'string' ? /** @type {Connection} */ ({ email: '', ...c }) : null;
    } catch (error) {
      noteIgnored('read the saved Jira connection', error);
      return null;
    }
  };
  /** Jira Cloud takes the account's email with an API token; Server and Data Center a personal access token. */
  const auth = (/** @type {Connection} */ c) =>
    c.email ? `Basic ${Buffer.from(`${c.email}:${c.token}`).toString('base64')}` : `Bearer ${c.token}`;

  /**
   * One REST call: its JSON (null for an empty answer), or why not in words for the window (Jira's own go to the log).
   * @param {Connection} c @param {string} method @param {string} route @param {unknown} [body]
   * @returns {Promise<{ ok: true, data: any } | { ok: false, error: string, notFound?: true }>}
   */
  async function call(c, method, route, body) {
    let r;
    try {
      r = await send(`${c.site}/rest/api/2/${route}`, {
        method,
        headers: { Authorization: auth(c), Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        // the token goes to the site the user named and nowhere a redirect points
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      noteIgnored('reach Jira', error);
      return { ok: false, error: 'Jira didn’t answer. Check the site address and the connection, then try again.' };
    }
    if (r.status === 401)
      return { ok: false, error: 'Jira refused the token: it was revoked or is wrong. Connect Jira again in Settings → Connectors.' };
    if (r.status === 403)
      return method === 'GET'
        ? { ok: false, error: 'Jira says this account can’t see that. Check its permissions in Jira.' }
        : {
            ok: false,
            error: 'Jira says this account isn’t allowed to make that change. Do it in Jira, or ask an admin for the permission.',
          };
    // a transition that needs fields set on its screen, or one no longer on offer: retrying the same call won't help
    if (r.status === 400)
      return {
        ok: false,
        error:
          'Jira refused this change: it may need fields set in Jira first, or the issue changed since. Make it in Jira, or read the issue again.',
      };
    if (r.status === 404) return { ok: false, error: 'Jira has no such issue you can see.', notFound: true };
    if (r.status === 429) return { ok: false, error: 'Jira is limiting requests right now. Try again in a minute.' };
    if (!r.ok) {
      console.warn(`[jira] request failed (${r.status})`);
      return { ok: false, error: 'Jira couldn’t answer that. Try again.' };
    }
    if (r.status === 204) return { ok: true, data: null };
    try {
      return { ok: true, data: await r.json() };
    } catch (error) {
      noteIgnored("read Jira's answer", error);
      return { ok: false, error: 'Jira couldn’t answer that. Try again.' };
    }
  }

  /**
   * The connection and the key `text` names on its site, or why not. A `{ key, site }` a tool's card was drawn for acts
   * only while that is still the connected site: a reconnect to another one in the meantime refuses the write.
   */
  const target = (/** @type {unknown} */ text, bare = true) => {
    const c = saved();
    if (!c) return { ok: /** @type {const} */ (false), error: NOT_CONNECTED };
    if (text && typeof text === 'object') {
      const card = /** @type {{ key?: unknown, site?: unknown }} */ (text);
      if (card.site !== c.site)
        return { ok: /** @type {const} */ (false), error: 'Jira was connected to another site since. Nothing was changed; ask again.' };
      text = card.key;
    }
    const key = jiraKey(text, c.site, { bare });
    if (!key)
      return { ok: /** @type {const} */ (false), error: `Name a Jira issue by its key, like ENG-12, or its ${c.site}/browse/ link.` };
    return { ok: /** @type {const} */ (true), c, key, url: `${c.site}/browse/${key}` };
  };

  return {
    /** Whether a connection is saved: its site, and its token's last four characters, which is all of it the window sees. */
    status() {
      const c = saved();
      return { connected: !!c, site: c?.site ?? null, last4: c ? c.token.slice(-4) : null };
    },
    /**
     * Check the site and token with Jira, then keep them (encrypted): `{ ok, name }` (the account's), or why not.
     * `email` is for Jira Cloud's API tokens; leave it empty for a Server or Data Center personal access token.
     * @param {unknown} site @param {unknown} email @param {unknown} token
     */
    async connect(site, email, token) {
      const origin = siteOf(site);
      if (!origin) return { ok: false, error: 'Enter your Jira site’s address, like https://your-team.atlassian.net.' };
      if (typeof token !== 'string' || !token.trim() || /\s/.test(token.trim()))
        return { ok: false, error: 'Paste a Jira API token (Jira Cloud) or a personal access token (Server or Data Center).' };
      const mail = typeof email === 'string' ? email.trim() : '';
      if (mail && !/^[^\s@]+@[^\s@]+$/.test(mail)) return { ok: false, error: 'That isn’t an email address.' };
      const c = { site: origin, email: mail, token: token.trim() };
      const r = await call(c, 'GET', 'myself');
      if (!r.ok) return 'notFound' in r ? { ok: false, error: 'That address isn’t a Jira site.' } : r;
      try {
        mkdirPrivate(dir);
        writeSecret(file, JSON.stringify(c), safe, 'the Jira token');
      } catch (error) {
        console.warn(`[jira] the connection couldn't be saved: ${String(error)}`);
        return {
          ok: false,
          error: 'MoPilot couldn’t keep the Jira token on this computer (the system keychain is unavailable). Try again.',
        };
      }
      return { ok: true, name: typeof r.data?.displayName === 'string' ? r.data.displayName : '' };
    },
    /** Forget the saved connection. */
    disconnect() {
      try {
        fs.rmSync(file, { force: true });
      } catch (error) {
        noteIgnored('remove the saved Jira connection', error);
      }
      return { ok: true };
    },
    /** Whether `text` is a link to an issue on the connected site: a new chat's search starts from it. */
    names(/** @type {unknown} */ text) {
      const c = saved();
      return !!c && !!jiraKey(text, c.site);
    },
    /**
     * The issue `text` names (its link; a bare key only with `bare`, as the tools allow): `{ ok, kind: 'jira', key,
     * title, url, state, done, branch: null }`, with `context` (its text quoted) when `withText`, as a new chat's first
     * message or (`forTool`) a tool's result.
     * @param {unknown} text @param {{ withText?: boolean, forTool?: boolean, bare?: boolean }} [o]
     */
    async find(text, { withText = false, forTool = false, bare = false } = {}) {
      const t = target(text, bare);
      if (!t.ok) return t;
      const r = await call(t.c, 'GET', `issue/${t.key}?fields=summary,status${withText ? ',description' : ''}`);
      if (!r.ok) return 'notFound' in r ? { ok: false, error: `Jira has no issue ${t.key} you can see.`, missing: true } : r;
      const f = r.data?.fields;
      if (!f || typeof f.summary !== 'string') return { ok: false, error: `Jira has no issue ${t.key} you can see.`, missing: true };
      const found = {
        ok: /** @type {const} */ (true),
        kind: /** @type {const} */ ('jira'),
        key: t.key,
        title: prefixUnits(shown(f.summary).replace(/\s+/g, ' ').trim(), MAX_TITLE),
        url: t.url,
        state: typeof f.status?.name === 'string' ? f.status.name : '',
        done: f.status?.statusCategory?.key === 'done',
        branch: null,
      };
      if (!withText) return found;
      const body = typeof f.description === 'string' ? f.description : '';
      const where = `${found.key} (${found.url})${found.state ? `, ${found.state.toLowerCase()}` : ''}`;
      const intro = forTool ? `Jira issue ${where}, as the tool read it.` : `This chat starts from Jira issue ${where}.`;
      return { ...found, context: quotedTask({ link: found.url, intro, where: 'Jira', title: f.summary, body, forTool }) };
    },
    /**
     * The issue's state and the transitions it offers now, by name: what the transition tool's card names.
     * @param {unknown} text
     */
    async transitions(text) {
      const t = target(text);
      if (!t.ok) return t;
      const issue = await call(t.c, 'GET', `issue/${t.key}?fields=status`);
      if (!issue.ok) return 'notFound' in issue ? { ok: false, error: `Jira has no issue ${t.key} you can see.` } : issue;
      const r = await call(t.c, 'GET', `issue/${t.key}/transitions`);
      if (!r.ok) return r;
      const list = (Array.isArray(r.data?.transitions) ? r.data.transitions : []).filter(
        (/** @type {any} */ x) => typeof x?.id === 'string' && typeof x?.name === 'string',
      );
      const status = issue.data?.fields?.status?.name;
      return {
        ok: true,
        key: t.key,
        url: t.url,
        // what a write after the card names: this issue on this site
        site: t.c.site,
        state: typeof status === 'string' ? status : '',
        transitions: list.map((/** @type {any} */ x) => ({
          id: x.id,
          name: x.name,
          to: typeof x.to?.name === 'string' ? x.to.name : x.name,
        })),
      };
    },
    /**
     * Add a comment to the issue `text` names (or the `{ key, site }` a card was drawn for): `{ ok, key, url }`, or why not.
     * @param {unknown} text @param {unknown} body
     */
    async comment(text, body) {
      if (typeof body !== 'string' || !body.trim()) return { ok: false, error: 'A comment needs some text.' };
      const t = target(text);
      if (!t.ok) return t;
      const r = await call(t.c, 'POST', `issue/${t.key}/comment`, { body });
      if (!r.ok) return 'notFound' in r ? { ok: false, error: `Jira has no issue ${t.key} you can see.` } : r;
      return { ok: true, key: t.key, url: t.url };
    },
    /**
     * Move the issue `text` names (or the `{ key, site }` a card was drawn for) through the transition `{ id, name }` its
     * card named: `{ ok, key, state }`.
     * @param {unknown} text @param {{ id: string, name: string, to?: string }} transition
     */
    async transition(text, transition) {
      const t = target(text);
      if (!t.ok) return t;
      if (!transition || typeof transition.id !== 'string') return { ok: false, error: 'Name the transition to make.' };
      const r = await call(t.c, 'POST', `issue/${t.key}/transitions`, { transition: { id: transition.id } });
      if (!r.ok) return 'notFound' in r ? { ok: false, error: `Jira has no issue ${t.key} you can see.` } : r;
      return { ok: true, key: t.key, state: transition.to ?? transition.name };
    },
  };
}

module.exports = { createJira, jiraKey, siteOf };
