// e2e-runner: bench
// Pairing two Macs by a code with the RUNNING app as Mac B, the Mac being controlled (#5758, R2b of #5576): the mirror of host-code-pair-real.spec.ts. Mac A is a Node fixture (fixtures/codePairSideA.mjs): the app's controller side without a window, the test relay with RENDEZVOUS on, and the stand-in account service the app asks for its relay token (MOPILOT_API, MOPILOT_RELAY_URL: loopback only, never MoPilot's relay; A can only reach the app's code through that relay, so a code made anywhere else fails the run).
// B-side wiring, as found: Settings › Connections › Control this Mac › Add › Computer (ConnectPhoneDialog's Computer side → ComputerCodePane, AllowSheet, ResetApproval) calls window.native.codePair (electron/bridge/codePair.cjs → electron/app/ipc/codePair.cjs), which main's `live.codePairHost` answers (electron/host/codePairHost.cjs): one CLI connection to THIS Mac's own Host, the machine list's `this-mac-host` row (live.localHostSocket, electron/app/ipc/host.cjs), so the app must have installed This Mac's Host (host.local) and that Host must run with MOPILOT_HOST_CODE_PAIR=1 (host/src/codePairWiring.mjs). The plist the app writes (host/src/install.mjs) carries no such variable, so this spec adds it with PlistBuddy and reloads the agent, as the host-accept CP milestone does (scripts/host-accept/codePair/hostSide.mjs setHostEnv).
// Approval: Set up and Allow run native/code-pair-approve (electron/host/codePairApprove.cjs; in a checkout native/code-pair-approve/build/code-pair-approve, built only by scripts/build-code-pair-approve.mjs). Without a Secure Enclave it makes a software key in the login keychain (enrolled `weak`), but enrol and approve still show the system's password prompt (LAContext), which no automation may answer, and an unpackaged build has no way to name another helper. So this run cannot press a successful Set up or Allow: the fixture enrols the test's own weak P-256 key through B's Host CLI instead (the Host then reports `weak`, so the sheet shows the software-key line), Set up is pressed only where no helper is built (it must say the helper is missing), and Allow likewise. B6 is recorded NOT_RUN (the coordinator's decision on #5758: no test approver is built, a bypass of the system prompt is kept out of the product even unpackaged): the app-as-B Allow through the system prompt is not run in a VM; it is covered by the unit tests, the B6s stand-in (the pairing made through B's CLI offer with that key) and the owner's real-Mac strong approval run of 2026-11-25. Reset pairing approval is offered by the pane only after an approval_out_of_sync or reset_incomplete refusal, by design: B7 checks the button is not shown otherwise, then runs the reset the button runs (codePair:resetApproval) and checks its effects.
// Each row's result (PASS, FAIL, NOT_RUN), time and detail go to ~/cp-journey-b/rows.jsonl. B8 (teardown) is checked in afterAll and fails the run if anything is left.
// VM only (MOPILOT_ACCEPT_VM=1, never a developer's Mac): `scripts/vm-exec.sh --vm mopilot-bench …` with the VM lock taken first. Named on the command line only.
// e2e-covers: src/components/pages/settings/ComputerCodePane.tsx src/components/pages/settings/AllowSheet.tsx src/components/pages/settings/ResetApproval.tsx src/components/pages/settings/ConnectPhone.tsx electron/app/ipc/codePair.cjs electron/host/codePairHost.cjs
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openConnections } from './fixtures/settings';
import { HOME, agentRuns, hostPid, installThisMac, removeHostFiles, showIgnored, thisMacRow } from './fixtures/hostLocal';

test.skip(process.platform !== 'darwin', 'pairing by code is accepted only on a Mac (the approval key is a Mac’s)');
test.skip(!process.env.MOPILOT_ACCEPT_VM, 'the isolated VM only: it installs This Mac’s Host as a launch agent');

