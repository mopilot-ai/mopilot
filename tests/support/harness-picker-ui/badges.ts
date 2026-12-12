// Harness picker badges UI cases using shared DOM, harness mocks, and picker state.
import {
  test,
  assert,
  $,
  $$,
  click,
  flush,
  mount,
  EMPTY_SESSION,
  events,
  store,
  createElement,
  HarnessIcon,
  BasicHarnessIcon,
  UsageMeters,
  signInHarness,
  SwitchChip,
  ThreadHarnessBadge,
  last,
  fx,
} from './fixture.ts';

export function registerPublicIdentity() {
  test('the public picker entrypoint preserves shared badge and switch component identities', async () => {
    const badges = await import('../../../src/components/harnessPicker/badges.tsx');
    const indicators = await import('../../../src/components/harnessPicker/SwitchChip.tsx');
    assert.equal(HarnessIcon, badges.HarnessIcon);
    assert.equal(BasicHarnessIcon, badges.BasicHarnessIcon);
    // no tier badge: nothing beside a harness name may read as a usage limit
    assert.equal((badges as Record<string, unknown>).BasicBadge, undefined);
    assert.equal(UsageMeters, badges.UsageMeters);
    assert.equal(signInHarness, badges.signInHarness);
    assert.equal(ThreadHarnessBadge, badges.ThreadHarnessBadge);
    assert.equal(SwitchChip, indicators.SwitchChip);
  });
}

