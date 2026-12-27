// IPC for the Scheduled dialog's "Only run if" Test button: runs the command once in the task's folder, the way a scheduled run would, and answers its exit code and output without starting any chat. For a task on a machine it runs there, on a machine whose Host says it knows the check.
const os = require('node:os');
const { gateProblem } = require('../../../shared/scheduleGate.mjs');
const { testResult } = require('../../platform/scheduleGateRun.cjs');
const { runLocalGate } = require('../../platform/scheduleGateEnv.cjs');
const { machineGateOf } = require('../machineGate.cjs');

/** The folder a Test on this Mac runs in: the task's own, or the home folder for a task with none (as a run does). @param {unknown} cwd */
const folderOf = (cwd) => (typeof cwd === 'string' && cwd ? cwd : os.homedir());

function register(ipcMain, deps, run = runLocalGate) {
  ipcMain.handle('automation:testGate', async (_e, command, cwd, hostId) => {
    const problem = gateProblem(command);
    if (problem || typeof command !== 'string' || !command.trim()) throw new Error(problem ?? 'Enter a command to test.');
    if (typeof hostId === 'string' && hostId) {
      // a task on a machine is checked there, in its folder there: a result from this Mac would say nothing about it
      if (typeof cwd !== 'string' || !cwd) throw new Error('Pick the task’s folder on the machine first.');
      return machineGateOf(() => deps?.live?.machineChats)(hostId, { command: command.trim(), cwd });
    }
    return testResult(await run(command.trim(), folderOf(cwd), { env: { MOPILOT_SCHEDULED_TASK: 'test' } }));
  });
}

module.exports = { register, folderOf };
