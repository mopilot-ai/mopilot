// Params of the phone's running-task methods (chat.tasks, chat.taskStop), written as a factory over schema.mjs's helpers so the two modules never import each other.

/** A task's id as the Mac names it: a harness's own id behind a short prefix. */
export const MAX_TASK_ID = 200;

/**
 * @param {{ chatOf: (p: any) => string, bad: (message: string) => Error }} h
 * @returns {Record<string, (p: any) => any>}
 */
export function taskParsers({ chatOf, bad }) {
  const taskOf = (/** @type {unknown} */ v) => {
    if (typeof v !== 'string' || !v || v.length > MAX_TASK_ID) throw bad('Pick a running task.');
    return v;
  };
  return {
    // `taskId` asks for that task's detail (a command's latest output) beside the list
    'chat.tasks': (p) => ({ chatId: chatOf(p), ...(p.taskId === undefined ? {} : { taskId: taskOf(p.taskId) }) }),
    'chat.taskStop': (p) => ({ chatId: chatOf(p), taskId: taskOf(p.taskId) }),
  };
}