export function registerBadges() {
  test('glyphs: harness icons, a basic harness logo (else its initial), and the chat badge for either', async () => {
    const m = await mount(
      createElement(
        'div',
        null,
        createElement(HarnessIcon, { h: 'claude' }),
        createElement(BasicHarnessIcon, { id: 'kimi' }),
        createElement(BasicHarnessIcon, { id: 'newagent' }),
      ),
    );
    assert.equal($('.icon-claude').dataset.size, '16');
    const logo = $('.harness-icon.logo');
    assert.deepEqual([logo.getAttribute('aria-label'), logo.getAttribute('width')], ['Kimi', '16']);
    const basic = $('.harness-icon.basic');
    assert.deepEqual(
      [basic.textContent, basic.getAttribute('aria-label'), basic.style.width, basic.style.fontSize],
      ['N', 'Newagent', '16px', '10px'],
    );
    store.set({ basicOf: { b: 'qwen' }, harnessOf: { c: 'claude' } });
    await m.render(
      createElement(
        'div',
        null,
        createElement(ThreadHarnessBadge, { threadId: 'b' }),
        createElement(ThreadHarnessBadge, { threadId: 'c' }),
      ),
    );
    const [b, c] = $$('.thread-harness');
    assert.deepEqual([b.title, b.querySelector('svg')!.getAttribute('aria-label'), c.title], ['Qwen', 'Qwen', 'Claude Code']);
    assert.equal(c.querySelector('i')!.dataset.size, '12');
    assert.equal(signInHarness('codex', 'chat'), 'started');
    assert.deepEqual(events.at(-1), ['signIn:codex', 'chat']);
    await m.unmount();
  });

  test('usage meters show what is left of each window, with reset times', async () => {
    const m = await mount(createElement(UsageMeters, { usage: null }));
    assert.equal(m.host.innerHTML, '');
    await m.render(createElement(UsageMeters, { usage: { windows: [] } as any }));
    assert.equal(m.host.innerHTML, '');
    await m.render(
      createElement(UsageMeters, {
        compact: true,
        usage: {
          windows: [
            { label: '5h', usedPercent: 90, resetsAt: Math.floor(Date.now() / 1000) + 3600 },
            { label: 'wk', usedPercent: 120, resetsText: 'Monday' } as any,
            { label: 'xx', usedPercent: 1 } as any,
          ],
        },
      } as any),
    );
    assert.equal($('.hp-meters').className, 'hp-meters compact');
    const meters = $$('.hp-meter');
    assert.equal(meters.length, 2);
    assert.match(meters[0].title, /^Resets /);
    assert.deepEqual([meters[0].textContent, meters[0].querySelector('i')!.className], ['5h10%', 'low']);
    assert.deepEqual([meters[1].title, meters[1].textContent], ['Resets Monday', 'wk0%']);
    // a window past its reset started over after the reading: what is left now is not known, never full (#1582)
    await m.render(
      createElement(UsageMeters, {
        usage: { windows: [{ label: '5h', usedPercent: 100, resetsAt: Math.floor(Date.now() / 1000) - 60 }] },
      } as any),
    );
    assert.deepEqual([$('.hp-meter').textContent, $('.hp-meter').getAttribute('title')], ['5h—', 'Reset since last read']);
    assert.equal($('.hp-meter i'), null, 'no bar is drawn');
    await m.render(createElement(UsageMeters, { usage: { windows: [{ label: '5h', usedPercent: 50 } as any] } } as any));
    assert.deepEqual(
      [$('.hp-meters').className, $('.hp-meter').getAttribute('title'), $('.hp-meter i').className],
      ['hp-meters ', null, ''],
    );
    await m.unmount();
  });

  test('the switch chip: a pending switch can be cancelled; a carried summary can be dropped', async () => {
    const m = await mount(createElement(SwitchChip, { threadId: 't' }));
    assert.equal(m.host.innerHTML, '');
    store.set({ handoffCarry: { t: { fromTitle: 'Old chat' }, other: { fromTitle: 'X' } } });
    await flush();
    assert.equal($('.switch-chip span').textContent, 'Your first message carries a summary of Old chat');
    await click($('[aria-label="Don\'t carry the summary"]'));
    assert.deepEqual(Object.keys(store.get().handoffCarry), ['other']);
    // an issue a new chat started from is named as one, and can be dropped the same way
    store.set({ handoffCarry: { ...store.get().handoffCarry, t: { fromTitle: '#34 Crash on save', issue: true } } });
    await flush();
    assert.equal($('.switch-chip span').textContent, 'Your first message carries issue #34 Crash on save');
    await click($('[aria-label="Don\'t carry the issue"]'));
    assert.deepEqual(Object.keys(store.get().handoffCarry), ['other']);
    store.set({ sessions: { t: { ...EMPTY_SESSION, pendingSwitch: { harness: 'claude', modelLabel: 'Opus' } } } });
    await flush();
    assert.equal($('.switch-chip span').textContent, 'Next message continues on Claude Code · Opus');
    // the account it runs on there: picked with the switch, else the chat's pin there, else the one in use
    fx.accounts.claude = {
      active: { id: 'c1', email: 'me@x' },
      accounts: [
        { id: 'c1', email: 'me@x' },
        { id: 'c2', email: 'work@x' },
      ],
    };
    await m.render(createElement(SwitchChip, { threadId: 't' }));
    assert.equal($('.switch-chip span').textContent, 'Next message continues on Claude Code · Opus · me@x');
    fx.own['claude:t'] = { id: 'c2', pinned: true, serving: 'c1' };
    await m.render(createElement(SwitchChip, { threadId: 't' }));
    assert.equal($('.switch-chip span').textContent, 'Next message continues on Claude Code · Opus · Pinned to work@x · now on me@x');
    store.set({
      sessions: {
        t: { ...EMPTY_SESSION, pendingSwitch: { harness: 'claude', modelLabel: 'Opus', account: null, automaticAccount: true } },
      },
    });
    await flush();
    assert.equal($('.switch-chip span').textContent, 'Next message continues on Claude Code · Opus · Automatic');
    store.set({ sessions: { t: { ...EMPTY_SESSION, pendingSwitch: { harness: 'claude', modelLabel: 'Opus', account: 'c2' } } } });
    await flush();
    assert.equal($('.switch-chip span').textContent, 'Next message continues on Claude Code · Opus · work@x');
    await click($('[aria-label="Cancel switch"]'));
    assert.deepEqual(last('session'), ['session', 't', { pendingSwitch: null }]);
    assert.equal(m.host.innerHTML, '');
    await m.unmount();
  });

  test('a MoMo chat’s switch chip says where its next message goes, with no Undo or options: its brain chip changes it', async () => {
    store.set({
      momoChats: { t: 'main' },
      sessions: { t: { ...EMPTY_SESSION, pendingSwitch: { harness: 'acp:opencode', modelLabel: '', mode: 'auto' } } },
    });
    const m = await mount(createElement(SwitchChip, { threadId: 't' }));
    try {
      assert.equal($('.switch-chip span').textContent, 'Next message continues on opencode');
      assert.equal($('[aria-label="Cancel switch"]'), null);
      assert.equal($('.switch-chip button'), null);
    } finally {
      store.set({ momoChats: {} });
      await m.unmount();
    }
  });

  test('an ACP switch chip names its own harness, uses its icon and carries no first-tier account', async () => {
    store.set({ sessions: { t: { ...EMPTY_SESSION, pendingSwitch: { harness: 'acp:opencode', modelLabel: '' } } } });
    const m = await mount(createElement(SwitchChip, { threadId: 't' }));
    assert.equal($('.switch-chip span').textContent, 'Next message continues on opencode');
    assert.ok($('.switch-chip .harness-icon'));
    store.set({ sessions: { t: { ...EMPTY_SESSION, pendingSwitch: { harness: 'acp:other', modelLabel: 'Chosen' } } } });
    await flush();
    assert.match($('.switch-chip > span:not(.harness-icon)').textContent!, /acp:other · Chosen/);
    await m.unmount();
  });

  test('a pending restart reads as one, and Cancel restart drops it', async () => {
    store.set({ sessions: { t: { ...EMPTY_SESSION, pendingSwitch: { harness: 'acp:opencode', modelLabel: '', restart: { keep: 1 } } } } });
    const m = await mount(createElement(SwitchChip, { threadId: 't' }));
    assert.match($('.switch-chip').textContent!, /^.*Restarts from here: opencode opens a new session/);
    await click($('[aria-label="Cancel restart"]'));
    assert.deepEqual(last('session'), ['session', 't', { pendingSwitch: null }]);
    assert.equal(m.host.innerHTML, '');
    // a harness the registry has no name for is named by its id
    store.set({ sessions: { t: { ...EMPTY_SESSION, pendingSwitch: { harness: 'acp:other', modelLabel: '', restart: { keep: 1 } } } } });
    await m.render(createElement(SwitchChip, { threadId: 't' }));
    assert.match($('.switch-chip').textContent!, /Restarts from here: acp:other/);
    await m.unmount();
  });

  test('the switch chip says when the target has a lower row than the chat’s permission', async () => {
    const rows = { plan: 'read-only', 'mopilot-ask': 'default' };
    store.set({
      chatConfig: { t: { permission: 'full-access' } },
      basicHarnesses: [{ id: 'opencode', state: 'admitted', permissionModes: rows, agentModes: ['build'] }],
      sessions: { t: { ...EMPTY_SESSION, pendingSwitch: { harness: 'acp:opencode', modelLabel: '' } } },
    });
    const m = await mount(createElement(SwitchChip, { threadId: 't' }));
    assert.match($('.switch-chip-note').textContent!, /^Full access isn't on .*; using Ask$/);
    // a row the target has says nothing
    store.set({ chatConfig: { t: { permission: 'default' } } });
    await flush();
    assert.equal($('.switch-chip-note'), null);
    // a chat on a basic harness carries the row its current mode reports
    store.set({
      basicOf: { t: 'kimi' },
      sessions: {
        t: {
          ...EMPTY_SESSION,
          acp: { modes: { currentModeId: 'x', availableModes: [{ id: 'x', name: 'x' }] }, anchors: { x: 'full' } },
          pendingSwitch: { harness: 'acp:opencode', modelLabel: '' },
        },
      },
    });
    await flush();
    assert.match($('.switch-chip-note').textContent!, /^Full access isn't on/);
    await m.unmount();
  });

  test('with chat.switchKeepsAccess on, the chip names the access the switch keeps, asks before Full access, and the tap it carries', async () => {
    fx.switchAccessOn = true;
    // a first-tier target: Full access asks: untapped, the ask line; tapped for the offered choice, "(your choice)"
    store.set({
      chatConfig: { t: { permission: 'full-access' } },
      harnessOf: { t: 'codex' },
      sessions: { t: { ...EMPTY_SESSION, pendingSwitch: { harness: 'claude', modelLabel: 'Opus' } } },
    });
    const m = await mount(createElement(SwitchChip, { threadId: 't' }));
    assert.equal($('.switch-chip-note').textContent, 'Full access: Claude Code gets it only if you say so');
    store.set({
      sessions: { t: { ...EMPTY_SESSION, pendingSwitch: { harness: 'claude', modelLabel: 'Opus', access: 'allow-full-access' } } },
    });
    await flush();
    assert.equal($('.switch-chip-note').textContent, 'Access Full access (your choice)');
    await m.unmount();

    // a basic target with its own catalog of modes: a row it has carries without asking
    store.set({
      chatConfig: { t: { permission: 'read-only' } },
      basicHarnesses: [
        {
          id: 'opencode',
          catalog: {
            modes: {
              currentModeId: 'build',
              availableModes: [
                { id: 'build', name: 'Build' },
                { id: 'plan', name: 'Plan' },
              ],
            },
          },
          anchors: { build: 'full', plan: 'readOnly' },
          agentModes: [],
        },
      ],
      sessions: { t: { ...EMPTY_SESSION, pendingSwitch: { harness: 'acp:opencode', modelLabel: '' } } },
    });
    const m2 = await mount(createElement(SwitchChip, { threadId: 't' }));
    assert.match($('.switch-chip-note').textContent!, /^Access stays Read-only$/);

    // a basic target with no row to carry and no known landing: the no-row choice, tapped, "follows the agent"
    store.set({
      basicHarnesses: [{ id: 'kimi', catalog: null, anchors: {}, agentModes: [] }],
      sessions: {
        t: { ...EMPTY_SESSION, pendingSwitch: { harness: 'acp:kimi', modelLabel: '', access: 'allow-own-rules' } },
      },
    });
    await flush();
    assert.equal($('.switch-chip-note').textContent, 'Access follows the agent');

    // a chat on a basic harness: its own current-row lookup (useChatAccessRow's basic branch) feeds the decision too
    store.set({
      basicOf: { t: 'opencode' },
      basicHarnesses: [
        {
          id: 'opencode',
          catalog: {
            modes: {
              currentModeId: 'plan',
              availableModes: [
                { id: 'build', name: 'Build' },
                { id: 'plan', name: 'Plan' },
              ],
            },
          },
          anchors: { build: 'full', plan: 'readOnly' },
          agentModes: [],
        },
        { id: 'kimi', catalog: null, anchors: {}, agentModes: [] },
      ],
      sessions: {
        t: {
          ...EMPTY_SESSION,
          acp: { modes: { currentModeId: 'plan', availableModes: [{ id: 'plan', name: 'Plan' }] }, anchors: { plan: 'readOnly' } },
          pendingSwitch: { harness: 'acp:kimi', modelLabel: '' },
        },
      },
    });
    await flush();
    assert.match(
      $('.switch-chip-note').textContent!,
      /./,
      'the plan-carried row from the basic chat drives a real decision, not a blank note',
    );

    // a chat on a basic harness whose "plan" mode is its own agent mode, not an anchored row (useChatAccessRow's own
    // row reads as literal "plan" here, not the anchor's real permission): the target with no plan mode of its own
    // is refused by name ("has no plan mode"), not by the anchor's row ("has no Read-only mode or safer")
    store.set({
      basicHarnesses: [
        {
          id: 'opencode',
          catalog: {
            modes: {
              currentModeId: 'plan',
              availableModes: [
                { id: 'build', name: 'Build' },
                { id: 'plan', name: 'Plan' },
              ],
            },
          },
          anchors: { build: 'full', plan: 'readOnly' },
          agentModes: ['plan'],
        },
        { id: 'kimi', catalog: null, anchors: {}, agentModes: [] },
      ],
      sessions: {
        t: {
          ...EMPTY_SESSION,
          acp: { modes: { currentModeId: 'plan', availableModes: [{ id: 'plan', name: 'Plan' }] }, anchors: { plan: 'readOnly' } },
          pendingSwitch: { harness: 'acp:kimi', modelLabel: '' },
        },
      },
    });
    await flush();
    assert.match($('.switch-chip-note').textContent!, /has no plan mode/);

    // a stray pendingSwitch.harness that is neither a first-tier id nor "acp:…" (stale data from before a rename, say):
    // useSwitchAccess still reads it as a basic target rather than throwing on a harness id it cannot split
    store.set({
      basicOf: {},
      chatConfig: { t: { permission: 'default' } },
      sessions: { t: { ...EMPTY_SESSION, pendingSwitch: { harness: 'not-a-real-harness' as any, modelLabel: '' } } },
    });
    await flush();
    assert.match($('.switch-chip-note').textContent!, /has no Ask mode or safer/);
    await m2.unmount();
  });
}
