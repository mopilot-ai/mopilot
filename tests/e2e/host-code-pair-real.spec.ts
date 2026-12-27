// e2e-runner: bench
// Pairing two Macs by a code with the RUNNING app as Mac A (R2b of #5576): the Mac app (a dev instance, `host.codePair` on) adds Mac B from Settings › Connections › Control other devices › Add machine by typing B's code; B is a real Host process with its own data dir, socket and config folder inside it (MOPILOT_HOST_CODE_PAIR=1), on the same VM as a second machine, and both reach a test relay with RENDEZVOUS on (scripts/host-accept/codePair/relay.mjs), never MoPilot's. The account service the app asks for its relay token is a stand-in here (MOPILOT_API) that signs with the test relay's keys.
// B allows with the test's own software P-256 key (enrolled as weak): no prompt is answered by automation. The app shows the safety number B shows, lists B, runs a turn on B's agent through the relay, shows B as attention with the cause while B's "Allow connections" is off (B audits the refusal) and online again when it is on, and is told B removed it when B resets its approval (from the app, or from a terminal while its Host serves, #5752) or revokes its access (the row offers Remove; B retires, then forgets, its link; #5747). Each row's result and time go to ~/cp-journey/rows.jsonl.
// A CI runner or the isolated VM (MOPILOT_ACCEPT_VM=1), never a developer's Mac: `scripts/vm-exec.sh --vm mopilot-bench …` with the VM lock taken first. Named on the command line only.
// e2e-covers: src/components/pages/settings/AddByCodeDialog.tsx electron/host/codePairWiring.cjs electron/host/codePairClient.cjs
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openConnections } from './fixtures/settings';
import { openHarnessList } from './fixtures/harnessPicker';
import { send } from './fixtures/mm3Journey';
import { REMOTE_DIR, REMOTE_FOLDER, type RemoteHost, pickMachineAgent, startRemoteHost } from './fixtures/remoteHost';
import { waitFor } from '../support/waitFor';

test.skip(process.platform !== 'darwin', 'pairing by code is accepted only on a Mac (the approval key is a Mac’s)');
test.skip(
  !process.env.GITHUB_ACTIONS && !process.env.MOPILOT_ACCEPT_VM,
  'a runner or an isolated VM only: a second Host on the machine it runs on',
);

/** Ports of this worker's own: the app's environment names the relay and the account service before it starts. */
const index = Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const RELAY_PORT = 39600 + index;
const API_PORT = 39650 + index;
/** The account the app is signed in to (seeded) and the device it is; the relay token the stand-in gives is for them. */
const USER = 'cp-user';
const DEVICE = 'cp-mac-a';

let remote: RemoteHost;
let sideB: ReturnType<typeof startSideB>;

/** Mac B's side in a Node process of its own (fixtures/codePairSideB.mjs: the test relay, the stand-in account service, B's CLI with the test's own weak key): commands by id, answers by id. */
function startSideB() {
  const child: ChildProcess = spawn(
    process.execPath,
    [path.join(__dirname, 'fixtures/codePairSideB.mjs'), String(RELAY_PORT), String(API_PORT), remote.socketPath, USER, DEVICE],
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
    run: (cmd: string, args: object = {}) =>
      new Promise<any>((resolve, reject) => {
        const id = ++n;
        waiting.set(id, { resolve, reject });
        // the command's own id and name go last: an argument can never take their place
        child.stdin!.write(`${JSON.stringify({ ...args, id, cmd })}\n`);
      }),
    stop: () => new Promise((r) => (child.once('exit', r), child.stdin!.end())),
  };
}

