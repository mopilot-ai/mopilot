// A fake Linux desktop for the observe-only helper's tests: a /proc tree (exe, cmdline, stat) and a stand-in for the
// Python runtime that answers each operation from a fixtures file and logs what it was asked.
import fs from 'node:fs';
import path from 'node:path';

export type Proc = { exe?: string; args?: string[]; parent?: number; name?: string };

/** A private temporary folder (0700) with a /proc tree, the fake runtime and its log. */
export function fakeDesktop() {
  // /tmp, not os.tmpdir(): a unix socket path under macOS's long temporary folder can pass 104 bytes
  const root = fs.mkdtempSync(path.join('/tmp', 'lxh-'));
  const procRoot = path.join(root, 'proc');
  const fixtures = path.join(root, 'replies.json');
  const log = path.join(root, 'operations.log');
  const python = path.join(root, 'python');
  fs.mkdirSync(procRoot);
  fs.writeFileSync(
    python,
    `#!${process.execPath}
const fs = require('node:fs');
const [, , flag, fixtures, file] = process.argv;
const operation = JSON.parse(fs.readFileSync(file, 'utf8'));
const mode = fs.statSync(file).mode & 0o777;
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ flag, mode, ...operation }) + '\\n');
const reply = JSON.parse(fs.readFileSync(fixtures, 'utf8'))[operation.app ? operation.tool + ' ' + operation.app : operation.tool];
if (reply?.hang) setInterval(() => {}, 1000);
else if (reply?.raw !== undefined) { process.stdout.write(reply.raw); process.stderr.write(reply.stderr ?? ''); process.exitCode = reply.code ?? 0; }
else setTimeout(() => process.stdout.write(JSON.stringify(reply ?? { ok: false, error: 'appNotFound("x")' })), reply?.delayMs ?? 0);
`,
    { mode: 0o700 },
  );
  const replies: Record<string, any> = {
    handshake: { ok: true, capabilities: { platform: 'linux', protocolVersion: 1 } },
  };
  const save = () => fs.writeFileSync(fixtures, JSON.stringify(replies));
  save();

  const process_ = (pid: number, p: Proc) => {
    const dir = path.join(procRoot, String(pid));
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir);
    if (p.exe) fs.symlinkSync(p.exe, path.join(dir, 'exe'));
    fs.writeFileSync(path.join(dir, 'cmdline'), `${(p.args ?? [p.exe ?? '']).join('\0')}\0`);
    fs.writeFileSync(path.join(dir, 'stat'), `${pid} (a (odd) name) S ${p.parent ?? 1} 1 1 0`);
  };

  return {
    root,
    procRoot,
    python,
    script: fixtures,
    process: process_,
    /** Sets the runtime's reply for "tool" or "tool pid:N". */
    reply(key: string, value: unknown) {
      replies[key] = value;
      save();
    },
    /** Running apps: their processes and the runtime's app list. */
    apps(list: (Proc & { pid: number; name: string })[]) {
      for (const app of list) process_(app.pid, app);
      replies.list_apps = { ok: true, apps: list.map((a) => ({ name: a.name, bundleIdentifier: a.name, pid: a.pid })) };
      save();
    },
    operations: (): any[] =>
      fs.existsSync(log)
        ? fs
            .readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .map((l) => JSON.parse(l))
        : [],
    remove: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

export const APPS = [
  { pid: 100, name: 'gedit', exe: '/usr/bin/gedit' },
  { pid: 200, name: 'KeePassXC', exe: '/usr/bin/keepassxc' },
  { pid: 300, name: 'MoPilot', exe: '/opt/MoPilot/mopilot' },
  { pid: 400, name: 'Tweaks', exe: '/usr/bin/python3.12', args: ['python3', '-u', '/usr/bin/gnome-tweaks'] },
  { pid: 500, name: 'Mystery' },
];

export const windowsReply = (pid: number, name: string) => ({
  ok: true,
  app: { name, bundleIdentifier: name, pid },
  windows: [
    { index: 0, title: 'Notes.txt', x: 10, y: 20, width: 800, height: 600, isOffscreen: false },
    { index: 2, title: 'Other', x: null, y: null, width: 100, height: 100, isOffscreen: true },
  ],
});

const element = (index: number, runtimeId: number[], controlType: string, extra: Record<string, unknown> = {}) => ({
  index,
  runtimeId,
  controlType,
  name: '',
  automationId: '',
  value: '',
  isSelected: false,
  isDisabled: false,
  frame: { x: 1, y: 2, width: 3, height: 4 },
  ...extra,
});

export const snapshotReply = (pid: number, name: string) => ({
  ok: true,
  snapshot: {
    app: { name, bundleIdentifier: name, pid },
    windowBounds: { x: 100, y: 200, width: 800, height: 600 },
    truncation: { truncated: false },
    selectedText: 'selected secret',
    elements: [
      element(0, [0], 'frame', { name: 'Notes.txt' }),
      element(1, [0, 1, 0], 'push button', { name: 'Save', isDisabled: true }),
      element(2, [0, 2], 'password text', { name: 'Key', value: 'hunter2' }),
      element(3, [0, 3], 'entry', { name: 'Field', value: '[redacted]', frame: null }),
      element(4, [0, 4], 'page tab', { name: 'Tab', value: 'one', isSelected: true }),
      element(5, [0, 4, 0], 'something new'),
    ],
  },
});
