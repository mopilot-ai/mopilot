// Computer use in a turn that read flagged content (G3, #3571): the clicks and Return presses that ask on the existing card although nothing flagged them.
const { kindOfName } = require('../browser/siteRisk.cjs');
const { NOT_ACTIONS, clip, irreversible } = require('../contract/policy.cjs');
const { elementAt } = require('./desktopUtil.cjs');

/** Names the browser's word list (siteRisk.cjs kindOfName) does not cover: sharing and submitting. */
const SHARE = /\b(share|submit)\b/i;
/** What the card says for each kind kindOfName gives, and for sharing. @type {Record<string, string>} */
const VERB = {
  delete: 'delete',
  transfer: 'pay',
  purchase: 'pay',
  send_message: 'send',
  password_change: 'change a password',
  share: 'share',
};
const TEXT = new Set(['AXTextField', 'AXTextArea', 'AXSearchField', 'AXComboBox']);

/**
 * The card a control's name asks for in a tainted turn, or null: a control whose name means send, delete, submit, pay,
 * publish or share. A control that is content or a state (a field's text, a row, a toggle) is never judged by its name,
 * and a point with nothing readable under it asks nothing.
 * @param {{ role?: string, title?: string } | null | undefined} element
 * @returns {{ verb: string, summary: string } | null}
 */
function taintedClick(element) {
  const name = String(element?.title ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name || !element || NOT_ACTIONS.has(/** @type {string} */ (element.role))) return null;
  const kind = kindOfName(name) || (SHARE.test(name) ? 'share' : null);
  return kind ? { verb: VERB[kind], summary: clip(name) } : null;
}

/** Whether a key sequence presses Return or Enter. @param {string[]} combos */
const pressesReturn = (combos) => combos.some((c) => /(^|\+)(return|enter)$/i.test(c));

/** Whether typed text carries a line break, which submits a one-line field. @param {unknown} text */
const hasBreak = (text) => /[\r\n]/.test(String(text));

/** Whether an element is a text field. @param {{ role?: string } | null | undefined} el */
const isTextField = (el) => TEXT.has(/** @type {string} */ (el?.role));

/** The card for Return (or a line break) in a text field. */
const taintedReturn = () => ({ verb: 'send', summary: 'press Return in a text field' });

const keyed = (/** @type {string} */ bundleId, /** @type {{ verb: string, summary: string }} */ hit) => ({
  ...hit,
  key: `${bundleId}\u0000${hit.verb}\u0000${hit.summary}`,
});

/**
 * The background app tools' extra card in a tainted turn: a click or menu item named so, Return in a text field the action
 * targets, a line break typed. `t` is the resolved target ({ el }), `combo` the key.
 * @param {{ tainted: (chatId: string) => boolean }} cu
 * @param {string} chatId @param {string} action @param {any} args @param {any} t @param {string} combo
 */
function appTainted(cu, chatId, action, args, t, combo) {
  if (!cu.tainted(chatId)) return null;
  /** @type {{ verb: string, summary: string } | null} */
  let hit = null;
  if (action === 'click') hit = taintedClick(t.el ? { role: t.el.role, title: t.el.label } : null);
  else if (action === 'menu') hit = taintedClick({ title: args.path.slice(-1)[0] });
  else if (action === 'key') hit = pressesReturn([combo]) && isTextField(t.el) ? taintedReturn() : null;
  else if (action === 'type') hit = hasBreak(args.text) ? taintedReturn() : null;
  return hit;
}

/**
 * What an action in a background app would do that can't be undone ({verb, summary, key}), as the desktop_* tools judge it, or,
 * in a turn that read flagged content, what its name or key makes risky; null for neither.
 * @param {any} cu @param {{ chatId: string, app: { bundleId: string, name: string } }} c @param {string} action @param {any} args
 * @param {any} t the resolved target ({ el }) @param {string} combo
 */
function appConsequence(cu, c, action, args, t, combo) {
  const app = { bundleId: c.app.bundleId, name: c.app.name };
  const flag = { irreversible: args.irreversible === true, summary: args.action_summary || action };
  let irr;
  if (action === 'click')
    irr = irreversible('computer_click', flag, { app, element: t.el ? { role: t.el.role, title: t.el.label } : null });
  else if (action === 'key') irr = irreversible('computer_key', { ...flag, key: combo }, { app });
  else if (action === 'type') irr = irreversible('computer_type', { ...flag, text: args.text }, { app });
  else if (action === 'menu')
    irr = irreversible('computer_click', flag, { app, element: { role: 'AXMenuItem', title: args.path.slice(-1)[0] } });
  else irr = irreversible('computer_act', flag, { app });
  irr ??= appTainted(cu, c.chatId, action, args, t, combo);
  return irr ? { ...irr, key: `${app.bundleId}\u0000${irr.verb}\u0000${irr.summary}` } : null;
}

/**
 * The whole-screen tools' extra card in a tainted turn: a click on the control the accessibility tree reads under the point
 * (none: no card), and Return or a line break while a text field has the focus.
 * @param {any} ctl the DesktopControl @param {string} chatId @param {any} s @param {string} action @param {any} args
 * @param {any} prep the checked action ({ el, point, combos, g })
 */
async function deskTainted(ctl, chatId, s, action, args, prep) {
  if (!ctl.cu.tainted(chatId)) return null;
  // a click or a key is only checked through with an app in front (desktopGate.cjs gate). Letting go of the mouse button has none: it is never refused, and asks nothing
  const card = (/** @type {any} */ hit) => keyed(prep.g.front.bundleId, hit);
  if (/_click$/.test(action)) {
    const el = prep.el || elementAt(s.elements, prep.point);
    const hit = taintedClick(el ? { role: el.role, title: el.label } : null);
    return hit && card(hit);
  }
  const returns = (action === 'key' && pressesReturn(prep.combos)) || (action === 'type' && hasBreak(args.text));
  return returns && (await ctl.readField({ bundleIds: prep.g.allowed })) ? card(taintedReturn()) : null;
}

module.exports = { taintedClick, taintedReturn, pressesReturn, hasBreak, isTextField, appTainted, appConsequence, deskTainted };