test.setTimeout(12 * 60_000);
test.beforeAll(async () => {
  fs.mkdirSync(REMOTE_FOLDER, { recursive: true });
  remote = await startRemoteHost({ agents: 'claude+codex', env: { MOPILOT_HOST_CODE_PAIR: '1' } });
  sideB = startSideB();
  await sideB.up;
});
/** Whether a process is still there. */
const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// B goes whatever the rows did: its side process, then its Host (waited out, so it writes nothing back), then its folder (its data, config and the fake agent's harnesses.json) and the project folder; a folder left behind fails the run
test.afterAll(async () => {
  try {
    await sideB?.stop();
  } finally {
    const pid = remote?.pid() ?? 0;
    remote?.stop();
    // a Host that does not exit within 10 s is removed from under it anyway (the folder check below says if that left anything)
    if (pid) await waitFor(() => !running(pid), 'B’s Host to exit').catch(() => undefined);
    fs.rmSync(REMOTE_DIR, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
    fs.rmSync(REMOTE_FOLDER, { recursive: true, force: true });
  }
  expect(fs.existsSync(REMOTE_DIR), `${REMOTE_DIR} (B's data and its fake agent) was left on the machine`).toBe(false);
});
test.use({
  harnesses: 'codex',
  acp: { kimi: {} },
  env: {
    MOPILOT_HOST_DEV: '1',
    MOPILOT_FLAGS: 'host.codePair=1',
    MOPILOT_API: `http://127.0.0.1:${API_PORT}`,
    MOPILOT_RELAY_URL: `ws://127.0.0.1:${RELAY_PORT}/v1/ws`,
  },
  seed: {
    userData: {
      'mopilot-auth.json': {
        v: 1,
        enc: 'plain',
        // {refreshToken, gatewayKey: 'fake', user: {id: 'cp-user', email: 'cp@example.test'}, deviceId: 'cp-mac-a'} (USER, DEVICE), written out: the seed is read with nothing else defined
        data: 'eyJyZWZyZXNoVG9rZW4iOiJmYWtlIiwiZ2F0ZXdheUtleSI6ImZha2UiLCJ1c2VyIjp7ImlkIjoiY3AtdXNlciIsImVtYWlsIjoiY3BAZXhhbXBsZS50ZXN0In0sImRldmljZUlkIjoiY3AtbWFjLWEifQ==',
      },
    },
  },
});

/** B's controllers: its config folder's controllers.json (a Host with a data dir of its own keeps its config inside it, host/src/paths.mjs), not the machine's Host's. */
const controllers = (): Record<string, any> => {
  try {
    return JSON.parse(fs.readFileSync(path.join(remote.dataDir, 'config', 'controllers.json'), 'utf8')).controllers ?? {};
  } catch {
    return {};
  }
};

/** The requests B refused a client, as B's audit record keeps them (`client.refused`, one line per method a minute: host/src/refusalAudit.mjs). */
const refusedOnB = (): string[] => {
  const dir = path.join(remote.dataDir, 'audit');
  const lines = fs.existsSync(dir) ? fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) : [];
  return [
    ...new Set(
      lines
        .filter((l) => l.includes('"client.refused"'))
        .map((l) => {
          const e = JSON.parse(l);
          return `${e.by?.kind}:${e.what?.tool}`;
        }),
    ),
  ];
};

/** B's audit lines of a kind since a time (ms). */
const auditSince = (kind: string, since: number): any[] => {
  const dir = path.join(remote.dataDir, 'audit');
  const lines = fs.existsSync(dir) ? fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) : [];
  return lines
    .filter((l) => l.includes(`"${kind}"`))
    .map((l) => JSON.parse(l))
    .filter((e) => e.at >= since);
};

/** Each row of the journey, with its time and what it saw, as one JSON line in ~/cp-journey/rows.jsonl (the run's evidence, copied off the machine). */
const EVIDENCE = path.join(os.homedir(), 'cp-journey');
function rowRecorder() {
  fs.rmSync(EVIDENCE, { recursive: true, force: true });
  fs.mkdirSync(EVIDENCE, { recursive: true });
  let current: { n: number; name: string; from: number } | null = null;
  const write = (o: object) => fs.appendFileSync(path.join(EVIDENCE, 'rows.jsonl'), `${JSON.stringify(o)}\n`);
  return {
    start: (n: number, name: string) => void (current = { n, name, from: Date.now() }),
    pass: (detail: unknown) => {
      write({ ...current, result: 'PASS', ms: Date.now() - current!.from, detail });
      current = null;
    },
    fail: (e: Error) => current && write({ ...current, result: 'FAIL', ms: Date.now() - current.from, detail: e.message.slice(0, 1500) }),
  };
}

