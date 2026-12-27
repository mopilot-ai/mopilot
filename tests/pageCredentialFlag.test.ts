// The sign-in line's source (CM-X53): the page agent's tree read reports whether it walked a password or one-time-code field, and HostPage.readPage
// carries that up from any frame, for a read of the whole page only. No extra page call is made for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { box, css, doc, load, run } from './support/page-agent/fixture.ts';
import { drive, setup, framedTab } from './support/browser-host-kit.ts';

/** Whether a tree read of `html` (its inputs shown, as a browser lays them out) reports a credential field. */
const flag = (html: string, args: any = { filter: 'all' }) => {
  load(html);
  for (const el of doc.querySelectorAll('input')) box(el, 0, 0);
  return run('tree', args).credential;
};

test('tree: a password, one-time-code or password-named field that is shown is a credential field; a text field, a hidden one and a read of one part are not', () => {
  assert.equal(flag('<input type=password>'), true);
  assert.equal(flag('<input type=text autocomplete="one-time-code">'), true);
  assert.equal(flag('<input autocomplete="username current-password">'), true);
  assert.equal(flag('<input type=text><button>Go</button>'), false);
  load('<input type=password>'); // no box: display none, here or around it
  assert.equal(run('tree', { filter: 'all' }).credential, false);
  flag('<input type=text id=u><input type=password>');
  const ref = /\[(ref_\d+)\]/.exec(run('tree', { filter: 'all' }).lines.join('\n'))?.[1];
  assert.ok(ref);
  assert.equal(run('tree', { filter: 'all', ref }).credential, false);
});

test('tree: a password field in a closed dialog, or a decoy for autofill, is no credential field: hidden by style, or transparent up to a shadow host', () => {
  const html = '<div id=dialog><input type=password id=p></div>';
  assert.equal(flag(html), true);
  const shown = () => run('tree', { filter: 'all' }).credential;
  css(doc.getElementById('p'), { visibility: 'hidden' });
  assert.equal(shown(), false);
  flag(html);
  css(doc.getElementById('dialog'), { opacity: '0.5' });
  assert.equal(shown(), true, 'fading in');
  css(doc.getElementById('dialog'), { opacity: '0' });
  assert.equal(shown(), false);
  load('<div id=host></div>');
  const root = doc.getElementById('host').attachShadow({ mode: 'open' });
  root.innerHTML = '<input type=password>';
  box(root.querySelector('input'), 0, 0);
  assert.equal(shown(), true);
  css(doc.getElementById('host'), { opacity: '0' });
  assert.equal(shown(), false);
});

test('readPage: a credential field in the page or any frame it reads, but not in a read of one element', async (t) => {
  const h = setup(t);
  const tab = framedTab(t, h);
  const frames = (inFrame: boolean, top: boolean) => (args: any, s?: string) =>
    s ? { lines: ['- textbox "Code"'], credential: inFrame } : { lines: ['- main', '\u0001FRAME ref_10 1\u0001'], credential: top };
  tab.wc.ops.tree = frames(false, false);
  assert.equal((await drive(t, h.tabs.readPage(tab))).credential, false);
  tab.wc.ops.tree = frames(false, true);
  assert.equal((await drive(t, h.tabs.readPage(tab))).credential, true);
  tab.wc.ops.tree = frames(true, false);
  assert.equal((await drive(t, h.tabs.readPage(tab))).credential, true);
  tab.noteRefs(['[ref_11]'], 'F1');
  tab.wc.ops.tree = () => ({ lines: ['- link [ref_11]'], credential: true });
  assert.equal((await drive(t, h.tabs.readPage(tab, { ref: 'ref_11' }))).credential, false);
});
