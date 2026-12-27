// The line New chat says under its greeting (mobile/src/presentation/newChatStatus.ts): what is still being read, a real cause, or nothing; and whose side is away while the computer cannot be reached.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const path = '../mobile/src/presentation/newChatStatus';
const { awayLine, newChatStatus } = await import(path);

const ready = { id: 'claude', label: 'Claude Code' };
const base = {
  start: { harnesses: [ready], projects: [], caps: {} },
  error: null,
  where: { remote: false, machine: null, harnesses: [ready] },
  busy: false,
  uploading: false,
  harness: 'claude',
  options: { permissions: [] },
  optionsError: null,
  permission: null,
};

test('while the computer cannot be reached the line says whose side is away and what comes next, as one sentence each', () => {
  assert.equal(awayLine({ name: 'Studio', line: 'Reconnecting…' }), 'Reconnecting… You can start this chat once it is back.');
  assert.equal(awayLine({ name: 'Studio', line: 'Studio · Asleep' }), 'Studio · Asleep. You can start this chat once it is back.');
  assert.equal(awayLine({ name: 'Studio', line: null }), 'Studio is not connected. You can start this chat once it is back.');
});

test('before the computer has answered it loads; a computer with no agent, or whose answer failed, says so', () => {
  assert.match(newChatStatus({ ...base, start: { ...base.start, harnesses: [] } }), /No agent is ready on your computer/);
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
