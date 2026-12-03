// The line New chat says under its greeting (mobile/src/presentation/newChatStatus.ts): a machine picked before the Mac has listed its machines waits; causes about this Mac do not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const path = '../mobile/src/presentation/newChatStatus';
const { newChatStatus } = await import(path);

const ready = { id: 'claude', label: 'Claude Code' };
const base = {
  start: { harnesses: [ready], projects: [], caps: {} },
  error: null,
  where: { loading: false, remote: false, machine: null, harnesses: [ready] },
  busy: false,
  uploading: false,
  harness: 'claude',
  options: { permissions: [] },
  optionsError: null,
  permission: null,
};

test('a machine picked while the Mac has not listed its machines says it loads; a cause about this Mac still shows', () => {
  assert.equal(newChatStatus({ ...base, where: { ...base.where, loading: true } }), 'Loading options from your computer…');
  assert.match(
    newChatStatus({ ...base, start: { ...base.start, harnesses: [] }, where: { ...base.where, loading: true } }),
    /No agent is ready on your computer/,
  );
  assert.equal(newChatStatus({ ...base, start: null }), 'Loading options from your computer…');
  assert.match(newChatStatus({ ...base, start: null, error: 'x' }), /Could not load/);
});

test('once the machines are known, an offline machine and one with no agent ready say their real cause', () => {
  const where = (status: string) => ({ ...base.where, remote: true, machine: { name: 'Box', status }, harnesses: [] });
  assert.equal(newChatStatus({ ...base, where: where('offline') }), 'Box is offline.');
  assert.equal(newChatStatus({ ...base, where: where('online') }), 'No agent is ready on Box.');
});

test('then what is in flight, and the permission cause', () => {
  assert.equal(newChatStatus({ ...base, busy: true }), 'Starting…');
  assert.match(newChatStatus({ ...base, uploading: true }), /uploads/);
  assert.equal(newChatStatus({ ...base, options: null }), 'Loading models…');
  assert.match(newChatStatus({ ...base, options: { permissions: [{}] } }), /No permission is open/);
  assert.equal(newChatStatus(base), null);
});
