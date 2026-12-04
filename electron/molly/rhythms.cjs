// A bot's background rhythms: pull-request waits (read with gh, decided in shared/molly/prWait.mjs, waking the bot once with Orca's signed-off prompt), repeating schedules, the read-only look around, and the nightly memory tidy-up applied through checked operations. Background runs are chats of their own, in read-only mode and unattended (a call that needs approval stops the run), recorded in the store so each runs at most once per slot. No Electron imports; every side effect is injected.

const path = require('node:path');
const { prBaseline, prChange, prName, PR_WAIT_DEFAULT_MS, PR_WAIT_MAX_MS, PR_FIX_ATTEMPTS } = require('../../shared/molly/prWait.mjs');
const { parseSchedule, scheduleText, nextAt } = require('../../shared/molly/schedule.mjs');
const { botSettings, lookDue, tidyDue, LOOK_SUGGESTIONS_MAX } = require('../../shared/molly/settings.mjs');
const { numberedText, applyTidy, TIDY_MAX_LOSS } = require('../../shared/molly/tidy.mjs');
const { prWaitPrompt, lookAroundPrompt, tidyUpPrompt } = require('../../shared/molly/vendor/orca/rhythms.mjs');
const { BOT_RUN_ROLES } = require('../../shared/molly/chat.mjs');
const { readMemory, writeMemory } = require('./home.cjs');

/** How often open pull-request waits are read. */
const PR_TICK_MS = 60_000;
/** Reads of one pull request that may fail in a row before its wait tells the bot and closes. */
const PR_READ_FAILURES = 5;
/** How long a background run may take before it is recorded as failed. */
const RUN_TIMEOUT_MS = 30 * 60_000;
/** A run's chat is given this long to start its turn before an idle chat counts as finished. */
const RUN_GRACE_MS = 60_000;
/** What a background run's chat is marked with: nobody is there, and a call that needs approval stops it. */
const UNATTENDED = Object.freeze({ unattended: true, computer: false, onApproval: 'skip' });

const failure = (code, message) => Object.assign(new Error(message), { code });
const GITHUB_PR = /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+$/;

/**
 * @param {{ need: () => any, sync: () => any, enabled: () => boolean, requireBot: (id: string) => any, botChats: any,
 *           memory: () => any, folderOf: (bot: any) => string, readPr: (url: string, cwd: string) => Promise<any>,
 *           markUnattended: (chatId: string, scheduled: object) => void, broadcast: (channel: string) => void,
 *           now: () => number, newId: () => string, fsOps: any, onError: (e: Error) => void }} o
 */
