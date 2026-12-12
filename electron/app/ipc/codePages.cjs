// IPC for the pull request page, registered by ipc/prMonitor.cjs (`registeredBy`): the link picks its code host, whose optional page operations read it; behind `shared.codeHost.pages`. Read only. gh calls join the shared GitHub queue.
const { providerOfUrl } = require('../../platform/codeHost/index.cjs');

const OFF = {
  ok: false,
  reason: 'unsupported',
  error: 'Pull request pages are turned off.',
};

function registerCodePages(ipcMain, { app, run, validWindow, github, isFlagEnabled }) {
  const queued = (cmd, args, opts) => (cmd === 'gh' ? github(() => run(cmd, args, opts)) : run(cmd, args, opts));
  for (const [channel, operation] of [
    ['codePages:pullRequest', 'readPullRequestPage'],
    ['codePages:diff', 'readPullRequestDiff'],
  ])
    ipcMain.handle(channel, (event, url) => {
      validWindow(event);
      if (!isFlagEnabled('shared.codeHost.pages')) return OFF;
      const host = /** @type {any} */ (providerOfUrl(url));
      if (typeof host[operation] !== 'function')
        return {
          ok: false,
          reason: 'unsupported',
          error: `Pull request pages aren’t available for ${host.name} yet.`,
        };
      // no chat's folder is involved: the link names the repository
      return host[operation](queued, app.getPath('home'), url);
    });
}

module.exports = { registerCodePages, registeredBy: 'prMonitor' };
