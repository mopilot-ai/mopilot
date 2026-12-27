// What a chat's access says about a move before it is recorded: why a switch nobody confirms cannot hold the chat's access, and the row the chat stands on, read for the callers that record a pending switch (settings, the phone, the side panel).
const { carried, currentRow, planOn } = require('./switchPermission.cjs');
const { parseKind } = require('../../shared/harnessKind.mjs');

/**
 * The segment the chat is on now, as `carried` reads it, or null when the chat has none.
 * @param {any} r the SwitchRunner @param {string} chatId
 */
function currentSegment(r, chatId) {
  const seg = r.chats.record(chatId)?.segments?.at(-1);
  return seg?.kind ? seg : null;
}

/**
 * Why the chat's access stops a move to `harness` that nobody confirms, in words safe to show, or null when it can go (or cannot be known yet:
 * a basic agent that has not reported its modes). A first-tier target never refuses a Plan or Full access chat: it has every row and its own Plan.
 * @param {any} live main's late-bound services: switchRunner, acpAdmission
 * @param {string} chatId @param {string} harness
 */
function accessStops(live, chatId, harness) {
  const r = live.switchRunner;
  const seg = r && currentSegment(r, chatId);
  if (!seg) return null;
  const basic = parseKind(harness)?.basic;
  const catalog = basic ? live.acpAdmission?.list?.().find((/** @type {any} */ h) => h.id === basic)?.catalog : null;
  return carried(r, chatId, seg, harness, null, true).preflight(catalog);
}

/**
 * The row the chat's access stands on now ("plan" included), or null when it stands on none: what the router remembers a refusal against.
 * @param {any} live @param {string} chatId
 */
function accessRow(live, chatId) {
  const r = live.switchRunner;
  const seg = r && currentSegment(r, chatId);
  if (!seg) return null;
  return planOn(r, chatId, seg) ? 'plan' : currentRow(r, chatId, seg, true);
}

module.exports = { accessStops, accessRow };
