// Claude Code's logins on this machine as the Host reports them: the CLI's own login and each login added here, read from the account list the Claude harness keeps (electron/harness/claude/accounts.cjs), so a chat can be pinned to one, with each signed-in subscription's plan usage when it is known.

/**
 * @param {{ active?: string, accounts?: { id: string, email?: string | null, loggedIn?: boolean, authMethod?: string | null, isDefault?: boolean, serverId?: string | null }[] } | null | undefined} view the harness's account list
 * @param {(login: string, serverId?: string | null) => { label: string, usedPercent: number, resetsAt: number | null }[] | undefined} [usageOf] a signed-in subscription's plan windows, given the server account it is now (./claudeLoginUsage.mjs); never asked of a key or a signed-out login
 * @returns {{ id: string, label: string, state: 'ok' | 'signedOut', limited: boolean, billing: 'subscription' | 'apiKey', active: boolean, usage?: { label: string, usedPercent: number, resetsAt: number | null }[] }[]}
 */
export function claudeLoginsOf(view, usageOf) {
  return (view?.accounts ?? []).map((a) => {
    const billing = /api/i.test(a.authMethod ?? '') ? 'apiKey' : 'subscription';
    const usage = a.loggedIn && billing === 'subscription' ? usageOf?.(a.id, a.serverId ?? null) : undefined;
    return {
      id: a.id,
      label: a.email || (a.isDefault ? 'This machine' : a.id),
      state: a.loggedIn ? 'ok' : 'signedOut',
      // a limit is read from a turn's own failure, which the Host does not keep per login yet
      limited: false,
      billing,
      active: a.id === view?.active,
      ...(usage?.length ? { usage } : {}),
    };
  });
}
