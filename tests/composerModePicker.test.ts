// ACP composer mode controls keep permissions and agent modes in one menu without losing choices or failure recovery.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, $$, click, fire, setRect } from './support/composer-kit.ts';
import { all, fx, last, mountComposer, reset, settle, setSessionState, store } from './support/composer-setup.ts';

beforeEach(() => reset());

test('pending switches keep the model destination and permission slot on the same harness family', async () => {
  for (const from of ['codex', 'claude', 'kimi']) {
    store.set({
      harnessOf: { t1: from === 'kimi' ? 'codex' : from },
      basicOf: { t1: from === 'kimi' ? 'kimi' : null },
      basicHarnesses: [OPENCODE],
    });
    for (const target of ['codex', 'claude', 'acp:opencode']) {
      setSessionState('t1', { pendingSwitch: { harness: target } });
      const m = await mountComposer({ threadId: 't1' });
      try {
        if (target === 'acp:opencode') {
          // the row the chat lands on is named, not only drawn; a basic chat with no session yet reports none
          const slot = $('.composer-left .perm-btn');
          assert.equal(slot.getAttribute('aria-label'), from === 'kimi' ? 'Permissions' : 'Permissions: Ask for approval');
          assert.equal(slot.textContent, from === 'kimi' ? '' : 'Ask for approval');
          assert.match(slot.getAttribute('aria-description')!, /next message switches/);
          assert.ok(!$('[aria-label="Change permissions"]'));
          assert.ok(!$('[aria-label="Change mode"]'));
        } else {
          assert.ok($('[aria-label="Change permissions"]'));
          assert.ok(!$('.perm-btn.set-by'));
        }
        const sent = all('send').length;
        await m.type('continue on the selected harness');
        await click($('[aria-label="Send"]'));
        await settle();
        assert.equal(all('send').length, sent + 1);
        assert.equal(last('send')![2], 'continue on the selected harness');
      } finally {
        await m.unmount();
      }
    }
  }
});

test('a reference read for a retired ACP destination cannot send; the current destination can retry', async () => {
  store.set({ basicOf: { t1: 'kimi' } });
  setSessionState('t1', { pendingSwitch: { harness: 'acp:opencode' } });
  let finish!: (value: any[]) => void;
  fx.refs = () => new Promise<any[]>((resolve) => (finish = resolve));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.type('keep this request');
    await click($('[aria-label="Send"]'));
    setSessionState('t1', { pendingSwitch: { harness: 'acp:gemini' } });
    finish([]);
    await settle();
    assert.equal(all('send').length, 0);
    assert.equal(m.text, 'keep this request');
    fx.refs = async () => [];
    await click($('[aria-label="Send"]'));
    await settle();
    assert.equal(last('send')![2], 'keep this request');
    assert.equal(m.text, '');
  } finally {
    await m.unmount();
  }
});

test('while main settles a switch the permission slot keeps the target: the chip was cleared, the destination was not', async () => {
  store.set({
    harnessOf: { t1: 'claude' },
    basicOf: { t1: null },
    basicHarnesses: [OPENCODE],
    chatConfig: { t1: { permission: 'full-access' } },
  });
  const target = { harness: 'acp:opencode', modelLabel: 'Big Pickle' };
  setSessionState('t1', { pendingSwitch: target });
  const m = await mountComposer({ threadId: 't1' });
  try {
    assert.equal($('.composer-left .perm-btn').textContent, 'Full access');
    assert.ok($('.perm-pending'));
    // the message is on its way: main cleared the choice and marks the switch it is settling
    setSessionState('t1', { pendingSwitch: null, switching: target } as never);
    await m.rerender();
    assert.equal($('.composer-left .perm-btn').textContent, 'Full access', 'no frame of the harness being left');
    assert.ok($('.perm-pending'));
    // the mark ends: the chat's own harness's picker again
    setSessionState('t1', { pendingSwitch: null, switching: null } as never);
    await m.rerender();
    assert.ok(!$('.perm-pending'));
    assert.ok($('[aria-label="Change permissions"]'));
  } finally {
    await m.unmount();
  }
});

