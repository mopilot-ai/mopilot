// Claude Code reset cards: Anthropic's OAuth usage status and reset claim endpoints for one login. MoPilot reads
// the CLI's stored OAuth token only while a read or a redemption runs and never stores, refreshes or logs it.
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { proc } = require('../../platform/ports/proc.cjs');
const { fs } = require('../../platform/ports/fs.cjs');
const { noteIgnored } = require('../../ignored.cjs');

const ORIGIN = 'https://api.anthropic.com';
/** `at_wall` returns both reset experiments; `cli_menu` is the surface the CLI asks as. */
const STATUS_URL = `${ORIGIN}/api/oauth/usage?at_wall=1&starry_waterfall=cli_menu&skip_spend=1`;
const CLAIM_PATH = (org) => `/api/organizations/${encodeURIComponent(org)}/reset_rate_limits`;
const OAUTH_BETA = 'oauth-2025-04-20';
const USER_AGENT = 'claude-code';
const TIMEOUT_MS = 15_000;
const CACHE_MS = 30_000;
const BACKOFF_MS = 60_000;
const CLOCK_SKEW_MS = 60_000;

/** @param {unknown} v @returns {v is Record<string, any>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v @returns {string | null} */
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
/** @param {unknown} v @returns {number | null} */
const num = (v) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};
/** An ISO date or milliseconds as unix seconds, or null. @param {unknown} v */
function seconds(v) {
  const ms = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Date.parse(v) : Number.NaN;
  return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : null;
}
/** A date that has already passed is no expiry to show. @param {unknown} v @param {number} now */
function futureSeconds(v, now) {
  const s = seconds(v);
  return s !== null && s * 1000 > now ? s : null;
}

/** The account name in Claude Code's keychain item: the OS user, or a fixed name when the OS cannot say. */
function keychainUser(env, userInfo = os.userInfo) {
  if (env.USER) return env.USER;
  try {
    return userInfo().username;
  } catch {
    return 'claude-code-user';
  }
}

/** The keychain item Claude Code stores a login's credentials under (its `Claude Code-credentials` scheme). */
function keychainService(configDir, suffixed) {
  const suffix = suffixed ? `-${crypto.createHash('sha256').update(configDir.normalize('NFC')).digest('hex').slice(0, 8)}` : '';
  return `Claude Code-credentials${suffix}`;
}

/** The credential JSON's OAuth fields, or why they can't be used. @param {unknown} raw */
function parseCredential(raw) {
  if (!isRecord(raw) || !isRecord(raw.claudeAiOauth)) return null;
  const oauth = raw.claudeAiOauth;
  const accessToken = text(oauth.accessToken);
  if (!accessToken) return null;
  return {
    accessToken,
    expiresAt: num(oauth.expiresAt),
    organizationUuid: text(raw.organizationUuid) ?? text(oauth.organizationUuid),
  };
}

/** The human name of a limit a reset clears. @param {string} key */
function limitName(key) {
  switch (key) {
    case 'five_hour':
      return '5-hour';
    case 'seven_day':
    case 'seven_day_overage_included':
      return 'weekly';
    case 'seven_day_opus':
    case 'seven_day_sonnet':
      return 'model';
    default:
      return null;
  }
}

/** What a grant's `clears` names, as a sentence. @param {unknown} clears */
function clearsText(clears) {
  const names = [...new Set((Array.isArray(clears) ? clears : []).map(limitName).filter(Boolean))];
  if (names.length === 0) return 'the limits it covers';
  const last = names.pop();
  return names.length ? `the ${names.join(', ')} and ${last} limits` : `the ${last} limit`;
}

