// The account a basic (ACP) harness is signed in as, for the Chrome side panel's model menu: its email, else its plan with the product name in front, as the app's picker names it.
const { shortPlan } = require('../../shared/shortPlan.mjs');

/**
 * @param {{ id: string, label?: string, email?: string, plan?: string } | undefined} harness the admission list's entry
 * @returns {{ basicAccount?: { email: string | null, plan: string | null } }} nothing when neither is known
 */
function basicAccountOf(harness) {
  const email = harness?.email || null;
  const plan = harness?.plan ? shortPlan(harness.plan, harness.label ?? harness.id) : null;
  return email || plan ? { basicAccount: { email, plan } } : {};
}

module.exports = { basicAccountOf };