const OPTION = {
  id: 'mode',
  name: 'Session Mode',
  category: 'mode',
  type: 'select',
  currentValue: 'build',
  options: [
    { value: 'build', name: 'build', description: 'The default agent.' },
    { value: 'mopilot-ask', name: 'mopilot-ask', description: 'Asks first' },
    { value: 'mopilot-full', name: 'mopilot-full' },
    { value: 'plan', name: 'plan', description: 'No edits' },
  ],
};
test("a pending switch names the row it applies: the chat's own, else the nearest lower one, said in the tooltip", async () => {
  store.set({ harnessOf: { t1: 'claude' }, basicOf: { t1: null }, basicHarnesses: [OPENCODE] });
  setSessionState('t1', { pendingSwitch: { harness: 'acp:opencode' } });
  for (const [permission, shown, tip] of [
    ['full-access', 'Full access', /next message switches/],
    ['read-only', 'Read-only', /next message switches/],
    ['auto-review', 'Ask for approval', /Approve for me isn't on Opencode; using Ask/],
  ]) {
    store.set({ chatConfig: { t1: { permission } } });
    const m = await mountComposer({ threadId: 't1' });
    try {
      // the picker's own chip: full label and the row's tone, never the icon-sized slot that cut "Full access" to "F"
      const chip = $('.perm-btn.perm-pending');
      assert.equal(chip.textContent, shown);
      assert.equal(chip.getAttribute('aria-label'), `Permissions: ${shown}`);
      assert.ok(chip.classList.contains(permission === 'auto-review' ? 'default' : (permission as string)));
      assert.ok(!chip.classList.contains('acp-permission-info') && !chip.classList.contains('set-by'));
      assert.match(chip.getAttribute('aria-description')!, tip as RegExp);
    } finally {
      await m.unmount();
    }
  }
  // a target that maps no row at or below the chat's keeps the bare icon
  store.set({
    chatConfig: { t1: { permission: 'read-only' } },
    basicHarnesses: [{ ...OPENCODE, permissionModes: { 'mopilot-full': 'full-access' } }],
  });
  const bare = await mountComposer({ threadId: 't1' });
  try {
    assert.equal($('.perm-btn.set-by.acp-permission-info').textContent, '');
    assert.ok(!$('.perm-pending'));
  } finally {
    await bare.unmount();
  }
});

const OPENCODE = {
  id: 'opencode',
  state: 'admitted',
  catalog: { modes: null, configOptions: [OPTION] },
  permissionModes: { plan: 'read-only', 'mopilot-ask': 'default', 'mopilot-full': 'full-access' },
  agentModes: ['build'],
};
const trigger = () => $('.acp-mode-trigger');
const row = (name: string) => $$('.perm-item').find((r) => r.querySelector('.menu-title')!.textContent === name)!;

test('missing or empty modes use a quiet accessible permission indicator', async () => {
  store.set({ newBasic: 'kimi' });
  const m = await mountComposer({ threadId: null });
  try {
    const indicator = $('.perm-btn.set-by');
    assert.equal(indicator.textContent, '');
    assert.equal(indicator.getAttribute('aria-label'), 'Permissions');
    assert.equal(indicator.tabIndex, 0);
    assert.match(indicator.getAttribute('aria-description')!, /lists its modes once a chat on it opens/);
    assert.ok(!trigger());
    store.set({ basicHarnesses: [{ id: 'kimi', state: 'admitted', catalog: null }] });
    await m.rerender();
    assert.match($('.set-by').getAttribute('aria-description')!, /runs under its own permission settings/);
  } finally {
    await m.unmount();
  }
});

test('one menu contains every permission and agent mode; choices retain native values and refusal recovery', async () => {
  store.set({ newBasic: 'opencode', basicOf: { t1: 'opencode' }, basicHarnesses: [OPENCODE] });
  const m = await mountComposer({ threadId: null });
  try {
    assert.equal(trigger().textContent, 'Build');
    assert.equal($$('.composer-left .perm-btn').length, 1);
    assert.ok(!$('.set-by'));
    // the first-tier permission button and menu frame: no chevron or pill of its own, the same width and Learn more
    assert.equal(trigger().querySelectorAll('svg').length, 1);
    await click(trigger());
    assert.equal($('.perm-menu-head span').textContent, 'What Opencode can do');
    assert.equal($('.perm-menu').style.width, '460px');
    assert.equal($('.perm-menu-head a')?.textContent, 'Learn more');
    assert.deepEqual(
      $$('.acp-mode-section').map((x) => x.textContent),
      ['Permissions', 'Mode'],
    );
    assert.deepEqual(
      $$('.perm-item .menu-title').map((x) => x.textContent),
      ['Read-only', 'Ask for approval', 'Full access', 'Build'],
    );
    // a mapped row says MoPilot's own sentence, with the agent's mode name, never the agent's description
    assert.equal(row('Read-only').querySelector('.menu-desc')!.textContent, 'plan · Reads only; makes no changes');
    assert.doesNotMatch($('.perm-menu').textContent, /mopilot-(ask|full)/);
    assert.equal(
      $('.perm-mode-note').textContent,
      'Build runs under Opencode’s own permission settings. Choosing a permission preset switches modes.',
    );
    // a mode MoPilot adds shows only the row's sentence, like every other harness's rows
    assert.equal(row('Full access').querySelector('.menu-desc')!.textContent, 'Runs everything without asking');
    assert.equal(row('Ask for approval').querySelector('.menu-desc')!.textContent, 'Asks before edits and commands');
    assert.equal(row('Build').querySelector('.menu-desc')!.textContent, 'The default agent.');
    assert.ok(row('Build').querySelector('.menu-check svg'));
    await click(row('Full access'));
    await settle();
    assert.equal(all('acpConfig').length, 0);
    assert.deepEqual(store.get().prefs.basicDefaults, { opencode: { mode: 'mopilot-full' } });
    assert.equal(trigger().textContent, 'Full access');
    await click(trigger());
    assert.equal($('.perm-mode-note'), null);
    await click(trigger());
    assert.ok(trigger().classList.contains('full-access'));
    await fire(window, new CustomEvent('open-permission-picker'));
    await click(row('Ask for approval'));
    await settle();
    assert.equal(trigger().textContent, 'Ask for approval');
  } finally {
    await m.unmount();
  }

  const live = await mountComposer({ threadId: 't1' });
  try {
    setSessionState('t1', { acp: { modes: null, configOptions: [OPTION] } });
    await live.rerender();
    assert.equal(trigger().textContent, 'Build');
    assert.equal(trigger().getAttribute('aria-description'), 'Build runs under Opencode’s own permission settings');
    await click(trigger());
    await click(row('Read-only'));
    await settle();
    assert.deepEqual(last('acpConfig'), ['acpConfig', 't1', 'mode', 'plan']);
    assert.deepEqual(store.get().prefs.basicDefaults, { opencode: { mode: 'plan' } });
    fx.acpRefuses = true;
    await click(trigger());
    await click(row('Full access'));
    await settle();
    assert.deepEqual(last('acpConfig'), ['acpConfig', 't1', 'mode', 'mopilot-full']);
    assert.deepEqual(store.get().prefs.basicDefaults, { opencode: { mode: 'plan' } });
    // Unknown and absent values remain recoverable through the complete menu.
    for (const currentValue of ['gone', null]) {
      setSessionState('t1', { acp: { modes: null, configOptions: [{ ...OPTION, currentValue }] } });
      await live.rerender();
      assert.equal(trigger().textContent, currentValue ?? 'Mode');
      await click(trigger());
      assert.equal($$('.perm-item').length, 4);
      if (currentValue) assert.match($('.perm-mode-note').textContent, /gone runs under Opencode’s own permission settings/);
      else assert.equal($('.perm-mode-note'), null);
      await click(trigger());
    }
  } finally {
    await live.unmount();
  }
});

test('the ACP permission menu narrows inside a narrow chat column so a side pane page stays visible', async () => {
  store.set({ newBasic: 'opencode', basicOf: { t1: 'opencode' }, basicHarnesses: [OPENCODE] });
  const m = await mountComposer({ threadId: null });
  try {
    m.host.className = 'thread-composer-area';
    setRect(m.host, { left: 0, width: 486, height: 400 });
    setRect(trigger(), { left: 56, top: 300, width: 90, height: 28 });
    await click(trigger());
    const menu = $('.perm-menu');
    assert.equal(menu.style.width, '422px');
    assert.equal(menu.getAttribute('data-narrow'), 'true');
  } finally {
    await m.unmount();
  }
});

test('native session modes work with agent-only, permission-only and mixed catalogs', async () => {
  store.set({ basicOf: { t1: 'kimi' }, basicHarnesses: [{ id: 'kimi', state: 'admitted', agentModes: ['code', 'plan'] }] });
  const m = await mountComposer({ threadId: 't1' });
  try {
    setSessionState('t1', {
      acp: {
        modes: {
          currentModeId: 'plan',
          availableModes: [
            { id: 'code', name: 'code', description: 'Edits files' },
            { id: 'plan', name: 'Plan' },
          ],
        },
      },
    });
    await m.rerender();
    assert.equal(trigger().textContent, 'Plan');
    assert.equal(trigger().getAttribute('aria-label'), 'Change mode');
    await fire(window, new CustomEvent('open-permission-picker'));
    assert.equal($('.perm-mode-note'), null);
    assert.deepEqual(
      $$('.perm-item .menu-title').map((x) => x.textContent),
      ['Code', 'Plan'],
    );
    assert.ok(!row('Plan').querySelector('.menu-desc'));
    await click(row('Code'));
    await settle();
    assert.deepEqual(last('acpMode'), ['acpMode', 't1', 'code']);
    assert.deepEqual(store.get().prefs.basicDefaults, { kimi: { mode: 'code' } });
    store.set({ basicHarnesses: [{ id: 'kimi', state: 'admitted' }] });
    await m.rerender();
    assert.equal(trigger().getAttribute('aria-label'), 'Change permissions');
    await click(trigger());
    assert.equal($$('.perm-item').length, 2);
    assert.equal($('.perm-mode-note'), null, 'unmapped native modes do not advertise permission presets');
    assert.ok($('.perm-menu-head a'), 'a catalog harness links its own docs');
    // an agent the catalog does not know has no docs to link: the head is its title alone
    store.set({ basicOf: { t1: 'my-agent' }, basicHarnesses: [{ id: 'my-agent', state: 'admitted' }] });
    await m.rerender();
    await click(trigger());
    assert.equal($('.perm-menu-head a'), null);
  } finally {
    await m.unmount();
  }
});

test('a disappeared or replaced mode control retires its open menu and shortcut ownership', async () => {
  store.set({ newBasic: 'opencode', basicHarnesses: [OPENCODE] });
  const m = await mountComposer({ threadId: null });
  try {
    await click(trigger());
    assert.ok($('.perm-menu'));
    store.set({ basicHarnesses: [{ ...OPENCODE, catalog: null }] });
    await m.rerender();
    assert.ok(!$('.perm-menu'));
    assert.ok($('.set-by'));
    store.set({ basicHarnesses: [OPENCODE] });
    await m.rerender();
    assert.ok(!$('.perm-menu'), 'restored declarations do not reopen the retired menu');
    await fire(document.body, new CustomEvent('open-permission-picker'));
    assert.ok(!$('.perm-menu'), 'a different composer cannot take the shortcut');
    await click(trigger());
    store.set({ newBasic: 'kimi', basicHarnesses: [{ ...OPENCODE, id: 'kimi' }] });
    await m.rerender();
    assert.ok(!$('.perm-menu'), 'switching harness retires the old menu');
    await click(trigger());
    assert.ok($('.perm-menu'), 'the replacement control still opens');
  } finally {
    await m.unmount();
  }
});
