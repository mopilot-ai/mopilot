// A composer draft that ends in a newline (a quote waiting for the words under it) is drawn with a node after it, so the browser can hold the caret there; the node is no part of the words, and goes once nothing ends in a newline. With `chat.replyToMessage` off the editor is drawn as before.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';

const flag = { on: true };
installNativeStub({ flags: { isEnabled: (key: string) => key === 'chat.replyToMessage' && flag.on } });
mock.module('../src/components/markdown/SkillLink.tsx', { namedExports: { openSkill: () => {} } });
mock.module('../src/session/open.ts', { namedExports: { openPath: () => {} } });
const { act, createElement, createRef } = await import('react');
const { createRoot } = await import('react-dom/client');
const { ComposerInput } = await import('../src/components/composer/ComposerInput.tsx');

test('the placeholder follows a trailing newline only, and the words read as they are', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const ref = createRef<any>();
  const draw = (value: string) =>
    act(async () =>
      root.render(
        createElement(ComposerInput, {
          ref,
          value,
          attachments: [],
          placeholder: 'Do anything',
          disabled: false,
          hidden: false,
          onChange() {},
          onKeyDown() {},
          onPaste() {},
          onSelect() {},
        }),
      ),
    );
  const placeholder = () => ref.current.querySelector('br[data-composer-placeholder]');
  await draw('> quoted\n\n');
  assert.equal(ref.current.lastChild, placeholder());
  assert.equal(ref.current.value, '> quoted\n\n');
  await draw('> quoted\n\nwords');
  assert.equal(placeholder(), null);
  await draw('');
  assert.equal(placeholder(), null);
  await act(async () => root.unmount());
  host.remove();
});

test('with Reply off, a draft ending in a newline is drawn as plain text, with no node added by a render or an edit', async () => {
  flag.on = false;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const ref = createRef<any>();
  await act(async () =>
    root.render(
      createElement(ComposerInput, {
        ref,
        value: '> quoted\n\n',
        attachments: [],
        placeholder: 'Do anything',
        disabled: false,
        hidden: false,
        onChange() {},
        onKeyDown() {},
        onPaste() {},
        onSelect() {},
      }),
    ),
  );
  const box = ref.current as HTMLElement;
  assert.equal(box.innerHTML, '&gt; quoted\n\n');
  await act(async () => box.dispatchEvent(new Event('input', { bubbles: true })));
  assert.equal(box.innerHTML, '&gt; quoted\n\n');
  await act(async () => root.unmount());
  host.remove();
  flag.on = true;
});

test('an edit in the browser that leaves a newline at the end holds it again, since no render of ours follows', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const ref = createRef<any>();
  const said: string[] = [];
  let value = '> quoted\n\n';
  const draw = () =>
    root.render(
      createElement(ComposerInput, {
        ref,
        value,
        attachments: [],
        placeholder: 'Do anything',
        disabled: false,
        hidden: false,
        onChange(next: string) {
          said.push(next);
          value = next;
          draw();
        },
        onKeyDown() {},
        onPaste() {},
        onSelect() {},
      }),
    );
  await act(async () => draw());
  const box = ref.current as HTMLElement;
  const edit = async (text: string) => {
    // what a browser edit leaves: the words changed in place, and no node of ours after them
    box.querySelector('br[data-composer-placeholder]')?.remove();
    box.textContent = text;
    await act(async () => box.dispatchEvent(new Event('input', { bubbles: true })));
  };
  await edit('> quotes\n\n');
  assert.equal(said.at(-1), '> quotes\n\n');
  assert.ok(box.lastElementChild?.hasAttribute('data-composer-placeholder'));
  await edit('> quotes\n');
  assert.equal(box.querySelectorAll('br[data-composer-placeholder]').length, 1);
  await edit('> quotes');
  assert.equal(box.querySelector('br[data-composer-placeholder]'), null);
  await act(async () => root.unmount());
  host.remove();
});
