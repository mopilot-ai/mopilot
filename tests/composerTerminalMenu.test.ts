// The composer's + panel (src/components/composer/ComposerMenus.tsx) on a new chat: its "Start in a terminal" section,
// which starts a terminal agent's chat (the harness picker lists none); an existing chat's + panel offers none.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, $$, click } from './support/composer-kit.ts';
import { fx, mountComposer, reset, settle } from './support/composer-setup.ts';
import { terminalOffers } from './support/composer-child-stubs.ts';

beforeEach(() => reset());
afterEach(() => void terminalOffers.splice(0));
const item = (title: string) => $$('.add-panel-item').find((x) => x.querySelector('.add-panel-title')!.textContent === title)!;
const labels = () => $$('.add-panel-label').map((x) => x.textContent);

test('+ panel: a new chat starts a terminal agent from its own section, between Add and Plugins; a chat offers none', async () => {
  const started: string[] = [];
  terminalOffers.push(
    { id: 'aider', title: 'Aider', start: () => started.push('aider') },
    { id: 'codex', title: 'Codex', start: () => started.push('codex') },
  );
  fx.plugins = async () => ({ marketplaces: [{ name: 'm', plugins: [{ id: 'p@m', name: 'slack', installed: true }] }] });
  const m = await mountComposer({ threadId: null });
  try {
    await click($('[aria-label="Add files and more"]'));
    await settle();
    assert.deepEqual(labels(), ['Add', 'Start in a terminal', 'Plugins']);
    assert.deepEqual(
      $$('.add-panel-title')
        .slice(7)
        .map((x) => x.textContent),
      ['Aider', 'Codex', 'Slack'],
    );
    await click(item('Codex'));
    assert.deepEqual(started, ['codex']);
    assert.equal($('.add-panel'), null, 'the panel closes once the terminal chat starts');
  } finally {
    await m.unmount();
  }
  // an existing chat moves to a terminal through the harness switch, not its + menu
  const m2 = await mountComposer({ threadId: 'c1' });
  try {
    await click($('[aria-label="Add files and more"]'));
    await settle();
    assert.equal(labels().includes('Start in a terminal'), false);
  } finally {
    await m2.unmount();
  }
});
