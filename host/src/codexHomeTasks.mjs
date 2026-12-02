// The Codex home MoMo's tasks run in on a Host (#5474 F4): a CODEX_HOME of their own holding none of this machine's command rules, hooks, MCP servers, plugins or instructions, signed in with this machine's own login through links to its auth.json and auth.lock (so a refresh writes through to the one login, never splitting it). A Codex that would replace the link instead of writing through it is not used: MoMo's Codex tasks are refused on it.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HostRefusal } from './hostFs.mjs';

export const UNSUPPORTED = "MoMo's tasks are not supported on Codex here.";
/** What this Host's own Codex home is: CODEX_HOME, else ~/.codex. @param {NodeJS.ProcessEnv} env */
export const machineHomeOf = (env) => env.CODEX_HOME || path.join(env.HOME || os.homedir(), '.codex');
/** The files of the machine's home a task home links to: the login and the lock every writer of it takes. */
const LINKED = ['auth.json', 'auth.lock'];

/** Points `link` at `target`, replacing whatever is at `link` that is not already that link. @param {string} target @param {string} link */
function linkTo(target, link) {
  if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() && fs.readlinkSync(link) === target) return;
  fs.rmSync(link, { force: true, recursive: true });
  fs.symlinkSync(target, link);
}

/**
 * Makes the task home ready before its app-server starts: the links to the machine's login, an empty config, and nothing a
 * task's own approvals left behind (a rule Codex saved for "don't ask again", hooks) carried into the next start.
 * @param {string} machineHome @param {string} taskHome
 */
export function prepareTaskHome(machineHome, taskHome) {
  fs.mkdirSync(taskHome, { recursive: true, mode: 0o700 });
  for (const name of LINKED) linkTo(path.join(machineHome, name), path.join(taskHome, name));
  for (const name of ['rules', 'hooks.json', 'plugins']) fs.rmSync(path.join(taskHome, name), { force: true, recursive: true });
  fs.writeFileSync(path.join(taskHome, 'config.toml'), '', { mode: 0o600 });
}

/**
 * Whether this Codex writes a login through a linked auth.json (it resolves the link) rather than replacing the link with a
 * file of its own, tried once in a scratch home with a made-up key: a Codex that replaced it would leave the task home with
 * a copy whose refresh signs the machine out.
 * @param {string} bin @param {string} scratch an empty folder of its own
 * @param {(bin: string, args: string[], o: { env: NodeJS.ProcessEnv, input: string }) => Promise<unknown>} run
 */
export async function writesThroughLinks(bin, scratch, run) {
  const real = path.join(scratch, 'real');
  const home = path.join(scratch, 'home');
  fs.mkdirSync(real, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(real, 'auth.json'), '{}');
  fs.symlinkSync(path.join(real, 'auth.json'), path.join(home, 'auth.json'));
  const ok = await run(bin, ['login', '--with-api-key'], { env: { ...process.env, CODEX_HOME: home }, input: 'sk-mopilot-link-probe' })
    .then(
      () =>
        fs.lstatSync(path.join(home, 'auth.json')).isSymbolicLink() &&
        fs.readFileSync(path.join(real, 'auth.json'), 'utf8').includes('link-probe'),
    )
    .catch(() => false);
  fs.rmSync(scratch, { recursive: true, force: true });
  return ok;
}

/** Runs a Codex command with its input on stdin, for at most 30 seconds. @type {Parameters<typeof writesThroughLinks>[2]} */
export const runCodex = (bin, args, { env, input }) =>
  new Promise((resolve, reject) => {
    const child = execFile(bin, args, { env, timeout: 30_000 }, (error) => (error ? reject(error) : resolve(undefined)));
    const stdin = /** @type {import('node:stream').Writable} */ (child.stdin);
    // a Codex that exits before it reads its input (a failing login) needs none: the write's EPIPE is not an error of the Host
    stdin.on('error', () => undefined);
    stdin.end(input);
  });

/**
 * MoMo's task home on this Host and whether it can be used: `ready` refuses a task when the machine's login is not a file
 * Codex keeps in its home (a keyring, an API key in the env, no login), or this Codex would not write through the link.
 * @param {{ env: NodeJS.ProcessEnv, taskHome: string | null, run?: Parameters<typeof writesThroughLinks>[2] }} o a family with no data folder has no task home: its tasks are refused
 */
export function createCodexHomeTasks({ env, taskHome, run = runCodex }) {
  const machineHome = machineHomeOf(env);
  /** @type {Map<string, Promise<boolean>>} what each Codex binary did with a link */
  const probed = new Map();
  return {
    taskHome,
    /** The env of the task home's app-server. @param {NodeJS.ProcessEnv} base */
    env: (base) => ({ ...base, CODEX_HOME: /** @type {string} */ (taskHome) }),
    prepare: () => prepareTaskHome(machineHome, /** @type {string} */ (taskHome)),
    /** Before each message of a task: no command rule a task's approval saved reaches the next thread Codex loads (it reads them at a thread's start). */
    clearRules: () => fs.rmSync(path.join(/** @type {string} */ (taskHome), 'rules'), { recursive: true, force: true }),
    /** Throws the refusal unless a task can run on `bin` in the task home. @param {string | null} bin */
    async ready(bin) {
      const login = fs.statSync(path.join(machineHome, 'auth.json'), { throwIfNoEntry: false });
      if (!bin || !taskHome || !login?.isFile()) throw new HostRefusal('home_harness_unsupported', UNSUPPORTED);
      if (!probed.has(bin)) probed.set(bin, writesThroughLinks(bin, fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-codex-link-')), run));
      if (!(await probed.get(bin))) throw new HostRefusal('home_harness_unsupported', UNSUPPORTED);
    },
  };
}
