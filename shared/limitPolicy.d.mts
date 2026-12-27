// Types for the independent usage-limit preferences shared by main and the renderer.
export interface LimitPreferences {
  autoContinueOnLimit?: unknown;
  autoSwitchHarnessOnLimit?: unknown;
  autoSwitchBilling?: unknown;
  keepFullAccessOnAutoSwitch?: unknown;
}
export type AutoSwitchBilling = 'subscription' | 'subscriptionThenPaid';
export function resumeAfterQuotaReset(prefs: LimitPreferences | null | undefined): boolean;
export function switchHarnessAtLimit(prefs: LimitPreferences | null | undefined): boolean;
export function autoSwitchBilling(prefs: LimitPreferences | null | undefined): AutoSwitchBilling;
export function keepFullOnAutoSwitch(prefs: LimitPreferences | null | undefined): boolean;
