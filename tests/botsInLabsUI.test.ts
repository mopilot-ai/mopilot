// The Bots page parts added for Labs: an item's links (each works or is plain text), the agent line (signed out, out of usage), the permission control, a Settings text row (saved on blur or Enter, the old words back when refused), and the Activity row an automation link lands on.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act, useState } from 'react';
import { render, click, byText, type, press, flush } from './support/shell-chrome-kit.ts';
import { popoverStubs } from './support/stubs.ts';
import { stubWords } from './support/botLeaves.ts';
import { set } from '../src/store/core.ts';
import type { MollyBot } from '../shared/model/molly';

const calls: any[] = [];
let account: any = { phase: 'ready', active: null };
stubWords(mock);
mock.module('../src/lib/flags.ts', { namedExports: { useFlag: () => true, useEnabledHarnesses: () => ['codex', 'claude'] } });
mock.module('../src/store/panes.ts', { namedExports: { navigate: (route: any) => calls.push(['navigate', route]) } });
mock.module('../src/session/open.ts', { namedExports: { openMessageLink: (...a: any[]) => calls.push(['open', ...a]) } });
mock.module('../src/lib/messagePaths.ts', {
  namedExports: { useMessagePath: (p: string | null) => (p === '/tmp/molly/notes.md' ? { path: p, kind: 'file' } : null) },
});
mock.module('../src/components/pages/pullRequest/openPage.ts', {
  namedExports: {
    usePullRequestPages: () => (url: string) => (url.startsWith('https://github.com/') ? () => calls.push(['page', url]) : null),
  },
});
mock.module('../src/session/harness/useAccountView.ts', { namedExports: { useAccountView: () => account } });
mock.module('../src/store/chats.ts', {
  namedExports: { limitNoteAction: (id: string) => ({ label: 'Switch account', run: () => calls.push(['limit', id]) }) },
});
mock.module('../src/components/harnessPicker/badges.tsx', {
  namedExports: { signInHarness: (...a: any[]) => calls.push(['signIn', ...a]) },
});
mock.module('../src/components/ui/Popover.tsx', { namedExports: popoverStubs({ item: 'button', closeOnPick: true }) });

const { ItemLink } = await import('../src/components/bots/ItemLink.tsx');
const { BotAgentLine } = await import('../src/components/bots/BotAgentLine.tsx');
const { BotPermission } = await import('../src/components/bots/BotPermission.tsx');
const { TextRow } = await import('../src/components/bots/SettingRows.tsx');
const { BotActivity } = await import('../src/components/bots/BotActivity.tsx');
const { focusWait, needsYou, undeliveredWaits } = await import('../src/components/bots/parts.tsx');

const bot = (patch: Partial<MollyBot> = {}) =>
  ({
    id: 'b1',
    name: 'Molly',
    harness: 'codex',
    home: '/tmp/molly',
    chats: [
      { chatId: 'w1', role: 'worker', item: 1, at: 1, kind: 'codex' },
      { chatId: 'h1', role: 'home', item: null, at: 2, kind: 'codex' },
    ],
    waits: [{ id: 'wt1', kind: 'repeat', ref: 'every 2h', dueAt: Date.now() + 1000, prompt: 'Check CI', spec: {} }],
    counts: { needs_you: 1 },
    runs: [],
    held: [],
    asks: [],
    activity: [],
    ...patch,
  }) as any;

const link = (b: any, kind: string, ref: string) => render(h(ItemLink, { bot: b, link: { kind, ref } }));

