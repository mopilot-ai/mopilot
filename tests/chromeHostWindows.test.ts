// MoPilot's Chrome native messaging host on Windows (#6672): where Chrome finds it, the note it reads, and the checks on who started it, over a scripted Windows. The host's own side: core/crates/sage-mcp/src/chrome_host.rs; a real Chrome: tests/e2e/cuj-chrome-pairing-in-front.spec.ts on the Windows runners.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fakeCore, ancestryOf } from './support/fake-core.ts';
import { request, STORE } from './support/native-host-kit.ts';

const require = createRequire(import.meta.url);
const win = require('../electron/capabilities/browser/chromeHostWindows.cjs');
const nh = require('../electron/capabilities/browser/chromeNativeHost.cjs');
const appRelay = require('../electron/app/chromeRelay.cjs');
const { DEV_EXTENSION_ID } = require('../electron/capabilities/browser/chromeExtensionIds.cjs');
const { clearIgnored, recentIgnored } = require('../electron/ignored.cjs');
const { system32 } = require('../electron/platform/windowsTools.cjs');
const { LAUNCH_FOR_MS }: any = await import('../electron/chrome-extension/src/hostPairing.mjs');

const SAGE = 'C:\\Users\\Ann\\AppData\\Local\\Programs\\MoPilot\\resources\\core\\sage-mcp.exe';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const CMD = 'C:\\Windows\\System32\\cmd.exe';
const GOOGLE = 'CN=Google LLC, O=Google LLC, L=Mountain View, S=California, C=US, SERIALNUMBER=3582691, OID.2.5.4.15=Private Organization';
const NOT_CHROME = 'the host was not started by Google Chrome';
const NO_BROWSER = 'no browser started the host';
/** How long the host's own side gives something, in ms. */
const hostGives = (what: string) => {
  const rust = fs.readFileSync(new URL('../core/crates/sage-mcp/src/chrome_host.rs', import.meta.url), 'utf8');
  return 1000 * Number(new RegExp(`const ${what}: Duration = Duration::from_secs\\((\\d+)\\);`).exec(rust)![1]);
};

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mpnhw-'));
const stops: (() => void)[] = [];
after(() => stops.forEach((s) => s()));
beforeEach(() => clearIgnored());

/** A process: what it runs, who started it, when (ms). */
type Proc = { exe?: string; ppid?: number; at?: number | null };
let changed = 0;

/**
 * A Windows as the checks read it: its processes, and what PowerShell says of a program's signature. `ran`: each command
 * started, its script and how long it may take. `alias`: what a path really is (a short name, a linked folder). A program's file counts as new in each world.
 */
function windows(
  procs: Record<number, Proc>,
  { signature = `Valid|${GOOGLE}` as string | Error, alias = {} as Record<string, string> } = {},
) {
  const ran: string[][] = [];
  const mtimeMs = ++changed;
  const world = {
    signature,
    ran,
    core: fakeCore({
      'caps.executable': (pid: string) => procs[Number(pid)]?.exe ?? new Error('no such process'),
      'caps.ancestry': ancestryOf(Object.fromEntries(Object.entries(procs).map(([pid, p]) => [pid, p.ppid ?? 0]))),
      'proc.started': (pid: string) => procs[Number(pid)]?.at ?? null,
    }),
    execFile: (cmd: string, args: string[], o: { timeout: number }, cb: (e: Error | null, out?: string) => void) => {
      ran.push([cmd, args.at(-1) as string, String(o.timeout)]);
      return world.signature instanceof Error ? cb(world.signature) : cb(null, world.signature);
    },
    fs: {
      statSync: (file: string) => {
        if (file.includes('gone')) throw new Error('ENOENT');
        return { size: 7, mtimeMs };
      },
      realpathSync: {
        native: (p: string) => {
          if (!Object.hasOwn(alias, p)) throw new Error('ENOENT');
          return alias[p];
        },
      },
    },
  };
  return world;
}

