// A credential-free, local-machine-only usage projection; account drivers and Claude's schedule remain the quota owners.
const { codexWindows, claudeReading, wireWindow, basicRead } = require('../harness/planUsage/projection.cjs');

/** Reading all local instances never queries Hosts or guesses that an ACP/key account has subscription quota. A basic harness's plan is always read (the menu-bar item's switch gates only that item). */
async function readPhoneUsage(live, claude, now = Date.now(), reason = 'surface') {
  const registry = live.identity;
  if (!registry) throw new Error('Accounts are not ready. Try again.');
  const validators = [];
  const accounts = await Promise.all(
    registry.instances().map(async (instance) => {
      const { harness, account, billing, status, label, active } = instance;
      // a basic harness has one login and no name for it: its own label names the row
      const named = label ?? (harness === 'acp' ? instance.provider?.label : null) ?? account;
      const base = { harness, account, label: named, active, status, windows: [] };
      // Every row is checked at whole-response publication, including rows that finished before another account waited.
      const who = () =>
        claude
          .accounts()
          ?.view()
          .accounts.find((a) => a.id === account)?.serverId;
      const startedAs = harness === 'claude' ? who() : null;
      const credentialCurrent = harness === 'codex' ? registry.driver(harness).accounts?.usageRefresh.capture(account) : null;
      const current = () => {
        const next = registry.instances(harness).find((a) => a.account === account);
        return (
          !!next &&
          next.label === label &&
          next.billing === billing &&
          next.status === status &&
          (harness !== 'claude' || who() === startedAs) &&
          (!credentialCurrent || credentialCurrent())
        );
      };
      validators.push(current);
      if (status !== 'ok') return { ...base, state: status === 'expired' || status === 'signedOut' ? 'signin' : 'unavailable' };
      if (harness === 'acp') return { ...base, ...(await basicRead(live.basicUsage, account, reason, now)) };
      if (billing !== 'subscription' || !['claude', 'codex'].includes(harness)) return { ...base, state: 'unsupported' };
      let windows = [];
      let failed = false;
      try {
        if (harness === 'claude') {
          const r = await claude.readUsageResult(account, reason);
          if (r.state === 'retired' || (startedAs && r.account !== startedAs)) throw new Error('retired');
          windows = claudeReading(r);
          failed = r.state !== 'success';
        } else {
          const limits = await registry.driver(harness).usage(account, reason);
          windows = codexWindows(limits).map((w) => ({ ...w, at: limits.at }));
        }
      } catch {
        failed = true;
      }
      // Recheck Claude's credential identity even when the schedule completed with a retired/error answer.
      if (harness === 'claude' && failed) windows = [];
      return { ...base, state: windows.length ? 'available' : 'unavailable', windows: windows.map((w) => wireWindow(w, now)) };
    }),
  );
  if (!validators.every((current) => current())) throw new Error('An account changed. Refresh usage to try again.');
  for (const a of accounts) a.active = registry.instances(a.harness).find((i) => i.account === a.account).active;
  return { scope: 'local', accounts };
}

module.exports = { readPhoneUsage, claudeReading };
