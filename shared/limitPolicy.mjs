// Independent usage-limit preferences shared by the main continuation service, Settings and chat notices.

/** Resume on the same harness after its quota resets; retain the existing default and saved choices. */
export function resumeAfterQuotaReset(prefs) {
  return prefs?.autoContinueOnLimit !== false;
}

/** Switching to another harness needs its own explicit opt-in, including for existing installations. */
export function switchHarnessAtLimit(prefs) {
  return prefs?.autoSwitchHarnessOnLimit === true;
}

/** Subscriptions only unless the user allowed pay per use after them: no saved choice moves a chat onto paid usage. */
export function autoSwitchBilling(prefs) {
  return prefs?.autoSwitchBilling === 'subscriptionThenPaid' ? 'subscriptionThenPaid' : 'subscription';
}

/** Full access goes along when a chat is switched by itself (usage limit, fallback order, Global Auto): only the user's own setting turns it on. */
export function keepFullOnAutoSwitch(prefs) {
  return prefs?.keepFullAccessOnAutoSwitch === true;
}
