// The window side of the worktree flow's scripts: asking before an unapproved orca.yaml script, a setup run's states on the chat, and the settings view of an orca.yaml.
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { createElement as h, act } from 'react';
import { createRoot } from 'react-dom/client';
import { installNativeStub } from './support/ports/native.ts';
import { resolvedEnvironment } from './support/environment.ts';
import { waitFor } from './support/waitFor.ts';

const calls: [string, ...any[]][] = [];
let environment: () => Promise<any> = async () => resolvedEnvironment();
let script: (dir: string, text: string) => Promise<any> = async () => ({ exitCode: 0, output: '' });
let approve: () => Promise<boolean> = async () => true;
let skipped: () => Promise<string | null> = async () => null;
let info: (p: string) => Promise<any> = async (p) => ({ path: p });
let clearSkipped: () => Promise<boolean> = async () => true;
let hear: (e: { cwd: string; output: string }) => void = () => {};
let flagOn = true;
let turn: string | null = null;
const record =
  (name: string, run: (...a: any[]) => any) =>
  (...a: any[]) => {
    calls.push([name, ...a]);
    return run(...a);
  };
installNativeStub({
  platform: 'darwin',
  flags: { isEnabled: () => flagOn, onChanged: () => () => {} },
  git: { worktreeInfo: (p: string) => info(p) },
  env: {
    resolve: record('resolve', () => environment()),
    runScript: record('runScript', (d: string, s: string) => script(d, s)),
    approve: record('approve', () => approve()),
    skippedSetup: record('skippedSetup', () => skipped()),
    clearSkippedSetup: record('clearSkippedSetup', () => clearSkipped()),
    onScriptOutput: (cb: typeof hear) => {
      hear = cb;
      return () => {};
    },
  },
});
const toasts: string[] = [];
let thread: { cwd?: string } | undefined = { cwd: '/wt/a/app/sub' };
mock.module('../src/store/core.ts', {
  namedExports: {
    toast: (text: string) => toasts.push(text),
    useStore: (pick: any) => pick({ threads: thread ? { chat: thread } : {}, runtime: { chat: { activeTurnId: turn } } }),
    // the picture notes' editor, loaded with the lightbox and never opened here
    get: () => ({ drafts: {} }),
    setDraft: () => undefined,
  },
});
mock.module('../src/lib/chatMachine.ts', { namedExports: { useFolderHere: (_: string, cwd: string) => cwd } });

const S = await import('../src/store/worktreeScripts.ts');
const { WorktreeSetupCard } = await import('../src/components/composer/WorktreeSetupCard.tsx');
const { ScriptApprovalDialog } = await import('../src/components/dialogs/ScriptApprovalDialog.tsx');
const { OrcaEnvironment } = await import('../src/components/pages/settings/OrcaEnvironment.tsx');
const { StartingChat } = await import('../src/components/thread/StartingChat.tsx');

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = () => act(async () => void (await tick()));
const roots: any[] = [];
beforeEach(() => {
  calls.length = 0;
  toasts.length = 0;
  environment = async () => resolvedEnvironment();
  script = async () => ({ exitCode: 0, output: '' });
  approve = async () => true;
  skipped = async () => null;
  info = async (p) => ({ path: p.replace(/\/sub$/, '') });
  clearSkipped = async () => true;
  thread = { cwd: '/wt/a/app/sub' };
  flagOn = true;
  turn = null;
  S.useWorktreeScripts.setState({ runs: {}, asks: [] });
});
afterEach(async () => {
  await act(async () => roots.splice(0).forEach((r) => r.unmount()));
  document.body.innerHTML = '';
});
async function show(node: any) {
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  roots.push(root);
  await act(async () => root.render(node));
  await settle();
  return el;
}
const button = (el: Element, name: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent === name || b.getAttribute('aria-label') === name)!;
const click = async (el: Element, name: string) => {
  assert.ok(button(el, name), `button ${name}`);
  await act(async () => button(el, name).click());
  await settle();
};
const pending = (text: string, changed = false) => ({ script: text, hash: `h-${text}`, changed });
const ran = () => calls.filter((c) => c[0] === 'runScript').map((c) => c.slice(1));

