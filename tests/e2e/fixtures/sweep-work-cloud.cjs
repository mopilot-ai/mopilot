// A fake Codex Cloud with one task that has changes, and records each apply in globalThis.__applied.
const { ipcMain } = require('electron');

const handle = ipcMain.handle;
const calls = {
  'cloud:list': () => ({ tasks: [{ id: 'task_sweep', title: 'Cloud sweep task', environment_id: 'sweep-env', status: 'ready' }] }),
  'cloud:envs': () => ({
    envs: [{ id: 'sweep-env', label: 'Cloud app', repo: 'example/app', repositories: ['example/app'], pinned: false }],
  }),
  'cloud:status': () => ({ ok: true, text: 'Ready' }),
  'cloud:diff': () => {
    globalThis.__diffReads = (globalThis.__diffReads ?? 0) + 1;
    return { ok: true, diff: 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-old\n+new\n' };
  },
  'cloud:apply': (_e, id, cwd) => {
    (globalThis.__applied ??= []).push([id, cwd]);
    return { ok: true, output: 'Applied' };
  },
};
ipcMain.handle = function (channel, listener) {
  return handle.call(this, channel, Object.hasOwn(calls, channel) ? calls[channel] : listener);
};
