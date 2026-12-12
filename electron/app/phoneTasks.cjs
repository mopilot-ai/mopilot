// A chat's running sub-agents and background commands as a paired phone is shown them (electron/remote/methods/tasks.cjs), from what main itself knows on each harness; where a harness cannot say, nothing is listed rather than a guess.
const { isEnabled } = require('../platform/flags.cjs');
const { clock } = require('../platform/ports/clock.cjs');
const { byFamily } = require('../session/contract/route.cjs');
const { readTaskOutput } = require('../harness/claude/tasks.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { isBotMeta } = require('../../shared/molly/chat.mjs');
const { isMomoMeta } = require('../../shared/momoChat.mjs');

const FLAG = 'phone.runningTasks';
const ACTIVE = new Set(['running', 'pending', 'paused']);
const LOCAL_HOST_ID = 'local';
/** Rows one reply lists, and the characters of a title, a tool's name and a command's latest output it carries. */
const MOST = 20;
const TITLE = 200;
const TOOL = 80;
const OUTPUT = 4000;
/** How long ending a Codex process or turn may take before the phone is told it did not stop. */
const STOP_MS = 5000;

const clip = (/** @type {unknown} */ v, /** @type {number} */ max) => String(v ?? '').slice(0, max);
const when = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? { startedAt: v } : {});

/** @param {{ title: unknown, startedAt?: unknown, toolUses?: unknown, latestTool?: unknown, id: string, kind: 'agent' | 'command', stoppable: boolean }} t */
const row = (t) => ({
  id: t.id,
  kind: t.kind,
  title: clip(t.title, TITLE) || (t.kind === 'agent' ? 'Agent' : 'Background command'),
  ...when(t.startedAt),
  ...(typeof t.toolUses === 'number' && t.toolUses > 0 ? { toolUses: t.toolUses } : {}),
  ...(t.latestTool ? { latestTool: clip(t.latestTool, TOOL) } : {}),
  stoppable: t.stoppable,
});

/**
 * Each family's running tasks, `row` as the phone draws it beside what stopping and reading it needs. `local`: the chat runs on this Mac.
 * A chat on a machine is listed only where the machine tells the Mac (Claude Code), and is not stopped from here.
 * @type {Record<string, (d: { live: any, turns: (chatId: string) => any[] }, chatId: string, local: boolean) => { row: ReturnType<typeof row>, stop?: () => Promise<unknown>, output?: () => Promise<string> }[]>}
 */
const FAMILY = {
  claude: ({ live }, chatId, local) =>
    (live.controller.state.get(chatId)?.tasks ?? [])
      // main keeps this list for Claude Code alone (a chat's own CLI, or the one its machine reports)
      .filter((/** @type {any} */ t) => ACTIVE.has(t.status) && !t.ambient)
      .map((/** @type {any} */ t) => {
        const key = t.source?.key;
        const stoppable = local && !!key && live.claudeTurns.api.isLive(key) === true;
        const kind = t.type === 'local_bash' ? 'command' : 'agent';
        const file = t.output?.kind === 'file' ? t.output.path : null;
        return {
          row: row({ ...t, id: `claude:${t.id}`, kind, title: (kind === 'command' && t.command) || t.description, stoppable }),
          ...(stoppable
            ? {
                stop: () => {
                  live.controller.onClaudeControl(key, 'stopTask');
                  return live.claudeTurns.api.control(key, 'stopTask', t.id);
                },
              }
            : {}),
          ...(local && file ? { output: () => readTaskOutput(t.id, file) } : {}),
        };
      }),
  codex: ({ live }, chatId, local) => {
    if (!local) return [];
    const threadId = live.controller.ref(chatId).id;
    return live.codex.backgroundWork.tasks(threadId).map((/** @type {any} */ t) => ({
      row: row({ ...t, stoppable: true }),
      stop: async () => {
        if (t.kind === 'command') {
          await live.codex.call('thread/backgroundTerminals/terminate', { threadId, processId: t.processId }, STOP_MS);
          return live.codex.backgroundWork.read(threadId);
        }
        const turnId = live.codex.turnOf.get(t.threadId);
        if (!turnId) throw new Error('That agent already ended.');
        return live.codex.request('turn/interrupt', { threadId: t.threadId, turnId });
      },
    }));
  },
  // an ACP agent says only which of the running turn's calls are sub-agents; after the turn nothing is certain, so nothing is listed
  acp: ({ turns }, chatId, local) =>
    local
      ? turns(chatId)
          .filter((turn) => turn.status === 'inProgress')
          .flatMap((turn) => turn.items)
          .filter((/** @type {any} */ item) => item?.agent?.status === 'running')
          .map((/** @type {any} */ item) => ({
            row: row({ ...item.agent, id: `acp:${item.id}`, kind: 'agent', title: item.agent.description, stoppable: false }),
          }))
      : [],
};

/** @param {{ live: any, turnsOf?: (chatId: string) => any[] }} d `turnsOf`: the chat's turns as the phones' item feed holds them (it is made after this: `bindTaskTurns` hands it over) */
function createPhoneTasks(d) {
  let turnsOf = d.turnsOf;
  const own = { live: d.live, turns: (/** @type {string} */ chatId) => turnsOf?.(chatId) ?? [] };
  /** @param {string} chatId */
  const local = (chatId) => {
    const hostId = d.live.hostPhone?.hostOf(chatId);
    return !(typeof hostId === 'string' && hostId !== LOCAL_HOST_ID) && !d.live.hostPhone?.runsElsewhere?.(chatId);
  };
  /** @param {string} chatId */
  const found = (chatId) => {
    return byFamily(FAMILY, d.live.controller.ref(chatId).kind)(own, chatId, local(chatId)).slice(0, MOST);
  };
  return {
    bindTaskTurns: (/** @type {(chatId: string) => any[]} */ turns) => {
      turnsOf = turns;
    },
    runningTasks: {
      on: () => isEnabled(FLAG),
      /** A bot's chat or one of MoMo's is not a phone's to list or stop work in. @param {string} chatId */
      refuses: (chatId) => {
        const meta = d.live.chats?.records?.get(chatId)?.meta;
        return isBotMeta(meta) || isMomoMeta(meta);
      },
      /** @param {string} chatId @param {string} [taskId] */
      async list(chatId, taskId) {
        const tasks = found(chatId);
        const asked = tasks.find((t) => t.row.id === taskId);
        let output = '';
        try {
          output = (await asked?.output?.())?.slice(-OUTPUT) ?? '';
        } catch (error) {
          // the file is not there yet, or went with the task: the page shows the task without it
          noteIgnored("read a running command's output for a phone", error);
        }
        // `now`: this Mac's clock, so a phone's timer counts from the same one as `startedAt`
        return { now: clock.now(), tasks: tasks.map((t) => (t === asked && output ? { ...t.row, output } : t.row)) };
      },
      /** @param {string} chatId @param {string} taskId @returns {Promise<boolean>} false when it is not running any more or cannot be stopped from here */
      async stop(chatId, taskId) {
        const stop = found(chatId).find((t) => t.row.id === taskId)?.stop;
        if (!stop) return false;
        await stop();
        return true;
      },
    },
  };
}

module.exports = { createPhoneTasks };
