// IPC for the pull request and Issues pages, registered by ipc/prMonitor.cjs (`registeredBy`): a link picks its code host, whose optional page operations read it; the Issues page reads GitHub's through the fallback provider and Linear's and Jira's through their connections. Behind `shared.codeHost.pages`. Reads, and the page's actions (`codePages:act`). gh calls join the shared GitHub queue.
const { providerOfUrl, fallbackProvider } = require('../../platform/codeHost/index.cjs');
const { currentLinear, currentJira } = require('../../platform/startSource.cjs');
const { trackerRead } = require('../../platform/trackerIssues.cjs');

const OFF = { ok: false, reason: 'unsupported', error: 'These pages are turned off.' };
/** The Issues page's tracker sources, each through the connection main holds; GitHub goes through its provider. */
const TRACKERS = { linear: currentLinear, jira: currentJira };

function registerCodePages(ipcMain, { app, run, validWindow, github, isFlagEnabled }) {
  /** A handler behind the window check and the flag. */
  const handle = (channel, read) =>
    ipcMain.handle(channel, (event, ...args) => {
      validWindow(event);
      return isFlagEnabled('shared.codeHost.pages') ? read(...args) : OFF;
    });
  const queued = (cmd, args, opts) => (cmd === 'gh' ? github(() => run(cmd, args, opts)) : run(cmd, args, opts));
  for (const [channel, operation] of [
    ['codePages:pullRequest', 'readPullRequestPage'],
    ['codePages:diff', 'readPullRequestDiff'],
    ['codePages:mergeOptions', 'readMergeOptions'],
    ['codePages:peek', 'readLinkPeek'],
  ])
    handle(channel, (url) => {
      const host = /** @type {any} */ (providerOfUrl(url));
      if (typeof host[operation] !== 'function')
        return { ok: false, reason: 'unsupported', error: `Pull request pages aren’t available for ${host.name} yet.` };
      // no chat's folder is involved: the link names the repository
      return host[operation](queued, app.getPath('home'), url);
    });
  // an action is the user's click in this window, run with their GitHub sign-in; no agent tool reaches this channel
  handle('codePages:act', (url, action) => {
    const host = /** @type {any} */ (providerOfUrl(url));
    if (typeof host.actOnPullRequest !== 'function')
      return { ok: false, reason: 'unsupported', error: `Pull request actions aren’t available for ${host.name} yet.` };
    return host.actOnPullRequest(queued, app.getPath('home'), url, action);
  });
  for (const [channel, op, operation] of /** @type {const} */ ([
    ['codePages:issues', 'list', 'listIssues'],
    ['codePages:issue', 'read', 'readIssuePage'],
  ]))
    handle(channel, (source, arg) => {
      if (source === 'github') return fallbackProvider()[operation](queued, app.getPath('home'), arg);
      if (!Object.hasOwn(TRACKERS, source)) return { ok: false, reason: 'unsupported', error: 'Unknown issue source.' };
      return trackerRead(source, op, TRACKERS[source](), arg);
    });
}

module.exports = { registerCodePages, registeredBy: 'prMonitor' };
