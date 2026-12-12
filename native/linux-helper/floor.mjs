// The Linux helper's deny floor: which running app a pid is (from /proc, never only from the name it gives itself), and
// whether it may be shown at all. MoPilot, password managers and system security surfaces never are, and neither is an
// app that cannot be identified.
import { readFileSync, readlinkSync } from 'node:fs';
import path from 'node:path';

const MOPILOT = 'MoPilot';
const PASSWORDS = 'a password manager';
const AUTH = 'a password or authentication prompt';
const SYSTEM = 'a system security surface';
const UNKNOWN = 'an app that cannot be identified';
/** The verdict for an id main added to the floor (the user's list). */
export const BLOCKED = 'blocked in Settings';

/** Matched anywhere in an app's ids or accessible name. */
const FRAGMENTS = [
  ['mopilot', MOPILOT],
  ...['1password', 'bitwarden', 'dashlane', 'lastpass', 'nordpass', 'proton pass', 'proton-pass', 'protonpass'].map((f) => [f, PASSWORDS]),
  ...['keepass', 'enpass', 'keeper password', 'keepersecurity', 'roboform', 'password'].map((f) => [f, PASSWORDS]),
  ...['polkit', 'policykit', 'pinentry', 'askpass', 'authentication agent', 'keyring', 'kwallet', 'seahorse'].map((f) => [f, AUTH]),
  ...['gcr-prompter', 'gcr4-prompter', 'sudo', 'ksecret', 'secretservice', 'secret service', 'auth-dialog'].map((f) => [f, AUTH]),
  ...['screenlock', 'screensaver', 'screen locker', 'xdg-desktop-portal', 'greeter'].map((f) => [f, SYSTEM]),
  ['authenticator', PASSWORDS],
];

/** Whole ids or names; a trailing "*" matches every id it begins. */
const EXACT = [
  ...['secrets', 'org.gnome.world.secrets', 'pass', 'gopass*', 'qtpass', 'keeweb', 'buttercup'].map((p) => [p, PASSWORDS]),
  ...['pwsafe', 'revelation', 'fpm2', 'otpclient', 'authy', 'ente-auth', 'enteauth', 'goldwarden', 'rbw*'].map((p) => [p, PASSWORDS]),
  ...['psono*', 'passbolt*', 'safeincloud*', 'ripasso*', 'tessen', 'passmenu', 'rofi-pass', 'cryptomator'].map((p) => [p, PASSWORDS]),
  // ways to become another user, and what asks for or holds a secret
  ...['gksu', 'kdesu*', 'pkexec', 'su', 'su-to-root', 'lxsu', 'beesu', 'ktsuss', 'doas', 'run0'].map((p) => [p, AUTH]),
  ...['ssh-agent', 'ssh-add', 'gpg*', 'kgpg', 'secret-tool', 'oo7*', 'gcr-viewer*', 'soteria', 'cosmic-osd'].map((p) => [p, AUTH]),
  // network, Bluetooth, disk and online-account sign-ins (KDE's daemon draws the network ones)
  ...['nm-applet', 'nm-connection-editor', 'plasma-nm', 'kded*', 'blueman*', 'udiskie', 'cryptsetup'].map((p) => [p, AUTH]),
  ...['veracrypt', 'zulucrypt*', 'goa-daemon', 'gnome-online-accounts*', 'signond', 'signon-ui', 'kaccounts*'].map((p) => [p, AUTH]),
  // the shells draw the desktops' own password prompts and lock screens
  ...['gnome-shell', 'cinnamon', 'budgie-wm'].map((p) => [p, SYSTEM]),
  ...['gnome-control-center', 'org.gnome.settings', 'systemsettings*', 'kcmshell*', 'unity-control-center'].map((p) => [p, SYSTEM]),
  ...['cinnamon-settings*', 'mate-control-center', 'xfce4-settings*', 'lxqt-config*'].map((p) => [p, SYSTEM]),
  ...['swaylock', 'hyprlock', 'i3lock*', 'xsecurelock', 'slock', 'light-locker', 'gdm*', 'sddm*', 'lightdm*'].map((p) => [p, SYSTEM]),
];

/**
 * Executables that hide which app runs: sandbox proxies and wrappers, emulators, and runtimes whose arguments do not
 * name the app reliably.
 */
const OPAQUE = new RegExp(
  `^(${[
    'xdg-dbus-proxy|bwrap|flatpak.*|snap|firejail|proot|env|busybox|apprun|ld-linux.*|wine.*|box64|box86|qemu-.*',
    'java|javaw|groovy|scala|electron\\d*|nw|nwjs|bun|deno|qjs|kjs|jjs|qml(scene)?\\d*',
    'mono(-.*)?|cli|dotnet|pwsh|powershell|php[\\d.-]*|lua[\\d.]*|luajit.*|tclsh[\\d.]*|wish[\\d.]*|guile[\\d.]*',
    'racket|gracket|sbcl|ecl|ocaml.*|r|rscript|julia|erl|beam\\.smp|elixir|escript|dart.*|swift|love|godot.*|tcsh|csh',
  ].join('|')})$`,
);
/** Interpreters whose arguments name the app: the script or module they run. */
const INTERPRETER =
  /^(python[\d.]*[dmt]?|pypy.*|node|nodejs|bash|sh|dash|ash|zsh|ksh|mksh|fish|perl[\d.]*|ruby[\d.]*|gjs|gjs-console|cjs)$/;
