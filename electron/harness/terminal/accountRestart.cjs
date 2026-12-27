// Which account a terminal chat's agent runs on, and restarting the ones left on an earlier account after a switch.
'use strict';

const { createHash } = require('node:crypto');
const { noteIgnored } = require('../../ignored.cjs');
const { userError } = require('../../../shared/userError.mjs');
const { terminalPreset } = require('../../../shared/terminalAgents.mjs');

/** What a start remembers of the account it spawned with: a hash, kept in memory and never sent to a window. @param {Record<string, string>} env */
const accountMark = (env) =>
  createHash('sha256')
    .update(JSON.stringify(Object.entries(env).sort()))
    .digest('hex');

/**
 * The account the agent runs on, as a normal chat on that harness would (`read`: the config folder or credentials the
 * user picked in MoPilot). A failure starts the agent on its own login rather than not at all.
 * @param {((agent: string) => Record<string, string>) | undefined} read @param {string} agent @returns {Record<string, string>}
 */
function accountEnv(read, agent) {
  try {
    return read?.(agent) ?? {};
  } catch (error) {
    noteIgnored("read a terminal agent's account", error);
    return {};
  }
}

/**
 * The running terminals of `agent` on this Mac that started on another account than the one picked now. One over ssh
 * (no argv) signs in over there and never counts; an account that can't be read counts none.
 * @param {InstanceType<typeof import('./chats.cjs').TerminalChats>} chats @param {string} agent
 */
function oldTerminals(chats, agent) {
  let now;
  try {
    now = accountMark(chats.o.env?.(agent) ?? {});
  } catch (error) {
    noteIgnored("read a terminal agent's account", error);
    return [];
  }
  return [...chats.live.values()].filter(
    (t) => t.rec.launch.agent === agent && t.process === 'running' && !!t.rec.launch.argv && !!t.account && t.account !== now,
  );
}

/**
 * What a window says after a switch: how many terminals are old, how many of them are working, and how many would
 * start a new conversation.
 * @param {InstanceType<typeof import('./chats.cjs').TerminalChats>} chats @param {string} agent
 */
function oldAccount(chats, agent) {
  const old = oldTerminals(chats, agent);
  // what the hooks have named since the last look, and whether the account picked now has it
  for (const t of old) {
    chats.readHooks(t);
    chats.refreshResumable(t);
  }
  return {
    count: old.length,
    working: old.filter((t) => t.status === 'working' || chats.work.busy(t)).length,
    // no session named is no conversation to reopen either: Codex names its thread only when a turn completes
    startOver: old.filter((t) => !t.resumable).length,
  };
}

/** End one terminal's process without a "finished" notice and start it again, its output kept. */
function restart(
  /** @type {InstanceType<typeof import('./chats.cjs').TerminalChats>} */ chats,
  /** @type {import('./view.cjs').Live} */ t,
) {
  const { key } = t.rec;
  // the session the hooks named last, before the start below empties their file
  chats.readHooks(t);
  t.generation++;
  if (t.poll) chats.o.timers.clearInterval(t.poll);
  if (t.save) chats.o.timers.clearTimeout(t.save);
  t.poll = t.save = null;
  chats.work.end(t);
  chats.flush(t);
  chats.o.pty.kill(chats.ptyId(key));
  t.process = 'exited';
  const { session, launch } = t.rec;
  chats.refreshResumable(t);
  const resume = t.resumable;
  // a launch that reopens another conversation, or one the new account does not have, must not carry it along
  const preset = terminalPreset(launch.agent);
  if (preset && launch.resumes && !(resume && launch.resumes === session))
    t.rec = { ...t.rec, launch: { ...launch, argv: [preset.bin, ...preset.args], resumes: null } };
  if (!resume) t.rec = { ...t.rec, session: null };
  chats.saveRecord(t);
  if (t.output) chats.output(t, '\r\n');
  const started = chats.start(key, { ...t.size, resume });
  if (!started.ok) {
    chats.saveScrollback(t);
    chats.publish(t);
  }
  return started;
}

/**
 * Restart every terminal of `agent` that is old now (asked at the click, so switching back first restarts nothing).
 * One that can't start does not stop the rest; `error` says why the first one didn't.
 * @param {InstanceType<typeof import('./chats.cjs').TerminalChats>} chats @param {string} agent
 */
function restartOnAccount(chats, agent) {
  let restarted = 0;
  /** @type {string | null} */
  let error = null;
  for (const t of oldTerminals(chats, agent)) {
    try {
      const r = restart(chats, t);
      if (r.ok) restarted++;
      else error ??= r.error;
    } catch (failure) {
      noteIgnored('restart a terminal chat', failure);
      error ??= userError(failure);
    }
  }
  return { restarted, error };
}

module.exports = { accountMark, accountEnv, oldAccount, restartOnAccount };
