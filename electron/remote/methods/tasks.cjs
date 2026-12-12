// What a phone reads of a chat's running sub-agents and background commands, and stops (#6151 G6): chat.tasks and chat.taskStop, answered by main's own lists (app/phoneTasks.cjs) while its flag is on.
const { RemoteError } = require('../serviceErrors.cjs');
const { updateLine } = require('../../../shared/compat.mjs');

/** Main's lists, for a chat this phone may read, on a Mac that offers them. @param {any} svc @param {string} chatId */
function tasksOf(svc, chatId) {
  if (svc.ops.runningTasks?.on() !== true) throw new RemoteError('failed', updateLine('your Mac', 'see running tasks here'));
  if (!svc.ops.reachable(chatId) || svc.ops.runningTasks.refuses(chatId)) throw new RemoteError('gone', svc.goneText);
  return svc.ops.runningTasks;
}

module.exports = {
  'chat.tasks': (svc, _client, p) => tasksOf(svc, p.chatId).list(p.chatId, p.taskId),
  'chat.taskStop': async (svc, client, p) => {
    svc.assertPaired(client);
    const tasks = tasksOf(svc, p.chatId);
    return { stopped: await tasks.stop(p.chatId, p.taskId) };
  },
};
