// A chat started from a pull request page (src/components/pages/pullRequest/prChat.ts): in the folder whose git remote is the repository, else one only named like it, else where a new chat would go, saying so in the last two; one chat per request however often it is pressed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { mockSource } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';

const log: unknown[][] = [];
let fails = false;
let hold: Promise<void> | null = null;
let savedProjects = [{ id: 'p1', roots: [{ path: '/work/Demo' }] }];
const origins: Record<string, string> = {};
const upstreams: Record<string, string> = {};
const hung = new Set<string>();
let picked: string | null = null;
installNativeStub({
  git: {
    run: async (path: string, args: string[]) => {
      if (hung.has(path)) return new Promise(() => {});
      if (path === '/gone') throw new Error('no such folder');
      if (args[0] === '--version') return { ok: !path.startsWith('/deleted'), stdout: 'git version 2' };
      const line = (name: string, url?: string) => (url ? `${name}\t${url} (fetch)\n${name}\t${url} (push)\n` : '');
      return { ok: true, stdout: line('upstream', upstreams[path]) + line('origin', origins[path]) };
    },
  },
});
mockSource('src/store/core.ts', {
  useStore: { getState: () => ({ savedProjects, newChatProjectId: picked }) },
  toast: (text: string, kind: string) => log.push(['toast', text, kind]),
});
mockSource('src/store/projects.ts', { currentCwdForNewChat: () => '/home' });
mockSource('src/store/panes.ts', { navigate: (route: unknown) => log.push(['navigate', route]) });
mockSource('src/store/actions.ts', {
  startDefaultChat: async (cwd: string, project: string | null) => {
    await hold;
    if (fails) throw new Error('no harness');
    log.push(['start', cwd, project]);
    return 'c1';
  },
});
mockSource('src/store/send.ts', { sendOrDraft: async (id: string, text: string) => void log.push(['send', id, text]) });
const { startRepoChat } = await import('../src/components/pages/pullRequest/prChat.ts');
const started = () => log.filter((l) => l[0] === 'start');

test('the repository’s checkout, else the new chat’s folder; a failure is a toast', async () => {
  origins['/work/Demo'] = 'https://github.com/o/demo.git';
  await startRepoChat('o/demo', 'review it');
  await startRepoChat('o/elsewhere', 'again');
  assert.deepEqual(log, [
    ['start', '/work/Demo', 'p1'],
    ['navigate', { name: 'thread', id: 'c1' }],
    ['send', 'c1', 'review it'],
    ['start', '/home', null],
    ['toast', "No project's Git remote is o/elsewhere. The chat started in home.", undefined],
    ['navigate', { name: 'thread', id: 'c1' }],
    ['send', 'c1', 'again'],
  ]);
  log.length = 0;
  fails = true;
  await startRepoChat('demo', 'x');
  assert.deepEqual(log, [['toast', 'no harness', 'error']]);
  delete origins['/work/Demo'];
  fails = false;
  log.length = 0;
});

test('the folder whose origin is the repository wins over one only named like it, in any root', async () => {
  savedProjects = [
    { id: 'p1', roots: [{ path: '/gone' }, { path: '/work/app' }] },
    { id: 'p2', roots: [{ path: '/work/other' }, { path: '/work/my-fork' }] },
  ];
  origins['/work/my-fork'] = 'git@github.com:Acme/App.git';
  await startRepoChat('acme/app', 'r1');
  assert.deepEqual(started(), [['start', '/work/my-fork', 'p2']]);
  log.length = 0;
  delete origins['/work/my-fork'];
  await startRepoChat('acme/app', 'r2');
  assert.deepEqual(started(), [['start', '/work/app', 'p1']], 'the matching root, not the project’s first');
  log.length = 0;
});

test('with no checkout at all the chat still starts, and says where', async () => {
  savedProjects = [];
  await startRepoChat('acme/app', 'fix it');
  assert.deepEqual(started(), [['start', '/home', null]]);
  assert.ok(log.some((l) => l[1] === "No project's Git remote is acme/app. The chat started in home."));
  log.length = 0;
});