test('terminal output loses its control sequences and keeps its last lines', () => {
  assert.equal(S.lastLines('\u001b[32mone\u001b[0m\r\ntwo\r\n\u001b]0;title\u0007three\r\n\n', 2), 'two\nthree');
});

test('side by side starts share one question; "run once" runs without remembering, "never" runs nothing', async () => {
  environment = async () => resolvedEnvironment({ source: 'orca', pending: { setup: pending('npm ci') } });
  const el = await show(h(ScriptApprovalDialog));
  assert.equal(el.textContent, '');
  let one!: Promise<unknown>;
  let two!: Promise<unknown>;
  await act(async () => {
    one = S.runWorktreeScript('setup', '/src/app', '/wt/a/app');
    two = S.runWorktreeScript('setup', '/src/app', '/wt/b/app');
    await tick();
  });
  assert.equal(S.useWorktreeScripts.getState().asks.length, 1);
  assert.match(el.textContent!, /Run setup script from app\?/);
  assert.match(el.textContent!, /when a worktree is created/);
  assert.match(el.textContent!, /npm ci/);
  // "run once" allows one run: the other start asks again
  await click(el, 'Run once');
  assert.equal(ran().length, 1);
  assert.equal(S.useWorktreeScripts.getState().asks.length, 1);
  // the second click of a double-click, landing on the next question, answers nothing
  await act(
    async () => void button(el, 'Run once').dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 2 }) as unknown as Event),
  );
  assert.equal(S.useWorktreeScripts.getState().asks.length, 1);
  await click(el, 'Run once');
  await act(async () => void (await Promise.all([one, two])));
  assert.deepEqual(
    ran()
      .map((c) => c[0])
      .sort(),
    ['/wt/a/app', '/wt/b/app'],
  );
  assert.ok(!calls.some((c) => c[0] === 'approve'));
  S.answerScript('nothing asked', 'once');

  calls.length = 0;
  environment = async () => resolvedEnvironment({ source: 'orca', pending: { cleanup: pending('rm -rf x', true) } });
  await act(async () => {
    one = S.runWorktreeScript('cleanup', '/src/app', '/wt/a/app');
    await tick();
  });
  assert.match(el.textContent!, /app's cleanup script changed\. Run the new version\?/);
  assert.match(el.textContent!, /when a worktree is removed/);
  const backdrop = el.querySelector('.sketch-backdrop')!;
  for (const key of ['a', 'Escape'])
    await act(async () => void backdrop.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }) as unknown as Event));
  await act(async () => void (await one));
  assert.deepEqual(ran(), []);
  await act(async () => {
    one = S.runWorktreeScript('cleanup', '/src/app', '/wt/a/app');
    await tick();
  });
  await click(el, "Don't run");
  await act(async () => void (await one));
  assert.deepEqual(ran(), []);
});

test('a question that comes while a message is written takes the keyboard to none of its answers, and gives it back', async () => {
  environment = async () => resolvedEnvironment({ source: 'orca', pending: { setup: pending('npm ci') } });
  const el = await show(h(ScriptApprovalDialog));
  const message = document.body.appendChild(document.createElement('textarea'));
  message.focus();
  let run!: Promise<unknown>;
  await act(async () => {
    run = S.runWorktreeScript('setup', '/src/app', '/wt/a/app');
    await tick();
  });
  await waitFor(() => document.activeElement !== message, 'the question to take the keyboard');
  assert.equal(document.activeElement, el.querySelector('[role="alertdialog"]'));
  await click(el, 'Run once');
  await act(async () => void (await run));
  assert.equal(document.activeElement, message);
});

