// window.native.automation: scheduled tasks: runs, the task store and their apps (electron/platform/automationRun.cjs, automationStore.cjs).
const { invoke, on } = require('./spec.cjs');

/* scheduled tasks: main starts every run (electron/platform/automationRun.cjs), the scheduler's and Run now */
module.exports = {
  run: invoke('automation:run', 1),
  /* where each task lives is main's (electron/platform/automationStore.cjs) */
  list: invoke('automation:list'),
  save: invoke('automation:save', 1),
  update: invoke('automation:update', 2),
  remove: invoke('automation:delete', 1),
  runs: invoke('automation:runs', 1),
  apps: invoke('automation:apps'),
  /* "Only run if": the command run once in the task's folder (on a machine, there); its exit code and output (electron/app/ipc/scheduleGate.cjs) */
  testGate: invoke('automation:testGate', 3),
  /* what the trigger watcher last saw of a task (electron/app/triggersWiring.cjs) */
  triggerStatus: invoke('automation:triggerStatus', 1),
  onChanged: on('automation:changed'),
};
