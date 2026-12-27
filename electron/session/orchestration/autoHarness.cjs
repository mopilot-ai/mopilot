// start_session's harness "auto" and the usage-limit switch: main, not the agent (#2084), picks a harness from what the
// brief needs, how each is billed (subscriptions first; pay per use only when Settings allows it) and what each has left,
// and a session whose harness ran out of usage mid-run is offered as a restart on another one, carrying its conversation.
const crypto = require('node:crypto');
const { parseKind } = require('../../../shared/harnessKind.mjs');
const { autoSwitchBilling } = require('../../../shared/limitPolicy.mjs');
const acpQuirks = require('../../harness/quirks/index.cjs');
const { remainingCapacity, LOW_CAPACITY } = require('../../../shared/remainingCapacity.mjs');
const { addNote } = require('./journal.cjs');
const { liveSelfOrAbove } = require('./family.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/** What a brief may need of a harness beyond running at all, as start_session's `needs` names it. */
const NEEDS = ['computer_use'];
const NEED_WORDS = { computer_use: 'computer use' };
/** How long a restart offer can be started, as a suggestion can (proposals.cjs PROPOSAL_DAYS). */
const RESTART_DAYS = 7;

/**
 * @param {string} code
 * @param {string} [message]
 * @returns {never}
 */
function fail(code, message = code) {
  throw Object.assign(new Error(message), { code });
}

/**
 * What harness `kind` has left, from the identity registry's instances (identity/contract/registry.cjs) of its family
 * (shared/remainingCapacity.mjs): out (`limited`) only when every signed-in plan login it could run on is out until a
 * reset; pay per use it runs on now (a key, credits) is never out. Null when nothing is known: no signed-in login
 * (whether it can run at all is `usable`'s question), or a kind of no family.
 * @param {Parameters<typeof remainingCapacity>[0]} instances
 * @param {string} kind
 */
const quotaOf = (instances, kind) => remainingCapacity(instances, kind);

/**
 * When harness `kind`'s usage is back, as the registry's instances name it: the earliest reset of the plan logins it
 * could run on, while every one of them is out. Null when it is not out, or a login's reset time is not known.
 * @param {Parameters<typeof quotaOf>[0]} instances
 * @param {string} kind
 * @returns {number | null} ms since the epoch
 */
function quotaResetOf(instances, kind) {
  const cap = quotaOf(instances, kind);
  // credits with no balance come back when topped up, not at a plan's reset
  if (cap?.limited !== true || cap.payPerUse) return null;
  const basic = parseKind(kind)?.basic;
  const plans = /** @type {NonNullable<typeof instances>} */ (instances).filter(
    (i) => i?.status === 'ok' && (!basic || i.account === basic) && (i.billing === 'subscription' || i.billing === 'harness'),
  );
  const times = plans.map((i) => /** @type {{ limitedUntil?: unknown }} */ (i).limitedUntil);
  return times.every((t) => typeof t === 'number') ? Math.min(.../** @type {number[]} */ (times)) : null;
}

/**
 * Why harness `kind` can't take the piece now, or null when it can.
 * @param {any} o the Orchestrator's dependencies
 * @param {string} kind
 * @param {string[]} needs
 */
async function unfit(o, kind, needs) {
  if (!(await o.usable(kind))) return 'not available now (not installed, not signed in, or switched off)';
  const lacking = needs.filter((n) => o.lacks?.(kind, n) === true);
  if (lacking.length) return `can't use ${lacking.map((n) => NEED_WORDS[n]).join(' or ')} now`;
  if (o.lapsed?.(kind) === true) return 'signed out (its sign-in expired)';
  const cap = o.quota?.(kind);
  if (cap?.limited === true) return cap.payPerUse === 'credits' ? 'out of MoPilot credits' : 'at its usage limit';
  // its logins with usage left are paused from automatic switching: Auto has none to pick
  if (cap?.paused === true) return 'has no login free for automatic picks (its logins are paused)';
  return null;
}

/** @typedef {import('../../../shared/remainingCapacity.d.mts').Capacity} Capacity */

/** What pay per use a harness runs on, as its reason names it. */
const BILLED = { apiKey: 'an API key', credits: 'MoPilot credits' };
/** @param {Capacity} cap a capacity whose fraction is known */
const percentLeft = (cap) => `${Math.round(/** @type {number} */ (cap.fraction) * 100)}% left`;
/** Whether a harness that can take the piece has so little left that one with more goes first (LOW_CAPACITY). */
const nearlyOut = (/** @type {Capacity | null} */ cap) => cap?.fraction != null && cap.fraction < LOW_CAPACITY;
/** What the reason says of a harness's usage: billed per use, or what is left when that is known. */
function standing(/** @type {Capacity | null} */ cap) {
  if (cap?.payPerUse)
    return `runs on ${Object.hasOwn(BILLED, cap.payPerUse) ? BILLED[cap.payPerUse] : 'pay-per-use billing'} (billed per use)`;
  return cap?.fraction != null ? `has usage left (${percentLeft(cap)})` : 'has usage left';
}
/** Most left first: what each holds in plan units, one whose capacity is not known (or pay per use) after every known one. */
const byCapacity = (/** @type {{ cap: Capacity | null }} */ x, /** @type {{ cap: Capacity | null }} */ y) =>
  (y.cap?.units ?? -1) - (x.cap?.units ?? -1);

/** @typedef {'subscription' | 'unknown' | 'payPerUse'} BillingTier */
/** @typedef {{ tier: BillingTier, payPerUse: string | null }} Billing */
/** How a harness's usable login is paid for, the best for the user first. */
const TIERS = ['subscription', 'unknown', 'payPerUse'];

/**
 * How the login harness `kind` runs on now is paid for: pay per use when it runs on a key or credits; an ACP harness's
 * own sign-in is a plan when main reads that plan's usage or its quirks say so (loginBilling), else unknown (opencode
 * may run on the user's own provider keys); Codex and Claude Code run on a plan unless the registry shows the key or
 * credits they run on (a CLI login kept in the keyring is not listed, and is a sign-in to a plan).
 * @param {string} kind
 * @param {Capacity | null} cap
 * @returns {Billing}
 */
function billingOf(kind, cap) {
  if (cap?.payPerUse) return { tier: 'payPerUse', payPerUse: cap.payPerUse };
  const basic = parseKind(kind)?.basic;
  // an ACP harness whose plan usage main reads (a percent left) runs on that plan
  const plan = !basic || cap?.fraction != null || acpQuirks.quirks(basic)?.loginBilling === 'subscription';
  return { tier: plan ? 'subscription' : 'unknown', payPerUse: null };
}

/** @type {Record<string, string>} what a switch's notice calls each pay-per-use billing */
const PAID_NAMES = { apiKey: 'API key', credits: 'MoPilot credits' };
/** How a switch's notice names the billing of the harness it moved to ("API key, billed per use"). */
function billingWords(/** @type {Billing} */ billing) {
  if (billing.tier !== 'payPerUse') return billing.tier === 'subscription' ? 'subscription' : 'billing not known';
  const paid = String(billing.payPerUse);
  return Object.hasOwn(PAID_NAMES, paid) ? `${PAID_NAMES[paid]}, billed per use` : 'billed per use';
}

/** Why a harness "subscriptions only" keeps out was not considered (Settings → General, "Automatic switching may use"). */
const ONLY_PLANS = 'and automatic switching may use only subscriptions (Settings → General)';
const NOT_KNOWN = 'how its login is billed is not known';
const billingRefusal = (/** @type {Billing} */ b, /** @type {Capacity | null} */ cap) =>
  `${b.tier === 'payPerUse' ? standing(cap) : NOT_KNOWN}, ${ONLY_PLANS}`;

/**
 * The harness a linked session of `parentId` runs on, or a chat at its usage limit moves to, of those that can (o.kinds:
 * Codex, Claude Code, then admitted ACP harnesses). A subscription with usage left goes first, then a harness whose
 * billing MoPilot can't see (an ACP harness's own sign-in), then pay per use; within each the parent's own (the only one
 * that can fork its conversation), then the one with the most left (shared/remainingCapacity.mjs), that order among
 * equals and for one whose usage is not known. A nearly spent one (LOW_CAPACITY) takes it only when no other can. Under
 * "subscriptions only" (shared/limitPolicy.mjs autoSwitchBilling, the default) a harness other than the parent's own that
 * is billed per use or whose billing is not known is never picked: staying on the parent's is the user's own choice of
 * billing, not a switch. Refused when none can.
 * @param {{ o: any }} orch
 * @param {string | null} parentId
 * @param {{ needs?: string[], exclude?: string[], billing?: string, own?: string }} [want] exclude: harnesses not to consider
 *   (a restart's own); billing: the "Automatic switching may use" choice, else the one o.prefs holds; own: the harness that
 *   stands for the parent's where there is no parent chat (a new bot: the default harness for new chats)
 * @returns {Promise<{ harness: string, reason: string, billing: Billing, considered: { harness: string, why?: string }[] }>}
 */
async function chooseHarness(orch, parentId, { needs = [], exclude = [], billing: allowed, own: given } = {}) {
  const { o } = orch;
  const own = given ?? o.controller.ref(parentId).kind;
  const paid = (allowed ?? autoSwitchBilling(o.prefs?.())) === 'subscriptionThenPaid';
  const kinds = [...new Set([own, ...(o.kinds?.() ?? [])])].filter((k) => parseKind(k) && !exclude.includes(k));
  const named = (/** @type {string} */ k) => (k === own ? `this chat's harness, ${own}` : k);
  /** why each harness passed over could not take it, or was not the pick */
  /** @type {Map<string, string>} */
  const whys = new Map();
  /** @typedef {{ harness: string, cap: Capacity | null, billing: Billing }} Fit */
  /** @type {Fit[]} the harnesses that can take it, in order, with what each has left and how it is billed */
  const fit = [];
  for (const kind of kinds) {
    const why = await unfit(o, kind, needs);
    if (why) {
      whys.set(kind, why);
      continue;
    }
    /** @type {Capacity | null} */
    const cap = o.quota?.(kind) ?? null;
    const billing = billingOf(kind, cap);
    // the parent's own subscription goes first while it has usage left: nothing can rank above it
    if (kind === own && !nearlyOut(cap) && billing.tier === 'subscription')
      return { harness: kind, reason: `${named(own)}, can do it and ${standing(cap)}`, billing, considered: [{ harness: kind }] };
    if (kind !== own && !paid && billing.tier !== 'subscription') {
      whys.set(kind, billingRefusal(billing, cap));
      continue;
    }
    fit.push({ harness: kind, cap, billing });
  }
  const tierOf = (/** @type {Fit} */ f) => TIERS.indexOf(f.billing.tier);
  /** below 0 when x goes first: usage left, then billing, then the parent's own (while it is not nearly spent), then what is left */
  const rank = (/** @type {Fit} */ x, /** @type {Fit} */ y) =>
    Number(nearlyOut(x.cap)) - Number(nearlyOut(y.cap)) ||
    tierOf(x) - tierOf(y) ||
    (nearlyOut(x.cap) ? 0 : Number(x.harness !== own) - Number(y.harness !== own)) ||
    byCapacity(x, y);
  const pick = [...fit].sort(rank)[0];
  if (!pick) {
    const why = [...whys].map(([k, w]) => `${k}: ${w}`).join('; ') || 'none is set up';
    throw Object.assign(
      new Error(`No harness can take this session now (${why}). Tell the user; it can start once one is available or its usage resets.`),
      { code: 'no_harness', why },
    );
  }
  // each one passed over for what it has left or how it is billed; one after the pick only by order (as much left, or
  // neither known) was never weighed against it, as before every harness was checked
  for (const f of fit) {
    if (f === pick || rank(pick, f) === 0) continue;
    const why = nearlyOut(f.cap)
      ? `nearly at its usage limit (${percentLeft(/** @type {Capacity} */ (f.cap))})`
      : tierOf(f) > tierOf(pick)
        ? `can do it, but ${f.billing.tier === 'payPerUse' ? standing(f.cap) : NOT_KNOWN}`
        : pick.harness === own
          ? "can do it, but this chat's harness goes first"
          : f.cap?.fraction != null
            ? `can do it, but has less usage left (${percentLeft(f.cap)})`
            : 'can do it, but how much usage it has left is not known';
    whys.set(f.harness, why);
  }
  // in the order they were checked, then the pick
  const passed = kinds.filter((k) => whys.has(k)).map((k) => ({ harness: k, why: /** @type {string} */ (whys.get(k)) }));
  const who = pick.harness === own ? `${named(own)},` : pick.harness;
  const chosen = nearlyOut(pick.cap)
    ? `${who} can do it but is nearly at its usage limit (${percentLeft(/** @type {Capacity} */ (pick.cap))}), and no other harness can`
    : `${who} can do it and ${standing(pick.cap)}${pick.billing.tier === 'unknown' ? ` (${NOT_KNOWN})` : ''}`;
  return {
    harness: pick.harness,
    reason: [...passed.map((c) => `${named(c.harness)}: ${c.why}`), chosen].join('; '),
    billing: pick.billing,
    considered: [...passed, { harness: pick.harness }],
  };
}

/**
 * A harness passed by name (not "auto") that lacks what the brief needs is refused before anything is made.
 * @param {{ o: any }} orch
 * @param {string} kind
 * @param {string[]} needs
 */
function requireNeeds(orch, kind, needs) {
  const lacking = needs.filter((n) => orch.o.lacks?.(kind, n) === true);
  if (lacking.length)
    fail(
      'harness_lacks',
      `${kind} can't use ${lacking.map((n) => NEED_WORDS[n]).join(' or ')} now. Pass harness "auto" to let MoPilot pick one that can.`,
    );
}

/** Whether the linked session `childId`'s harness ran out of usage: it is out now, as far as the app knows. */
function ranOut(orch, childId) {
  const harness = orch.journal.child(childId)?.harness;
  return !!harness && orch.o.quota?.(harness)?.limited === true;
}

/**
 * The note and offer for a linked session whose turn failed while its harness was out of usage: a proposal to restart
 * it on another harness (the user starts it, or asks the parent to), carrying its task, its branch and its recent
 * conversation, or a note that none can take it now. One open offer per session: a later failure names the same one.
 * The note wakes the parent, which tells the user.
 * @param {any} orch the Orchestrator
 * @param {string} childId
 */
async function offerRestart(orch, childId) {
  const { o, journal } = orch;
  const child = journal.child(childId);
  // the chat that hears from it now: its parent, or the live ancestor above an archived one (family.cjs)
  const parentId = liveSelfOrAbove(journal, child.parentId, orch.archived);
  const branch = child.useWorktree ? (o.worktreeInfo(child.cwd)?.branch ?? null) : null;
  const open = Object.entries(journal.data.proposals).find(([, p]) => p.args.restartOf === childId && p.status === 'open');
  let none = '';
  // picked again each time, so an open offer moves off a harness that has run out since
  /** @type {{ harness: string } | null} */
  const choice = await chooseHarness(orch, parentId, { needs: child.needs ?? [], exclude: [child.harness] }).catch((error) => {
    if (error?.code !== 'no_harness') noteIgnored('pick a harness to restart a linked session on', error);
    none = error?.why ?? 'none could be checked';
    return null;
  });
  const id = open?.[0] ?? (choice ? `task_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}` : null);
  const now = o.now();
  const lead = `The session "${child.title}" you started (${child.name}, ${childId}) stopped because its harness, ${child.harness}, is at its usage limit.`;
  // a bot's worker restarts where it worked, for its item; a bot's own chat starts a card with its own tool
  const botItem = o.chats.records.get(childId)?.meta?.botItem;
  const startWith = o.chats.records.get(parentId)?.meta?.bot ? 'bot_worker_start' : 'start_session';
  const body = choice
    ? `${lead} A restart on ${choice.harness} is proposed as ${id}, with its task, its recent conversation${branch ? ` and its branch "${branch}"` : ''}. Tell the user in one line; start it with ${startWith} {"proposal_id": "${id}"} only when they ask, or send_message the session once its usage resets.`
    : `${lead} No other harness can take it now: ${none}. Tell the user in one line; send_message the session once its usage resets.`;
  journal.change((d) => {
    if (!d.children[childId]) return; // deleted meanwhile: forget.cjs told the parent
    if (choice && open) d.proposals[open[0]].args.harness = choice.harness;
    else if (choice)
      d.proposals[/** @type {string} */ (id)] = {
        parentId,
        kind: 'own_initiative',
        args: {
          title: child.title,
          prompt: `Continue the task of the session ${child.name} ("${child.title}"), which stopped when its harness, ${child.harness}, reached its usage limit.${branch ? ` Its work so far is on branch "${branch}": merge refs/heads/${branch} to build on it.` : ''}\n\nIts task:\n${child.task ?? child.title}`,
          background: null,
          name: null,
          initiation: 'own_initiative',
          context: 'fresh',
          useWorktree: !!child.useWorktree,
          ...(child.from ? { inFolder: child.from, folderIfNoWorktree: true } : {}),
          ...(child.shared ? { shareFolder: true } : {}),
          ...(botItem ? { botItem } : {}),
          // a session in the parent's folder keeps the write scope it had (writeScope.cjs)
          paths: child.paths ?? null,
          harness: choice.harness,
          needs: child.needs ?? [],
          after: [],
          // read when it starts (spawn.cjs): the restarted session's conversation, in place of the parent's
          excerptFrom: childId,
          restartOf: childId,
        },
        harnessChecked: true,
        turn: null,
        status: 'open',
        createdAt: now,
        expiresAt: now + RESTART_DAYS * 86400000,
        chatId: null,
      };
    addNote(d, parentId, { childId, body, at: now, wakes: true });
  });
  return id;
}

module.exports = {
  quotaOf,
  unfit,
  quotaResetOf,
  chooseHarness,
  billingOf,
  billingWords,
  requireNeeds,
  ranOut,
  offerRestart,
  NEEDS,
  RESTART_DAYS,
};
