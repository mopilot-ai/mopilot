// Each chat of the phone's stack takes its own header (#6229): a covered chat keeps its title and Back label while another is on top, and the object and callbacks keep their identity so the chat screen is not drawn again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';

const hookPath = '../mobile/src/useChatStackProps';
const { useChatStackProps } = await import(hookPath);

test('A: a covered chat keeps its own header, and unchanged props keep their identity', async () => {
  const calls: string[] = [];
  const chats = [
    { id: 'parent', title: 'Parent', harness: 'claude', hostId: 'h1' },
    { id: 'child', title: 'Child' },
  ];
  const runtime = { direct: { chat: { titleOf: (id: string) => `asked ${id}`, hostOf: () => 'h2' } } };
  let held: any;
  let props: any = { chat: 'child', trail: ['parent'], online: true };
  // the app's are state setters, the same for good
  const setReviewing = (on: boolean) => calls.push(`review:${on}`);
  const setMirror = (screen: string | null) => calls.push(`mirror:${screen}`);
  function Probe() {
    held = useChatStackProps({
      runtime,
      chats,
      ...props,
      setReviewing,
      setMirror,
      forget: (id: string) => calls.push(`forget:${id}`),
      close: () => calls.push('close'),
      refresh: () => calls.push('refresh'),
      openPage: (page: string) => calls.push(`settings:${page}`),
    });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  const draw = () => act(async () => root.render(createElement(Probe)));
  await draw();
  const parent = held.navFor('parent');
  const child = held.navFor('child');
  assert.equal(parent.title, 'Parent', 'the covered chat is named for itself');
  assert.equal(parent.backLabel, undefined);
  assert.equal(parent.hostId, 'h1');
  assert.equal(child.title, 'Child');
  assert.equal(child.backLabel, 'Back to Parent');
  assert.equal(child.hostId, 'h2');
  assert.equal(held.navFor('new').title, 'asked new', 'a chat the list does not hold yet');
  const { back, changed, where } = held;
  const archived = held.archivedOf('child');
  await draw();
  assert.equal(held.navFor('child'), child, 'the same object while its fields hold');
  assert.equal(held.back, back);
  assert.equal(held.changed, changed);
  assert.equal(held.where, where);
  assert.equal(held.archivedOf('child'), archived);
  child.review();
  child.terminal();
  back();
  changed();
  where('computer:p');
  archived();
  assert.deepEqual(calls, [
    'review:true',
    'mirror:null',
    'review:false',
    'mirror:terminal',
    'close',
    'refresh',
    'settings:computer:p',
    'forget:child',
    'close',
    'refresh',
  ]);
  props = { chat: 'parent', trail: [], online: false };
  await draw();
  assert.equal('review' in held.navFor('child'), false, 'Changes and Terminal need the computer');
  assert.notEqual(held.navFor('child'), child);
  await act(async () => root.unmount());
});
