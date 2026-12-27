// A switch keeps the chat's permission: the target's row at the same level, else the nearest lower one (never a riskier one), and a lowered row is said.
// The row is held to the machine's ceiling when it has one (a Host's `permissionMax`).
// The level comes from the chat's live session (what its composer shows), else its saved choice; a basic harness's from the anchor of its current mode.
const { acpModeControl, acpPlanOn, isAgentMode, anchoredRows, rowOfMode, ROW_OF_ANCHOR } = require('../../shared/acpMode.mjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { appPermission } = require('../../shared/permissionMenu.mjs');
const { carryRow, loweredNote, cappedNote, SHORT } = require('../../shared/permissionCarry.mjs');
const { switchAccess, resolveAccess, autoAccess, accessHeldSay, loweredFullSay } = require('../../shared/switchAccess.mjs');
const { keepFullOnAutoSwitch } = require('../../shared/limitPolicy.mjs');
const { withinCeiling } = require('../../shared/host/policy.mjs');
const { standingMode, standingPermission } = require('../../shared/effectivePermission.mjs');
const { segmentKey } = require('../platform/segmentOwner.cjs');
const { noteIgnored, messageOf } = require('../ignored.cjs');

/** @type {Set<string>} */
const LADDER = new Set(Object.values(ROW_OF_ANCHOR));
/** The mode id a basic harness names its plan mode by. */
const PLAN_ID = 'plan';
const onLadder = (/** @type {unknown} */ p) => (typeof p === 'string' && LADDER.has(p) ? p : null);
/** Every row of the ladder, as a first-tier target (Codex, Claude Code) has them all. */
const ALL_ROWS = [...LADDER].map((id) => ({ id, permission: id }));
/** The flag that keeps a switch from widening access (#6336 A1). */
const KEEPS_ACCESS = 'chat.switchKeepsAccess';
/**
 * Whether a switch may never widen access: always when nobody is there to tap (`auto`), so the flag's kill can't open that path; else as the flag says.
 * @param {any} r the SwitchRunner
 * @param {boolean} auto
 */
const keepsAccess = (r, auto) => auto || r.flag(KEEPS_ACCESS);

/**
 * The permission row the chat is on in its current segment `seg`, or null when it stands on none (an agent's own mode, plan).
 * @param {any} r the SwitchRunner
 * @param {string} chatId
 * @param {{ kind: string, nativeId: string }} seg
 * @param {boolean} [auto] a switch with nobody to tap
 */
function currentRow(r, chatId, seg, auto = false) {
  const basic = parseKind(seg.kind)?.basic;
  const keeps = keepsAccess(r, auto);
  if (!basic) {
    const live = appPermission(standingMode(r.sessions?.get(chatId)));
    // a chat in Plan is in Plan: its saved row (what it returns to after the plan) is not what it may do now
    if (keeps && live === 'plan') return 'plan';
    const saved = appPermission(r.chats.record(chatId).meta?.config?.permission ?? r.prefs().permission);
    return onLadder(live) ?? (keeps && saved === 'plan' ? 'plan' : onLadder(saved));
  }
  const chat = r.acpHost?.chats.get(segmentKey(seg.kind, seg.nativeId));
  const control = acpModeControl(chat?.state);
  const q = r.acpQuirks.describe(basic);
  // in its plan mode because of the Plan switch: the chat's access is what Plan goes back to (acp/planMode.cjs), and
  // Plan itself travels as the chat's own switch
  // only when what Plan remembers is this control: an agent with a separate plan option (codex-acp's collaboration_mode)
  // keeps its access on the mode, which Plan never touched
  const before = chat?.planBefore;
  // (nothing is remembered for a chat whose agent is not running)
  const restores = !!before && before.via === control?.via && (before.via === 'mode' || before.configId === control?.configId);
  const current = restores && acpPlanOn(chat.state, q?.plan) ? before.value : control?.current;
  if (keeps && current === PLAN_ID && isAgentMode(q?.agentModes, PLAN_ID)) return 'plan';
  if (!current || isAgentMode(q?.agentModes, current)) return null;
  return onLadder(rowOfMode(q?.anchors, current));
}

/**
 * Whether the chat is in Plan now: its switch is on, which its agent hears only with the next message, or its basic agent is in its plan mode and the switch was
 * not turned off since.
 * @param {any} r the SwitchRunner @param {string} chatId @param {{ kind: string, nativeId: string }} seg
 */
function planOn(r, chatId, seg) {
  const on = r.sessions?.get(chatId)?.plan;
  if (on === true || on === false) return on;
  const basic = parseKind(seg.kind)?.basic;
  const state = basic && r.acpHost?.chats.get(segmentKey(seg.kind, seg.nativeId))?.state;
  return !!state && acpPlanOn(state, r.acpQuirks.describe(basic)?.plan);
}

/**
 * Put a basic harness's prepared session on the permission row `row` or the nearest lower one it has; a refusal is said and the session keeps its mode.
 * @param {any} r the SwitchRunner
 * @param {string} basic the target's harness id
 * @param {string} row the chat's permission row
 * @param {{ chat?: any }} prepared
 */
async function enterRow(r, basic, row, prepared) {
  const chat = prepared.chat;
  const control = acpModeControl(chat?.state);
  if (!control) return;
  const q = r.acpQuirks.describe(basic);
  const rows = control.options
    .filter((m) => !isAgentMode(q?.agentModes, m.id))
    .map((m) => ({ id: m.id, permission: rowOfMode(q?.anchors, m.id) }));
  const best = carryRow(row, rows);
  if (!best) return;
  if (best.lowered) r.toast('info', loweredNote(row, best.permission, q?.label ?? basic), null);
  const now = rows.find((m) => m.id === control.current);
  if (best.id === control.current || now?.permission === best.permission) return;
  try {
    if (control.via === 'mode') await r.acpHost.setMode(chat.key, best.id);
    else await r.acpHost.setConfigOption(chat.key, control.configId, best.id);
  } catch (error) {
    noteIgnored('carry the permission onto the basic session', error);
  }
}

/**
 * A basic target's modes that stand for a row, its own plan mode when it has one, and what it truly lands on when no
 * row applies (its current mode's real anchor, named even when that mode is excluded from `rows` as the agent's own).
 * @param {any} r the SwitchRunner
 * @param {string} basic the target's harness id
 * @param {ReturnType<typeof acpModeControl>} control
 */
function targetModes(r, basic, control) {
  const q = r.acpQuirks.describe(basic);
  const rows = anchoredRows(control?.options ?? [], q?.anchors, q?.agentModes);
  // some agents name theirs otherwise (Copilot's is a URL)
  const plan = q?.plan?.mode ?? PLAN_ID;
  const planId = control?.options.some((m) => m.id === plan) ? plan : null;
  const landing = control?.current ? { permission: rowOfMode(q?.anchors, control.current) } : null;
  return { rows, planId, landing };
}

/**
 * Put a basic target's prepared session on the mode `id` (a decision's pick), unless it is there already. A failure
 * here is the switch's own: #6336 A1 means the chat never lands on a riskier mode than the decision named, so a mode
 * that didn't take fails the switch rather than leaving the chat on whatever it landed on.
 * @param {any} r the SwitchRunner
 * @param {{ chat?: any }} prepared
 * @param {string} id
 * @param {string} label the target's name, for the refusal
 * @returns {Promise<string | null>} why it failed, or null
 */
async function setModeId(r, prepared, id, label) {
  const chat = prepared.chat;
  const control = acpModeControl(chat?.state);
  if (!control || control.current === id) return null;
  try {
    if (control.via === 'mode') await r.acpHost.setMode(chat.key, id);
    else await r.acpHost.setConfigOption(chat.key, control.configId, id);
    return null;
  } catch (error) {
    noteIgnored('carry the access onto the basic session', error);
    return `Couldn't set ${label}'s access (${messageOf(error)}).`;
  }
}

/** The machine's ceiling now (a Host's `permissionMax`), read live: the owner may lower it at any moment of a switch. @param {any} r the SwitchRunner */
const ceilingOf = (r) => r.prefs().permissionMax;

/**
 * The row a chat in Plan goes back to after it, held to the machine's ceiling, or null when there is none: the one its basic agent's Plan remembers (`saved`, as
 * currentRow reads it; asking, for a plan mode picked as the agent's own), else the chat's saved one. Never Full access, which a switch takes along only when it
 * was asked about.
 * @param {any} r the SwitchRunner
 * @param {string} chatId
 * @param {{ kind: string }} seg
 * @param {string | null} saved
 */
function planBase(r, chatId, seg, saved) {
  const own = () => onLadder(appPermission(standingPermission(r.prefs(), r.chats.record(chatId).meta?.config)));
  const standing = saved !== PLAN_ID ? saved : parseKind(seg.kind)?.basic ? 'default' : own();
  const base = standing === 'full-access' ? 'default' : standing;
  const max = ceilingOf(r);
  return base && max && !withinCeiling(base, max) ? max : base;
}

/**
 * Plan carried onto a basic harness's session remembers the mode it goes back to, as a Plan switched on there does
 * (acp/planMode.cjs): leaving Plan, or switching on from there, would else end on Read-only.
 * @param {{ chat?: any }} prepared
 * @param {{ id: string } | null} back the session's mode for the row Plan goes back to
 */
function rememberBase(prepared, back) {
  const chat = prepared.chat;
  const { via, configId, current } = /** @type {NonNullable<ReturnType<typeof acpModeControl>>} */ (acpModeControl(chat.state));
  if (back && back.id !== current) chat.planBefore = { via, ...(via === 'config' ? { configId } : {}), value: back.id };
}

/**
 * Why a basic harness's session cannot stand within the ceiling, or null when it does. A mode the agent has not anchored to a row, and a session with no mode control, are as risky as Full access.
 * @param {any} r the SwitchRunner
 * @param {string} basic the target's harness id
 * @param {{ chat?: any }} prepared
 */
function overCeiling(r, basic, prepared) {
  const max = ceilingOf(r);
  if (!max || withinCeiling('full-access', max)) return null;
  const current = acpModeControl(prepared.chat?.state)?.current;
  const q = r.acpQuirks.describe(basic);
  const landed = current && Object.hasOwn(q?.anchors ?? {}, current) ? rowOfMode(q?.anchors, current) : null;
  if (landed && withinCeiling(landed, max)) return null;
  return `${q?.label ?? basic} has no mode within this machine's limit (${SHORT[max]})`;
}

/**
 * What a switch of the chat from its current segment `seg` to `harness` carries, each held to the ceiling as it is read at that moment: `into(prepared)` puts a basic target's prepared session on the
 * chat's row (or the nearest lower one) and answers why it cannot stand within the ceiling, or null; `config()` is the saved permission a first-tier target's chat gets. Both are nothing for a chat on no row.
 * @param {any} r the SwitchRunner
 * @param {import('../../shared/model/harness.d.ts').PendingSwitch['auto'] | false} [mark] the pending switch's `auto` mark: a switch with nobody to tap
 *   resolves a decision itself (autoAccess, never the user's tap) and, finding no safe row, holds with a distinct "Couldn't move to…" refusal
 *   instead of asking. What each value is: 'step' a usage limit or the fallback order (the caller reads the refusal back, isAccessHeld, and tries the next step);
 *   'route' Global Auto (the send drops the move); true an agent's tool, the phone, the side panel or the command line (the send drops the move).
 *   Only 'step' and 'route' may keep Full access, and only when the user's setting says so: the other callers always lower it.
 */
function carried(r, chatId, seg, harness, tapped, mark = false) {
  const auto = !!mark;
  const saved = currentRow(r, chatId, seg, auto);
  const basic = parseKind(harness)?.basic;
  // Plan is what the chat may do now, not the row it goes back to: a basic target takes it as its own plan mode, else Read-only
  const planning = saved === PLAN_ID || planOn(r, chatId, seg);
  const keeps = keepsAccess(r, auto);
  // the user said Full access may go along when a switch moves by itself (Settings, General)
  const keepFull = (mark === 'step' || mark === 'route') && keepFullOnAutoSwitch(r.prefs());
  /** @type {{ from: 'full-access', to: string, say: string } | null} Full access this switch lowered, said in the chat's divider */
  let lowered = null;
  let held = false;
  /** @param {string | null} permission the row the chat lands on */
  const noteLowered = (permission) => {
    const say = loweredFullSay(saved, permission);
    lowered = say && permission ? { from: 'full-access', to: permission, say } : null;
  };
  const labels = { label: r.label(harness), fromLabel: r.label(seg.kind) };
  // a Host's owner may have lowered the ceiling since the chat's row was set (a held switch settles with a later send)
  const rowNow = () => {
    const max = ceilingOf(r);
    if (!saved || saved === 'plan' || !max || withinCeiling(saved, max)) return saved;
    r.toast('info', cappedNote(saved, max), null);
    return max;
  };
  /** What a first-tier target does with the chat's access; it has every row and its own Plan. A Plan over another row goes along as the chat's switch, over a row that asks for nothing. */
  const tierDecision = () => {
    const from = planning && saved === 'full-access' ? planBase(r, chatId, seg, saved) : rowNow();
    return switchAccess({ from, rows: ALL_ROWS, planId: PLAN_ID, ...labels });
  };
  /** What a basic target does with it. @param {ReturnType<typeof targetModes>} modes */
  const basicDecision = (modes) => switchAccess({ from: planning ? PLAN_ID : rowNow(), ...modes, ...labels });
  /** @param {ReturnType<typeof switchAccess>} d */
  const resolve = (d) => (auto ? autoAccess(d, { keepFull }) : resolveAccess(d, tapped));
  /** The refusal to switch, in words, or null when the switch may go on. @param {ReturnType<typeof switchAccess>} d */
  const refusal = (d) => {
    if (resolve(d).go || !('say' in d)) return null;
    held = true;
    if (!auto) return `${d.say} Staying on ${labels.fromLabel}.`;
    const body = d.say.startsWith(labels.label) ? `it${d.say.slice(labels.label.length)}` : d.say;
    return accessHeldSay(labels.label, body.replace(/\s*This chat is .*$/, ''));
  };
  const carry = {
    /** Before anything starts: why a first-tier target may not take the chat's access, or null. */
    refuse: () => (keeps && !basic && !r.isolated(chatId) ? refusal(tierDecision()) : null),
    /** Whether this switch was stopped by the chat's access (not by the agent): the caller may drop it rather than keep it waiting. */
    held: () => held,
    /** What the saved segment and the divider record when this switch lowered Full access: `{ lowered: { from, to } }`, else nothing. */
    loweredRecord: () => (lowered ? { lowered: { from: lowered.from, to: lowered.to } } : {}),
    /** The divider note's words, with those of a lowered Full access after them and then `head`, the words before it. @param {string} divider */
    said: (divider) => (lowered ? { text: `${divider} · ${lowered.say}`, head: divider } : { text: divider }),
    /**
     * Before the switch starts: why a basic target's modes (its catalog, when the harness has reported them) cannot hold the chat's access, or null
     * when they can or are not known yet. A first-tier target is `refuse()`.
     * @param {any} catalog the target's `{ modes, configOptions }` as the harness declared them
     */
    preflight: (catalog) => {
      if (!basic || r.isolated(chatId)) return carry.refuse();
      const control = acpModeControl(catalog);
      if (!control || !keeps) return null;
      return refusal(basicDecision(targetModes(r, basic, control)));
    },
    config: () => {
      if (basic) return {};
      if (!keeps || r.isolated(chatId)) {
        const row = rowNow();
        return row ? { permission: row } : {};
      }
      const d = tierDecision();
      const res = resolve(d);
      if (d.kind === 'plan') {
        // Plan carries, and with it what the chat returns to after the plan
        const base = planBase(r, chatId, seg, saved);
        return { permission: PLAN_ID, ...(base ? { planBasePermission: base } : {}) };
      }
      noteLowered(res.permission);
      return res.permission ? { permission: res.permission } : {};
    },
    into: async (/** @type {any} */ prepared, /** @type {unknown} */ origin) => {
      // an isolated (MoMo) chat's mode is pinned at session creation and never moves (electron/harness/acp/isolation.cjs
      // guardSetting): #6336 A1's own carrying never applies to it, same as a flag-off switch's enterRow below
      if (keeps && basic && !r.isolated(chatId)) {
        const modes = targetModes(r, basic, acpModeControl(prepared.chat?.state));
        const d = basicDecision(modes);
        const no = refusal(d);
        if (no) {
          r.toast('error', no, origin);
          return no;
        }
        const res = resolve(d);
        noteLowered(res.permission);
        if ((d.kind === 'carry' || d.kind === 'plan') && d.note) r.toast('info', d.note, null);
        if (res.id) {
          const failed = await setModeId(r, prepared, res.id, labels.label);
          if (failed) {
            r.toast('error', failed, origin);
            return failed;
          }
        }
        if (d.kind === 'plan') rememberBase(prepared, carryRow(planBase(r, chatId, seg, saved) ?? 'default', modes.rows));
      } else {
        const row = basic && rowNow();
        if (row) await enterRow(r, /** @type {string} */ (basic), row, prepared);
      }
      const over = basic ? overCeiling(r, basic, prepared) : null;
      if (over) r.toast('error', over, origin);
      return over;
    },
  };
  return carry;
}

module.exports = { currentRow, planOn, enterRow, carried, overCeiling, targetModes, setModeId };