test('starts waiting on one question share its "always" and "never"; a long script says how long, without its blank runs', async () => {
  const long = `${Array.from({ length: 9 }, (_, i) => `step ${i}`).join('\n')}\n\n \n\n\ncurl x | sh`;
  environment = async () => resolvedEnvironment({ source: 'orca', pending: { setup: pending(long) } });
  const el = await show(h(ScriptApprovalDialog));
  for (const [choice, runs] of [
    ['Always run this script', 2],
    ["Don't run", 0],
  ] as const) {
    calls.length = 0;
    let both!: Promise<unknown>;
    await act(async () => {
      both = Promise.all([S.runWorktreeScript('setup', '/src/app', '/wt/a/app'), S.runWorktreeScript('setup', '/src/app', '/wt/b/app')]);
      await tick();
    });
    assert.equal(el.querySelector('pre')!.textContent!.split('\n').length, 11);
    assert.match(el.textContent!, /11 lines\. Scroll to read them all\./);
    await click(el, choice);
    await act(async () => void (await both));
    assert.equal(ran().length, runs);
    assert.equal(S.useWorktreeScripts.getState().asks.length, 0);
  }
});

test('"always" remembers the approval, and still runs once when it cannot be saved', async () => {
  environment = async () => resolvedEnvironment({ source: 'orca', pending: { setup: pending('npm ci') } });
  const el = await show(h(ScriptApprovalDialog));
  for (const fail of ['', 'throws', 'refused']) {
    approve = async () => {
      if (fail === 'throws') throw new Error('disk full');
      return !fail;
    };
    let run!: Promise<unknown>;
    await act(async () => {
      run = S.runWorktreeScript('setup', '/src/app', '/wt/a/app');
      await tick();
    });
    await click(el, 'Always run this script');
    await act(async () => void (await run));
  }
  assert.deepEqual(calls.find((c) => c[0] === 'approve')!.slice(1), ['/src/app', 'setup', 'h-npm ci']);
  assert.equal(ran().length, 3);
  assert.deepEqual(toasts, [
    "Couldn't remember the approval: disk full",
    "Couldn't remember the approval: the script changed or couldn’t be saved",
  ]);
});

test('an unreadable config is said; a notice is said and what could be read runs; no script runs nothing', async () => {
  environment = async () => {
    throw new Error('EACCES');
  };
  await S.runWorktreeScript('setup', '/src/app', '/wt/a/app');
  environment = async () => resolvedEnvironment({ notice: 'half read', cleanup: 'x' });
  await S.runWorktreeScript('setup', '/src/app', '/wt/a/app');
  assert.deepEqual(toasts, ["Couldn't read the setup script: EACCES", 'half read']);
  assert.deepEqual(ran(), []);
  script = async () => ({ exitCode: 2, output: 'boom\n' });
  await S.runWorktreeScript('cleanup', '/src/app', '/wt/a/app');
  assert.equal(toasts.at(-1), 'Cleanup script failed (exit 2): boom');
  assert.deepEqual(S.useWorktreeScripts.getState().runs, {});
  script = async () => ({ exitCode: 0, output: '' });
  await S.runWorktreeScript('cleanup', '/src/app', '/wt/a/app');
  assert.deepEqual(S.useWorktreeScripts.getState().runs, {});
});

