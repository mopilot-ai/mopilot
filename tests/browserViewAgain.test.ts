// A pane tab opened again after its window took it away (electron/capabilities/browser/views.cjs close and bind): an artifact's tab has the same id
// each time, so it gets a page; an agent's tab, or one whose page went by itself, does not come back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './support/browser-view-fixture.ts';

const url = 'https://claude.ai/artifact/1';

test('a tab the window closed gets a new page when it is opened again, at once or once the old page has gone', () => {
  const { views, sender } = setup();
  const first = views.bind('art', sender, { url });
  const old = views.entryOf(first.id);
  // the old page takes a moment to go
  const go = old.wc.close.bind(old.wc);
  old.wc.close = () => {};
  assert.equal(views.close('art'), true);
  const second = views.bind('art', sender, { url });
  assert.notEqual(second.id, first.id, 'not the page that is going');
  go();
  assert.equal(views.bind('art', sender, { url }).id, second.id, 'the old page takes nothing of the new one along');
  views.close('art');
  assert.equal(views.entryOf(second.id), null);
  assert.equal(typeof views.bind('art', sender, { url }).id, 'number');
});

test('a page that went by itself takes its tab along; the tab opened again after that gets a page', () => {
  const { views, sender } = setup();
  const { id } = views.bind('art', sender, { url });
  views.entryOf(id).wc.close();
  assert.deepEqual(views.bind('art', sender, { url }), { closed: true }, 'the window has not heard of it yet');
  assert.equal(views.close('art'), false, 'it takes the tab away: there is no page left to close');
  assert.equal(typeof views.bind('art', sender, { url }).id, 'number');
});

test('an agent’s tab never comes back as a page its agent does not know, whoever closed it', () => {
  const agentWc: any = { current: null };
  const { views, sender } = setup({ agentView: () => agentWc.current });
  for (const byWindow of [true, false]) {
    const tab = `agent-${byWindow}`;
    const page = views.create();
    agentWc.current = page.wc;
    assert.equal(views.bind(tab, sender, { chatId: 'c1', tabKey: 'k', url }).id, page.id);
    agentWc.current = null;
    if (byWindow) views.close(tab);
    else page.wc.close();
    // the window closes its tab then, in either order
    views.close(tab);
    assert.deepEqual(views.bind(tab, sender, { chatId: 'c1', tabKey: 'k', url }), { closed: true }, tab);
  }
});
