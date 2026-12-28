// Main loads this first: the Quick Actions read as in an installed Mac app, so the real Settings switch writes its workflows under the test's HOME on any runner.
const quickActions = require(`${process.cwd()}/electron/platform/quickActions.cjs`);

const create = quickActions.createQuickActions;
quickActions.createQuickActions = (options) =>
  create({ ...options, platform: 'darwin', appPath: '/Applications/MoPilot Code.app', execFile: (_file, _args, _options, done) => done() });