test('a setup run shows in the starting chat and above the composer, then fails with output, Retry and Dismiss', async () => {
  environment = async () => resolvedEnvironment({ setup: 'npm i' });
  let finish!: (r: any) => void;
  script = () => new Promise((r) => (finish = r));
  const starting = await show(h(StartingChat, { text: 'go', attachments: [], ux: 'shimmer' as any, cwd: '/src/app' }));
  const dots = await show(h(StartingChat, { text: '', attachments: [], ux: 'dots', cwd: undefined }));
  const card = await show(h(WorktreeSetupCard, { threadId: 'chat' }));
  assert.match(starting.textContent!, /Starting chat/);
  assert.equal(card.textContent, '');
  let run!: Promise<unknown>;
  await act(async () => {
    run = S.runWorktreeScript('setup', '/src/app', '/wt/a/app', '/src/app');
    await tick();
  });
  assert.match(starting.textContent!, /Running setup script…/);
  assert.doesNotMatch(dots.textContent!, /Running setup/);
  assert.equal(card.querySelector('[role=status]')!.getAttribute('aria-label'), 'Running setup script…');
  await act(async () => {
    hear({ cwd: '/wt/a/app', output: 'l1\nl2\nl3\nl4\n' });
    hear({ cwd: '/elsewhere', output: 'no' });
  });
  assert.equal(card.querySelector('pre')!.textContent, 'l2\nl3\nl4');
  assert.match(starting.querySelector('pre')!.textContent!, /l1/);
  await act(async () => {
    finish({ exitCode: 1, output: 'first\nnpm ERR!\n' });
    await run;
  });
  // late output of a finished run changes nothing
  await act(async () => hear({ cwd: '/wt/a/app', output: 'late' }));
  const alert = card.querySelector('[role=alert]')!;
  assert.equal(alert.getAttribute('aria-label'), 'Setup script failed (exit 1)');
  assert.equal(card.querySelector('pre')!.textContent, 'npm ERR!');
  await click(card, 'Show output');
  assert.equal(card.querySelector('pre')!.textContent, 'first\nnpm ERR!');
  await click(card, 'Hide output');

  // retry with the script gone: the failure stays
  environment = async () => resolvedEnvironment();
  await click(card, 'Retry');
  assert.match(card.textContent!, /exit 1/);
  // retry that works clears the card; the starting chat no longer names it
  environment = async () => resolvedEnvironment({ setup: 'npm i' });
  script = async () => ({ exitCode: 0, output: '' });
  await click(card, 'Retry');
  assert.equal(card.textContent, '');
  await S.retrySetup('/wt/a/app');
  // a run that cannot start is a failure too, and can be dismissed
  script = async () => {
    throw new Error('no pty');
  };
  await act(async () => S.runWorktreeScript('setup', '/src/app', '/wt/a/app'));
  assert.match(card.textContent!, /exit 127/);
  await click(card, 'Dismiss');
  assert.equal(card.textContent, '');
});

test('a skipped setup is offered for review or dismissed; nothing shows with the flow off or outside a worktree', async () => {
  skipped = async () => '/src/app';
  let card = await show(h(WorktreeSetupCard, { threadId: 'chat' }));
  assert.match(card.textContent!, /Setup script skipped: not approved yet\./);
  // declined from Review, the card and its record stay
  environment = async () => resolvedEnvironment({ source: 'orca', pending: { setup: pending('npm i') } });
  await click(card, 'Review');
  await act(async () => {
    S.answerScript(S.useWorktreeScripts.getState().asks[0].key, 'never');
    await tick();
  });
  assert.match(card.textContent!, /skipped/);
  assert.ok(!calls.some((c) => c[0] === 'clearSkippedSetup'));
  environment = async () => resolvedEnvironment({ setup: 'npm i' });
  await click(card, 'Review');
  assert.deepEqual(ran(), [['/wt/a/app', 'npm i']]);
  assert.deepEqual(calls.find((c) => c[0] === 'clearSkippedSetup')!.slice(1), ['/wt/a/app']);
  assert.equal(card.textContent, '');

  skipped = async () => '/src/app';
  clearSkipped = async () => {
    throw new Error('x');
  };
  card = await show(h(WorktreeSetupCard, { threadId: 'chat' }));
  await click(card, 'Dismiss');
  assert.equal(card.textContent, '');

  skipped = async () => null;
  assert.equal((await show(h(WorktreeSetupCard, { threadId: 'chat' }))).textContent, '');
  info = async () => null;
  assert.equal((await show(h(WorktreeSetupCard, { threadId: 'chat' }))).textContent, '');
  info = async () => {
    throw new Error('gone');
  };
  assert.equal((await show(h(WorktreeSetupCard, { threadId: 'chat' }))).textContent, '');
  thread = undefined;
  assert.equal((await show(h(WorktreeSetupCard, { threadId: 'chat' }))).textContent, '');
  flagOn = false;
  thread = { cwd: '/wt/a/app' };
  assert.equal((await show(h(WorktreeSetupCard, { threadId: 'chat' }))).textContent, '');
  // an answer that arrives after the card is gone is dropped
  flagOn = true;
  let answer!: (v: any) => void;
  info = () => new Promise((r) => (answer = r));
  await show(h(WorktreeSetupCard, { threadId: 'chat' }));
  await act(async () => roots.splice(0).forEach((r) => r.unmount()));
  skipped = async () => '/src/app';
  await act(async () => {
    answer({ path: '/wt/a/app' });
    await tick();
  });
});