/** Ports of this worker's own (apart from the A spec's): the app's environment names the relay and the account service before it starts. */
const index = Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const RELAY_PORT = 39700 + index;
const API_PORT = 39750 + index;
const USER = 'cp-user';
const DEVICE = 'cp-mac-b';
/** The name A gives itself (fixtures/codePairSideA.mjs NAME). */
const NAME = 'Mac A (cp-b journey)';
/** The copy the rows check (src/components/pages/settings/AllowSheet.tsx WEAK_KEY_TEXT, ComputerCodePane.tsx PHASE_LINE, shared/host/approvalWords.mjs). */
const WEAK = 'This Mac has no Secure Enclave, so approval uses a software key.';
const DENIED_LINE = 'Not allowed. Make a new code to try again.';
const NO_HELPER = 'MoPilot’s approval helper is missing. Update MoPilot on this Mac.';
/** The approval helper an unpackaged app runs (electron/host/codePairApprove.cjs approveHelperPath). */
const HELPER = path.resolve(__dirname, '../../native/code-pair-approve/build/code-pair-approve');
const PLIST = path.join(HOME, 'Library/LaunchAgents/ai.mopilot.host.plist');
/** This Mac's Host's data and config folders (host/src/paths.mjs: the default data folder keeps its config under ~/.config). */
const DATA = path.join(HOME, 'Library/Application Support/mopilot-host');
const CONFIG = path.join(HOME, '.config/mopilot-host');
/** The folder A's turn runs in (fixtures/hostLocal.ts PROJECT, removed with the Host's files). */
const PROJECT = path.join(HOME, 's11-proj');
const A_DIR = path.join(os.tmpdir(), `cp-mac-a-${process.pid}`);
const EVIDENCE = path.join(os.homedir(), 'cp-journey-b');

/** Each row of the journey, with its time and what it saw, as one JSON line in ~/cp-journey-b/rows.jsonl (the run's evidence, copied off the machine). */
function rowRecorder() {
  fs.rmSync(EVIDENCE, { recursive: true, force: true });
  fs.mkdirSync(EVIDENCE, { recursive: true });
  let current: { row: string; name: string; from: number } | null = null;
  const write = (o: object) =>
    fs.appendFileSync(path.join(EVIDENCE, 'rows.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...o })}\n`);
  return {
    start: (row: string, name: string) => void (current = { row, name, from: Date.now() }),
    pass: (detail: unknown, result: 'PASS' | 'NOT_RUN' = 'PASS') => {
      write({ ...current, result, ms: Date.now() - current!.from, detail });
      current = null;
    },
    fail: (e: Error) => current && write({ ...current, result: 'FAIL', ms: Date.now() - current.from, detail: e.message.slice(0, 1500) }),
  };
}

/** Mac A's side in a Node process of its own: commands by id, answers by id. */
/** How long a command of A's side may take before the row fails naming it. */
const RUN_MS = 180_000;

function startSideA() {
  const child: ChildProcess = spawn(
    process.execPath,
    [path.join(__dirname, 'fixtures/codePairSideA.mjs'), String(RELAY_PORT), String(API_PORT), USER, DEVICE, A_DIR],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  );
  const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  let ready: () => void;
  const up = new Promise<void>((r) => (ready = r));
  let n = 0;
  readline.createInterface({ input: child.stdout! }).on('line', (line) => {
    const m = JSON.parse(line);
    if (m.ready) return ready();
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) w?.reject(Object.assign(new Error(m.error), { code: m.code }));
    else w?.resolve(m.result);
  });
  return {
    up,
    child,
    // each command answers within RUN_MS (longer than any wait a row makes, the 2-minute time-out included) or fails naming itself
    run: (cmd: string, args: object = {}, ms = RUN_MS) =>
      new Promise<any>((resolve, reject) => {
        const id = ++n;
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error(`A's side did not answer ${cmd} within ${ms / 1000} s`));
        }, ms);
        const done = (fn: (v: any) => void) => (v: any) => (clearTimeout(timer), fn(v));
        waiting.set(id, { resolve: done(resolve), reject: done(reject) });
        // the command's own id and name go last: an argument can never take their place
        child.stdin!.write(`${JSON.stringify({ ...args, id, cmd })}\n`);
      }),
    stop: () => new Promise((r) => (child.exitCode !== null ? r(null) : (child.once('exit', r), child.stdin!.end()))),
  };
}

