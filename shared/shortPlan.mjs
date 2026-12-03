// A basic harness's plan as the agent names it, with the product name in front as Claude's rows do ("Claude Max"): shared by the app's picker and the Chrome panel's.

/** A plan as the agent names it ("Starter", "Antigravity Starter Quota") as "Antigravity Starter": the product name once, no trailing Quota/Plan. */
export function shortPlan(/** @type {string} */ name, /** @type {string} */ label) {
  const own = label.toLowerCase();
  let t = name.trim();
  if (!t) return '';
  if (t.toLowerCase().startsWith(`${own} `)) t = t.slice(label.length).trim();
  t = t.replace(/\s+(quota|plan)$/i, '');
  // a name that already leads with the product's own first word ("Opencode Starter" under the label "OpenCode CLI") is not named twice
  return t.toLowerCase().startsWith(`${own.split(/\s+/)[0]} `) ? t : `${label} ${t}`;
}