function createRhythms({
  need,
  sync,
  enabled,
  requireBot,
  botChats,
  memory,
  folderOf,
  readPr,
  markUnattended,
  broadcast,
  now,
  newId,
  fsOps,
  onError,
}) {
  let checking = false;
  let running = false;

  /** One wait for a pull request: the bot is woken once, on the first change or the deadline. */
  function watchPr(botId, chatId, { url, attempt = 1, worker = null, itemNumber = null, forMinutes = null } = /** @type {any} */ ({})) {
    const s = need();
    requireBot(botId);
    const ref = String(url ?? '').trim();
    if (!GITHUB_PR.test(ref))
      throw failure('bad_url', 'Give the pull request as its full GitHub URL, such as https://github.com/owner/repo/pull/12.');
    if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > PR_FIX_ATTEMPTS)
      throw failure(
        'bad_attempt',
        `A fix attempt is 1 to ${PR_FIX_ATTEMPTS}; after the last one, tell your owner instead of waiting again.`,
      );
    const ms = forMinutes == null ? PR_WAIT_DEFAULT_MS : Number(forMinutes) * 60_000;
    if (!Number.isFinite(ms) || ms < 60_000 || ms > PR_WAIT_MAX_MS)
      throw failure('bad_deadline', 'A pull-request wait lasts from 1 minute to 7 days.');
    // one wait per pull request and bot: a new one replaces the old (the bot made it again with the next attempt)
    for (const old of s.waits.openFor(botId, 'pr', ref)) s.waits.settle(old.id, 'canceled', 'replaced');
    const row = s.waits.add({
      id: newId(),
      botId,
      chatId,
      kind: 'pr',
      ref,
      prompt: prName(ref),
      dueAt: now() + ms,
      itemNumber: Number.isSafeInteger(itemNumber) && itemNumber > 0 ? itemNumber : null,
      spec: { attempt, worker: typeof worker === 'string' && worker ? worker : null, baseline: null, failures: 0 },
    });
    broadcast('molly:changed');
    return row;
  }

  /** A repeating wait: the prompt is sent on each time the schedule falls, until it is canceled. */
  function schedule(botId, chatId, { every, prompt }) {
    const s = need();
    requireBot(botId);
    const spec = parseSchedule(every);
    const text = String(prompt ?? '').trim();
    if (!text) throw failure('bad_prompt', 'Say what to do each time.');
    const row = s.waits.add({
      id: newId(),
      botId,
      chatId,
      kind: 'repeat',
      ref: scheduleText(spec),
      prompt: text,
      dueAt: nextAt(spec, now()),
      spec: { schedule: spec },
    });
    broadcast('molly:changed');
    return row;
  }

  /** After a repeating wait fired, its next time. */
  const nextRepeat = (wait) => nextAt(wait.spec.schedule, now());

  async function wakeForPr(s, wait, change) {
    const prompt = prWaitPrompt({
      name: prName(wait.ref),
      url: wait.ref,
      attempt: wait.spec.attempt,
      maxAttempts: PR_FIX_ATTEMPTS,
      worker: wait.spec.worker ?? null,
      change,
      itemNumber: wait.itemNumber,
    });
    await botChats.tell(wait.chatId, prompt, `${prName(wait.ref)} changed`);
    s.waits.settle(wait.id, 'fired', change);
    broadcast('molly:changed');
  }

  /** Reads each open pull-request wait once; the first change (or the deadline) wakes the bot. */
  async function checkPrs() {
    if (checking || !enabled()) return;
    const s = sync();
    if (!s) return;
    checking = true;
    try {
      for (const wait of s.waits.open('pr')) {
        const bot = s.bots.get(wait.botId);
        if (!bot || !botChats.isUsable(wait.chatId)) {
          s.waits.settle(wait.id, 'canceled', 'chat gone');
          continue;
        }
        if (bot.paused) continue;
        let read;
        try {
          read = await readPr(wait.ref, folderOf(bot));
        } catch (error) {
          const failures = wait.spec.failures + 1;
          if (failures < PR_READ_FAILURES) s.waits.saveSpec(wait.id, { ...wait.spec, failures });
          else await wakeForPr(s, wait, `The pull request could not be read ${failures} times in a row (${error.message}).`).catch(onError);
          continue;
        }
        if (!wait.spec.baseline) {
          s.waits.saveSpec(wait.id, { ...wait.spec, baseline: prBaseline(read), failures: 0 });
          continue;
        }
        const change = prChange(wait.spec.baseline, read);
        if (change) await wakeForPr(s, wait, change.text).catch(onError);
        else if (wait.dueAt != null && wait.dueAt <= now()) await wakeForPr(s, wait, 'Its deadline passed with no change.').catch(onError);
        else if (wait.spec.failures) s.waits.saveSpec(wait.id, { ...wait.spec, failures: 0 });
      }
    } finally {
      checking = false;
    }
  }

  /** Starts one background run in a chat of its own; a run that cannot start is recorded as failed. */
  async function startRun(s, bot, kind, prompt) {
    const run = s.runs.start({ id: newId(), botId: bot.id, kind });
    try {
      const { chatId } = await botChats.open(bot, kind, null, { permission: 'read-only' });
      markUnattended(chatId, UNATTENDED);
      s.runs.setChat(run.id, chatId);
      await botChats.tell(chatId, prompt, kind === 'look' ? 'Look around' : 'Memory tidy-up');
    } catch (error) {
      s.runs.end(run.id, 'failed', error.message);
    }
    broadcast('molly:changed');
    return s.runs.get(run.id);
  }

  function lookPrompt(s, bot) {
    const look = botSettings(bot.settings).lookAround;
    const all = s.suggestions.list(bot.id, { includeDismissed: true });
    return lookAroundPrompt({
      focus: look.focus,
      open: all.filter((x) => x.dismissedAt == null && x.startedItem == null).map((x) => x.text),
      started: all
        .filter((x) => x.startedItem != null)
        .map((x) => x.text)
        .slice(0, 10),
      dismissed: all
        .filter((x) => x.dismissedAt != null)
        .map((x) => x.text)
        .slice(0, 30),
      max: LOOK_SUGGESTIONS_MAX,
    });
  }

  function tidyPrompt(bot) {
    return tidyUpPrompt({ numbered: numberedText(memory().read(bot)), maxLossPercent: Math.round(TIDY_MAX_LOSS * 100) });
  }

  /** Runs a look around or a tidy-up now, as the owner asked from the page. */
  async function runNow(botId, kind) {
    const s = need();
    const bot = requireBot(botId);
    if (kind !== 'look' && kind !== 'tidy') throw failure('bad_kind', 'A run is a look around or a tidy-up.');
    const last = s.runs.last(bot.id, kind);
    if (last?.status === 'running') throw failure('busy', 'One is already running.');
    return startRun(s, bot, kind, kind === 'look' ? lookPrompt(s, bot) : tidyPrompt(bot));
  }

  /** The newest time any of a bot's own chats moved (its runs left out). */
  const lastChatAt = (botId) =>
    botChats
      .list(botId)
      .filter((c) => !BOT_RUN_ROLES.includes(c.role))
      .reduce((at, c) => Math.max(at, c.at), Number.NEGATIVE_INFINITY);

  /** Ends runs whose chat went quiet or ran too long; then starts the runs that are due. */
  async function tickRuns() {
    if (running || !enabled()) return;
    const s = sync();
    if (!s) return;
    running = true;
    try {
      for (const bot of s.bots.list()) {
        for (const kind of BOT_RUN_ROLES) {
          const last = s.runs.last(bot.id, kind);
          if (last?.status === 'running') {
            const age = now() - last.startedAt;
            if (age > RUN_TIMEOUT_MS) s.runs.end(last.id, 'failed', 'It ran past 30 minutes.');
            else if (age > RUN_GRACE_MS && last.chatId && !botChats.working(last.chatId)) s.runs.end(last.id, 'done');
          }
        }
        if (bot.paused) continue;
        const look = s.runs.last(bot.id, 'look');
        if (look?.status !== 'running' && lookDue(bot.settings, look?.startedAt, now())) await startRun(s, bot, 'look', lookPrompt(s, bot));
        const tidy = s.runs.last(bot.id, 'tidy');
        if (tidy?.status !== 'running' && tidyDue(bot.settings, tidy?.startedAt, lastChatAt(bot.id), now()))
          await startRun(s, bot, 'tidy', tidyPrompt(bot));
      }
    } finally {
      running = false;
    }
  }

  /** A tidy-up run's operations, checked and applied; the lines that leave are kept word for word in memory/. */
  function tidy(botId, chatId, ops) {
    const s = need();
    const bot = requireBot(botId);
    const run = s.runs.byChat(chatId);
    if (!run || run.kind !== 'tidy' || run.status !== 'running') throw failure('not_tidy', 'Only a tidy-up run can tidy memory.');
    const folder = folderOf(bot);
    const before = memory().read(bot);
    const out = applyTidy(before, ops);
    if (out.moved > 0) {
      const append = (rel, lines) => {
        const file = path.join(folder, rel);
        fsOps.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        const had = fsOps.existsSync(file) ? fsOps.readFileSync(file, 'utf8') : '';
        fsOps.writeFileSync(file, `${had}${had && !had.endsWith('\n') ? '\n' : ''}${lines.join('\n')}\n`, { mode: 0o600 });
      };
      if (out.archive.length) append(path.join('memory', 'archive.md'), out.archive);
      for (const [topic, lines] of Object.entries(out.topics)) append(path.join('memory', `${topic}.md`), lines);
      writeMemory(fsOps, folder, out.text);
      s.memory.saveSnapshot(bot.id, out.text);
      s.memory.add(bot.id, {
        action: 'tidy',
        fact: `Tidy-up moved ${out.moved} line${out.moved === 1 ? '' : 's'}`,
        data: JSON.stringify({ before, after: out.text }),
      });
    }
    s.runs.end(run.id, 'done', `${out.moved} moved, ${out.skipped.length} skipped`);
    broadcast('molly:changed');
    return { moved: out.moved, applied: out.applied.length, skipped: out.skipped.map((x) => x.why) };
  }

  /** Undoes a tidy-up while MEMORY.md is still as it left it. */
  function undoTidy(bot, entry) {
    const s = need();
    const data = JSON.parse(entry.data);
    const folder = folderOf(bot);
    if ((readMemory(fsOps, folder) ?? '') !== data.after)
      throw failure('changed', 'MEMORY.md changed since that tidy-up; undo the newer changes first or edit it by hand.');
    writeMemory(fsOps, folder, data.before);
    s.memory.saveSnapshot(bot.id, data.before);
    return s.memory.undo(bot.id, entry.id);
  }

  function start() {
    const prTimer = setInterval(() => void checkPrs().catch(onError), PR_TICK_MS);
    const runTimer = setInterval(() => void tickRuns().catch(onError), PR_TICK_MS);
    prTimer.unref?.();
    runTimer.unref?.();
    return () => {
      clearInterval(prTimer);
      clearInterval(runTimer);
    };
  }

  return { watchPr, schedule, nextRepeat, checkPrs, tickRuns, runNow, tidy, undoTidy, start, runs: (botId) => need().runs.list(botId) };
}

module.exports = { createRhythms, PR_TICK_MS, PR_READ_FAILURES, RUN_TIMEOUT_MS, RUN_GRACE_MS, UNATTENDED };