let sideA: ReturnType<typeof startSideA>;
let rows: ReturnType<typeof rowRecorder>;
/** The app's own folder (its data and harness homes), checked gone in B8. */
let appDir = '';
let socketPath = '';

test.setTimeout(15 * 60_000);
test.beforeAll(async () => {
  rows = rowRecorder();
  sideA = startSideA();
  await sideA.up;
});
test.use({
  harnesses: 'codex',
  acp: { kimi: {} },
  env: {
    MOPILOT_HOST_DEV: '1',
    MOPILOT_FLAGS: 'host.local=1,host.codePair=1',
    MOPILOT_API: `http://127.0.0.1:${API_PORT}`,
    MOPILOT_RELAY_URL: `ws://127.0.0.1:${RELAY_PORT}/v1/ws`,
    HOME,
  },
  seed: {
    userData: {
      'mopilot-auth.json': {
        v: 1,
        enc: 'plain',
        // {refreshToken, gatewayKey: 'fake', user: {id: 'cp-user', email: 'cp@example.test'}, deviceId: 'cp-mac-b'} (USER, DEVICE), written out: the seed is read with nothing else defined
        data: 'eyJyZWZyZXNoVG9rZW4iOiJmYWtlIiwiZ2F0ZXdheUtleSI6ImZha2UiLCJ1c2VyIjp7ImlkIjoiY3AtdXNlciIsImVtYWlsIjoiY3BAZXhhbXBsZS50ZXN0In0sImRldmljZUlkIjoiY3AtbWFjLWIifQ==',
      },
    },
  },
});

/** Whether something listens on a loopback port. */
const listening = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
  });

// B8: whatever the rows did, A's side goes (its relay, account service and folder), then This Mac's Host (launch agent, data, config, the project folder); the app and its folder went with the test's harness. Anything left, or still listening, fails the run.
test.afterAll(async () => {
  rows?.start('B8', 'Teardown: the test Host, the app’s data, the fake agent and the test folders are removed; nothing keeps listening');
  try {
    await sideA?.stop();
  } finally {
    removeHostFiles();
  }
  // a Host launchd is still stopping can write its data folder again after the first removal: once it is gone, the files go again
  await expect
    .poll(() => hostPid(), { timeout: 20_000 })
    .toBeFalsy()
    .catch(() => undefined);
  removeHostFiles();
  await expect
    .poll(() => agentRuns(), { timeout: 20_000 })
    .toBe(false)
    .catch(() => undefined);
  const left = [
    ...[PLIST, DATA, CONFIG, PROJECT, A_DIR, path.join(HOME, '.mopilot-host')].filter((f) => fs.existsSync(f)),
    ...(appDir && fs.existsSync(appDir) ? [appDir] : []),
    ...(socketPath && fs.existsSync(socketPath) ? [socketPath] : []),
    ...(hostPid() ? [`the Host (pid ${hostPid()})`] : []),
    ...(agentRuns() ? ['the fake agent'] : []),
    ...(sideA && sideA.child.exitCode === null ? ['A’s side process'] : []),
    ...((await listening(RELAY_PORT)) ? [`port ${RELAY_PORT} (relay)`] : []),
    ...((await listening(API_PORT)) ? [`port ${API_PORT} (account service)`] : []),
  ];
  if (left.length) rows?.fail(new Error(`left on the machine: ${left.join(', ')}`));
  else rows?.pass({ removed: [PLIST, DATA, CONFIG, PROJECT, A_DIR, appDir], ports: [RELAY_PORT, API_PORT] });
  expect(left, 'left on the machine after the run').toEqual([]);
});

/** B's controllers (its config folder's controllers.json). */
const controllers = (): Record<string, any> => {
  try {
    return JSON.parse(fs.readFileSync(path.join(CONFIG, 'controllers.json'), 'utf8')).controllers ?? {};
  } catch {
    return {};
  }
};

