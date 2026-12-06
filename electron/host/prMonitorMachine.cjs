// What the PR monitor (electron/app/ipc/prMonitor.cjs) does differently for a chat that runs on another machine: its folder is on that machine, so the PR is read and merged by its link from a folder of this Mac (GitHub only), a follow-up reaches the chat through its machine's send route (remoteSend.cjs), never this Mac's controller, and a machine's bind is allowed on this Mac first, since this Mac's GitHub sign-in reads the PR and what it reads goes back to the machine.
const { isLocalHostId } = require('../../shared/host/localMachine.mjs');

/** The code host whose every monitor call names the PR by its link or `--repo`, so it needs no checkout on this Mac. */
const BY_LINK = 'github';
const NOT_BY_LINK =
  'A chat on another machine can monitor GitHub pull requests only: other code hosts are read from the chat’s folder, which is on that machine.';
/** `owner/repo` of a GitHub pull request link, lower-cased; null for anything else. @param {unknown} url */
function repoOfPullRequest(url) {
  const m = typeof url === 'string' ? /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)\/?$/i.exec(url) : null;
  return m ? { repo: `${m[1]}/${m[2]}`.toLowerCase(), number: m[3] } : null;
}

/**
 * Why this Mac does not let a machine bind its chat's monitor to `url`, or null when it does. This Mac's GitHub sign-in
 * reads the PR and what it reads goes to the agent on the machine, which could name any repository (its own folder's
 * remotes are its to change), so the person allows it on this Mac, as this_mac_control asks for this Mac's other
 * services: once, or for the repository for that machine (`allowed`, kept by the caller). A chat this Mac runs in
 * Full access (`full`) asks nothing.
 * @param {{ url: unknown, machine: string, full: boolean, allowed: Set<string>, ask: (card: object) => Promise<{ decision?: string, choice?: string } | null | undefined> | undefined }} o
 * @returns {Promise<{ code: string, message: string } | null>}
 */
async function bindRefusal({ url, machine, full, allowed, ask }) {
  const pr = repoOfPullRequest(url);
  if (!pr) return { code: 'bad_args', message: NOT_BY_LINK };
  if (full || allowed.has(pr.repo)) return null;
  const answer = await ask({
    title: 'Watch a pull request with this Mac’s GitHub sign-in',
    message: `This chat on ${machine} wants to monitor ${pr.repo}#${pr.number}. MoPilot reads it with this Mac’s GitHub sign-in, and what it reads goes to the agent on that machine.`,
    details: [`set_pr_monitor`, `repository: ${pr.repo}`],
    choices: [
      { id: 'once', label: 'Allow once' },
      { id: 'repo', label: `Allow ${pr.repo}` },
    ],
    destructive: true, // a click is required for this approval
    macOnly: true,
  });
  if (answer == null) return { code: 'approval_unavailable', message: 'The request ended without approval on this Mac.' };
  if (answer.decision !== 'allow' || (answer.choice !== 'once' && answer.choice !== 'repo'))
    return { code: 'denied', message: 'The user did not allow this on this Mac.' };
  if (answer.choice === 'repo') allowed.add(pr.repo);
  return null;
}

/**
 * @param {{ remoteSend?: () => ({ owns: (chatId: string) => boolean, send: (chatId: string, item: any) => Promise<any>, hasPending: (chatId: string) => boolean, moving: (chatId: string) => boolean } | null | undefined), hostOwnership: { get: (chatId: string) => { hostId: string } } }} live
 * @param {() => string} home a folder of this Mac the GitHub CLI runs in
 */
function machineMonitor(live, home) {
  const reads = (/** @type {{ id: string }} */ provider) => provider.id === BY_LINK;
  /** The chat's machine send route, or null for a chat that runs here. @param {string} id */
  const routeOf = (id) => {
    const route = live.remoteSend?.();
    return route?.owns(id) ? route : null;
  };
  return {
    /** Whether the chat runs on a Host, whose send route takes its follow-ups. @param {string} id */
    owns: (id) => routeOf(id) !== null,
    /** Whether the chat's folder is on another machine (a Host on this Mac keeps it here). @param {string} id */
    away: (id) => routeOf(id) !== null && !isLocalHostId(live.hostOwnership.get(id).hostId),
    /** Whether a machine chat's PR on this provider can be read from this Mac. @param {{ id: string }} provider the link's provider (codeHost providerOfUrl) */
    reads,
    /**
     * The folder of this Mac a machine chat's PR calls run in; throws for a code host that reads the chat's own folder.
     * @param {{ id: string }} provider
     */
    folder(provider) {
      if (!reads(provider)) throw new Error(NOT_BY_LINK);
      return home();
    },
    /** Why a follow-up can't go to a machine chat now (null when it can): a move between machines, or a message still waiting for it. @param {string} id */
    busy(id) {
      const route = routeOf(id);
      if (!route) return null;
      if (route.moving(id)) return 'moving to another machine';
      return route.hasPending(id) ? 'chat busy' : null;
    },
    /**
     * Sends the follow-up to the machine. Kept for an offline or refusing machine, it is still owed to that chat (the
     * outbox sends it when it can), so only a message that could not be kept counts as not started.
     * @param {string} id @param {any} item
     * @returns {Promise<{ started: boolean, error?: string }>}
     */
    async deliver(id, item) {
      const route = routeOf(id);
      if (!route) return { started: false, error: 'The chat no longer runs on another machine' };
      const receipt = await route.send(id, item);
      return receipt?.action === 'failed' ? { started: false, error: receipt.error } : { started: true };
    },
  };
}

module.exports = { machineMonitor, bindRefusal, NOT_BY_LINK };
