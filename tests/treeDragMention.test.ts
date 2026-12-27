// Dragging a file or folder from a file tree into the message box writes the @ mention typing makes; anything else drops as before.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { render } from './support/shell-panels-kit.ts';
import { installNativeStub } from './support/ports/native.ts';

installNativeStub({ fs: { pathForFile: (f: any) => f.path } });
let machine: { id: string } | null = null;
let pending = false;
mock.module('../src/lib/chatMachine.ts', { namedExports: { useChatMachine: () => ({ machine, pending }) } });
mock.module('../src/store/core.ts', { namedExports: { useStore: (pick: any) => pick({ threads: { t1: { cwd: '/repo' } } }) } });
mock.module('../src/store/projects.ts', { namedExports: { currentCwdForNewChat: () => '/new' } });
const { createElement: h, act } = await import('react');
const { useComposerDrop } = await import('../src/components/composer/useComposerDrop.ts');
const { treeDrag, readTreeDrag, TREE_DRAG_TYPE } = await import('../src/lib/treeDrag.ts');

const transfer = (files: { path: string }[] = []) => {
  const data: Record<string, string> = {};
  return {
    files,
    effectAllowed: '',
    get types() {
      return Object.keys(data);
    },
    setData: (type: string, value: string) => (data[type] = value),
    getData: (type: string) => data[type] ?? '',
  } as any;
};
const dragged = (path: string, isDir = false, on: string | null = null) => {
  const dataTransfer = transfer();
  treeDrag(path, isDir, on).onDragStart({ dataTransfer });
  return dataTransfer;
};
let value = '';
let caret: number | null = null;
let focused = 0;
const input = {
  current: {
    get value() {
      return value;
    },
    get caret() {
      return caret;
    },
    focus: () => focused++,
    replaceRange: (start: number, end: number, text: string) => (value = value.slice(0, start) + text + value.slice(end)),
  } as any,
};
beforeEach(() => {
  value = '';
  caret = null;
  machine = null;
  pending = false;
});

async function box(busy = false, threadId: string | null = 't1') {
  const added: string[][] = [];
  let api!: ReturnType<typeof useComposerDrop>;
  const Probe = () => {
    api = useComposerDrop({ threadId, busy, input, addFiles: (p) => added.push(p) });
    return null;
  };
  const v = await render(h(Probe));
  const drop = (dataTransfer: any) => act(async () => api.drop.onDrop({ preventDefault: () => {}, dataTransfer } as any));
  return { v, drop, added, api: () => api };
}

test('a tree row drops as the mention typing makes: at the caret, else at the end; names with spaces are quoted', async () => {
  const { drop, added, v } = await box();
  value = 'read';
  await drop(dragged('/repo/src/a.ts'));
  assert.equal(value, 'read @src/a.ts ');
  await drop(dragged('/repo/my docs', true));
  assert.equal(value, 'read @src/a.ts @"my docs/" ');
  caret = 0;
  await drop(dragged('/other/b.md'));
  assert.equal(value, '@/other/b.md read @src/a.ts @"my docs/" ');
  assert.ok(focused > 0);
  assert.deepEqual(added, []);
  await v.unmount();
});

test('a path of another machine, or a box that takes no input, changes nothing', async () => {
  const here = await box();
  await here.drop(dragged('/srv/a', false, 'box'));
  pending = true;
  const waiting = await box();
  await waiting.drop(dragged('/repo/a'));
  pending = false;
  await (await box(true)).drop(dragged('/repo/a'));
  await (await box(false, null)).drop(dragged('/new/c'));
  assert.equal(value, '@c ', 'the new-chat box reads the folder it will start in');
  value = '';
  assert.equal(value, '');
  machine = { id: 'box' };
  await (await box()).drop(dragged('/repo/a', false, 'box'));
  assert.equal(value, '@a ');
});

test('Finder files still attach, and the box shows it is a target while something is over it', async () => {
  const { drop, added, api } = await box();
  await drop(transfer([{ path: '/tmp/x.png' }, { path: '' }]));
  assert.deepEqual(added, [['/tmp/x.png']]);
  await act(async () => api().drop.onDragOver({ preventDefault: () => {} } as any));
  assert.equal(api().dragOver, true);
  await act(async () => api().drop.onDragLeave());
  assert.equal(api().dragOver, false);
  const t = transfer();
  assert.equal(readTreeDrag(t), null);
  t.setData(TREE_DRAG_TYPE, '');
  assert.equal(readTreeDrag(t), null);
});
