// The terminal chat's view, the + menu's terminal agents and its Settings section (src/components/terminalChat), and ThreadView
// showing a chat's terminal while its current segment is one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { autoMock, mockStore, resetStore, render, settle, callsTo, impl } from './support/thread-kit.ts';

const views: Record<string, any> = {};
let agents: any[] | null = null;
const terminalStore = (selector: (s: any) => any) => selector({ views, agents });
// the machine picked for a new chat, as the draft holds it (the store's own state in these tests)
mockStore({ setPrefs: (p: any) => impl.setPrefs?.(p), newChatHostPick: (s: any) => s.newChatHost ?? null });
let liveMachines: any[] = [];
autoMock('src/lib/hostMachines.ts', 'machines', { useHostMachines: () => ({ machines: liveMachines, resolved: true }) });
autoMock('src/components/panels/TerminalPanel.tsx', 'term', {
  // the terminal's exit is main's to say (the status line), so the view's own exit callback does nothing
  TermView: ({ tab, readOnly, onExit }: { tab: { id: string }; readOnly: boolean; onExit: (code: number) => unknown }) =>
    h('div', { 'data-term': tab.id, 'data-readonly': String(readOnly), 'data-exit': String(onExit(0)) }),
});
autoMock('src/session/harness/terminal.ts', 'terminal', {
  useTerminalChats: terminalStore,
  terminalKeyOf: (chatId: string, s: any) => s.segments?.[chatId]?.at(-1)?.nativeId ?? chatId,
  terminalTransport: (key: string) => `transport:${key}`,
});
autoMock('src/components/thread/TranscriptView.tsx', 'transcript', {
  TranscriptView: ({ threadId }: any) => h('div', { 'data-transcript': threadId }),
});

const { TerminalChat, terminalStatusText, startChoices } = await import('../src/components/terminalChat/TerminalChat.tsx');
const { useTerminalOffers, terminalRowLabel, terminalAgentThere, terminalMachineAgents } = await import(
  '../src/components/terminalChat/TerminalRows.tsx'
);
const { TerminalAgents, addedAgent } = await import('../src/components/terminalChat/TerminalAgents.tsx');
const { ThreadView } = await import('../src/components/thread/ThreadView.tsx');