/** Interpreter options (alone or ending a cluster, as "-uc") that run code given on the command line: nothing names the app. */
const INLINE = /^(-[A-Za-z]*[cep]|--eval|--print)$/;
/** Interpreter options followed by a value of their own. */
const VALUED = new Set(['-W', '-X', '-I', '-r', '--require', '--import', '--loader']);
/** Script names that name no app. */
const GENERIC = new Set(['', 'main', '__main__', 'app', 'index', 'run', 'start', 'launch', 'launcher']);

/** "x.*" matches x and anything under it, another trailing "*" any id it begins; otherwise the whole id. All lowercase. */
function matches(pattern, id) {
  if (pattern.endsWith('.*')) return id === pattern.slice(0, -2) || id.startsWith(pattern.slice(0, -1));
  return pattern.endsWith('*') ? id.startsWith(pattern.slice(0, -1)) : id === pattern;
}

/** A path's file name without a script or program extension. */
const bare = (file) => path.basename(file).replace(/\.(py|pyw|js|mjs|cjs|sh|pl|rb|exe|dll)$/i, '');

/** The script or module an interpreter's arguments (argv without argv0) run, as an id; null when none names it. */
function scriptId(interpreter, args) {
  // "-I" takes a value for ruby and perl only; for python it is a switch
  const valued = (a) => VALUED.has(a) && !(a === '-I' && interpreter.startsWith('python'));
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (INLINE.test(arg)) return null;
    if (arg === '-m') return named(args[i + 1] ?? '');
    if (valued(arg)) i++;
    else if (!arg.startsWith('-')) return named(bare(arg));
  }
  return null;
}

const named = (name) => (GENERIC.has(name.toLowerCase()) ? null : name.toLowerCase());

/** The facts of a process, from /proc (`root` is replaced by tests). Each throws when it cannot be read. */
export function procReader(root = '/proc') {
  return {
    exe: (pid) => readlinkSync(path.join(root, String(pid), 'exe')),
    args: (pid) =>
      readFileSync(path.join(root, String(pid), 'cmdline'), 'utf8')
        .split('\0')
        .slice(0, -1),
    parent(pid) {
      const stat = readFileSync(path.join(root, String(pid), 'stat'), 'utf8');
      // the command name is in parentheses and may hold spaces and parentheses itself
      const parent = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
      if (!Number.isInteger(parent)) throw new Error(`no parent in /proc/${pid}/stat`);
      return parent;
    },
  };
}

/** Whether `pid` is MoPilot's process tree: main, this helper, or anything either of them started. Throws when unreadable. */
function ownTree(proc, pid, own) {
  for (let at = pid, depth = 0; at > 1; at = proc.parent(at), depth++) {
    if (own.has(at)) return true;
    if (depth > 64) throw new Error('process tree too deep');
  }
  return false;
}

/** The app id of a pid and its executable, or null when it cannot be told. */
function identify(proc, pid) {
  const exe = proc.exe(pid);
  if (exe.endsWith(' (deleted)')) return null;
  const base = path.basename(exe).toLowerCase();
  if (OPAQUE.test(base)) return null;
  if (!INTERPRETER.test(base)) return { id: base, ids: [base], path: exe };
  const args = proc.args(pid).slice(1);
  const id = scriptId(base, args);
  // every argument is checked against the floor too: an option's value can stand where the script was expected
  return id ? { id, ids: [id, base, ...args, ...args.map(bare)], path: exe } : null;
}

/**
 * @param {{ mainPid: number, selfPid: number, deny?: string[], proc?: ReturnType<typeof procReader> }} o
 *   deny: ids main adds (the user's list, and main's own floor); it can never remove a built-in rule
 */
export function createFloor({ mainPid, selfPid, deny = [], proc = procReader() }) {
  const own = new Set([mainPid, selfPid]);
  /** @type {string[]} */
  let extra = [];
  const setDeny = (ids) => {
    extra = ids.map((id) => id.toLowerCase());
    return FRAGMENTS.length + EXACT.length + extra.length;
  };
  setDeny(deny);

  /** Why an id or name is on the floor, or null. @param {string} value */
  const ruleFor = (value) => {
    const v = value.trim().toLowerCase();
    return (
      FRAGMENTS.find(([f]) => v.includes(f))?.[1] ??
      EXACT.find(([p]) => matches(p, v))?.[1] ??
      (extra.some((p) => matches(p, v)) ? BLOCKED : null)
    );
  };

  /**
   * Whether the app with this pid and accessible name may be shown: its id and executable, or why not.
   * @param {number} pid @param {string} name
   * @returns {{ ok: true, id: string, path: string } | { ok: false, why: string }}
   */
  const check = (pid, name) => {
    if (!Number.isInteger(pid) || pid <= 1) return { ok: false, why: UNKNOWN };
    try {
      if (ownTree(proc, pid, own)) return { ok: false, why: MOPILOT };
      const app = identify(proc, pid);
      const why = [name, ...(app?.ids ?? [])].map(ruleFor).find(Boolean);
      if (why) return { ok: false, why };
      return app ? { ok: true, id: app.id, path: app.path } : { ok: false, why: UNKNOWN };
    } catch {
      // another user's process, one that ended, or no /proc: not identified, so not shown
      return { ok: false, why: UNKNOWN };
    }
  };

  return { check, ruleFor, setDeny };
}
