// The Linux helper's deny floor (native/linux-helper/floor.mjs): who a pid is, from a fake /proc, and that MoPilot,
// password managers, system security surfaces and anything unidentified are never shown.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createFloor, procReader } from '../native/linux-helper/floor.mjs';
import { fakeDesktop } from './support/linux-helper-kit.ts';

const d = fakeDesktop();
after(d.remove);
const floor = (deny: string[] = []) => createFloor({ mainPid: 900, selfPid: 901, deny, proc: procReader(d.procRoot) });

/** The verdict on one process given as /proc shows it. */
function check(p: Parameters<typeof d.process>[1], name = 'Some App', pid = 100, deny: string[] = []) {
  d.process(pid, p);
  return floor(deny).check(pid, name);
}

test('an ordinary app is named by its executable', () => {
  assert.deepEqual(check({ exe: '/usr/bin/GEdit' }), { ok: true, id: 'gedit', path: '/usr/bin/GEdit' });
});

test('MoPilot’s process tree is never shown: main, the helper and anything either started', () => {
  d.process(900, { exe: '/opt/x/anything' });
  d.process(902, { exe: '/usr/bin/gedit', parent: 900 });
  d.process(903, { exe: '/usr/bin/gedit', parent: 902 });
  d.process(904, { exe: '/usr/bin/gedit', parent: 901 });
  for (const pid of [900, 901, 902, 903, 904]) assert.deepEqual(floor().check(pid, 'gedit'), { ok: false, why: 'MoPilot' }, String(pid));
  assert.deepEqual(check({ exe: '/opt/MoPilot/mopilot' }), { ok: false, why: 'MoPilot' });
  assert.deepEqual(check({ exe: '/usr/bin/gedit' }, 'MoPilot Dev'), { ok: false, why: 'MoPilot' });
});

test('password managers and security surfaces are refused by executable, script or accessible name', () => {
  const cases: [Parameters<typeof d.process>[1], string, string][] = [
    [{ exe: '/usr/bin/keepassxc' }, 'x', 'a password manager'],
    [{ exe: '/opt/1Password/1password' }, 'x', 'a password manager'],
    [{ exe: '/usr/bin/anything' }, 'Bitwarden', 'a password manager'],
    [{ exe: '/usr/bin/python3', args: ['python3', '/usr/bin/secrets'] }, 'x', 'a password manager'],
    [{ exe: '/usr/lib/polkit-gnome/polkit-gnome-authentication-agent-1' }, 'x', 'a password or authentication prompt'],
    [{ exe: '/usr/bin/pinentry-gtk-2' }, 'x', 'a password or authentication prompt'],
    [{ exe: '/usr/bin/gnome-keyring-daemon' }, 'x', 'a password or authentication prompt'],
    [{ exe: '/usr/bin/sudo' }, 'x', 'a password or authentication prompt'],
    [{ exe: '/usr/bin/gnome-shell' }, 'x', 'a system security surface'],
    [{ exe: '/usr/bin/gnome-control-center' }, 'Settings', 'a system security surface'],
    [{ exe: '/usr/bin/systemsettings5' }, 'x', 'a system security surface'],
    [{ exe: '/usr/libexec/xdg-desktop-portal-gtk' }, 'x', 'a system security surface'],
    [{ exe: '/usr/bin/kscreenlocker_greet' }, 'screen locker', 'a system security surface'],
  ];
  for (const [p, name, why] of cases) assert.deepEqual(check(p, name), { ok: false, why }, `${p.exe} ${name}`);
});

test('what cannot be identified is not shown', () => {
  const unknown = { ok: false, why: 'an app that cannot be identified' };
  const cases: Parameters<typeof d.process>[1][] = [
    {},
    { exe: '/usr/bin/gedit (deleted)' },
    { exe: '/usr/bin/xdg-dbus-proxy' },
    { exe: '/usr/bin/bwrap' },
    { exe: '/usr/lib/electron33/electron33', args: ['electron', '/usr/lib/x/app.asar'] },
    { exe: '/usr/lib/jvm/bin/java', args: ['java', '-jar', 'x.jar'] },
    { exe: '/usr/bin/wine64' },
    { exe: '/usr/bin/python3', args: ['python3'] },
    { exe: '/usr/bin/python3', args: ['python3', '-c', 'import x'] },
    { exe: '/usr/bin/python3', args: ['python3', '-uc', 'import x'] },
    { exe: '/usr/bin/python3', args: ['python3', '-m'] },
    { exe: '/usr/bin/python3', args: ['python3', '/opt/tool/main.py'] },
    { exe: '/usr/bin/node', args: ['node', '--eval', 'x'] },
  ];
  for (const p of cases) assert.deepEqual(check(p), unknown, JSON.stringify(p));
  assert.deepEqual(floor().check(1, 'init'), unknown);
  assert.deepEqual(floor().check(Number.NaN, 'x'), unknown);
  assert.deepEqual(floor().check(12345, 'gone'), unknown);
  // a stat without a parent, and a process tree that never ends
  d.process(110, { exe: '/usr/bin/gedit' });
  fs.writeFileSync(path.join(d.procRoot, '110', 'stat'), '110 (gedit) S x');
  assert.deepEqual(floor().check(110, 'gedit'), unknown);
  d.process(120, { exe: '/usr/bin/gedit', parent: 120 });
  assert.deepEqual(floor().check(120, 'gedit'), unknown);
  // the real /proc: absent on this system or without such a process
  assert.deepEqual(createFloor({ mainPid: 2_000_000_000, selfPid: 2_000_000_001 }).check(2_000_000_002, 'x'), unknown);
});