/** A reset offer as the cards show it. @param {unknown} grant @param {boolean} atLimit */
function cedarOffer(grant, atLimit) {
  if (!isRecord(grant)) return null;
  const id = text(grant.id);
  if (!id) return null;
  const resetsLeft = Math.max(0, num(grant.resets_left) ?? 0);
  const paused = grant.paused === true;
  const useRequiresLimit = grant.use_requires_limit !== false;
  const usableNow = resetsLeft > 0 && !paused && (grant.usable_now === true || !useRequiresLimit);
  const reason =
    text(grant.unavailable_reason) ??
    (paused
      ? 'It is paused'
      : resetsLeft === 0
        ? 'No resets left'
        : useRequiresLimit && !atLimit
          ? 'Use it when you reach a limit.'
          : null);
  return {
    id,
    program: 'cedar_ember',
    grantId: id,
    kind: text(grant.type) ?? 'full',
    label: text(grant.label) ?? 'Usage limit reset',
    description: `Refills ${clearsText(grant.clears)}.`,
    resetsLeft,
    expiresAt: seconds(grant.ends_at),
    usableNow,
    useRequiresLimit,
    atLimit,
    reason: usableNow ? null : reason,
  };
}

/**
 * Anthropic's usage status as reset offers: its newer banked cards (`cedar_ember`) and its weekly 5-hour reset
 * (`juniper_tide`). Nothing offered is an empty list, not an error.
 * @param {unknown} body @param {number} now
 */
function normalizeStatus(body, now) {
  const cedar = isRecord(body) && isRecord(body.cedar_ember) ? body.cedar_ember : null;
  const juniper = isRecord(body) && isRecord(body.juniper_tide) ? body.juniper_tide : null;
  const atLimit = cedar?.at_limit === true;
  /** @type {any[]} */
  const offers = [];
  for (const grant of Array.isArray(cedar?.grants) ? cedar.grants : []) {
    const offer = cedarOffer(grant, atLimit);
    if (offer) offers.push(offer);
  }
  if (juniper?.available === true) {
    offers.push({
      id: 'juniper_tide',
      program: 'juniper_tide',
      grantId: null,
      kind: 'five_hour',
      label: '5-hour limit reset',
      description: 'Refills the 5-hour limit. It still counts toward your weekly limit.',
      resetsLeft: 1,
      expiresAt: null,
      usableNow: true,
      useRequiresLimit: true,
      atLimit: true,
      reason: null,
    });
  }
  const next = [cedar?.cooldown_until, cedar?.next_available_at, juniper?.next_available_at]
    .map((v) => futureSeconds(v, now))
    .find((v) => v !== null);
  return {
    offers,
    atLimit,
    eligible: cedar ? cedar.eligible === true : juniper ? juniper.eligible === true : null,
    ineligibleReason: text(cedar?.ineligible_reason) ?? text(juniper?.ineligible_reason),
    nextAvailableAt: next ?? null,
    weeklyResetsAt: seconds(cedar?.weekly_resets_at) ?? seconds(juniper?.weekly_resets_at),
  };
}

/** A read's error, with the shape the cards expect. @param {string} error */
const failed = (error) => ({
  state: 'error',
  error,
  offers: [],
  atLimit: false,
  eligible: null,
  ineligibleReason: null,
  nextAvailableAt: null,
  weeklyResetsAt: null,
});

/** A fixed, safe message for a status answer that can't be used. @param {number} status */
function statusError(status) {
  if (status === 401 || status === 403) return 'Claude refused the reset request. Sign in to Claude Code again.';
  if (status === 429) return 'Claude’s reset service is busy. Try again in a minute.';
  return 'Claude’s reset service did not answer. Try again.';
}

/**
 * Read and redeem Claude reset cards for the accounts the harness knows. A read is cached for a few seconds; a 429
 * backs the login off. A redemption is serialized per login, and a `cedar_ember` retry reuses its request id so an
 * ambiguous failure can never spend a second card.
 * @param {{ accounts: any, fetch?: typeof globalThis.fetch, now?: () => number, env?: NodeJS.ProcessEnv,
 *   home?: string, platform?: NodeJS.Platform, readFile?: typeof fs.promises.readFile, execFile?: typeof proc.execFile,
 *   credential?: (id: string, dir: string) => Promise<{ credential?: any, error?: string }> }} o
 */