/** How B's tombstone of a removed controller may end, and nothing else: A revoked its own credential (the relay closes B's link, 4403) or removed its pair; both are #5751's. */
const FORGOTTEN = new Set(['revoked', 'pair_removed']);

/** The length of one window of a client's refusals in B's audit (host/src/refusalAudit.mjs WINDOW_MS). */
const REFUSAL_WINDOW_MS = 60_000;

/**
 * The latest time the window a summary line settled can have ended. B's audit writes no window on a summary line (`client.refused` with
 * `what.count`, host/src/refusalAudit.mjs), so it is derived from the flush rule: a client's window opens with a refusal that gets its own
 * line (no count), lasts REFUSAL_WINDOW_MS, and is settled when it ends (a timer) or at the client's next refusal after it. A summary
 * written at T therefore settles a window that opened at or before T - REFUSAL_WINDOW_MS, at one of that client's lined refusals, and that
 * window ended no later than the client's latest lined refusal at or before T - REFUSAL_WINDOW_MS, plus REFUSAL_WINDOW_MS. Infinity when no
 * such line is there (the window cannot be placed, so the summary counts as new).
 */
const summaryWindowEnd = (summary: any, all: any[]) => {
  const lined = all.filter(
    (e) => e.what?.count === undefined && e.by?.fingerprint === summary.by?.fingerprint && e.at <= summary.at - REFUSAL_WINDOW_MS,
  );
  return lined.length ? Math.max(...lined.map((e) => e.at)) + REFUSAL_WINDOW_MS : Number.POSITIVE_INFINITY;
};

/** Waits until every refusal window B has open has closed (its summary, if any, is then written before what comes next). */
async function refusalWindowsClosed(page: Page) {
  const lined = auditSince('client.refused', 0).filter((e) => e.what?.count === undefined);
  const last = lined.length ? Math.max(...lined.map((e) => e.at)) : 0;
  const wait = last + REFUSAL_WINDOW_MS + 2000 - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
}

/** B's relay links (its config folder's relay.json), with a removed controller's tombstone among them while it is kept. */
const linksOnB = (): any[] => {
  try {
    return JSON.parse(fs.readFileSync(path.join(remote.dataDir, 'config', 'relay.json'), 'utf8')).links ?? [];
  } catch {
    return [];
  }
};

/**
 * B removes this Mac (`remove` is the CLI request that does it): A's row turns attention with the words of #5747 and offers Remove; B's audit says the link was retired, then forgotten with `pair_removed` once A revoked its own pair, and the tombstone is gone from B's relay.json; for 30 s after, nothing of A reaches B (A does not dial again); Remove here takes the row away. Answers what it saw and when.
 */
