// The wiring of scheduled tasks' triggers (shared/triggers/watch.mjs) in main: GitHub through its code-host provider on the account gh is signed in to, Linear with the user's saved key, each new event claimed in the run ledger and run like a scheduled time, and what the watcher saw for the Scheduled page.
const os = require('node:os');
const { createTriggerWatcher } = require('../../shared/triggers/watch.mjs');
const { linearEvents } = require('../../shared/triggers/linearEvents.mjs');
const { eventPrompt } = require('../../shared/trigger.mjs');
const { runWithOf } = require('../../shared/scheduleTask.mjs');
const { RunSkipped } = require('../platform/scheduler.cjs');
const { createNoticeOnce } = require('../platform/noticeOnce.cjs');
const { listProviders } = require('../platform/codeHost/index.cjs');
const { currentLinear } = require('../platform/startSource.cjs');

/** @type {import('../../shared/triggers/githubEvents.mjs').Look} */
const LINEAR_NOT_READY = { ok: false, reason: 'sign-in', error: 'Connect Linear in Settings → Connectors first.' };

/**
 * @param {object} o
 * @param {any} o.live main's `live` (its notifier and chat names)
 * @param {{ list: () => Promise<{ tasks: any[] }>, get: (id: string, strict?: boolean) => Promise<any> }} o.store
 * @param {any} o.ledger RunLedger
 * @param {{ run: (task: any, o: { unattended: boolean, gate?: boolean }) => Promise<string> }} o.runner AutomationRunner
 * @param {import('../platform/prCreate.cjs').Run} o.run commands, as the code-host providers run gh
 * @param {() => boolean} o.enabled the "run schedules" setting
 * @param {(e: { id: string }) => void} o.changed the Scheduled page reads the task again
 * @param {any} o.ipcMain
 * @param {() => any} [o.linear] main's Linear connection (tests pass their own)
 * @param {any} [o.github] the provider that watches GitHub (tests pass their own)
 * @param {ReturnType<typeof createNoticeOnce>} [o.failures] what main already told of each task's failures: the same failure in a row is told once (shared with the scheduled runs' notices)
 */
function wireTriggers({
  live,
  store,
  ledger,
  runner,
  run,
  enabled,
  changed,
  ipcMain,
  linear = currentLinear,
  github,
  failures = createNoticeOnce(),
}) {
  const watcherOf = github ?? listProviders().find((p) => p.id === 'github' && typeof p.watchEvents === 'function');
  /** A run that started or failed to start is told: nobody is watching it. */
  const tell = (
    /** @type {string | null} */ chatId,
    /** @type {any} */ task,
    /** @type {string} */ what,
    /** @type {string} */ error = '',
  ) =>
    failures.shouldTell(task.id, error) &&
    live.notifier?.notify('scheduled', chatId ?? `automation:${task.id}`, {
      ...(error
        ? { title: "Triggered task didn't start", body: `${task.name}: ${error}`, group: 'failed', chatTitle: task.name }
        : {
            title: 'Triggered task started',
            body: `${task.name}: ${what}`,
            chatTitle: (chatId && live.codex?.chatName(chatId)) || undefined,
          }),
    });
  const watcher = createTriggerWatcher({
    list: async () => (await store.list()).tasks,
    validate: (task) => store.get(String(task.id), true),
    enabled,
    sources: {
      github: (t) => watcherOf.watchEvents(run, t, { cwd: os.homedir() }),
      linear: async (t) => {
        const l = linear();
        return l ? linearEvents((q, v) => l.query(q, v), t) : LINEAR_NOT_READY;
      },
    },
    ledger: {
      seen: (id, key) => ledger.seen(id, key),
      claimEvent: (id, key, fields) => ledger.claimEvent(id, key, fields),
      forgetEvent: (id, key) => ledger.forgetEvent(id, key),
      status: (id) => ledger.triggerStatus(id),
      setStatus: async (id, patch) => {
        const before = await ledger.triggerStatus(id);
        await ledger.setTriggerStatus(id, patch);
        // a look that changes nothing the page shows (only when it looked) doesn't reload it
        if (patch.firedAt || (patch.error ?? null) !== (before.error ?? null)) changed({ id });
      },
    },
    fire: async (task, event) => {
      const id = String(task.id);
      const at = await ledger.recordEvent(id, {
        harness: runWithOf(task),
        event: { what: event.what, url: event.url, title: event.title },
      });
      let chatId;
      try {
        // the run as a scheduled one: its worktree, harness and unattended approval policy are the task's own
        // an event's run is checked like a scheduled one: "Only run if" decides first
        chatId = await runner.run({ ...task, prompt: eventPrompt(task, event) }, { unattended: true, gate: true });
      } catch (error) {
        // the check declined this event: recorded as skipped with its reason, no notice, and the event stays claimed, so it is not tried again
        if (error instanceof RunSkipped) {
          await ledger.update(id, at, { status: 'skipped', reason: error.reason });
          failures.skipped(id);
          changed({ id });
          return;
        }
        const reason = String(/** @type {any} */ (error)?.message ?? error);
        const failedChat = /** @type {any} */ (error)?.chatId ?? null;
        await ledger.update(id, at, { status: 'failed', reason, ...(failedChat ? { chatId: failedChat } : {}) });
        tell(failedChat, task, event.what, reason);
        changed({ id });
        throw error;
      }
      await ledger.update(id, at, { status: 'started', chatId });
      tell(chatId, task, event.what);
      changed({ id });
    },
    log: (line) => console.warn(line),
  });
  // what the watcher last saw of a task: when it looked and fired, and why it couldn't look
  ipcMain.handle('automation:triggerStatus', (_e, id) => ledger.triggerStatus(String(id)));
  return watcher;
}

module.exports = { wireTriggers };