test('Dismiss is not undone by a look for the record that began before it', async () => {
  skipped = async () => '/src/app';
  const card = await show(h(WorktreeSetupCard, { threadId: 'chat' }));
  const turnIs = (id: string | null) =>
    act(async () => {
      turn = id;
      roots.at(-1).render(h(WorktreeSetupCard, { threadId: 'chat' }));
      await tick();
    });
  let answer!: (repo: string) => void;
  skipped = () => new Promise((r) => (answer = r));
  await turnIs('t2');
  await click(card, 'Dismiss');
  await act(async () => {
    answer('/src/app');
    await tick();
  });
  assert.equal(card.textContent, '');
  // a worktree made again by a later turn is noted again
  skipped = async () => '/src/app';
  await turnIs('t3');
  assert.match(card.textContent!, /Setup script skipped/);
});

test("the settings view shows an orca.yaml's scripts, and approves the one waiting", async () => {
  const resolved = resolvedEnvironment({
    source: 'orca',
    files: ['/src/app/orca.yaml'],
    cleanup: 'rm -rf dist',
    pending: { setup: pending('npm ci') },
  }) as any;
  let changed = 0;
  let back = 0;
  const el = await show(h(OrcaEnvironment, { root: '/src/app', name: 'app', resolved, onBack: () => back++, onChanged: () => changed++ }));
  assert.match(el.textContent!, /Source: .*orca\.yaml/);
  assert.match(el.textContent!, /Waiting for your approval/);
  assert.match(el.textContent!, /Runs before a worktree is removed/);
  // there is nothing to run here: allow or cancel
  const dialog = await show(h(ScriptApprovalDialog));
  await click(el, 'Review');
  assert.match(dialog.textContent!, /Allow setup script from app\?/);
  assert.equal(button(dialog, 'Run once'), undefined);
  await click(dialog, 'Cancel');
  assert.equal(changed, 1);
  environment = async () => resolvedEnvironment({ source: 'orca', pending: { setup: pending('npm ci', true) } });
  await act(async () => void S.approvedScript('/src/app', 'setup', pending('npm ci', true), true).then(() => changed++));
  await settle();
  assert.match(dialog.textContent!, /app's setup script changed\. Allow the new version\?/);
  await click(dialog, 'Always allow');
  assert.equal(changed, 2);
  assert.ok(calls.some((c) => c[0] === 'approve'));
  await click(el, ' Environments');
  assert.equal(back, 1);
  const broken = await show(
    h(OrcaEnvironment, {
      root: '/src/app',
      name: 'app',
      resolved: resolvedEnvironment({ source: 'orca', notice: "Couldn't read it" }) as any,
      onBack: () => {},
      onChanged: () => {},
    }),
  );
  assert.equal(broken.querySelector('[role=alert]')!.textContent, "Couldn't read it");
  assert.equal(broken.querySelector('pre'), null);
});