async function removedByB(page: Page, name: string, fingerprint: string, remove: () => Promise<unknown>) {
  const hostId = String((await machineRow(page))?.id).replace(/^relay:/, '');
  // a summary of refusals from the rows before is written before this row begins
  await refusalWindowsClosed(page);
  const from = Date.now();
  const answer = await remove();
  const words = `${name} removed this Mac. Remove it here, then pair again with a new code if you need it.`;
  await expect.poll(async () => (await machineRow(page))?.note, { timeout: 90_000, intervals: [1000] }).toBe(words);
  const attentionMs = Date.now() - from;
  const row = await machineRow(page);
  expect(row?.status).toBe('attention');
  await openConnections(page, 'other');
  await expect(page.getByRole('button', { name: `Remove ${name}`, exact: true })).toBeVisible();
  expect(auditSince('link.retired', from).length, 'B audits link.retired').toBeGreaterThan(0);
  await expect
    .poll(() => auditSince('link.forgotten', from).some((e) => FORGOTTEN.has(e.what?.outcome)), { timeout: 60_000, intervals: [1000] })
    .toBe(true)
    .catch(async (e: Error) => {
      // what B and A show at that moment, kept beside the rows (B's folder goes with the teardown)
      const dir = path.join(remote.dataDir, 'audit');
      const audit = fs.existsSync(dir) ? fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) : [];
      const seen = {
        audit: audit
          .filter(Boolean)
          .map((l) => JSON.parse(l))
          .filter((x) => x.at >= from)
          .map((x) => ({ at: x.at - from, kind: x.kind, by: x.by?.kind, what: x.what })),
        links: linksOnB().map((l) => ({ hostId: l.hostId, retiredAt: l.retiredAt, mine: l.hostId === hostId })),
        row: await machineRow(page),
      };
      fs.writeFileSync(path.join(EVIDENCE, `removed-${Date.now()}.json`), JSON.stringify(seen, null, 2));
      throw new Error(
        `${e.message}\nB's audit since the removal: ${seen.audit.map((x) => `${x.at}ms ${x.kind}${x.what?.outcome ? `:${x.what.outcome}` : ''}`).join(', ')}; B's links: ${JSON.stringify(seen.links)}`,
      );
    });
  const forgottenMs = Date.now() - from;
  const outcomes = auditSince('link.forgotten', from).map((e) => e.what?.outcome);
  expect(
    outcomes.filter((o) => !FORGOTTEN.has(o)),
    'link.forgotten with an outcome other than revoked or pair_removed',
  ).toEqual([]);
  await expect.poll(() => linksOnB().some((l) => l.hostId === hostId), { timeout: 30_000 }).toBe(false);
  // A does not dial B again: nothing of this controller reaches B for 30 s
  // A does not dial B again: from B's link.retired on, no session of a controller and no refusal of one reaches B for 30 s more
  // (a client.refused line with `what.count` is the summary of refusals counted before, written when the next minute starts: host/src/refusalAudit.mjs)
  const retiredAt = Math.min(...auditSince('link.retired', from).map((e) => e.at));
  await page.waitForTimeout(30_000);
  // a summary line is skipped only when the window it settled ended before this row began; every other refusal, and every session, is A reaching B
  const refusals = auditSince('client.refused', 0);
  const reached = [
    ...auditSince('controller.connected', retiredAt),
    ...auditSince('client.refused', retiredAt).filter((e) => e.what?.count === undefined || summaryWindowEnd(e, refusals) >= from),
  ];
  expect(reached, 'A dialled B after it was removed').toEqual([]);
  expect(controllers()[fingerprint], 'B keeps no controller record of A').toBeUndefined();
  expect(fingerprint, 'the controller removed is the one this run paired').toBeTruthy();
  // Remove here: the row goes
  await page.getByRole('button', { name: `Remove ${name}`, exact: true }).click();
  await page
    .locator('.dialog', { hasText: `Remove ${name}` })
    .getByRole('button', { name: 'Remove', exact: true })
    .click();
  await expect.poll(async () => machineRow(page), { timeout: 30_000 }).toBeNull();
  return {
    answer,
    attentionMs,
    note: row?.note,
    retired: auditSince('link.retired', from).map((e) => e.what?.outcome),
    forgotten: auditSince('link.forgotten', from).map((e) => e.what?.outcome),
    forgottenMs,
    tombstoneGone: true,
    dialsAfterRemoval: reached.length,
  };
}

