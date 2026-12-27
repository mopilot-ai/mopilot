// Each harness's running processes for the stale-config check (electron/harness/routes.cjs): when each started, whether it is busy, restarting the idle ones that started before their config changed, and what the route turned off in MoPilot.
const { clock } = require('../platform/ports/clock.cjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { noteIgnored } = require('../ignored.cjs');
const { processesOf } = require('./acp/launch.cjs');

/**
 * @typedef {{ startedAt: number, busy: boolean }} RouteProcess
 * @typedef {{ restarted: number, busy: number }} RestartResult
 * @typedef {{ list: () => Promise<RouteProcess[]>, restartIdle: (before: number) => Promise<RestartResult>, effects?: () => 'poolingOff'[],
 *   agents?: () => Promise<any[]> }} RouteProcesses
 */

const NONE = { restarted: 0, busy: 0 };

/**
 * Restart an idle Codex app-server (Restart to apply, the idle recycler in codexRecycle.cjs). Stopped on purpose:
 * whoever stopped it connects again, and every window hears it is back.
 */
async function restartCodexServer(s, c) {
  s.stop();
  await c.connect();
  c.onStatus?.({ kind: 'ready' });
}

/**
 * The Codex app-server: one process for every Codex chat. It restarts only while no turn or background
 * terminal runs; the windows then load again as after any restart (codex:status 'ready').
 * While config.toml sends Codex to an endpoint of its own, MoPilot's account pooling (the relay) is off.
 * `chatsBusy`: a Codex chat waits on the user or runs an active goal between its turns (a restart would pause it).
 * @param {{ server: () => any, codex: () => any, background: (codex: any) => Promise<number>, accounts?: () => any, chatsBusy?: () => boolean }} o
 * @returns {RouteProcesses}
 */
function codexProcesses({ server, codex, background, accounts = () => null, chatsBusy = () => false }) {
  const busy = () => (codex()?.running?.size ?? 0) > 0 || chatsBusy();
  return {
    effects: () => {
      const a = accounts();
      return a?.relaySkipped === true && (a.subscriptions?.()?.length ?? 0) > 1 ? ['poolingOff'] : [];
    },
    async list() {
      const s = server();
      return s?.proc && s.startedAt ? [{ startedAt: s.startedAt, busy: busy() }] : [];
    },
    // one app-server for every Codex chat (its chats are not told apart by process)
    async agents() {
      const s = server();
      if (!s?.proc) return [];
      const c = codex();
      // stopped, not restarted: the next message starts it again
      const end = () => (c ? c.stopServer() : s.stop());
      const behind = !!c && (await background(c)) > 0;
      const temporary = !!c && c.hasTemporaryChats();
      // the app-server's link to other devices and its voice sessions go with it, between turns too
      const voice = !!c && c.realtime.size > 0;
      const remote = c?.remoteControl.holds() ? 'off' : undefined;
      return [
        { id: 'codex', harness: 'codex', pids: s.pids(), chats: [], turn: busy(), background: behind, temporary, voice, remote, end },
      ];
    },
    async restartIdle(before) {
      const s = server();
      const c = codex();
      if (!s?.proc || !c || !(s.startedAt < before)) return NONE;
      if (busy() || (await background(c)) > 0) return { restarted: 0, busy: 1 };
      // a turn that started while the background terminals were counted keeps its process
      if (busy() || server() !== s || !s.proc) return { restarted: 0, busy: 1 };
      await restartCodexServer(s, c);
      return { restarted: 1, busy: 0 };
    },
  };
}

/**
 * Claude Code: one CLI process per chat. An idle one ends gracefully and starts again at its chat's next
 * turn, with the same guards as a credential change (electron/harness/claude/sessions.cjs restartIdle).
 * Like that change, it ends a CLI that carries a Remote Control link (the saved bridge is reattached at the next start).
 * @param {{ sessions: () => Map<string, any>, started: Map<string, number>, retire: (key: string) => Promise<unknown>, keepAlive: (tasks: any, sched: any, now: number) => boolean,
 *   held?: (s: any) => boolean, now?: () => number }} o `held`: the CLI carries a Remote Control link its user wants
 * @returns {RouteProcesses}
 */
function claudeProcesses({ sessions, started, retire, keepAlive, held = () => false, now = () => clock.now() }) {
  // `woken`: it answers a wake-up it started itself (a finished background command, a scheduled wake-up), with no message sent
  const turn = (s) => !!(s.busy || s.woken || s.perms?.size);
  const idle = (s, t) => !s.keep && !turn(s) && !s.unpersisted && !keepAlive(s.tasks, s.sched, t) && !s.chrome?.holdsPages();
  const live = () => {
    const map = sessions();
    // a process that ended no longer counts
    for (const key of [...started.keys()]) if (!map.has(key)) started.delete(key);
    return [...map].filter(([key]) => started.has(key));
  };
  return {
    async agents() {
      const t = now();
      return [...sessions()].map(([key, s]) => ({
        id: `claude:${key}`,
        harness: 'claude',
        pids: [s.tree?.root],
        chats: [s.chatId],
        turn: turn(s),
        background: !!(keepAlive(s.tasks, s.sched, t) || s.chrome?.holdsPages()),
        temporary: !!(s.keep || s.unpersisted),
        // its chat's next message starts the CLI, and that reattaches the link
        remote: held(s) ? 'until-message' : undefined,
        end: () => retire(key),
      }));
    },
    async list() {
      const t = now();
      return live().map(([key, s]) => ({ startedAt: /** @type {number} */ (started.get(key)), busy: !idle(s, t) }));
    },
    async restartIdle(before) {
      const t = now();
      const old = live().filter(([key]) => /** @type {number} */ (started.get(key)) < before);
      const stop = old.filter(([, s]) => idle(s, t));
      await Promise.all(stop.map(([key]) => retire(key)));
      return { restarted: stop.length, busy: old.length - stop.length };
    },
  };
}

/** How long Resources waits for a native server to say what runs behind its turns. */
const BACKGROUND_MS = 1500;

/**
 * Whether an agent that lists its background work (a native opencode server's shells and child sessions) has some. A list
 * that can't be read, or does not come in time, counts as some, so End asks and the page is not held up.
 */
async function hasBackground(agent) {
  if (!agent.backgroundTasks) return false;
  let timer;
  const late = new Promise((r) => (timer = clock.setTimeout(() => r(true), BACKGROUND_MS)));
  const read = agent.backgroundTasks().then(
    (tasks) => tasks.shells.length + tasks.agents.length > 0,
    (error) => (noteIgnored("read an agent's background work", error), true),
  );
  return Promise.race([read, late]).finally(() => clock.clearTimeout(timer));
}

/**
 * The agent of a host's entry once it has started; null while it still starts, and when it failed (its chats already
 * heard why). A settled promise answers in a microtask, before the timer, so nothing here waits on a start.
 */
const startedNow = (entry) =>
  Promise.race([
    entry.catch((error) => (noteIgnored('read an ACP agent that failed to start', error), null)),
    new Promise((r) => clock.setTimeout(() => r(null), 0)),
  ]);

/**
 * A basic (ACP) harness: a process for all its chats, or one per chat. It restarts only while none of its chats is
 * prompting or opening; their sessions are closed first, so each chat loads its session again at its next turn.
 * @param {{ host: () => any, harness: string }} o the harness id, without 'acp:'
 * @returns {RouteProcesses}
 */
function acpProcesses({ host, harness }) {
  /** The processes of chats kept apart (MoMo's): listed and ended here, never restarted for a changed route. */
  const keptApart = (h) =>
    [...(h.isolatedAgents ?? [])]
      .filter(([key]) => key.split(':')[1] === harness)
      .map(([slot, entry]) => ({ map: h.isolatedAgents, slot, entry }));
  /** `read`: how an entry's agent is had, waiting for its start unless said otherwise. */
  const running = async (
    read = (entry) => entry.catch((error) => (noteIgnored('wait for an ACP agent to start', error), null)),
    also = (_h) => /** @type {ReturnType<typeof processesOf>} */ ([]),
  ) => {
    const h = host();
    const found = [];
    for (const { map, slot, entry } of h ? [...processesOf(h, harness), ...also(h)] : []) {
      // an agent that failed to start has no process (its chats already heard why)
      const agent = await read(entry);
      if (agent) found.push({ map, slot, entry, agent });
    }
    return { h, found };
  };
  const chatsOf = (h, agent) => [...(h?.chats ?? new Map())].filter(([, c]) => c.agent === agent);
  // `late`: work the agent began after its prompt answered (acp/lateWork.cjs), a turn of its own
  const busyChat = (c) => !!(c.prompting || c.late) || !c.sessionId;
  /** Ends one agent process: its chats' sessions close first, so each loads its session again at its next turn. */
  const stop = (h, map, slot, entry, agent) => {
    for (const [key] of chatsOf(h, agent)) h.close(key);
    // the next use starts a fresh process; this one's exit finds no chat left to end
    if (map.get(slot) === entry) map.delete(slot);
    agent.kill();
  };
  return {
    // one still starting is listed once it has: the page and an End of another agent never wait on it
    async agents() {
      const { h, found } = await running(startedNow, keptApart);
      return Promise.all(
        found.map(async ({ map, slot, entry, agent }) => {
          const background = await hasBackground(agent);
          // read after that wait: a turn that began meanwhile is in the answer
          const chats = chatsOf(h, agent);
          return {
            id: `acp:${slot}`,
            harness: `acp:${harness}`,
            // a native server says its own pid; an ACP agent's is its process's
            pids: [agent.pid ?? agent.proc?.pid],
            chats: chats.map(([, c]) => c.chatId),
            turn: chats.some(([, c]) => busyChat(c)),
            background,
            // an agent that can neither load nor resume a session holds its chats' context only in this process
            forgets: chats.length > 0 && !agent.caps?.loadSession && !agent.caps?.resume,
            end: () => stop(h, map, slot, entry, agent),
          };
        }),
      );
    },
    async list() {
      const h = host();
      const out = [];
      for (const { entry } of h ? processesOf(h, harness) : []) {
        // only an agent that has finished starting
        const agent = await startedNow(entry);
        if (agent?.startedAt) out.push({ startedAt: agent.startedAt, busy: chatsOf(h, agent).some(([, c]) => busyChat(c)) });
      }
      return out;
    },
    async restartIdle(before) {
      const { h, found } = await running();
      let restarted = 0;
      let busy = 0;
      for (const { map, slot, entry, agent } of found) {
        if (!agent.startedAt || !(agent.startedAt < before)) continue;
        const chats = chatsOf(h, agent);
        if (chats.some(([, c]) => busyChat(c))) {
          busy++;
          continue;
        }
        stop(h, map, slot, entry, agent);
        restarted++;
      }
      return restarted || busy ? { restarted, busy } : NONE;
    },
  };
}

/**
 * Whether any Codex chat waits on the user or runs an active goal (what the exit gate counts as stopping).
 * @param {{ sessions: () => any, controller: () => any }} o
 */
function codexChatsBusy({ sessions, controller }) {
  return () => {
    const store = sessions();
    for (const id of store?.all?.() ?? []) {
      let kind = null;
      try {
        kind = controller()?.ref(id)?.kind;
      } catch {
        // a chat the controller no longer knows has no Codex work
        continue;
      }
      if (parseKind(kind)?.family !== 'codex') continue;
      const s = store.get(id);
      // the adapter's own record of the goal, not a window's report of it (#2759)
      if (s?.turn === 'running' || s?.turn === 'awaitingUser' || store.goalStatus(id) === 'active') return true;
    }
    return false;
  };
}

/**
 * Each harness kind's processes, from its adapter: the Codex app-server, Claude Code's CLIs, an ACP harness's agent.
 * @param {{ server: () => any, codex: () => any, accounts: () => any, acpHost: () => any, claude: RouteProcesses, background: (codex: any) => Promise<number>, sessions?: () => any, controller?: () => any }} o
 * @returns {(kind: string) => RouteProcesses | null}
 */
function routeProcessesFor({ server, codex, accounts, acpHost, claude, background, sessions = () => null, controller = () => null }) {
  const chatsBusy = codexChatsBusy({ sessions, controller });
  /** @type {Map<string, RouteProcesses | null>} */
  const made = new Map();
  const make = (kind) => {
    const k = parseKind(kind);
    if (k?.family === 'codex') return codexProcesses({ server, codex, background, accounts, chatsBusy });
    if (k?.family === 'claude') return claude;
    if (k?.family === 'acp' && k.basic) return acpProcesses({ host: acpHost, harness: k.basic });
    return null;
  };
  return (kind) => {
    if (!made.has(kind)) made.set(kind, make(kind));
    return made.get(kind) ?? null;
  };
}

module.exports = { restartCodexServer, codexProcesses, claudeProcesses, acpProcesses, routeProcessesFor, codexChatsBusy };
