// e2e-runner: bench
// Native sessions in the Mac app's "By machine" sidebar with REAL agents (#5576, Phase 4 slice 8): the running app (flag `hosts.nativeSessions`) and a second Host on the same VM over real ssh (fixtures/remoteHost.ts, started with MOPILOT_HOST_NATIVE_SESSIONS=1 and MOPILOT_HOST_ROOTS covering two fresh folders), in which the machine's own `claude -p` and `codex exec` (their own sign-ins, the cheapest model at low effort) made one session each before the Host lists anything. The machine's group lists the Claude session by its first prompt with no unread mark (and the Codex one, or the Host's note that Codex is not running, once); the row opens a read-only view with the prompt, the answer, the machine and the read-only strip in place of the composer; a turn appended from a terminal shows there; folding the group closes the machine's native watch; a stopped Host leaves the rows greyed and says the machine is offline; a deleted transcript says the session is gone.
// Each row's result, time and detail go to ~/native-sessions-journey/rows.jsonl. afterAll removes the Host, the folders and every transcript the run wrote, and fails the run if anything is left.
// VM only (MOPILOT_ACCEPT_VM=1, the machine's own `claude` and `codex` signed in, never a developer's Mac): `scripts/vm-exec.sh --vm mopilot-bench …` with the VM lock taken first. Named on the command line only.
// e2e-covers: src/components/sidebar/MachineGroups.tsx src/components/sidebar/NativeSessionRow.tsx src/components/thread/NativeSessionView.tsx src/lib/hostNativeSessions.ts electron/host/nativeSessions.cjs electron/host/nativeSessionRead.cjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { REMOTE_DIR, REMOTE_ID, type RemoteHost, connectRemote, machineName, sshToSelf, startRemoteHost } from './fixtures/remoteHost';
import { waitFor } from '../support/waitFor';

test.skip(process.platform !== 'darwin', 'a basic harness is admitted only with sage-mcp, which builds only on macOS');
test.skip(
  !process.env.MOPILOT_ACCEPT_VM,
  'the isolated VM only: it uses the real agents of the machine it runs on and a second Host there',
);

const where = (name: string) => {
  try {
    return execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};
const claude = where('claude');
const codex = where('codex');
const HOME = os.homedir();
const nonce = `n${Date.now().toString(36)}`;
/** The Host shares only this folder: the two sessions' folders are inside it. */
const ROOTS = path.join(HOME, 'mm-native-roots');
const CLAUDE_DIR = path.join(ROOTS, `claude-fr-${nonce}`);
const CODEX_DIR = path.join(ROOTS, `codex-it-${nonce}`);
const FRANCE = `What is the capital of France? Answer with one word only. (${nonce})`;
const ITALY = `What is the capital of Italy? Answer with one word only. (${nonce})`;
const SPAIN = `What is the capital of Spain? Answer with one word only. (${nonce})`;
const GERMANY = `What is the capital of Germany? Answer with one word only. (${nonce})`;
const CLAUDE_MODEL = 'claude-haiku-5-5';
const CODEX_MODEL = 'gpt-6-luna';
/** Claude Code's config folder (its transcripts are under projects/<encoded folder>/<session id>.jsonl). */
const CLAUDE_CONFIG = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude');
/** Where Codex keeps its rollouts (sessions/YYYY/MM/DD/rollout-*.jsonl). */
const CODEX_SESSIONS = path.join(process.env.CODEX_HOME || path.join(HOME, '.codex'), 'sessions');
const STARTED = Date.now();
const EVIDENCE = path.join(HOME, 'native-sessions-journey');

let remote: RemoteHost;
let claudeSession = '';

/** Claude Code's project folder for a working folder: its real path with every character that is not a letter or a digit as `-`. */
const projectDir = (folder: string) => path.join(CLAUDE_CONFIG, 'projects', fs.realpathSync(folder).replace(/[^a-zA-Z0-9]/g, '-'));
const transcript = () => path.join(projectDir(CLAUDE_DIR), `${claudeSession}.jsonl`);

/** Runs a real agent CLI in a folder; a failure names the command and what it said. */
function runAgent(bin: string, args: string[], cwd: string): string {
  try {
    return execFileSync(bin, args, { cwd, encoding: 'utf8', timeout: 240_000, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string; message: string };
    throw new Error(
      `${path.basename(bin)} ${args.slice(0, 2).join(' ')} failed in ${cwd}: ${err.message.slice(0, 300)} / ${String(err.stderr ?? '').slice(-600)}`,
    );
  }
}

/** One Claude Code turn in the Claude folder (a new session, or `resume` it); answers the session id. */
function claudeTurn(prompt: string, resume?: string): string {
  const out = runAgent(
    claude,
    ['-p', prompt, '--model', CLAUDE_MODEL, '--output-format', 'json', ...(resume ? ['--resume', resume] : [])],
    CLAUDE_DIR,
  );
  const id = String(JSON.parse(out.trim().split('\n').pop() ?? '{}').session_id ?? '');
  if (!id) throw new Error(`claude -p gave no session id: ${out.slice(0, 400)}`);
  return id;
}

/** Codex's rollouts this run wrote: newer than the run, naming one of its folders. */
function ourRollouts(): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && e.name.endsWith('.jsonl') && fs.statSync(p).mtimeMs >= STARTED - 60_000) {
        const fd = fs.openSync(p, 'r');
        const head = Buffer.alloc(16_384);
        const n = fs.readSync(fd, head, 0, head.length, 0);
        fs.closeSync(fd);
        if (head.subarray(0, n).toString('utf8').includes(nonce)) found.push(p);
      }
    }
  };
  walk(CODEX_SESSIONS);
  return found;
}

