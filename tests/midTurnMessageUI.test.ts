// A message sent while a turn runs splits its work in place, as Claude Desktop shows it: work before, the message, work after.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chat, view, render, turn, user, reply } from './support/thread-view/fixture.ts';

const cmd = (id: string, command: string) => ({ type: 'commandExecution', id, command, status: 'completed', aggregatedOutput: 'ok' });

test('a finished turn with a message sent mid-turn keeps its work in view around the message, with nothing to fold', async () => {
  chat([
    turn('t', [
      user('u', 'Run the checks'),
      cmd('a', 'npm test'),
      user('mid', 'Also run lint'),
      cmd('b', 'npm run lint'),
      reply('r', 'Both pass.'),
    ]),
  ]);
  const v = await render(view());
  const header = v.$('.worked-for')!;
  assert.match(header.textContent ?? '', /^Worked/);
  assert.equal(header.querySelector('svg'), null, 'no chevron: the work does not fold');
  const work = v.$('.work')!;
  const order = Array.from(work.querySelectorAll('.step-text, .user-bubble')).map((n) => n.textContent?.trim());
  assert.deepEqual(order, ['Ran npm test', 'Also run lint', 'Ran npm run lint']);
  // a click on the header leaves the work where it is
  header.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  assert.equal(v.$$('.user-bubble').length, 2);
  assert.equal(v.$$('.work .step-text').length, 2);
  await v.unmount();
});

test('a finished turn with only its opening message still folds its work under the header', async () => {
  chat([turn('t', [user('u', 'Run the checks'), cmd('a', 'npm test'), cmd('b', 'npm run lint'), reply('r', 'Both pass.')])]);
  const v = await render(view());
  assert.notEqual(v.$('.worked-for svg'), null, 'a chevron to unfold');
  assert.equal(v.$$('.work .step-text').length, 0);
  await v.unmount();
});