test('a link on an item works, or is plain text, never a dead button', async () => {
  calls.length = 0;
  const b = bot();
  const worker = await link(b, 'session', 'w1');
  await click(byText(worker.host, 'Open worker'));
  const gone = await render(h(ItemLink, { bot: b, link: { kind: 'session', ref: 'gone', gone: true } }));
  assert.equal(gone.host.querySelector('button'), null);
  assert.match(gone.host.textContent ?? '', /Worker chat was deleted/);
  assert.doesNotMatch(gone.host.textContent ?? '', /Open worker/);
  const pr = await link(b, 'pr', 'https://github.com/a/b/pull/1');
  await click(pr.host.querySelector('button'));
  const other = await link(b, 'pr', 'https://gitlab.com/a/b/-/merge_requests/2');
  await click(other.host.querySelector('button'));
  const bare = await link(b, 'pr', 'not a link');
  assert.equal(bare.host.querySelector('button'), null);
  const url = await link(b, 'url', 'https://example.test/x');
  await click(url.host.querySelector('button'));
  const bad = await link(b, 'url', 'javascript:alert(1)');
  assert.equal(bad.host.querySelector('button'), null, 'only web links open');
  const mail = await link(b, 'url', 'mailto:a@b.test');
  assert.ok(mail.host.querySelector('button'));
  const nope = await link(b, 'url', 'no scheme');
  assert.equal(nope.host.querySelector('button'), null);
  const file = await link(b, 'file', '/tmp/molly/notes.md');
  await click(file.host.querySelector('button'));
  const missing = await link(b, 'file', '/tmp/molly/missing.md');
  assert.equal(missing.host.querySelector('button'), null);
  const auto = await link(b, 'automation', 'wt1');
  await click(auto.host.querySelector('button'));
  const dead = await link(b, 'automation', 'zz');
  assert.equal(dead.host.querySelector('button'), null);
  const odd = await link(b, 'other', 'x');
  assert.equal(odd.host.querySelector('button'), null);
  assert.match(odd.host.textContent ?? '', /other: x/);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['navigate', 'page', 'open', 'open', 'open', 'navigate'],
  );
  assert.deepEqual(calls[0][1], { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'w1' });
  assert.deepEqual(calls.at(-1)[1], { name: 'bots', botId: 'b1', tab: 'activity' });
  assert.equal(focusWait.id, 'wt1');
  // a chat handed to the bot is an ordinary one: it opens with the other chats
  const handed = await link(b, 'session', 'chat-1');
  await click(byText(handed.host, 'Open chat'));
  assert.deepEqual(calls.at(-1), ['navigate', { name: 'thread', id: 'chat-1' }]);
  await handed.unmount();
  for (const v of [worker, gone, pr, other, bare, url, bad, mail, nope, file, missing, auto, dead, odd]) await v.unmount();
});

test('the automation link lands on its row under Upcoming, marked once', async () => {
  focusWait.id = 'wt1';
  const scrolled: string[] = [];
  const view = await render(h(BotActivity, { bot: bot() }));
  const row = document.getElementById('wait-wt1')!;
  assert.ok(row.className.includes('flash'));
  assert.equal(focusWait.id, null);
  void scrolled;
  await view.unmount();
  const again = await render(h(BotActivity, { bot: bot() }));
  assert.ok(!document.getElementById('wait-wt1')!.className.includes('flash'));
  await again.unmount();
});

test('an undelivered wait counts as needing the owner', () => {
  const b = bot({
    waits: [
      { id: 'u', spec: { undelivered: { cause: 'x', at: 1 } } },
      { id: 'v', spec: {} },
    ] as any,
  });
  assert.equal(undeliveredWaits(b).length, 1);
  assert.equal(needsYou(b), 2);
  assert.equal(needsYou({ waits: undefined, counts: { needs_you: 0 }, chats: [] } as any), 0);
});