/** The host 40, which chrome.exe 30 started a moment after it started itself. */
const good = (): Record<number, Proc> => ({ 40: { exe: SAGE, ppid: 30, at: 2000 }, 30: { exe: CHROME, ppid: 5, at: 1000 } });

/** What the whole check says in `w`, as main asks it. */
const verify = (w: ReturnType<typeof windows>, o: object = {}) =>
  win.verifyHostPeerWindows({
    socket: {},
    pid: 40,
    binary: SAGE,
    holds: async () => null,
    execFile: w.execFile,
    env: {},
    fs: w.fs,
    addon: w.core.addon,
    ...o,
  });

test('a host Google Chrome started is taken: its file by the kernel, its connection, then the signature of the browser’s program', async () => {
  const w = windows(good());
  const asked: any[] = [];
  assert.equal(await verify(w, { holds: async (o: any) => (asked.push(o), null) }), null);
  assert.deepEqual(
    [asked[0].pid, asked[0].platform, asked[0].addon === w.core.addon, asked[0].execFile === w.execFile],
    [40, 'win32', true, true],
  );
  assert.equal(w.ran.length, 1);
  assert.match(w.ran[0][0], /System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/);
  assert.match(w.ran[0][1], /Get-AuthenticodeSignature -LiteralPath 'C:\\Program Files\\Google\\Chrome\\Application\\chrome\.exe'/);
  // the browser's program is read once, however often it asks, two asks at a time too; and anew once Chrome updated itself
  assert.deepEqual(await Promise.all([verify(w), verify(w)]), [null, null]);
  assert.equal(w.ran.length, 1);
  const updated = windows(good());
  assert.equal(await verify(updated), null);
  assert.equal(updated.ran.length, 1);
  // through the main check, which reads Windows by this one
  const main = { socket: {}, pid: 40, origin: `chrome-extension://${STORE}/`, binary: SAGE, ids: [STORE], platform: 'win32' };
  const elsewhere = { ...main, holds: async () => 'process 40 is not the one connected', addon: w.core.addon, execFile: w.execFile };
  assert.equal(await nh.verifyHostPeer(elsewhere), 'process 40 is not the one connected');
  assert.equal(await nh.verifyHostPeer({ ...elsewhere, origin: 'chrome-extension://other/' }), 'not an extension of MoPilot');
});

test('only our own program is the host, whichever way Windows writes its path', async () => {
  const runs = (exe: string | undefined, alias = {}) => verify(windows({ ...good(), 40: { ...good()[40], exe } }, { alias }));
  const not = "process 40 is not MoPilot's host";
  assert.equal(await runs(SAGE.toUpperCase()), null);
  const short = 'C:\\Users\\ANN~1\\AppData\\Local\\Programs\\MoPilot\\resources\\core\\sage-mcp.exe';
  assert.equal(await runs(short, { [short]: SAGE }), null);
  assert.equal(await runs(short), not);
  assert.equal(await runs('C:\\Temp\\sage-mcp.exe'), not);
  assert.equal(await runs(undefined), not, 'a process that can’t be read');
  assert.equal(await verify(windows(good()), { holds: async () => 'socket not found' }), 'socket not found');
});

test('Chrome may start the host through Windows’ cmd.exe, and through nothing else', async () => {
  const through = (exe: string, o: Record<number, Proc> = {}) =>
    verify(
      windows({ 40: { exe: SAGE, ppid: 35, at: 3000 }, 35: { exe, ppid: 30, at: 2000 }, 30: { exe: CHROME, ppid: 5, at: 1000 }, ...o }),
    );
  assert.equal(await through(CMD), null);
  assert.equal(await through('c:\\windows\\syswow64\\CMD.EXE'), null, 'a 32-bit Chrome’s');
  assert.equal(await through('C:\\Temp\\cmd.exe'), win.OTHER_BROWSER);
  assert.equal(await through(CMD, { 30: { exe: CMD, ppid: 5, at: 1000 } }), win.OTHER_BROWSER, 'one cmd.exe, not a chain of them');
  assert.equal(await through(CMD, { 35: { exe: CMD, ppid: 1, at: 2000 } }), NO_BROWSER, 'cmd.exe that nobody we can name started');
});