/** Pair this app with B again by a new code, through Add as a person does, and wait until its row is online. */
async function pairByCode(page: Page) {
  const offer = await sideB.run('offer');
  await openConnections(page, 'other');
  await page.locator('section[aria-label="Machines"]').getByRole('button', { name: 'Add machine' }).click();
  const dialog = page.locator('.dialog', { hasText: 'Add a device' });
  await dialog.getByRole('group', { name: 'Code' }).locator('input').first().click();
  await page.keyboard.type(String(offer.code).replace('-', ''), { delay: 150 });
  const { safety, answered } = await sideB.run('allow', { offerId: offer.offerId });
  await expect(dialog.getByRole('group', { name: 'Safety number' })).toHaveText(safety, { timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect.poll(async () => (await machineRow(page))?.status, { timeout: 90_000 }).toBe('online');
  return { name: String((await machineRow(page))?.name), fingerprint: String(answered.fingerprint) };
}

/** The app's row of the machine it paired by code (id `relay:<hostId>`), or null. */
const machineRow = (page: Page) =>
  page.evaluate(() => window.native.host.machines().then((r) => r.machines.find((m) => m.id.startsWith('relay:')) ?? null));

/** A new chat in the folder on B, on the machine's agent, and its first message (fixtures/remoteHost.ts startRemoteChat, for a machine named by the app's row). */
async function startChatOnB(page: Page, name: string, message: string, picked: () => void = () => undefined) {
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Kimi Code' }).click();
  await page.keyboard.press('Escape');
  await page.locator('.ctxbar .ctx-btn').first().click();
  await page.getByText(`Folder on ${name}…`).click({ timeout: 45_000 });
  const dialog = page.locator('.dialog');
  await expect(dialog.locator('.host-picker-path')).toBeVisible({ timeout: 45_000 });
  if ((await dialog.locator('.host-picker-path').textContent()) !== REMOTE_FOLDER)
    await dialog
      .getByRole('button', { name: path.basename(REMOTE_FOLDER), exact: true })
      .click()
      .catch(async (e: Error) => {
        // where B's picker opened and what it lists or says, for a folder it does not show
        const log = fs.readFileSync(remote.hostLog, 'utf8').split('\n').slice(-12).join(' | ');
        throw new Error(
          `${e.message}; the picker on B says: ${(await dialog.innerText()).replace(/\s+/g, ' ').slice(0, 600)}; B's clients: ${(await sideB.run('clients')).join(', ')}; B's records: ${JSON.stringify(await sideB.run('records', { configDir: path.join(remote.dataDir, 'config') }))}; B's log: ${log.slice(-1500)}`,
        );
      });
  await expect(dialog.locator('.host-picker-path')).toHaveText(REMOTE_FOLDER);
  await dialog.getByRole('button', { name: 'Use this folder' }).click();
  picked();
  await pickMachineAgent(page, 'Claude Code');
  await send(page, message);
}

test('the app adds Mac B by its code, shows B’s safety number, runs a turn on B through the relay, shows B as attention while B’s connections are off, and is told B removed it when B resets its approval or revokes its access', async ({
  harness,
}) => {
  const page = harness.page;
  const main = page.getByRole('main');
  const rows = rowRecorder();
  try {
    // what main reports as ignored (a failure it survives) goes to the test output
    harness.app.process().stdout?.on('data', (d: Buffer) => {
      for (const line of String(d).split('\n')) if (line.includes('[ignored]')) console.log(line);
    });
    // B: the test's own weak key, and "Allow connections" on (a Host its app never told keeps every client out)
    const setup = await sideB.run('setup');
    expect(setup.features).toContain('codePair');
    expect(setup.enrolled).toMatchObject({ enrolled: true, weak: true });
    expect(setup.on).toMatchObject({ open: true });
    rows.start(1, 'Pairing by code through Add (A shows the safety number before B allows, and it matches B)');
    const offer = await sideB.run('offer');
    // A: Settings › Connections › Control other devices › Add machine, and the code typed into its eight boxes
    await openConnections(page, 'other');
    await page.locator('section[aria-label="Machines"]').getByRole('button', { name: 'Add machine' }).click();
    const dialog = page.locator('.dialog', { hasText: 'Add a device' });
    await dialog.getByRole('group', { name: 'Code' }).locator('input').first().click();
    // at a person's pace: each box takes its character and moves the focus on before the next comes
    await page.keyboard.type(String(offer.code).replace('-', ''), { delay: 150 });

    // while it waits for B, before anyone at B answers, A shows the number to compare with B's Allow sheet (#5762)
    const waitingNumber = dialog.getByRole('group', { name: 'Safety number' });
    await expect(waitingNumber).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByRole('status')).toContainText('Waiting for the other Mac to allow it. Check that it shows the same number:');
    const shownBeforeAllow = (await waitingNumber.innerText()).trim();

    // B is asked: the person's proof is the test's own weak key over the text B made
    const { safety, answered } = await sideB.run('allow', { offerId: offer.offerId }).catch(async (e: Error) => {
      // what the app said, for a run that never got as far as B's question
      const said = (await dialog.innerText().catch(() => '(gone)')).replace(/\s+/g, ' ');
      const boxes = (
        await dialog
          .getByRole('group', { name: 'Code' })
          .locator('input')
          .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))
      ).join('');
      throw new Error(
        `${e.message}; B went through ${(await sideB.run('phases', { offerId: offer.offerId })).join(', ')}; the boxes hold ${boxes} for the code ${offer.code}; the app's dialog says: ${said}`,
      );
    });
    expect(answered.accepted).toBe(true);

    // A shows the number B showed, and lists B
    expect(shownBeforeAllow, 'the number A showed before B allowed is the one B showed').toBe(safety);
    await expect(dialog.getByRole('group', { name: 'Safety number' })).toHaveText(safety, { timeout: 30_000 });
    rows.pass({ code: offer.code, safety, shownBeforeAllow });
    rows.start(2, 'B keeps and believes the controller record');
    await dialog.getByRole('button', { name: 'Done' }).click();
    expect(controllers()[answered.fingerprint]).toMatchObject({ kind: 'controller', addedBy: 'code' });
    expect(await sideB.run('clients')).toContain(`controller:${answered.fingerprint.slice(0, 12)}`);
    rows.pass({ fingerprint: answered.fingerprint.slice(0, 12), clients: await sideB.run('clients') });
    rows.start(3, 'The row is online');
    await expect.poll(async () => JSON.stringify(await machineRow(page)), { timeout: 90_000 }).toContain('"status":"online"');
    const row = await machineRow(page);
    await expect(page.getByLabel('My machines', { exact: true })).toContainText(row!.name);
    rows.pass({ name: row!.name, note: row!.note });

    // A runs a turn on B's agent, through the relay (A has no SSH path to B)
    await page.locator('.side-row', { hasText: 'Back to app' }).click();
    rows.start(4, 'The folder picker on B (through the relay)');
    await startChatOnB(page, row!.name, 'hello from the app', () => {
      rows.pass({ folder: REMOTE_FOLDER });
      rows.start(5, 'A turn on B over the relay');
    });
    await expect(main)
      .toContainText('fake-claude: hello from the app', { timeout: 120_000 })
      .catch((e: Error) => {
        throw new Error(`${e.message}\nB refused this controller: ${refusedOnB().join(', ') || 'nothing'}`);
      });

    rows.pass({ reply: 'fake-claude: hello from the app' });

    // 11. B's machine page on A: Activity shows what this Mac did on B, and nothing anyone else did there (#5743)
    rows.start(11, 'The machine page’s Activity on A shows A’s own lines on B and no one else’s (#5743)');
    await openConnections(page, 'other');
    await page.getByRole('button', { name: `${row!.name}, open its page` }).click();
    const activity = page.locator('.dialog .settings-group', { has: page.locator('.settings-group-title', { hasText: 'Activity' }) });
    await expect(activity).toBeVisible({ timeout: 45_000 });
    const own = await page.evaluate((id) => window.native.host.audit(id), (await machineRow(page))!.id);
    expect(own.lines.length, 'B gave A its own lines').toBeGreaterThan(0);
    expect([...new Set(own.lines.map((l) => (l as { whoKind?: string }).whoKind))]).toEqual(['controller']);
    const others = auditSince('code.offered', 0);
    expect(others.length, 'B’s record holds lines by others (its own command line made the code)').toBeGreaterThan(0);
    const shown = await activity.innerText();
    expect(shown).not.toContain('Pairing code made');
    await activity.screenshot({ path: path.join(EVIDENCE, 'activity.png') });
    await page.keyboard.press('Escape');
    await page.locator('.side-row', { hasText: 'Back to app' }).click();
    rows.pass({
      lines: own.lines.length,
      kinds: [...new Set(own.lines.map((l) => l.kind))],
      shown: shown.replace(/\s+/g, ' ').slice(0, 400),
    });

    // 6. B's "Allow connections" off: A's row is attention with the cause within a heartbeat or retry, and B audits the refusal
    rows.start(6, 'Allow connections off on B: A row attention with the cause; B audits client.refused');
    const offAt = Date.now();
    await sideB.run('connections', { open: false });
    await expect
      .poll(async () => JSON.stringify(await machineRow(page)), { timeout: 45_000, intervals: [1000] })
      .toMatch(/"status":"attention".*Connections from other Macs are off on|Connections from other Macs are off on.*"status":"attention"/);
    const offRow = await machineRow(page);
    const attentionMs = Date.now() - offAt;
    await expect.poll(() => auditSince('client.refused', offAt).length, { timeout: 30_000 }).toBeGreaterThan(0);
    rows.pass({
      attentionAfterMs: attentionMs,
      status: offRow?.status,
      note: offRow?.note,
      refused: auditSince('client.refused', offAt).map((e) => `${e.by?.kind}:${e.what?.tool}`),
    });

    // 7. on again: the row is online and a new turn on B works
    rows.start(7, 'Allow connections on again: row online, a new turn on B');
    const onAt = Date.now();
    await sideB.run('connections', { open: true });
    await expect.poll(async () => (await machineRow(page))?.status, { timeout: 90_000, intervals: [1000] }).toBe('online');
    const onlineMs = Date.now() - onAt;
    await send(page, 'back in');
    await expect(main)
      .toContainText('fake-claude: back in', { timeout: 120_000 })
      .catch((e: Error) => {
        throw new Error(`${e.message}\nB refused this controller: ${refusedOnB().join(', ') || 'nothing'}`);
      });
    rows.pass({ onlineAfterMs: onlineMs, reply: 'fake-claude: back in' });

    // 8. B resets its approval (the CLI's host.codePair.resetApproval): the regression check for #5747
    rows.start(
      8,
      'Reset approval on B: A row attention "removed this Mac" with Remove; link.retired, then pair_removed and no tombstone; no redial (#5747)',
    );
    rows.pass(await removedByB(page, row!.name, answered.fingerprint, () => sideB.run('resetApproval')));

    // 9. B revokes A's access (the CLI's host.clientRemove), after A pairs again with a new code: the same ending
    rows.start(9, 'Revoke access of A on B (after pairing again): the same ending as row 8');
    // the reset in row 8 took B's approval key with the controllers: B enrols the test's own weak key again before it can make a code
    expect(await sideB.run('enrol')).toMatchObject({ enrolled: true, weak: true });
    const again = await pairByCode(page);
    rows.pass(await removedByB(page, again.name, again.fingerprint, () => sideB.run('revoke', { fingerprint: again.fingerprint })));

    // 10. B resets its approval from a terminal while its Host serves (#5752): no restart, the same ending
    rows.start(10, '`mopilot-host reset-approval --yes` on B while it serves (after pairing again): the same ending, with no restart of B');
    const third = await pairByCode(page);
    const pidBefore = remote.pid();
    rows.pass(
      await removedByB(page, third.name, third.fingerprint, async () => {
        const bin = path.join(__dirname, '../../host/bin/mopilot-host.mjs');
        return execFileSync(process.execPath, [bin, 'reset-approval', '--yes', '--data-dir', remote.dataDir], { encoding: 'utf8' }).trim();
      }),
    );
    expect(remote.pid(), 'B’s Host was not restarted').toBe(pidBefore);
  } catch (e) {
    rows.fail(e as Error);
    throw e;
  }
});
