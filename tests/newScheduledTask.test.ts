// "Add scheduled task…" from a chat reaches the Scheduled page even when the page loads after the click.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { onNewScheduledTask, requestNewScheduledTask } from '../src/lib/newScheduledTask';

test('a request made before the page mounts is taken as it mounts, once', () => {
  const g = globalThis as any;
  const saved = g.window;
  g.window = new EventTarget();
  try {
    const got: string[] = [];
    requestNewScheduledTask({ threadId: 't1', cwd: '/w', name: 'first' });
    const off = onNewScheduledTask((t) => got.push(t.name));
    assert.deepEqual(got, ['first']);
    requestNewScheduledTask({ threadId: 't1', cwd: '/w', name: 'second' });
    assert.deepEqual(got, ['first', 'second']);
    off();
    requestNewScheduledTask({ threadId: 't1', cwd: '/w', name: 'third' });
    onNewScheduledTask((t) => got.push(t.name))();
    assert.deepEqual(got, ['first', 'second', 'third']);
    // a page that never came: the request is not sprung on a much later visit
    requestNewScheduledTask({ threadId: 't1', cwd: '/w', name: 'stale' });
    const now = Date.now();
    mock.method(Date, 'now', () => now + 60_000);
    onNewScheduledTask((t) => got.push(t.name))();
    assert.deepEqual(got, ['first', 'second', 'third']);
  } finally {
    g.window = saved;
  }
});