test('a bot whose agent is signed out or out of usage says so with the chat card’s own action; others say nothing', async () => {
  calls.length = 0;
  account = { phase: 'signed-out', active: null };
  const out = await render(h(BotAgentLine, { bot: bot() }));
  assert.match(out.host.textContent ?? '', /Codex is signed out/);
  await click(byText(out.host, 'Sign in'));
  assert.deepEqual(calls.at(-1), ['signIn', 'codex', 'h1']);
  await out.unmount();
  account = { phase: 'ready', active: { state: 'limited' } };
  const limited = await render(h(BotAgentLine, { bot: bot() }));
  assert.match(limited.host.textContent ?? '', /out of usage/);
  await click(byText(limited.host, 'Switch account'));
  assert.deepEqual(calls.at(-1), ['limit', 'h1']);
  await limited.unmount();
  const noHome = await render(h(BotAgentLine, { bot: bot({ chats: [] }) }));
  await click(byText(noHome.host, 'Agent settings'));
  assert.deepEqual(calls.at(-1), ['navigate', { name: 'settings', section: 'codex' }]);
  await noHome.unmount();
  account = { phase: 'missing', active: null };
  const absent = await render(h(BotAgentLine, { bot: bot() }));
  assert.match(absent.host.textContent ?? '', /Codex is not installed\./);
  await click(byText(absent.host, 'Agent settings'));
  assert.deepEqual(calls.at(-1), ['navigate', { name: 'settings', section: 'codex' }]);
  await absent.unmount();
  account = { phase: 'ready', active: { state: 'ok' } };
  const fine = await render(h(BotAgentLine, { bot: bot() }));
  assert.equal(fine.host.textContent, '');
  await fine.unmount();
  const acp = await render(h(BotAgentLine, { bot: bot({ harness: 'acp:kimi' }) }));
  assert.equal(acp.host.textContent, '');
  await acp.unmount();
});

test('the permission control is the composer’s own: its words, rows by agent, a pick sends the mode', async () => {
  const picked: string[] = [];
  const claude = await render(h(BotPermission, { value: 'default', harness: 'claude', onChange: (m: string) => picked.push(m) }));
  const button = claude.host.querySelector('button[aria-label="Change permissions"]')!;
  await click(button);
  const rows = [...claude.host.querySelectorAll('[role=menuitemradio]')];
  assert.ok(rows.length >= 3);
  await click(rows[0]);
  await click(button);
  await click([...claude.host.querySelectorAll('[role=menuitemradio]')].find((r) => r.getAttribute('aria-checked') === 'true'));
  assert.equal(picked.length, 1, 'picking the current mode changes nothing');
  await claude.unmount();
  const codex = await render(h(BotPermission, { value: 'nope', harness: 'codex', onChange: () => undefined, disabled: true }));
  assert.equal((codex.host.querySelector('button') as HTMLButtonElement).disabled, true);
  await codex.unmount();
});

test('a text row saves on Enter or when left, once, and shows the old words again when refused', async () => {
  const saved: string[] = [];
  let refuse = false;
  let release = () => {};
  const view = await render(
    h(TextRow, {
      title: 'Name',
      value: 'Molly',
      required: true,
      onSave: (next: string) => {
        saved.push(next);
        if (refuse) return Promise.reject(new Error('no'));
        // the first save is still on its way when the field is left
        return saved.length === 1 ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
      },
    }),
  );
  const input = () => view.host.querySelector('input')!;
  await type(input(), 'Scout');
  await press(input(), 'Enter', { isComposing: true });
  assert.deepEqual(saved, []);
  await press(input(), 'Enter');
  await act(async () => input().dispatchEvent(new (globalThis as any).window.FocusEvent('focusout', { bubbles: true })));
  await flush();
  assert.deepEqual(saved, ['Scout'], 'Enter then leaving saves once');
  release();
  await flush();
  await type(input(), '');
  await act(async () => input().dispatchEvent(new (globalThis as any).window.FocusEvent('focusout', { bubbles: true })));
  assert.equal(input().value, 'Molly', 'an empty required name comes back');
  refuse = true;
  await type(input(), 'Bad');
  await act(async () => input().dispatchEvent(new (globalThis as any).window.FocusEvent('focusout', { bubbles: true })));
  await flush();
  assert.equal(input().value, 'Molly');
  await type(input(), 'Half');
  await press(input(), 'Escape');
  assert.equal(input().value, 'Molly');
  await view.unmount();
});

