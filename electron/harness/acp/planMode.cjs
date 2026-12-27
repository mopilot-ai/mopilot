// Applies per-turn Plan toggle (opts.plan) to a local ACP session via its quirks' plan mode or config option.
const { acpPlanExit, acpPlanOn, selectValues } = require('../../../shared/acpMode.mjs');
const { noteIgnored } = require('../../ignored.cjs');

/**
 * Aligns an ACP chat's native plan mode with the message's `plan` toggle before prompting.
 * Entering plan remembers the prior non-plan value so turning Plan off restores it; otherwise falls back to `acpPlanExit`.
 * A brand-new chat opened in plan via ModePicker defaults (`chat.openedInPlan`) keeps plan on its first prompt when `plan === false`.
 * @param {any} host the AcpHost
 * @param {any} chat
 * @param {boolean | undefined} plan
 * @param {() => void} [current]
 */
async function applyPlanMode(host, chat, plan, current = () => undefined) {
  if (typeof plan !== 'boolean') return;
  // the message's own toggle settles it; a leave still under way from the last turn's end finishes first
  chat.planOffDue = false;
  if (chat.planLeaving) await chat.planLeaving;
  await alignPlan(host, chat, plan, current);
}

/**
 * @param {any} host
 * @param {any} chat
 * @param {boolean} plan
 * @param {() => void} [current]
 */
async function alignPlan(host, chat, plan, current = () => undefined) {
  if (chat.isolated) return;
  const quirks = host.quirksOf?.(chat.harness);
  const marker = quirks?.plan;
  if (!marker) return;
  const active = acpPlanOn(chat.state, marker);
  if (plan) {
    chat.openedInPlan = false;
    if (active) return;
    if (typeof marker.mode === 'string') {
      const modes = chat.state?.modes;
      const available = Array.isArray(modes?.availableModes) ? modes.availableModes : [];
      if (available.length && !available.some((m) => m?.id === marker.mode)) return;
      if (typeof modes?.currentModeId === 'string' && modes.currentModeId !== marker.mode)
        chat.planBefore = { via: 'mode', value: modes.currentModeId };
      await host.setMode(chat.key, marker.mode);
    } else if (typeof marker.configOption === 'string') {
      const opt = (chat.state?.configOptions ?? []).find((o) => o?.id === marker.configOption);
      if (!opt || (opt.type === 'select' && !selectValues(opt).some((v) => v.value === marker.value))) return;
      if (opt.currentValue !== undefined && opt.currentValue !== marker.value)
        chat.planBefore = { via: 'config', configId: marker.configOption, value: opt.currentValue };
      await host.setConfigOption(chat.key, marker.configOption, marker.value);
    } else return;
    host.assertChatCurrent(chat);
    current();
    return;
  }
  if (!active) {
    chat.openedInPlan = false;
    return;
  }
  if (chat.openedInPlan) {
    chat.openedInPlan = false;
    return;
  }
  const prior = chat.planBefore;
  chat.planBefore = null;
  if (typeof marker.mode === 'string') {
    const available = Array.isArray(chat.state?.modes?.availableModes) ? chat.state.modes.availableModes : [];
    const restore =
      prior?.via === 'mode' &&
      typeof prior.value === 'string' &&
      prior.value !== marker.mode &&
      (!available.length || available.some((m) => m?.id === prior.value))
        ? prior.value
        : acpPlanExit({ ...chat.state, anchors: quirks.anchors, plan: marker })?.modeId;
    if (!restore) return;
    await host.setMode(chat.key, restore);
  } else if (typeof marker.configOption === 'string') {
    // active above means the marker's option was found among this session's config options
    const opt = chat.state.configOptions.find((o) => o?.id === marker.configOption);
    const values = selectValues(opt);
    const restore =
      prior?.via === 'config' &&
      prior.configId === marker.configOption &&
      prior.value !== marker.value &&
      (opt.type !== 'select' || values.some((v) => v.value === prior.value))
        ? prior.value
        : acpPlanExit({ ...chat.state, anchors: quirks.anchors, plan: marker })?.modeId;
    if (restore === undefined) return;
    await host.setConfigOption(chat.key, marker.configOption, restore);
  }
  host.assertChatCurrent(chat);
  current();
}

/**
 * A mode or option picked for the chat, by whatever surface: said as a pick (session/planTurn.cjs), so picking the plan
 * mode turns Plan on even when the agent is in it already.
 */
function sayPicked(host, key, what) {
  const chat = host.chats?.get(key);
  const marker = chat && host.quirksOf?.(chat.harness)?.plan;
  // picking the plan mode itself makes it the chat's access, not a stop on the way back to the one before Plan; and the
  // turn that runs no longer leaves it when it ends, for a Plan switched off before the pick
  if (marker && what === (marker.mode ?? marker.configOption) && acpPlanOn(chat.state, marker)) {
    chat.planBefore = null;
    chat.planOffDue = false;
  }
  host.emitEvent({ key, kind: 'state', state: { planPicked: what } });
}

/**
 * Set a session mode, or a config option and its value, and say it as a pick.
 * @param {any} host
 * @param {string} key
 * @param {{ modeId?: string, configId?: string, value?: unknown }} pick
 */
async function pickSetting(host, key, { modeId, configId, value }) {
  if (configId === undefined) await host.setMode(key, modeId);
  else await host.setConfigOption(key, configId, value);
  sayPicked(host, key, configId ?? modeId);
}

/**
 * The Plan switch turned on or off. Off between turns, the agent leaves its plan mode now, so the picker says what the next
 * message runs with; off during a turn, which keeps its mode, it leaves when the turn ends (leaveDuePlan).
 */
async function planSwitched(host, key, on) {
  const chat = host?.chats?.get(key);
  if (!chat) return;
  chat.planOffDue = !on && !!chat.prompting;
  if (on || chat.prompting) return;
  chat.openedInPlan = false;
  await applyPlanMode(host, chat, false);
}

/** A turn ended: leave the plan mode the switch turned off while it ran. */
function leaveDuePlan(host, chat) {
  if (!chat.planOffDue) return;
  chat.planOffDue = false;
  chat.openedInPlan = false;
  chat.planLeaving = alignPlan(host, chat, false)
    .catch((error) => noteIgnored("leave the agent's plan mode", error))
    .finally(() => (chat.planLeaving = null));
}

module.exports = { applyPlanMode, pickSetting, sayPicked, planSwitched, leaveDuePlan };
