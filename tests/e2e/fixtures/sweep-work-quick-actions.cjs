// Lets a spec have the macOS Quick Actions read as turned on, so the app takes mopilot://chat/new links on any runner.
const quickActions = require(`${process.cwd()}/electron/platform/quickActions.cjs`);

const create = quickActions.createQuickActions;
quickActions.createQuickActions = (options) => ({ ...create(options), status: () => ({ state: 'on', installed: 3, total: 3 }) });