/** Type into a controlled input as a person does: React hears the native value setter's input event. */
function typeInto(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

const KEY = 'terminal:aider:t1';
const view = (over: any = {}) => ({
  key: KEY,
  label: 'Aider',
  process: 'running',
  exitCode: null,
  status: null,
  hooks: false,
  session: null,
  resumable: false,
  resumes: null,
  ...over,
});

test('the status line says only what MoPilot knows', () => {
  assert.equal(terminalStatusText(undefined), 'Not running');
  assert.equal(terminalStatusText(view({ process: 'idle' })), 'Not running');
  assert.equal(terminalStatusText(view({ process: 'exited', exitCode: 0 })), 'Exited');
  assert.equal(terminalStatusText(view({ process: 'exited', exitCode: 3 })), 'Exited with code 3');
  assert.equal(terminalStatusText(view({ status: 'working' })), 'Working');
  assert.equal(terminalStatusText(view({ status: 'waiting' })), 'Waiting for you');
  assert.equal(terminalStatusText(view({ status: 'done' })), 'Done');
  assert.equal(terminalStatusText(view()), 'Running');
});

test('Start (again) is always offered while nothing runs; Resume leads only when the agent still has the conversation', () => {
  assert.deepEqual(startChoices(undefined), []);
  assert.deepEqual(startChoices(view()), []);
  assert.deepEqual(startChoices(view({ process: 'idle' })), [{ label: 'Start', resume: false }]);
  assert.deepEqual(startChoices(view({ process: 'exited' })), [{ label: 'Start again', resume: false }]);
  assert.deepEqual(startChoices(view({ process: 'exited', session: 's', hooks: true, resumable: true })), [
    { label: 'Resume', resume: true },
    { label: 'Start over', resume: false },
  ]);
  // a session the hooks named that the agent has no conversation for is nothing to resume
  assert.deepEqual(startChoices(view({ process: 'exited', session: 's', hooks: true, resumable: false })), [
    { label: 'Start again', resume: false },
  ]);
});

test('the view shows its terminal, read-only while nothing runs, and Start asks main to start it', async () => {
  resetStore({ segments: {} });
  views[KEY] = view({ process: 'exited', exitCode: 1 });
  const r = await render(h(TerminalChat, { threadId: KEY }));
  assert.equal(r.$('[data-term]')!.getAttribute('data-term'), `terminal-chat:${KEY}`);
  assert.equal(r.$('[data-term]')!.getAttribute('data-readonly'), 'true');
  assert.equal(r.$('[role=status]')!.textContent, 'Exited with code 1');
  const button = r.$('button')!;
  assert.equal(button.textContent, 'Start again');
  await settle(() => (button as HTMLButtonElement).click());
  assert.deepEqual(callsTo('terminal:startTerminalAgent').at(-1), [KEY, { resume: false }]);
  await r.unmount();
  // a read-only view can't type or start
  const ro = await render(h(TerminalChat, { threadId: KEY, readOnly: true }));
  assert.equal(ro.$('button'), null);
  assert.equal(ro.$('[data-term]')!.getAttribute('data-readonly'), 'true');
  await ro.unmount();
  views[KEY] = view({
    process: 'exited',
    session: 's',
    hooks: true,
    resumable: true,
  });
  const two = await render(h(TerminalChat, { threadId: KEY }));
  assert.deepEqual(
    two.$$('button').map((b) => b.textContent),
    ['Resume', 'Start over'],
  );
  await settle(() => two.$$('button')[0].click());
  assert.deepEqual(callsTo('terminal:startTerminalAgent').at(-1), [KEY, { resume: true }]);
  await settle(() => two.$$('button')[1].click());
  assert.deepEqual(callsTo('terminal:startTerminalAgent').at(-1), [KEY, { resume: false }]);
  await two.unmount();
  // one main hasn't told this window of yet: its preset's label, no Start until main says it isn't running
  delete views[KEY];
  const unknown = await render(h(TerminalChat, { threadId: KEY }));
  assert.match(unknown.$('.terminal-chat-label')!.textContent!, /Aider/);
  await unknown.unmount();
  const other = await render(h(TerminalChat, { threadId: 'terminal:u-x:9' }));
  assert.equal(other.$('.terminal-chat-label')!.textContent, 'u-x');
  await other.unmount();
  const plain = await render(h(TerminalChat, { threadId: 'not-a-terminal' }));
  assert.equal(plain.$('.terminal-chat-label')!.textContent, 'Terminal');
  await plain.unmount();
  views[KEY] = view();
  const running = await render(h(TerminalChat, { threadId: KEY }));
  assert.equal(running.$('button'), null);
  assert.equal(running.$('[data-term]')!.getAttribute('data-readonly'), 'false');
  await running.unmount();
});

test('ThreadView shows the terminal while the chat’s current segment is one, else its transcript', async () => {
  resetStore({ segments: {} });
  views[KEY] = view();
  const t = await render(h(ThreadView, { threadId: KEY }));
  assert.ok(t.$('[data-terminal-chat]'));
  await t.unmount();
  const ro = await render(h(ThreadView, { threadId: KEY, readOnly: true }));
  assert.equal(ro.$('[data-term]')!.getAttribute('data-readonly'), 'true');
  await ro.unmount();
  const c = await render(h(ThreadView, { threadId: 'claude:c1' }));
  assert.equal(c.$('[data-transcript]')!.getAttribute('data-transcript'), 'claude:c1');
  await c.unmount();
});

/** The + menu's use of the hook: each offer as a row, by its id and title. */
function Offers({ open, enabled }: { open: boolean; enabled: boolean }) {
  return h(
    'div',
    null,
    useTerminalOffers(open, enabled).map((o) => h('button', { key: o.id, 'data-terminal-agent': o.id, onClick: o.start }, o.title)),
  );
}

test('a new chat is offered installed terminal agents and the user’s own, asked again as the menu opens; picking one starts it', async () => {
  agents = null;
  const refreshes = () => callsTo('terminal:refreshTerminalAgents').length;
  const before = refreshes();
  const none = await render(h(Offers, { open: true, enabled: true }));
  assert.equal(none.$('[data-terminal-agent]'), null);
  await none.unmount();
  assert.equal(refreshes(), before + 1);
  // closed, or not a new chat: nothing is asked, and an existing chat is offered none
  const closed = await render(h(Offers, { open: false, enabled: true }));
  await closed.unmount();
  agents = [{ id: 'aider', label: 'Aider', preset: true, command: 'aider', found: true, hooks: null, resume: false }];
  const chat = await render(h(Offers, { open: true, enabled: false }));
  assert.equal(chat.$('[data-terminal-agent]'), null);
  await chat.unmount();
  assert.equal(refreshes(), before + 1);
  resetStore({ basicHarnesses: [{ id: 'opencode', label: 'opencode' }] });
  agents = [
    { id: 'aider', label: 'Aider', preset: true, command: 'aider', found: true, hooks: null, resume: false },
    { id: 'opencode', label: 'OpenCode', preset: true, command: 'opencode', found: true, hooks: null, resume: false },
    { id: 'codex', label: 'Codex', preset: true, command: 'codex', found: true, hooks: 'codex', resume: true },
    { id: 'amp', label: 'Amp', preset: true, command: 'amp', found: false, hooks: null, resume: false },
  ];
  const r = await render(h(Offers, { open: true, enabled: true }));
  const rows = r.$$('[data-terminal-agent]');
  assert.deepEqual(
    rows.map((el: Element) => el.getAttribute('data-terminal-agent')),
    ['aider', 'opencode', 'codex'],
  );
  // just the agent's name (the harness list's spelling, "opencode")
  assert.deepEqual(
    rows.map((el: Element) => el.textContent),
    ['Aider', 'opencode', 'Codex'],
  );
  await settle(() => (rows[0] as HTMLElement).click());
  assert.deepEqual(callsTo('store:startTerminalChat').at(-1), ['aider', 'Aider']);
  await r.unmount();
});

test('with a machine picked, the offers are what that machine can run: its installed presets and the user’s own commands, and none without ssh to it', async () => {
  const preset = (id: string, found: boolean) => ({ id, label: id, preset: true, command: id, found, hooks: null, resume: false });
  const mine = { id: 'u-1', label: 'Mine', preset: false, command: 'mine', found: true, hooks: null, resume: false };
  const there = [
    { id: 'claude', state: 'ready' },
    { id: 'codex', state: 'signin' },
    { id: 'aider', state: 'missing' },
    { id: 'goose', state: null },
  ];
  // on this computer: what main found here
  assert.equal(terminalAgentThere(preset('aider', true)), true);
  assert.equal(terminalAgentThere(preset('claude', false)), false);
  // on a machine: installed there (signed in or not), whatever this computer has
  assert.equal(terminalAgentThere(preset('claude', false), there), true);
  assert.equal(terminalAgentThere(preset('codex', false), there), true);
  assert.equal(terminalAgentThere(preset('goose', false), there), true);
  assert.equal(terminalAgentThere(preset('aider', true), there), false, 'not installed there');
  assert.equal(terminalAgentThere(preset('amp', true), there), false, 'an agent the machine does not list');
  assert.equal(terminalAgentThere(mine, there), true);
  assert.equal(terminalAgentThere(mine, []), true);
  // which agents decide: none picked is this computer, an ssh machine its own (none until it has answered), any other machine nothing at all
  const machines = [{ id: 'ssh:me@box', agents: there }];
  assert.equal(terminalMachineAgents(null, machines), undefined);
  assert.equal(terminalMachineAgents({ id: 'ssh:me@box' }, machines), there);
  assert.deepEqual(terminalMachineAgents({ id: 'ssh:other' }, machines), []);
  assert.equal(terminalMachineAgents({ id: 'relay:box' }, machines), null);

  agents = [preset('claude', false), preset('aider', true), mine];
  const offered = async () => {
    const r = await render(h(Offers, { open: true, enabled: true }));
    const ids = r.$$('[data-terminal-agent]').map((el: Element) => el.getAttribute('data-terminal-agent'));
    await r.unmount();
    return ids;
  };
  try {
    liveMachines = machines;
    resetStore({ basicHarnesses: [], newChatHost: { id: 'ssh:me@box', name: 'box', path: '/srv' } });
    assert.deepEqual(await offered(), ['claude', 'u-1']);
    // a machine reached another way runs no terminal chat, so none is offered
    resetStore({ basicHarnesses: [], newChatHost: { id: 'relay:box', name: 'box', path: '/srv' } });
    assert.deepEqual(await offered(), []);
    // no machine: this computer's own
    resetStore({ basicHarnesses: [], newChatHost: null });
    assert.deepEqual(await offered(), ['aider', 'u-1']);
  } finally {
    liveMachines = [];
    resetStore();
  }
});

test('a terminal row is named by the user for their own command, and by the harness list for a preset', () => {
  assert.equal(terminalRowLabel({ id: 'u-1', label: 'Mine', preset: false }, []), 'Mine');
  assert.equal(terminalRowLabel({ id: 'aider', label: 'Aider', preset: true }, [{ id: 'aider', label: 'aider-chat' }]), 'aider-chat');
  assert.equal(terminalRowLabel({ id: 'amp', label: 'Amp', preset: true }, []), 'Amp');
});

test('Settings adds and removes the user’s own terminal commands', async () => {
  assert.equal(addedAgent(' ', 'x'), null);
  assert.equal(addedAgent('x', ' '), null);
  assert.deepEqual(addedAgent(' Mine ', ' mine --go ', 'ABCDEF12'), { id: 'u-abcdef12', label: 'Mine', command: 'mine --go' });
  assert.match(addedAgent('a', 'b')!.id, /^u-[0-9a-f]{12}$/);
  const saved: any[] = [];
  impl.setPrefs = (p: any) => saved.push(p);
  resetStore({ prefs: { terminalAgents: [{ id: 'u-a', label: 'Old', command: 'old' }] } });
  const r = await render(h(TerminalAgents));
  assert.match(r.host.textContent!, /Old/);
  const add = [...r.$$('button')].find((b: Element) => b.textContent === 'Add') as HTMLButtonElement;
  assert.equal(add.disabled, true);
  const [name, command] = r.$$('input') as HTMLInputElement[];
  await settle(() => typeInto(name, 'Mine'));
  await settle(() => typeInto(command, 'mine --go'));
  await settle(() => add.click());
  assert.equal(saved.at(-1).terminalAgents.length, 2);
  assert.equal(saved.at(-1).terminalAgents[1].label, 'Mine');
  const remove = [...r.$$('button')].find((b: Element) => b.textContent === 'Remove') as HTMLButtonElement;
  await settle(() => remove.click());
  assert.deepEqual(saved.at(-1), { terminalAgents: [] });
  await r.unmount();
});