test('a browser that isn’t Chrome is told by its name, and Chrome’s name alone proves nothing', async () => {
  const by = (exe: string, o = {}) => windows({ ...good(), 30: { ...good()[30], exe } }, o);
  const edge = by('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe');
  assert.equal(await verify(edge), win.OTHER_BROWSER);
  assert.deepEqual(edge.ran, [], 'no signature is read for it');
  const own = 'C:\\Users\\Ann\\AppData\\Local\\Chromium\\Application\\chrome.exe';
  for (const signature of [
    'NotSigned|',
    `HashMismatch|${GOOGLE}`,
    'Valid|CN=Someone, O=Someone Ltd, C=US',
    'Valid|CN="Evil, O=Google LLC", O=Evil Ltd, C=US',
  ])
    assert.equal(await verify(by(own, { signature })), NOT_CHROME, signature);
});

test('a signature that can’t be read is refused for now, and read again the next time', async () => {
  const w = windows(good(), { signature: new Error('blocked by policy') });
  assert.equal(await verify(w), NOT_CHROME);
  assert.match(recentIgnored().at(-1).message, /Could not read the browser's signature: blocked by policy/);
  w.signature = `Valid|${GOOGLE}`;
  assert.equal(await verify(w), null);
  assert.equal(w.ran.length, 2);
  const gone = windows({ ...good(), 30: { ...good()[30], exe: 'C:\\gone\\chrome.exe' } });
  assert.equal(await verify(gone), NOT_CHROME);
  assert.deepEqual(gone.ran, []);
});

test('a pid handed out again is no parent: it counts only when it started before what it is said to have started', async () => {
  const parent = (o: Proc) => verify(windows({ ...good(), 30: { ...good()[30], ...o } }));
  assert.equal(await parent({ at: 2000 }), null, 'within the same millisecond');
  assert.equal(await parent({ at: 2001 }), NO_BROWSER);
  assert.equal(await parent({ at: null }), NO_BROWSER);
  assert.equal(await parent({ exe: undefined }), NO_BROWSER);
  assert.equal(await verify(windows({ ...good(), 40: { exe: SAGE, ppid: 30, at: null } })), NO_BROWSER);
  assert.equal(await verify(windows({ 40: { exe: SAGE, ppid: 1, at: 2000 } })), NO_BROWSER);
  // no core at all: nothing is known of any process
  assert.equal(await win.chromeParentWindows({ pid: 40, addon: null }), NO_BROWSER);
  assert.equal(
    await win.verifyHostPeerWindows({ socket: {}, pid: 40, binary: SAGE, holds: async () => null, addon: null }),
    "process 40 is not MoPilot's host",
  );
});

test('the two programs’ times fit: the host still waits when a slow signature is given up, and one press starts MoPilot once', async () => {
  const w = windows(good());
  await verify(w);
  assert.ok(Number(w.ran[0][2]) < hostGives('ANSWER'), 'else a slow computer hears that MoPilot isn’t running');
  assert.ok(LAUNCH_FOR_MS < hostGives('STARTING'), 'the extension asks every second for that long');
});

test('Google’s name counts only as the certificate’s organisation', () => {
  assert.equal(win.isGoogle(GOOGLE), true);
  assert.equal(win.isGoogle('O=Google LLC'), true);
  assert.equal(win.isGoogle('CN=Google LLC, O="Google LLC", C=US'), false, 'never written so by Windows');
  assert.equal(win.isGoogle('CN=x, O=Google LLC Holdings'), false);
  assert.equal(win.isGoogle('CN=x, OO=Google LLC'), false);
  assert.equal(win.isGoogle('CN="a ""quoted"" name, O=Google LLC, b", O=b'), false);
});

test('Chrome is told where the manifest is in the user’s registry; a registry that can’t be written is noted', async () => {
  const ran: any[] = [];
  const reg = (error: Error | null) => (cmd: string, args: string[], o: any, cb: any) => (ran.push([cmd, args, o.windowsHide]), cb(error));
  const o = { name: 'ai.mopilot.code.chrome', manifest: 'C:\\Users\\王 & co\\x.json', env: { SystemRoot: 'D:\\Win' } };
  assert.equal(await win.registerHost({ ...o, execFile: reg(null) }), true);
  const key = 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\ai.mopilot.code.chrome';
  assert.deepEqual(ran, [['D:\\Win\\System32\\reg.exe', ['add', key, '/ve', '/t', 'REG_SZ', '/d', o.manifest, '/f'], true]]);
  assert.equal(await win.registerHost({ ...o, execFile: reg(new Error('access denied')) }), false);
  assert.match(recentIgnored().at(-1).message, /access denied/);
  assert.match(system32(['reg.exe']), /\\System32\\reg\.exe$/);
});

test('the folder on Windows is MoPilot’s own, when there is a Chrome to pair with', () => {
  const own = 'C:\\M\\chrome-native-host';
  const seen: string[] = [];
  const o = { platform: 'win32', own, home: '/u', env: { LOCALAPPDATA: '/local' }, exists: (p: string) => (seen.push(p), true) };
  assert.deepEqual(nh.hostFolders(o), [own]);
  assert.deepEqual(seen, [path.join('/local', 'Google', 'Chrome', 'User Data')]);
  assert.deepEqual(nh.hostFolders({ ...o, exists: () => false }), []);
  assert.deepEqual(nh.hostFolders({ ...o, env: { MOPILOT_CHROME_RELAY_USER_DATA_DIR: '/s/c' } }), [own]);
  assert.equal(seen.at(-1), path.resolve('/s/c'));
});

test('a build for Windows gets a host for the store’s extension, whose note names the app to open; a developer’s names none', () => {
  const packaged = 'C:\\M\\resources\\app.asar\\electron\\chrome-extension';
  assert.deepEqual(appRelay.nativeHostIds({ dir: packaged, storeId: STORE, platform: 'win32', env: {} }), [STORE]);
  const files = (o: object) => {
    const had = (process as any).resourcesPath;
    (process as any).resourcesPath = '/M/resources';
    try {
      const safeStorage = { isEncryptionAvailable: () => false };
      return appRelay.extensionFiles({ dir: '/d', safeStorage, platform: 'win32', env: {}, ...o }).nativeHost;
    } finally {
      (process as any).resourcesPath = had;
    }
  };
  assert.deepEqual(
    [files({ packaged: true }).launcher, files({ packaged: true }).app],
    [path.join('/d', 'chrome-native-host', 'run.json'), process.execPath],
  );
  assert.equal(files({ packaged: false }).app, null);
});

const hello = (request: object, pid = 7) => `${JSON.stringify({ type: 'hello', pid, origin: `chrome-extension://${STORE}/`, request })}\n`;
/** One request to the server at `address`, as sage-mcp.exe makes it. */
const ask = async (address: string, line: string) => JSON.parse(await request(Number(address.split(':')[1]) as any, line));

test('main serves the host on a loopback port, and its answers carry a key only for a host that is its own', async () => {
  const says: Record<number, string | null> = { 7: null, 8: win.OTHER_BROWSER, 9: "process 9 is not MoPilot's host" };
  const refusals: string[] = [];
  const s = new nh.ChromeNativeHostServer({
    claim: ({ by }: any) => (by === 'user' ? 'code' : null),
    open: async (what: unknown) => what === 'app',
    ids: () => [STORE],
    binary: SAGE,
    platform: 'win32',
    verify: async ({ pid }: any) => says[pid],
    onRefused: (why: string) => refusals.push(why),
  });
  stops.push(() => s.stop());
  const address = await s.start();
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  assert.match(s.key, /^[A-Za-z0-9_-]{32}$/);
  const { key } = s;
  assert.deepEqual(await ask(address, hello({ type: 'claim', by: 'user' })), { type: 'claim', code: 'code', key });
  assert.deepEqual(await ask(address, hello({ type: 'claim' })), { type: 'none', reason: 'MoPilot is not offering a pairing now', key });
  assert.deepEqual(await ask(address, hello({ type: 'open', what: 'app' })), { type: 'opened', key });
  // another browser's extension learns that it is one, and Chrome's own way stays as it is
  assert.deepEqual(await ask(address, hello({ type: 'claim' }, 8)), { type: 'none', reason: win.OTHER_BROWSER, key });
  assert.deepEqual(refusals, []);
  // whoever else found the port gets no key
  assert.deepEqual(await ask(address, hello({ type: 'claim' }, 9)), { type: 'refused', reason: says[9] });
  assert.deepEqual(refusals, [says[9]]);
  assert.deepEqual(await ask(address, hello({ type: 'other' })), { type: 'error', reason: 'unknown request' });
  const other = new nh.ChromeNativeHostServer({ claim: () => null, ids: () => [], binary: SAGE, platform: 'win32' });
  assert.notEqual(other.key, key, 'one for each run');
  assert.equal(new nh.ChromeNativeHostServer({ claim: () => null, ids: () => [], binary: SAGE, platform: 'darwin' }).key, null);
});

test('a run writes its note and the manifest that names sage-mcp.exe, registers it, and takes its address back as it stops', async () => {
  const dir = path.join(tmp(), 'chrome-native-host');
  fs.mkdirSync(dir);
  const launcher = path.join(dir, 'run.json');
  const starting = path.join(dir, win.STARTING);
  fs.writeFileSync(starting, '40');
  const read = () => JSON.parse(fs.readFileSync(launcher, 'utf8'));
  const registered: any[] = [];
  const serve = async (o: object = {}) => {
    const server = new nh.ChromeNativeHostServer({ claim: () => null, ids: () => [STORE], binary: SAGE, platform: 'win32' });
    stops.push(() => server.stop());
    const register = async (r: object) => (registered.push(r), true);
    const ids = [STORE, DEV_EXTENSION_ID];
    const found = await nh.serveNativeHost({
      server,
      ids,
      launcher,
      binary: SAGE,
      app: 'C:\\M\\MoPilot.exe',
      folders: [dir],
      platform: 'win32',
      register,
      ...o,
    });
    return { server, found };
  };
  const { server, found } = await serve();
  assert.equal(found, true);
  const manifest = path.join(dir, 'ai.mopilot.code.chrome.json');
  assert.deepEqual(registered, [{ name: 'ai.mopilot.code.chrome', manifest }]);
  const written = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  assert.deepEqual(
    [written.path, written.allowed_origins],
    [SAGE, [`chrome-extension://${STORE}/`, `chrome-extension://${DEV_EXTENSION_ID}/`]],
  );
  assert.deepEqual(read(), { address: server.listener.path, key: server.key, pid: process.pid, app: 'C:\\M\\MoPilot.exe' });
  assert.equal(fs.existsSync(starting), false, 'the app that was starting is up');
  server.stop();
  assert.deepEqual(read(), { app: 'C:\\M\\MoPilot.exe' });

  // no Chrome here, or a registry that can't be written: the pages carry the code
  assert.equal((await serve({ folders: [] })).found, false);
  assert.equal(registered.length, 1);
  const developer = await serve({ register: async () => false, app: undefined });
  assert.equal(developer.found, false);
  assert.equal('app' in read(), false);
  // what can't be tidied up is noted, and stops nothing
  fs.rmSync(launcher);
  fs.mkdirSync(launcher);
  developer.server.stop();
  assert.match(recentIgnored().at(-1).context, /take MoPilot's address back/);
  fs.mkdirSync(starting);
  win.startedUp(dir);
  assert.match(recentIgnored().at(-1).context, /forget that Chrome's native host started MoPilot/);
});
