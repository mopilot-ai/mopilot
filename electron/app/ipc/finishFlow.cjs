// The Changes pane's finish button for a chat on this Mac, window-only: the repository's standing, a new branch, push and pull (one at a time per folder, never forced), and the commit message or pull request text written by the chat's own provider. The same steps (platform/finishSteps.cjs) are what a phone or a Host calls later.
const path = require('node:path');
const { readState, startBranch, pushBranch, pullBranch } = require('../../platform/finishSteps.cjs');
const { writeText } = require('../writeText.cjs');
const { remoteDefault } = require('../../platform/prCreate.cjs');
const { gitEnv } = require('../../platform/env.cjs');
const { commitPrompt, prPrompt, cleanMessage, cleanPrText, looksSecret, DIFF_BUDGET } = require('../../../shared/finishFlow.mjs');
const { prefixCodePoints } = require('../../../shared/textPrefix.mjs');

const GIT_MS = 10_000;
const STEPS = new Set(['branch', 'push', 'pull']);

/** What a pull request's words are written from when the branch is pushed: its commit subjects and the names of its files. */
async function prMaterial(run, cwd) {
  const base = await remoteDefault(run, cwd);
  if (!base) return { subjects: [], material: '' };
  const range = `origin/${base}..HEAD`;
  const [log, stat] = await Promise.all([
    run('git', ['log', '--reverse', '--max-count=50', '--format=%s', range], { cwd, timeout: GIT_MS }),
    run('git', ['diff', '--numstat', `origin/${base}...HEAD`], { cwd, timeout: GIT_MS }),
  ]);
  const subjects = log.ok ? log.stdout.split('\n').filter(Boolean) : [];
  const files = (stat.ok ? stat.stdout.split('\n') : [])
    .map((line) => line.split('\t'))
    .filter((p) => p.length === 3 && !looksSecret(p[2]))
    .map(([a, r, file]) => `${file} (+${a} -${r})`);
  return { subjects, material: prefixCodePoints(files.join('\n'), DIFF_BUDGET) };
}

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ live: any, run: (cmd: string, args: string[], opts: object) => ReturnType<import('../../platform/finishSteps.cjs').Run>, validWindow: (event: any) => void, readState?: () => any }} deps
 */
function registerFinishFlow(ipcMain, { live, run: command, validWindow, readState: prefs }) {
  /** @type {import('../../platform/finishSteps.cjs').Run} git in English whatever the user's language, since the steps read its words; the encoding stays theirs */
  const run = (cmd, args, opts) => command(cmd, args, { ...opts, env: { ...gitEnv(), LANGUAGE: 'en' } });
  /** folders with a step running: a second click waits for the first's answer instead of racing it */
  const busy = new Set();
  const chat = (id, cwd) => {
    if (typeof id !== 'string' || !live.chats.records.has(id)) throw new Error('This chat is unavailable');
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new Error('The chat has no working folder.');
  };
  ipcMain.handle('prMonitor:finishState', async (event, id, cwd) => {
    validWindow(event);
    chat(id, cwd);
    return readState(run, cwd);
  });
  ipcMain.handle('prMonitor:finishStep', async (event, id, cwd, step, arg) => {
    validWindow(event);
    chat(id, cwd);
    if (!STEPS.has(step)) throw new Error('Unknown step');
    if (busy.has(cwd)) return { ok: false, rejected: false, text: 'Another step is still running in this folder.' };
    busy.add(cwd);
    try {
      if (step === 'branch') return await startBranch(run, cwd, arg);
      return await (step === 'push' ? pushBranch(run, cwd, arg) : pullBranch(run, cwd, arg));
    } finally {
      busy.delete(cwd);
    }
  });
  ipcMain.handle('prMonitor:finishWrite', async (event, id, cwd, kind, material) => {
    validWindow(event);
    chat(id, cwd);
    if (kind !== 'commit' && kind !== 'pr') throw new Error('Unknown text');
    const claudeBin = prefs?.()?.prefs?.claudeBin ?? null;
    if (kind === 'commit') {
      if (typeof material !== 'string' || !material.trim()) return null;
      const reply = await writeText(live.controller, id, commitPrompt(prefixCodePoints(material, DIFF_BUDGET + 2000)), { cwd, claudeBin });
      return cleanMessage(reply);
    }
    const from = await prMaterial(run, cwd);
    if (!from.subjects.length) return null;
    const reply = await writeText(live.controller, id, prPrompt(from.material, from.subjects), { cwd, claudeBin });
    return cleanPrText(reply);
  });
}

module.exports = { registerFinishFlow, prMaterial, registeredBy: 'prMonitor' };