test('an interpreter’s app is the script or module it runs', () => {
  const id = (exe: string, ...args: string[]) => {
    const v = check({ exe, args: [exe, ...args] });
    return v.ok ? v.id : v.why;
  };
  assert.equal(id('/usr/bin/python3.12', '-I', '-W', 'ignore', '/usr/bin/Gnome-Tweaks.py'), 'gnome-tweaks');
  assert.equal(id('/usr/bin/python3', '-m', 'Terminator'), 'terminator');
  assert.equal(id('/usr/bin/ruby3.1', '-I', '/lib', '/usr/bin/tool.rb'), 'tool');
  assert.equal(id('/usr/bin/gjs-console', '/usr/share/x/weather.js'), 'weather');
});

test('ids main adds are refused too, and never replace the built-in rules', () => {
  d.process(130, { exe: '/usr/bin/gedit' });
  const f = floor(['GEDIT']);
  assert.deepEqual(f.check(130, 'x'), { ok: false, why: 'blocked in Settings' });
  const base = f.setDeny([]);
  assert.equal(f.check(130, 'x').ok, true);
  assert.equal(f.setDeny(['com.example.*', 'ged*']), base + 2);
  assert.equal(f.ruleFor('com.example'), 'blocked in Settings');
  assert.equal(f.ruleFor('com.example.app'), 'blocked in Settings');
  assert.equal(f.ruleFor('com.examples'), null);
  assert.equal(f.ruleFor(' Gedit '), 'blocked in Settings');
  assert.equal(f.ruleFor('KeePass'), 'a password manager');
});

test('the same prompts and managers under other names, runtimes and arguments are never shown', () => {
  const shown = (exe: string, ...args: string[]) => check({ exe, args: [exe, ...args] }).ok;
  const natives = [
    ...['lxqt-sudo', 'lxsudo', 'kdesudo', 'doas', 'run0', 'ksecretd', 'nm-applet', 'nm-connection-editor', 'nm-openvpn-auth-dialog'],
    ...['kded6', 'blueman-applet', 'udiskie', 'veracrypt', 'cosmic-osd', 'soteria', 'goa-daemon', 'signon-ui', 'kaccounts-daemon'],
    ...['unity-greeter', 'pwsafe', 'revelation', 'otpclient', 'yubico-authenticator', 'ente-auth', 'goldwarden', 'psono', 'kgpg'],
  ];
  assert.deepEqual(
    natives.filter((n) => shown(`/usr/bin/${n}`)),
    [],
  );
  const runtimes: [string, ...string[]][] = [
    ['/usr/bin/pypy3', '/usr/bin/gnome-passwordsafe'],
    ['/usr/bin/pypy3.10', '-c', 'x'],
    ['/usr/bin/dotnet', 'KeePass.dll'],
    ['/usr/bin/mono-sgen', 'mono', 'KeePass.exe'],
    ['/usr/bin/mono', '/opt/x/Tool.exe'],
    ...[
      'bun',
      'deno',
      'php8.2',
      'lua5.4',
      'luajit',
      'tclsh8.6',
      'wish',
      'guile',
      'racket',
      'qjs',
      'qml6',
      'qmlscene',
      'julia',
      'Rscript',
    ].map((n): [string, string] => [`/usr/bin/${n}`, '/usr/share/x/tool']),
    ...['busybox', 'env', 'firejail', 'proot', 'box64', 'qemu-x86_64', 'nw', 'javaw', 'sbcl'].map((n): [string, string] => [
      `/usr/bin/${n}`,
      'tool',
    ]),
    // an option's value must not stand in for the script behind it
    ['/usr/bin/bash', '--rcfile', '/etc/x', '/usr/bin/lxqt-sudo'],
    ['/usr/bin/ruby', '-C', '/tmp', '/usr/lib/keepass/tool.rb'],
    ['/usr/bin/python3', '--check-hash-based-pycs', 'always', '/usr/share/bitwarden/helper.py'],
  ];
  assert.deepEqual(
    runtimes.filter(([exe, ...args]) => shown(exe, ...args)),
    [],
  );
  // an ordinary script or an ordinary app's document is still shown
  assert.equal(shown('/usr/bin/cjs', '/usr/share/x/weather.js'), true);
  assert.equal(shown('/usr/bin/gedit', '/home/u/passwords.txt'), true);
});