/** B's audit lines of a kind since a time (ms). */
const auditSince = (kind: string, since: number): any[] => {
  const dir = path.join(DATA, 'audit');
  const lines = fs.existsSync(dir) ? fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) : [];
  return lines
    .filter((l) => l.includes(`"${kind}"`))
    .map((l) => JSON.parse(l))
    .filter((e) => e.at >= since);
};

/** This Mac's Host started again from its plist with pairing by code on (the plist the app writes has no such variable). */
async function codePairOnInPlist() {
  const before = hostPid();
  execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Add :EnvironmentVariables:MOPILOT_HOST_CODE_PAIR string 1', PLIST]);
  execFileSync('launchctl', ['unload', PLIST]);
  execFileSync('launchctl', ['load', PLIST]);
  await expect.poll(() => (hostPid() ?? before) !== before, { timeout: 60_000 }).toBe(true);
}

const devices = (page: Page) =>
  page.locator('section.settings-group', { has: page.getByRole('heading', { name: 'Devices that can control this Mac' }) });
const addDialog = (page: Page) => page.locator('.dialog', { hasText: 'Add a device' });
const sheet = (page: Page) => page.getByRole('alertdialog');
const lede = (page: Page) => addDialog(page).locator('.machine-sheet-lede');

/** Control this Mac › Add › Computer. */
async function openComputer(page: Page) {
  await openConnections(page, 'this-mac');
  await devices(page).getByRole('button', { name: 'Add', exact: true }).click();
  await addDialog(page).getByRole('tab', { name: 'Computer', exact: true }).click();
}
/** The Add dialog closed (its open code is cancelled with it). */
async function closeAdd(page: Page) {
  await addDialog(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(addDialog(page)).toHaveCount(0);
}
/** The code the pane shows (four, a dash, four). */
async function codeShown(page: Page) {
  const shown = addDialog(page).getByRole('group', { name: "This Mac's code" });
  await expect(shown).toHaveText(/^\S{4}-\S{4}$/, { timeout: 30_000 });
  return String(await shown.textContent());
}
/** A types the code; B's sheet asks. Answers the code, the safety number A shows and the one the sheet shows. */
async function asked(page: Page, code: string) {
  await sideA.run('add', { code });
  const aSafety = String(await sideA.run('safety'));
  await expect(sheet(page)).toBeVisible({ timeout: 60_000 });
  const bSafety = String(await sheet(page).getByRole('group', { name: 'Safety number' }).textContent());
  return { code, aSafety, bSafety };
}
/** The pane's next code (after a run ended), asked by A. */
async function askedAgain(page: Page) {
  await addDialog(page).getByRole('button', { name: 'New code', exact: true }).click();
  return asked(page, await codeShown(page));
}
/** A refusal as B3–B6 see it: the sheet gone, A told it was denied, the pane's line, nothing added, B's audit. */
async function refused(page: Page, from: number) {
  await expect(sheet(page)).toHaveCount(0);
  const got = await sideA.run('result');
  expect(got).toMatchObject({ ok: false, code: 'denied' });
  await expect(lede(page)).toHaveText(DENIED_LINE, { timeout: 30_000 });
  expect(Object.keys(controllers()), 'a controller was added by a refused request').toEqual([]);
  await expect.poll(() => auditSince('code.refused', from).length, { timeout: 15_000 }).toBeGreaterThan(0);
  return { a: { code: got.code, cause: got.cause }, line: DENIED_LINE, audit: auditSince('code.refused', from).map((e) => e.by?.name) };
}

test('the app as Mac B: Set up, its code, the Allow sheet (Don’t allow, Escape, time-out, Allow), and Reset pairing approval', async ({
  harness,
}) => {
  const page = harness.page;
  appDir = harness.dir;
  showIgnored(harness);
  const helperBuilt = fs.existsSync(HELPER);
  try {
    // This Mac's Host from the app (the fake agent is its agent), with pairing by code on
    await installThisMac(harness);
    await codePairOnInPlist();
    await expect.poll(async () => (await thisMacRow(harness))?.status, { timeout: 90_000 }).toBe('online');
    const registry = JSON.parse(fs.readFileSync(path.join(harness.dir, 'userData', 'host-registry.json'), 'utf8'));
    socketPath = registry.hosts.find((m: { id: string }) => m.id === 'this-mac-host').socketPath;
    // the restarted Host writes its CLI token once it holds its lock: the old one took its token with it when it stopped, and the row may read online before the new one has written its own
    await expect.poll(() => fs.existsSync(`${socketPath}.token`), { timeout: 60_000 }).toBe(true);
    const cli = await sideA.run('cli', { socket: socketPath });
    expect(cli.features).toContain('codePair');
    // "Allow connections" on: a Host its app never told keeps every client out and makes no code
    await openConnections(page, 'this-mac');
    const toggle = devices(page).getByRole('switch', { name: 'Allow connections' });
    if ((await toggle.getAttribute('aria-checked')) !== 'true') {
      await toggle.click();
      // the first Allow goes on to Add a device
      await closeAdd(page);
    }
    await expect(toggle).toHaveAttribute('aria-checked', 'true');

    rows.start('B1', 'Add › Computer: one-time Set up for a Mac with no approval key, then an 8-character code with its time left');
    await openComputer(page);
    const setUp = addDialog(page).getByRole('button', { name: 'Set up', exact: true });
    await expect(setUp).toBeVisible({ timeout: 30_000 });
    // pressed only where no helper is built: a built one would show the system prompt, which nobody here answers
    if (!helperBuilt) {
      await setUp.click();
      await expect(addDialog(page).getByRole('alert')).toHaveText(NO_HELPER);
    }
    expect(await sideA.run('enrol')).toMatchObject({ enrolled: true, weak: true });
    await closeAdd(page);
    await openComputer(page);
    const first = await codeShown(page);
    await expect(lede(page)).toContainText(/Expires in \d+:\d\d\./);
    rows.pass({
      setUpShown: true,
      setUpPressed: helperBuilt ? 'no (helper built: it would prompt)' : `yes: "${NO_HELPER}"`,
      enrolled: 'the test’s weak key through B’s CLI (stand-in for the helper)',
      code: `${first.slice(0, 4)}-…`,
      lede: await lede(page).textContent(),
    });

    rows.start('B2', 'A enters the code: the Allow sheet with A’s name, A’s safety number, the time left and the weak-key line');
    const b2 = await asked(page, first);
    await expect(sheet(page)).toContainText(`“${NAME}”`);
    expect(b2.bSafety, 'B’s sheet shows the safety number A shows').toBe(b2.aSafety);
    await expect(sheet(page)).toContainText(WEAK);
    await expect(sheet(page)).toContainText(/Waits \d+:\d\d more\./);
    rows.pass({ name: NAME, safety: b2.bSafety, weakLine: true, wait: (await sheet(page).innerText()).match(/Waits \S+ more/)?.[0] });

    rows.start('B3', 'Don’t allow: refused; A shows the refusal; nothing is added; B audits it');
    let from = Date.now();
    await sheet(page).getByRole('button', { name: 'Don’t allow', exact: true }).click();
    rows.pass(await refused(page, from));

    rows.start('B4', 'Escape: refused, as B3 (the Add dialog under the sheet stays)');
    await askedAgain(page);
    from = Date.now();
    await page.keyboard.press('Escape');
    await expect(addDialog(page)).toBeVisible();
    rows.pass(await refused(page, from));

    rows.start('B5', 'Time-out: the question runs out while the sheet is open; the sheet closes; nothing is added');
    await askedAgain(page);
    from = Date.now();
    // B's question waits two minutes (host/src/codePairService.mjs CONFIRM_MS); the sheet closes when its own count reaches 0
    await expect(sheet(page)).toHaveCount(0, { timeout: 150_000 });
    const closedAfterMs = Date.now() - from;
    rows.pass({ closedAfterMs, ...(await refused(page, from)) });

    rows.start(
      'B6',
      'Allow (weak key): not run in a VM (the system prompt); the app’s Allow says what is missing, and Don’t allow still works',
    );
    await askedAgain(page);
    let allow = 'not pressed: the built helper would show the system prompt';
    if (!helperBuilt) {
      await sheet(page).getByRole('button', { name: 'Allow', exact: true }).click();
      await expect(sheet(page).getByRole('alert')).toHaveText(NO_HELPER, { timeout: 30_000 });
      allow = `pressed: "${NO_HELPER}"; the sheet stays open`;
    }
    from = Date.now();
    await sheet(page).getByRole('button', { name: 'Don’t allow', exact: true }).click();
    rows.pass(
      {
        allow,
        then: await refused(page, from),
        coveredBy: 'unit tests, the B6s stand-in, and the owner’s real-Mac strong approval run of 2026-11-25 (#5576)',
      },
      'NOT_RUN',
    );

    rows.start(
      'B6s',
      'Stand-in for B6’s success: B’s CLI offer allowed with the weak key; A shows B’s safety number; B believes the record; a turn from A runs on B',
    );
    await closeAdd(page);
    const offer = await sideA.run('offer');
    await sideA.run('add', { code: offer.code });
    const allowed = await sideA.run('allowOwn', { offerId: offer.offerId });
    const got = await sideA.run('result');
    expect(got, JSON.stringify(got)).toMatchObject({ ok: true });
    expect(got.safety, 'A shows the safety number B showed').toBe(allowed.safety);
    const fingerprint = String(allowed.answered.fingerprint);
    expect(controllers()[fingerprint]).toMatchObject({ kind: 'controller', addedBy: 'code' });
    expect(await sideA.run('clients')).toContain(`controller:${fingerprint.slice(0, 12)}`);
    fs.mkdirSync(PROJECT, { recursive: true });
    // the turn's own steps have limits of their own (connect and its proofs, subscribe, start, the reply): longer than they add up to, so its error names the step
    const reply = await sideA.run('turn', { machine: got.id, text: 'hello from Mac A', cwd: PROJECT }, 300_000);
    expect(reply.text).toContain('hello from Mac A');
    rows.pass({ safety: got.safety, machine: got.id, fingerprint: fingerprint.slice(0, 12), reply: reply.text });

    rows.start(
      'B7',
      'Reset pairing approval: A’s controller removed, the key gone, the pane offers Set up again (the button shows only after a refusal that needs it)',
    );
    await openComputer(page);
    await codeShown(page);
    // by design the pane offers Reset only after an approval_out_of_sync or reset_incomplete refusal: not shown here
    const button = await addDialog(page).getByRole('button', { name: 'Reset pairing approval' }).count();
    expect(button, 'Reset is not offered without a refusal that needs it').toBe(0);
    await closeAdd(page);
    from = Date.now();
    // what the button runs once its question is answered: refused as busy while the closed pane's code is still ending
    let reset: any;
    await expect
      .poll(async () => ((reset = await page.evaluate(() => window.native.codePair.resetApproval())) as any).error?.code ?? 'done', {
        timeout: 90_000,
      })
      .toBe('done');
    expect(reset).toMatchObject({ reset: true, controllers: 1 });
    expect(controllers()[fingerprint], 'B keeps no controller record of A').toBeUndefined();
    expect(auditSince('code.reset', from).length).toBeGreaterThan(0);
    let reached = '';
    await expect.poll(async () => (reached = await sideA.run('attempt', { machine: got.id })), { timeout: 60_000 }).not.toBe('connected');
    expect((await sideA.run('status')).approval).toMatchObject({ available: false, reason: 'no_approval_helper' });
    await openComputer(page);
    await expect(addDialog(page).getByRole('button', { name: 'Set up', exact: true })).toBeVisible({ timeout: 30_000 });
    await closeAdd(page);
    rows.pass({ buttonShown: button, via: 'codePair:resetApproval (the button’s call)', reset, aReaches: reached, setUpAgain: true });
  } catch (e) {
    rows.fail(e as Error);
    throw e;
  }
});
