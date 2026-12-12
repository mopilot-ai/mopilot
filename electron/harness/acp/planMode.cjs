// Applies per-turn Plan toggle (opts.plan) to a local ACP session via its quirks' plan mode or config option.
const { acpPlanExit, acpPlanOn, selectValues } = require('../../../shared/acpMode.mjs');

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
  if (typeof plan !== 'boolean' || chat.isolated) return;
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

module.exports = { applyPlanMode };