/** Whether a process is still there. */
const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test.setTimeout(15 * 60_000);
test.beforeAll(async () => {
  if (!claude) throw new Error('No `claude` on this machine’s PATH: install Claude Code and sign it in to the VM’s test account.');
  if (!codex) throw new Error('No `codex` on this machine’s PATH: install Codex and sign it in to the VM’s test account.');
  fs.rmSync(EVIDENCE, { recursive: true, force: true });
  fs.mkdirSync(EVIDENCE, { recursive: true });
  fs.mkdirSync(CLAUDE_DIR, { recursive: true });
  fs.mkdirSync(CODEX_DIR, { recursive: true });
  // the two sessions exist before any Host lists them
  claudeSession = claudeTurn(FRANCE);
  runAgent(codex, ['exec', '--skip-git-repo-check', '-m', CODEX_MODEL, '-c', 'model_reasoning_effort="low"', ITALY], CODEX_DIR);
  if (!fs.existsSync(transcript())) throw new Error(`Claude Code wrote no transcript at ${transcript()}`);
  sshToSelf();
  remote = await startRemoteHost({ agents: 'real', env: { MOPILOT_HOST_NATIVE_SESSIONS: '1', MOPILOT_HOST_ROOTS: ROOTS } });
});

// the Host goes (waited out), then the folders and every transcript the run wrote; anything left fails the run
test.afterAll(async () => {
  const pid = remote?.pid() ?? 0;
  try {
    remote?.stop();
  } catch {
    // a Host already stopped by a row: its folder is removed below
  }
  if (pid) await waitFor(() => !running(pid), 'the second Host to exit').catch(() => undefined);
  fs.rmSync(REMOTE_DIR, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  const projects = [CLAUDE_DIR].flatMap((d) => (fs.existsSync(d) ? [projectDir(d)] : []));
  for (const p of projects) fs.rmSync(p, { recursive: true, force: true });
  for (const r of ourRollouts()) fs.rmSync(r, { force: true });
  fs.rmSync(ROOTS, { recursive: true, force: true });
  const left = [REMOTE_DIR, ROOTS, ...projects, ...ourRollouts()].filter((p) => fs.existsSync(p));
  fs.appendFileSync(path.join(EVIDENCE, 'rows.jsonl'), `${JSON.stringify({ row: 'teardown', left })}\n`);
  expect(left, 'the run left these on the machine').toEqual([]);
});

test.use({
  harnesses: 'codex',
  acp: { kimi: {} },
  shellPath: [claude, codex].filter(Boolean).map((file) => path.dirname(file)),
  env: { MOPILOT_HOST_DEV: '1', MOPILOT_FLAGS: 'hosts.nativeSessions=1', HOME },
  seed: {
    userData: {
      'host-registry.json': {
        version: 1,
        hosts: [
          {
            // the VM's user is `admin`: the seed is read with nothing else defined, so it is spelled out
            id: 'ssh:admin@localhost',
            name: 'localhost',
            address: 'admin@localhost',
            // where startRemoteHost puts the Host's socket (fixtures/remoteHost.ts REMOTE_SOCKET)
            socketPath: '/tmp/mm-remote-host/data/host.sock',
            capabilities: { shell: true },
            harnesses: [],
            // read when the seed is written, not when the worker loads this file (hostFixtureHeartbeat.invariant.test.ts)
            get lastHeartbeat() {
              return Date.now();
            },
            setup: '',
          },
        ],
      },
    },
  },
});

/** Each row of the journey, with its time and what it saw, as one JSON line in ~/native-sessions-journey/rows.jsonl. */
function rowRecorder() {
  let current: { row: string; name: string; from: number } | null = null;
  const write = (o: object) =>
    fs.appendFileSync(path.join(EVIDENCE, 'rows.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...o })}\n`);
  return {
    start: (row: string, name: string) => void (current = { row, name, from: Date.now() }),
    pass: (detail: unknown) => {
      write({ ...current, result: 'PASS', ms: Date.now() - current!.from, detail });
      current = null;
    },
    fail: (e: Error) => current && write({ ...current, result: 'FAIL', ms: Date.now() - current.from, detail: e.message.slice(0, 1500) }),
  };
}

/** The machine's native index in main (window.native.hostNative.list(): its state, rows and the Host's notes). */
const nativeIndex = (page: Page) =>
  page.evaluate((id) => window.native.hostNative.list().then((all) => all.find((e) => e.machineId === id) ?? null), REMOTE_ID);
const machineStatus = (page: Page) =>
  page.evaluate((id) => window.native.host.machines().then((r) => r.machines.find((m) => m.id === id)?.status ?? null), REMOTE_ID);

const group = (page: Page) => page.locator(`.sidebar [data-machine-group="${REMOTE_ID}"]`);
const groupHead = (page: Page) => group(page).locator('.project-row').first();
// by the prompt's words: a Host may shorten a long first prompt for the title
const claudeRow = (page: Page) => group(page).locator('[data-native-session^="native:claude:"]', { hasText: /capital of France/ });
const view = (page: Page) => page.locator('[data-native-session-view]');

async function setExpanded(page: Page, open: boolean) {
  const head = groupHead(page);
  if ((await head.getAttribute('aria-expanded')) !== String(open)) await head.click();
  await expect(head).toHaveAttribute('aria-expanded', String(open));
}

/** What the open view shows, for a failure. */
const viewText = async (page: Page) =>
  (
    await view(page)
      .innerText()
      .catch(() => '(no view)')
  )
    .replace(/\s+/g, ' ')
    .slice(0, 1200);

test('native Claude and Codex sessions on a real Host: listed By machine, opened read-only, followed live, unwatched when folded, offline and gone', async ({
  harness,
}) => {
  const page = harness.page;
  const rows = rowRecorder();
  try {
    await connectRemote(page, remote, 'claude');
    const name = await machineName(page);

    rows.start('R1', 'By machine: the Claude row by its first prompt, no unread mark; the Codex row or its note once');
    await page.getByRole('button', { name: 'Project sidebar options' }).click();
    await page.getByRole('menuitem', { name: 'Organize sidebar' }).click();
    await page
      .getByRole('menuitemcheckbox', { name: 'By machine' })
      .or(page.getByRole('menuitem', { name: 'By machine' }))
      .click();
    await expect(group(page)).toBeVisible({ timeout: 60_000 });
    await setExpanded(page, true);
    await expect(claudeRow(page))
      .toBeVisible({ timeout: 120_000 })
      .catch(async (e: Error) => {
        throw new Error(
          `${e.message}\nthe group shows: ${(await group(page).innerText()).replace(/\s+/g, ' ').slice(0, 800)}\nmain's index: ${JSON.stringify(await nativeIndex(page)).slice(0, 1500)}`,
        );
      });
    expect(await claudeRow(page).locator('.row-dot, .unread, [class*="unread"]').count(), 'a native row carries no unread mark').toBe(0);
    const codexRow = group(page).locator('[data-native-session^="native:codex:"]', { hasText: /capital of Italy/ });
    const codexNote = group(page).locator('.native-note', { hasText: "Codex isn't running" });
    await expect(codexRow.or(codexNote).first()).toBeVisible({ timeout: 90_000 });
    const codexShown = (await codexRow.count()) > 0;
    if (!codexShown) await expect(codexNote).toHaveCount(1);
    const r1Index = await nativeIndex(page);
    rows.pass({
      machine: name,
      claudeTitle: await claudeRow(page).innerText(),
      codex: codexShown ? 'row' : `note: ${await codexNote.innerText()}`,
      state: r1Index?.state,
      rows: r1Index?.rows.map((r) => r.chatId),
      notes: (r1Index as { notes?: unknown } | null)?.notes,
    });

    rows.start('R2', 'Open: the prompt and Paris, the machine in the header, the read-only strip, no composer');
    await claudeRow(page).click();
    await expect(view(page)).toBeVisible({ timeout: 30_000 });
    await expect(view(page))
      .toContainText(FRANCE, { timeout: 60_000 })
      .catch(async (e: Error) => {
        throw new Error(`${e.message}\nthe view shows: ${await viewText(page)}`);
      });
    await expect(view(page)).toContainText(/Paris/i, { timeout: 60_000 });
    await expect(view(page).locator('.native-session-machine')).toHaveText(name);
    await expect(view(page).locator('.read-only-note')).toHaveText(/Started outside MoPilot · read-only/);
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveCount(0);
    await expect(claudeRow(page)).toHaveAttribute('aria-current', 'page');
    rows.pass({
      session: claudeSession,
      header: await view(page).locator('.native-session-machine').innerText(),
      shown: await viewText(page),
    });

    rows.start('R3', 'Live: a turn appended from a terminal shows in the open view within 30 s');
    const appendedAt = Date.now();
    const resumed = claudeTurn(SPAIN, claudeSession);
    const wroteAt = Date.now();
    await expect(view(page))
      .toContainText(SPAIN, { timeout: 30_000 })
      .catch(async (e: Error) => {
        const files = fs.readdirSync(projectDir(CLAUDE_DIR));
        throw new Error(
          `${e.message}\nresume answered session ${resumed} (listed ${claudeSession}); files: ${files.join(', ')}\nthe view shows: ${await viewText(page)}`,
        );
      });
    const shownMs = Date.now() - wroteAt;
    await expect(view(page)).toContainText(/Madrid/i, { timeout: 30_000 });
    rows.pass({ resumedSession: resumed, sameSession: resumed === claudeSession, cliMs: wroteAt - appendedAt, shownAfterWriteMs: shownMs });

    rows.start('R4', "Folding the group closes the machine's native watch (main's index goes stale); unfolding opens it again");
    const before = await nativeIndex(page);
    expect(before?.state, 'the index is live while the group is open').toMatch(/^(ready|partial)$/);
    const foldAt = Date.now();
    await setExpanded(page, false);
    await expect.poll(async () => (await nativeIndex(page))?.state, { timeout: 30_000, intervals: [500] }).toBe('stale');
    const staleMs = Date.now() - foldAt;
    // a turn written while folded is not followed into the list: the row's updatedAt stays as it was for 40 s (beyond the Host's 30 s watch rescans)
    const updatedOf = async () =>
      (await nativeIndex(page))?.rows.find((r) => r.chatId === `native:claude:${claudeSession}`)?.updatedAt ?? null;
    const updatedFolded = await updatedOf();
    claudeTurn(GERMANY, claudeSession);
    await page.waitForTimeout(40_000);
    const updatedStill = await updatedOf();
    expect((await nativeIndex(page))?.state, 'still closed while folded').toBe('stale');
    expect(updatedStill, 'a folded group hears of no change').toBe(updatedFolded);
    await setExpanded(page, true);
    await expect.poll(async () => (await nativeIndex(page))?.state, { timeout: 60_000, intervals: [500] }).toMatch(/^(ready|partial)$/);
    await expect.poll(updatedOf, { timeout: 90_000, intervals: [1000] }).not.toBe(updatedFolded);
    rows.pass({
      stateBefore: before?.state,
      staleAfterMs: staleMs,
      updatedFolded,
      updatedStillAfter40s: updatedStill,
      updatedAfterUnfold: await updatedOf(),
      observed:
        "main's native index state (window.native.hostNative.list) and the row's updatedAt; the Host keeps no log line or count of native watches",
    });

    rows.start('R5', 'Offline: the Host stops; the rows stay greyed; opening one says "<machine> is offline."');
    const pid = remote.pid();
    process.kill(pid, 'SIGTERM');
    await waitFor(() => !running(pid), 'the second Host to exit');
    await expect.poll(() => machineStatus(page), { timeout: 180_000, intervals: [1000] }).toBe('offline');
    await expect(claudeRow(page)).toBeVisible();
    await expect(claudeRow(page)).toHaveClass(/not-live/);
    await expect(claudeRow(page)).toHaveAttribute(
      'aria-label',
      new RegExp(`capital of France.*, ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} is offline$`),
    );
    // the open view says so too; the row's click says it as a toast
    await expect(view(page).locator('.error-banner-text')).toHaveText(`${name} is offline.`, { timeout: 30_000 });
    await claudeRow(page).click();
    await expect(page.locator('.toast', { hasText: `${name} is offline.` }).first()).toBeVisible({ timeout: 15_000 });
    rows.pass({ status: 'offline', rowClass: await claudeRow(page).getAttribute('class'), banner: `${name} is offline.` });

    rows.start('R6', 'Gone: (Host back) the transcript deleted, the row reopened: "This session is no longer on <machine>."');
    await remote.restart();
    await expect.poll(() => machineStatus(page), { timeout: 180_000, intervals: [1000] }).toBe('online');
    await expect(claudeRow(page)).not.toHaveClass(/not-live/, { timeout: 120_000 });
    // away from the session, so reopening it mounts a new view that reads it
    await page.getByRole('button', { name: 'New chat' }).first().click();
    await expect(view(page)).toHaveCount(0, { timeout: 30_000 });
    const file = transcript();
    fs.rmSync(file, { force: true });
    const deletedAt = Date.now();
    // at once: the Host's next watch rescan (every 30 s) would take the row out of the list
    await claudeRow(page).click();
    const gone = `This session is no longer on ${name}.`;
    await expect(view(page).locator('.error-banner-text'))
      .toHaveText(gone, { timeout: 30_000 })
      .catch(async (e: Error) => {
        const code = await view(page)
          .locator('.error-banner')
          .getAttribute('data-native-error')
          .catch(() => null);
        // the read asked again straight through the bridge: what main answers, message and code, as the view got it
        const chatId = await claudeRow(page)
          .getAttribute('data-native-session')
          .catch(() => null);
        const direct = await page
          .evaluate(
            ([machine, id]) =>
              (window as any).native.hostNative.read(machine, id).then(
                () => 'served',
                (err: any) => JSON.stringify({ message: err?.message, code: err?.code ?? null }),
              ),
            [REMOTE_ID, chatId] as const,
          )
          .catch((err: Error) => `evaluate failed: ${err.message}`);
        throw new Error(
          `${e.message}\nthe view shows: ${await viewText(page)}\nthe read was refused with: ${code}\nasked again: ${direct}`,
        );
      });
    await expect(view(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
    const goneMs = Date.now() - deletedAt;
    // the row leaves the list once the Host scans again
    await expect(claudeRow(page)).toHaveCount(0, { timeout: 90_000 });
    rows.pass({ deleted: file, words: gone, shownAfterMs: goneMs, rowLeftList: true });
  } catch (e) {
    rows.fail(e as Error);
    throw e;
  }
});
