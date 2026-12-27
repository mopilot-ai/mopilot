// A running command's output is not read while the side pane is closed, what was read stays, and it is read once the pane opens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, B, TaskList, task, mount, click, setTasks, text } from './support/tasks-ui.ts';
import { PaneClosed } from '../src/lib/paneClosed.ts';
import { waitFor } from './support/waitFor.ts';

test('output waits for the pane to open', async () => {
  let reads = 0;
  B.setTaskOutputReaderResolver(() => async () => `read ${++reads}`);
  await setTasks('c', [task('sh', { command: 'tail -f log', description: null })]);
  const tree = (closed: boolean) => h(PaneClosed.Provider, { value: closed }, h(TaskList, { chatId: 'c' }));
  const view = await mount(tree(false));
  await click(view.$('.task-opener'));
  await waitFor(() => view.$('pre.task-output'), 'the output');
  await view.rerender(tree(true));
  const before = reads;
  assert.equal(text(view.$('pre.task-output')), `read ${before}`);
  await view.rerender(tree(false));
  await waitFor(() => reads === before + 1, 'one read on opening');
  await view.unmount();
});