test('an agent that is not Claude Code or Codex says when it is signed out or out of usage, with the way to its own settings', async () => {
  calls.length = 0;
  const signedOut = await render(h(BotAgentLine, { bot: bot({ harness: 'acp:kimi', agentProblem: 'signed-out' }) }));
  assert.match(signedOut.host.textContent ?? '', /signed out/);
  await click(byText(signedOut.host, 'Sign in'));
  assert.deepEqual(calls.at(-1), ['navigate', { name: 'settings', section: 'other-harnesses', tab: 'harness:kimi' }]);
  await signedOut.unmount();
  const limited = await render(h(BotAgentLine, { bot: bot({ harness: 'acp:kimi', agentProblem: 'usage-limit' }) }));
  assert.match(limited.host.textContent ?? '', /out of usage/);
  await click(byText(limited.host, 'Agent settings'));
  assert.deepEqual(calls.at(-1), ['navigate', { name: 'settings', section: 'other-harnesses', tab: 'harness:kimi' }]);
  await limited.unmount();
  const none = await render(h(BotAgentLine, { bot: bot({ harness: 'acp:kimi', agentProblem: null }) }));
  assert.equal(none.host.textContent, '');
  await none.unmount();
  // a harness with no basic id still has a line, with the settings page itself
  const bare = await render(h(BotAgentLine, { bot: bot({ harness: 'weird', agentProblem: 'usage-limit' }) }));
  await click(byText(bare.host, 'Agent settings'));
  assert.deepEqual(calls.at(-1), ['navigate', { name: 'settings', section: 'other-harnesses' }]);
  await bare.unmount();
});

test('an agent that is not Claude Code or Codex says when the app cannot run it, before a message fails', async () => {
  const line = async (state: string | null, patch: Partial<MollyBot> = {}) => {
    set({ basicListed: true, basicHarnesses: state ? ([{ id: 'kimi', state }] as any) : [] });
    const view = await render(h(BotAgentLine, { bot: bot({ harness: 'acp:kimi', ...patch }) }));
    const text = view.host.textContent ?? '';
    await view.unmount();
    return text;
  };
  assert.match(await line('signin'), /is signed out\.Sign in$/);
  assert.match(await line('missing'), /is not installed\.Agent settings$/);
  assert.match(await line(null), /is not installed\.Agent settings$/, 'one the app does not list is not here');
  assert.match(await line('off'), /is turned off\.Agent settings$/);
  assert.match(await line('unsupported'), /cannot run in MoPilot\.Agent settings$/);
  assert.equal(await line('admitted'), '');
  assert.equal(await line('checking'), '');
  // what failed for the bot goes first
  assert.match(await line('signin', { agentProblem: 'usage-limit' } as any), /is out of usage\.Agent settings$/);
  set({ basicListed: false, basicHarnesses: [] });
});

test('the permission menu of another agent uses MoPilot’s words, never Claude Code’s native names', async () => {
  const view = await render(h(BotPermission, { value: 'default', harness: 'acp:opencode', onChange: () => undefined }));
  await click(view.host.querySelector('button[aria-label="Change permissions"]')!);
  const text = view.host.textContent ?? '';
  assert.match(text, /What this agent can do/);
  assert.match(text, /Asks before edits and commands/);
  assert.doesNotMatch(text, /dontAsk|bypassPermissions|workspace-write/);
  await view.unmount();
});

test('a field being typed in is not overwritten when the bot’s record changes meanwhile, and follows it when left alone', async () => {
  let set: (v: string) => void = () => undefined;
  const Wrap = () => {
    const [v, setV] = useState('Molly');
    set = setV;
    return h(TextRow, { title: 'Name', value: v, onSave: async () => undefined });
  };
  const view = await render(h(Wrap));
  const input = () => view.host.querySelector('input')!;
  await act(async () => set('Molly 2'));
  assert.equal(input().value, 'Molly 2', 'an untouched field follows the record');
  await act(async () => input().dispatchEvent(new (globalThis as any).window.FocusEvent('focusin', { bubbles: true })));
  await type(input(), 'Half typed');
  await act(async () => set('Molly 3'));
  assert.equal(input().value, 'Half typed', 'the words being typed stay');
  await view.unmount();
});
