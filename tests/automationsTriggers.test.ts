// electron/app/automations.cjs wires the trigger watcher (electron/app/triggersWiring.cjs) to the same store, run ledger, runner, "run schedules" setting and page reloads as the scheduler, and starts it at app ready beside the scheduler and the machines' schedules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

test('the trigger watcher shares the scheduler’s store, ledger, runner and setting, and starts with it', async (t) => {
  const file = fileURLToPath(new URL('../electron/app/automations.cjs', import.meta.url));
  const seen: any = { started: [], wired: null };
  class Scheduler {
    start() {
      seen.started.push('scheduler');
    }
    tick() {
      return Promise.resolve();
    }
  }
  class AutomationRunner {}
  class Store {
    migrate() {
      return Promise.resolve();
    }
  }
  class RunLedger {}
  const dependencies: Record<string, any> = {
    '../platform/scheduler.cjs': { Scheduler, nextRun: () => null, rules: {} },
    '../platform/automationRun.cjs': { AutomationRunner },
    '../platform/automationStore.cjs': { AutomationStore: Store },
    '../platform/runLedger.cjs': { RunLedger },
    '../platform/nativeSchedulers.cjs': { codexApp: () => ({}), claudeDesktop: () => ({}) },
    './hostSchedulesWiring.cjs': {
      wireHostSchedules: () => ({
        start: () => seen.started.push('machines'),
        resync: () => seen.started.push('resync'),
        firedByMachine: () => false,
      }),
    },
    './triggersWiring.cjs': {
      wireTriggers: (o: any) => ((seen.wired = o), { start: () => seen.started.push('triggers') }),
    },
  };
  const loader = (Module as any)._load;
  t.mock.method(Module as any, '_load', (request: string, parent: any, ...rest: any[]) => {
    if (parent?.filename === file && Object.hasOwn(dependencies, request)) return dependencies[request];
    return loader(request, parent, ...rest);
  });
  const loaded = new (Module as any)(file);
  loaded.filename = file;
  loaded.paths = (Module as any)._nodeModulePaths(fileURLToPath(new URL('../electron/app', import.meta.url)));
  loaded._compile(fs.readFileSync(file, 'utf8'), file);
  let schedulerOff = false;
  const broadcasts: any[] = [];
  const ipcMain = { handle: () => {} };
  const run = async () => ({ ok: true, stdout: '', stderr: '' });
  const live: any = {};
  const app = loaded.exports.createAutomations({
    ipcMain,
    shellEnv: { childEnv: () => ({}) },
    readState: () => ({ prefs: { schedulerOff } }),
    broadcastAll: (...a: any[]) => broadcasts.push(a),
    live,
    run,
  });
  app.registerScheduler();
  const w = seen.wired;
  assert.ok(w.store instanceof Store);
  assert.ok(w.ledger instanceof RunLedger);
  assert.ok(w.runner instanceof AutomationRunner);
  assert.equal(w.live, live);
  assert.equal(w.run, run);
  assert.equal(w.ipcMain, ipcMain);
  assert.equal(w.enabled(), true);
  schedulerOff = true;
  assert.equal(w.enabled(), false, '“run schedules” off stops triggers too');
  w.changed({ id: 'x' });
  assert.deepEqual(broadcasts, [['automation:changed', { id: 'x' }]]);
  assert.deepEqual(seen.started, ['resync']);
  app.start();
  assert.deepEqual(seen.started, ['resync', 'scheduler', 'machines', 'triggers']);
});
