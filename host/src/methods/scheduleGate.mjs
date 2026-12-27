// The Host's handler for `host.scheduleGateCheck` (feature `scheduleGate`): one run of a task's "Only run if" command in the task's folder on this machine, for a run the app starts here and for the Test button of its Scheduled dialog. The same runner a scheduled time here uses (electron/platform/scheduleGateRun.cjs), with no model and no chat.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { HostRefusal } from '../hostFs.mjs';

const { runGate, testResult } = createRequire(import.meta.url)('../../../electron/platform/scheduleGateRun.cjs');

/** Whether `dir` is a folder on this machine. @param {string} dir */
const isFolder = (dir) => fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() === true;

/** @param {{ gate?: typeof runGate }} [deps] `gate`: tests pass their own runner */
export default ({ gate = runGate } = {}) => ({
  handlers: {
    'host.scheduleGateCheck': async (/** @type {{ command: string, cwd: string, task?: string }} */ { command, cwd, task }) => {
      if (!isFolder(cwd)) throw new HostRefusal('directory_missing', 'The task’s folder is not on this machine.');
      return testResult(await gate(command.trim(), cwd, { env: { MOPILOT_SCHEDULED_TASK: task ?? 'test' } }));
    },
  },
});
