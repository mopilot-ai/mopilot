// A basic harness's plan as the agent names it, without the harness's name around it: shared by the app's picker and the Chrome panel's.

/** A plan as the agent names it ("Antigravity Starter Quota") without the harness's name or a trailing Quota/Plan: "Starter". */
export function shortPlan(/** @type {string} */ name, /** @type {string} */ label) {
  const own = label.toLowerCase();
  let t = name.trim();
  if (t.toLowerCase().startsWith(`${own} `)) t = t.slice(label.length).trim();
  t = t.replace(/\s+(quota|plan)$/i, '');
  return t || name.trim();
}