function createClaudeResets(o) {
  const accounts = o.accounts;
  const doFetch = o.fetch ?? globalThis.fetch;
  const now = o.now ?? Date.now;
  const env = o.env ?? process.env;
  const home = o.home ?? os.homedir();
  const platform = o.platform ?? process.platform;
  const readFile = o.readFile ?? fs.promises.readFile;
  const execFile = o.execFile ?? proc.execFile;
  /** @type {Map<string, { at: number, value: any }>} */
  const cache = new Map();
  /** @type {Map<string, number>} */
  const backoff = new Map();
  /** @type {Map<string, string>} */
  const attempts = new Map();
  /** @type {Map<string, unknown>} */
  const inFlight = new Map();

  /** The folder the CLI runs this login with. */
  function dirOf(id) {
    return id === 'default' ? env.CLAUDE_CONFIG_DIR || path.join(home, '.claude') : accounts.dir(id);
  }

  /** The status URL's headers: the login's own OAuth bearer, for this request only. */
  function headers(token, json = false) {
    return {
      Authorization: `Bearer ${token}`,
      'anthropic-beta': OAUTH_BETA,
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
      ...(json && { 'Content-Type': 'application/json' }),
    };
  }

  /** Read a login's stored credential, from the keychain on macOS and its file elsewhere (or as a fallback). */
  async function credentialOf(id, dir) {
    if (o.credential) return o.credential(id, dir);
    const suffixed = id !== 'default' || !!(env.CLAUDE_SECURESTORAGE_CONFIG_DIR || env.CLAUDE_CONFIG_DIR);
    const basis = id === 'default' ? (env.CLAUDE_SECURESTORAGE_CONFIG_DIR ?? env.CLAUDE_CONFIG_DIR ?? dir) : dir;
    const service = keychainService(basis, suffixed);
    const user = keychainUser(env);
    const fromKeychain = async () => {
      if (platform !== 'darwin') return null;
      const out = await new Promise((resolve) => {
        execFile('security', ['find-generic-password', '-a', user, '-w', '-s', service], { timeout: 5000 }, (error, stdout) => {
          resolve(error ? null : String(stdout));
        });
      });
      if (!out) return null;
      const start = out.indexOf('{');
      if (start < 0) return null;
      try {
        return parseCredential(JSON.parse(out.slice(start)));
      } catch {
        return null;
      }
    };
    const fromFile = async () => {
      try {
        const raw = await readFile(path.join(dir, '.credentials.json'), 'utf8');
        return parseCredential(JSON.parse(raw));
      } catch (error) {
        if (/** @type {any} */ (error)?.code !== 'ENOENT') noteIgnored("read a Claude Code login's credentials", error);
        return null;
      }
    };
    const credential = (await fromKeychain()) ?? (await fromFile());
    return credential ? { credential } : { error: "Claude Code's sign-in could not be read. Sign in to Claude Code again." };
  }

  /** Why this login can't use reset cards, or null. */
  function accountError(id) {
    const a = accounts.get(id);
    if (!a) return 'Sign in to a Claude Code subscription to use reset cards.';
    if (id !== 'default' && (!a.loggedIn || /api.?key/i.test(a.authMethod ?? '')))
      return 'Sign in to a Claude Code subscription to use reset cards.';
    return null;
  }

  /** GET the login's reset status and normalize it. */
  async function load(id, token) {
    let res;
    try {
      res = await doFetch(STATUS_URL, { headers: headers(token), signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      return failed('Claude’s reset service did not answer. Try again.');
    }
    if (!res.ok) {
      if (res.status === 429) backoff.set(id, now() + BACKOFF_MS);
      return failed(statusError(res.status));
    }
    let body;
    try {
      body = await res.json();
    } catch {
      return failed('Claude’s reset service sent an answer that could not be read.');
    }
    return { state: 'ok', ...normalizeStatus(body, now()), checkedAt: now() };
  }

  /** The login's reset offers, cached briefly and backed off after a 429. */
  async function read(id) {
    const invalid = accountError(id);
    if (invalid) return failed(invalid);
    const cached = cache.get(id);
    if (cached && now() - cached.at < CACHE_MS) return cached.value;
    if ((backoff.get(id) ?? 0) > now()) return cached?.value ?? failed('Claude’s reset service is busy. Try again in a minute.');
    const dir = dirOf(id);
    const found = await credentialOf(id, dir);
    if (!found.credential) return failed(found.error ?? "Claude Code's sign-in could not be read.");
    if (found.credential.expiresAt !== null && found.credential.expiresAt - now() < CLOCK_SKEW_MS)
      return failed('The Claude Code sign-in has expired. Sign in to Claude Code again.');
    const value = await load(id, found.credential.accessToken);
    if (value.state === 'ok') cache.set(id, { at: now(), value });
    return value;
  }

  /** POST a claim for one offer, reusing a `cedar_ember` request id after an ambiguous failure. */
  async function consume(id, offer) {
    const invalid = accountError(id);
    if (invalid) throw new Error(invalid);
    const program = offer?.program;
    const grantId = program === 'cedar_ember' ? text(offer?.grantId) : null;
    if (program !== 'cedar_ember' && program !== 'juniper_tide') throw new Error('This reset offer is not one Claude Code can use.');
    if (program === 'cedar_ember' && !grantId) throw new Error('This reset offer has no card to use.');
    if (inFlight.has(id)) throw new Error('A reset is already being used for this account. Wait for it to finish.');
    // Reserve the login before the credential read: another window must not start a second claim meanwhile.
    const lock = {};
    inFlight.set(id, lock);
    try {
      const dir = dirOf(id);
      const found = await credentialOf(id, dir);
      if (!found.credential) throw new Error(found.error ?? "Claude Code's sign-in could not be read.");
      const org = found.credential.organizationUuid ?? text(accounts.cachedPlan?.(id)?.organizationUuid);
      if (!org) throw new Error("Claude Code's organization could not be read. Sign in to Claude Code again.");
      const key = `${id}:${grantId ?? program}`;
      const requestId = program === 'cedar_ember' ? (attempts.get(key) ?? crypto.randomUUID()) : null;
      if (requestId) attempts.set(key, requestId);
      const body = program === 'cedar_ember' ? { program, grant_id: grantId, request_id: requestId } : { program };
      let res;
      try {
        res = await doFetch(`${ORIGIN}${CLAIM_PATH(org)}`, {
          method: 'POST',
          headers: headers(found.credential.accessToken, true),
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        throw new Error(
          `Claude’s reset service did not answer. ${program === 'cedar_ember' ? 'Retry checks the same request without spending another card.' : 'Check Claude Usage before trying again.'}`,
        );
      }
      if (res.status === 429) {
        backoff.set(id, now() + BACKOFF_MS);
        throw new Error('Claude’s reset service is busy. Nothing was used; try again in a minute.');
      }
      if (res.status === 401 || res.status === 403) {
        attempts.delete(key);
        throw new Error('Claude refused the reset request. Sign in to Claude Code again.');
      }
      if (!res.ok) throw new Error('Claude’s reset service did not answer. Nothing was used; try again.');
      let answer;
      try {
        answer = await res.json();
      } catch {
        throw new Error(
          `Claude’s reset service sent an answer that could not be read. ${program === 'cedar_ember' ? 'Retry checks the same request without spending another card.' : 'Check Claude Usage before trying again.'}`,
        );
      }
      const result = text(answer?.result) ?? '';
      if (!['reset', 'already_used', 'not_limited', 'cooldown', 'ineligible', 'unavailable'].includes(result))
        throw new Error('Claude’s reset service sent an answer that could not be read.');
      attempts.delete(key);
      cache.delete(id);
      return {
        outcome: result,
        nextAvailableAt: text(answer?.next_available_at) ?? text(answer?.cooldown_until) ?? null,
        resetsLeft: num(answer?.resets_left),
        cleared: Array.isArray(answer?.cleared) ? answer.cleared.filter((v) => typeof v === 'string') : [],
        weeklyResetsAt: text(answer?.weekly_resets_at) ?? null,
      };
    } finally {
      if (inFlight.get(id) === lock) inFlight.delete(id);
    }
  }

  return { read, consume };
}

/** Serve a login's reset cards over the claude:* IPC: read offers and redeem one. */
function registerIpc(ipcMain, accounts) {
  const resets = createClaudeResets({ accounts });
  ipcMain.handle('claude:resetCredits', (_e, account) => resets.read(String(account)));
  ipcMain.handle('claude:consumeResetCredit', (_e, account, offer) => resets.consume(String(account), offer));
}

module.exports = {
  createClaudeResets,
  registerIpc,
  keychainService,
  keychainUser,
  parseCredential,
  normalizeStatus,
  seconds,
  futureSeconds,
  clearsText,
  STATUS_URL,
  ORIGIN,
};