test('pressed twice while it starts, one chat starts', async () => {
  let release!: () => void;
  hold = new Promise<void>((r) => (release = r));
  const first = startRepoChat('acme/app', 'once');
  const second = startRepoChat('acme/app', 'once');
  release();
  await Promise.all([first, second]);
  assert.equal(started().length, 1);
  hold = null;
  await startRepoChat('acme/app', 'once');
  assert.equal(started().length, 2, 'and it can be asked for again afterwards');
});

test('the project picked for new chats is asked first, and a namesake of another repository is said', async () => {
  log.length = 0;
  savedProjects = [
    { id: 'p1', roots: [{ path: '/work/app-old' }] },
    { id: 'p2', roots: [{ path: '/work/app' }] },
  ];
  origins['/work/app-old'] = origins['/work/app'] = 'https://github.com/acme/app.git';
  picked = 'p2';
  await startRepoChat('acme/app', 'r3');
  assert.deepEqual(started(), [['start', '/work/app', 'p2']]);
  log.length = 0;
  delete origins['/work/app-old'];
  origins['/work/app'] = 'https://github.com/other/app.git';
  await startRepoChat('acme/app', 'r4');
  assert.deepEqual(started(), [['start', '/work/app', 'p2']]);
  assert.ok(log.some((l) => l[1] === "No project's Git remote is acme/app. The chat started in app."));
  log.length = 0;
  delete origins['/work/app'];
  picked = null;
});

const said = () => log.filter((l) => l[0] === 'toast').map((l) => l[1]);

test('a fork whose upstream is the repository is its checkout, with nothing to say', async () => {
  savedProjects = [{ id: 'p1', roots: [{ path: '/work/fork' }] }];
  origins['/work/fork'] = 'git@github.com:me/app.git';
  upstreams['/work/fork'] = 'https://github.com/acme/app.git';
  await startRepoChat('acme/app', 'r5');
  assert.deepEqual(started(), [['start', '/work/fork', 'p1']]);
  assert.deepEqual(said(), []);
  log.length = 0;
});

test('of two folders with the same name, the one reaching GitHub by another address form is taken, with nothing to say', async () => {
  savedProjects = [
    { id: 'p1', roots: [{ path: '/copies/app' }] },
    { id: 'p2', roots: [{ path: '/work/app' }] },
  ];
  for (const url of [
    'git@github-work:Acme/App.git',
    'git@github.com-work:acme/app.git',
    'work:acme/app',
    'ssh://git@ssh.github.com:443/acme/app.git',
    'https://me@github.com/acme/app.git',
  ]) {
    origins['/work/app'] = url;
    await startRepoChat('acme/app', url);
    assert.deepEqual(started(), [['start', '/work/app', 'p2']], url);
    assert.deepEqual(said(), [], url);
    log.length = 0;
  }
  // another host is not GitHub
  origins['/work/app'] = 'git@gitlab.com:acme/app.git';
  await startRepoChat('acme/app', 'elsewhere');
  assert.deepEqual(said(), ["No project's Git remote is acme/app. The chat started in app."]);
  log.length = 0;
  delete origins['/work/app'];
});

test('a namesake with no remote is said; a folder that is gone is not used', async () => {
  savedProjects = [
    { id: 'p1', roots: [{ path: '/deleted/docs' }] },
    { id: 'p2', roots: [{ path: '/notes/docs' }] },
  ];
  await startRepoChat('acme/docs', 'r6');
  assert.deepEqual(started(), [['start', '/notes/docs', 'p2']]);
  assert.deepEqual(said(), ["No project's Git remote is acme/docs. The chat started in docs."]);
  log.length = 0;
  savedProjects = [{ id: 'p1', roots: [{ path: '/deleted/docs' }] }];
  await startRepoChat('acme/docs', 'r7');
  assert.deepEqual(started(), [['start', '/home', null]]);
  log.length = 0;
});

test('a folder that never answers holds the press only for its time limit', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  savedProjects = [
    { id: 'p1', roots: [{ path: '/hung' }] },
    { id: 'p2', roots: [{ path: '/work/real' }] },
  ];
  hung.add('/hung');
  origins['/work/real'] = 'https://github.com/acme/real.git';
  const pending = startRepoChat('acme/real', 'r8');
  for (let i = 0; i < 5; i++) await Promise.resolve();
  t.mock.timers.tick(3000);
  await pending;
  assert.deepEqual(started(), [['start', '/work/real', 'p2']]);
  log.length = 0;
});
