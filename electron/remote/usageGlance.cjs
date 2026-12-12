// What the phone's usage ring is about (usage.glance, #6224): the plan windows that apply to the agent, login and model a chat's next message uses, or a new chat's on the agent asked about. It composes what the chat's menu and the usage readers already say; where it can't tell whose plan that is, it answers nothing.
const { parseKind } = require('../../shared/harnessKind.mjs');
const { startHarnessFromList } = require('../../shared/harnessStart.mjs');
const { readerFor } = require('../harness/planUsage/index.cjs');
const { clock } = require('../platform/ports/clock.cjs');

const NOTHING = { glance: null };

/** How long the agents a new chat is offered are remembered: listing them checks every one of their sign-ins. */
const OFFERED_FOR_MS = 10 * 60_000;
/** @type {WeakMap<object, { at: number, listed: Parameters<typeof startHarnessFromList>[0]['listed'] }>} */
const offered = new WeakMap();

/** A window metering one model only (Claude Code's "Weekly Sonnet", "Weekly Fable only"): the model's word. */
const SCOPED = /^Weekly (\S+)/;

/**
 * The windows the next message spends: every window of the plan, less one that meters a model the chat is not on.
 * @template {{ label: string }} W @param {string} family @param {string | null | undefined} model @param {W[]} windows
 * @returns {W[]}
 */
function applicableWindows(family, model, windows) {
  if (family !== 'claude') return windows;
  const on = String(model ?? '').toLowerCase();
  return windows.filter((w) => {
    const scope = SCOPED.exec(w.label)?.[1].toLowerCase();
    return !scope || on.includes(scope);
  });
}

/**
 * The login's row: the one the chat is pinned to, else the one the menu says is serving it, else the agent's active one.
 * A serving login that matches no row, or two, names no row: another login's figure is worse than none.
 * @param {any[]} rows this agent's rows of a usage read @param {{ id?: string | null, pinned?: boolean, serving?: string | null, unknown?: boolean } | undefined} own
 */
function loginRow(rows, own) {
  if (own?.unknown) return rows.length === 1 ? rows[0] : null;
  if (own?.pinned && own.id) return rows.find((r) => r.account === own.id) ?? null;
  if (own?.serving) {
    const named = rows.filter((r) => r.label === own.serving);
    return named.length === 1 ? named[0] : null;
  }
  return rows.find((r) => r.active) ?? null;
}

/**
 * The chat, or the agent New chat would start on. The phone supplies its remembered pick, while the Mac owns
 * whether the saved default or the last used agent wins, even when those prefs change during the list's lifetime.
 * @param {any} svc @param {{ chatId?: string, harness?: string }} p @returns {Promise<{ chatId?: string, harness?: string } | null>}
 */
async function targetOf(svc, p) {
  if (p.chatId) return { chatId: p.chatId };
  let kept = offered.get(svc);
  if (!kept || clock.now() - kept.at >= OFFERED_FOR_MS) {
    const listed = await svc.ops.harnesses();
    kept = { at: clock.now(), listed };
    // none is not kept: the first sign-in shows at the next read
    if (listed.some((/** @type {any} */ h) => !h.unavailable)) offered.set(svc, kept);
  }
  const harness = startHarnessFromList({
    listed: kept.listed,
    remote: false,
    host: 'local',
    pick: null,
    remembered: p.harness ?? null,
    start: svc.ops.newChatStart?.() ?? null,
  });
  return harness ? { harness } : null;
}

/**
 * A machine chat's rows, or null when they may not be what it spends: a held switch (its model is not known yet), a
 * Host that does not say the agent runs on its own sign-in, a key or lease this Mac could lend it, or several logins
 * (which one the chat is on is not said).
 * @param {any} svc @param {any} menu @param {string} agent
 */
function machineRows(svc, menu, agent) {
  const host = svc.host();
  if (menu.switching || host?.allowed() !== true) return null;
  const machine = host.rows().find((/** @type {any} */ r) => r.id === menu.machine.id);
  if (machine?.status !== 'online') return null;
  const there = machine.agents.find((/** @type {any} */ a) => a.id === agent);
  if (there?.using !== 'own' || there.lent || there.lendable || there.sources?.key || there.sources?.org) return null;
  if (there.logins?.length !== 1) return null;
  const [login] = there.logins;
  if (login.state !== 'ok' || login.billing !== 'subscription' || !login.usage?.length) return null;
  // Hosts do not send a measurement timestamp with login windows. Never turn their cache into a fresh read.
  return [
    {
      label: login.label,
      state: 'available',
      active: true,
      windows: login.usage.map((/** @type {any} */ w) => ({ ...w, at: 0, stale: true })),
    },
  ];
}

/**
 * @param {{ ops: any, host: () => any }} svc the RemoteService
 * @param {{ chatId?: string, harness?: string, model?: string }} p a chat; or a new chat's agent and remembered model; or neither
 */
async function readUsageGlance(svc, p) {
  const target = await targetOf(svc, p);
  if (!target) return NOTHING;
  const menu = await svc.ops.options({ ...target, plan: true });
  const kind = parseKind(menu?.harnessId);
  // an agent whose plan meters only some of its models (opencode's Go plan, Antigravity's model groups) has no one figure
  const reader = kind?.basic ? readerFor(kind.basic) : null;
  if (!kind || (kind.basic && (!reader || reader.drivesLimits === false))) return NOTHING;
  const machine = menu.machine ?? null;
  // A Host chat whose machine was lost or hidden must never fall back to this Mac's quota.
  if (!machine && p.chatId && typeof svc.ops.usageMachineName?.(p.chatId) === 'string') return NOTHING;
  // read at the background pace: the phone asks on a timer, which must not read providers as often as an open usage page
  const rows = machine
    ? machineRows(svc, menu, kind.basic ?? kind.family)
    : kind.basic
      ? basicRows(svc.ops.basicUsageGlance?.(kind.basic), menu.harness ?? kind.basic)
      : ((await svc.ops.usage({ refresh: false, background: true }))?.accounts ?? []).filter(
          (/** @type {any} */ r) => r.harness === kind.family,
        );
  // a machine's menu names no login of this Mac's
  const row = rows && loginRow(rows, machine ? undefined : menu.account);
  if (!row || row.state !== 'available') return NOTHING;
  // the model a new chat remembers, while the agent still lists it
  const remembered =
    !p.chatId && target.harness === p.harness && menu.models?.some((/** @type {any} */ m) => m.id === p.model) ? p.model : null;
  const windows = applicableWindows(kind.family, remembered ?? menu.model, row.windows);
  if (!windows.length) return NOTHING;
  return {
    glance: {
      harness: String(menu.harnessId),
      label: String(menu.harness ?? menu.harnessId),
      account: String(row.label),
      computer: machine ? String(machine.name) : null,
      windows,
    },
  };
}

/** The app owns ACP readings; the phone only consumes the admitted reader's current projection. */
function basicRows(/** @type {any} */ reading, /** @type {string} */ label) {
  if (reading?.fetchState !== 'success' || !reading.windows?.length) return null;
  return [
    {
      label: reading.plan || label,
      state: 'available',
      active: true,
      windows: reading.windows.map((/** @type {any} */ w) => ({ ...w, at: reading.at, stale: false })),
    },
  ];
}

module.exports = { readUsageGlance, applicableWindows, loginRow };
