// MoMo's home buttons the bug bash of 2026-12-26 found dead or untrue: the first run's picked machine, a line's Edit, Connect once connected, and a refused setting.
import './support/tz-la.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  act,
  createElement,
  createFixtureSeam,
  createRoot,
  fixtureView,
  flush,
  MomoHomePage,
  mount,
  NOW,
  resetMomoHomeStore,
  scenarioView,
  setMomoHomeSeam,
  window,
} from './support/momoHomeRig.ts';
import type { MomoView } from '../shared/momoView.ts';

/** Mounts `tab` over a view of the test's own; `set` plays what the home sends next. */
async function mountView(view: MomoView, tab: 'chat' | 'notes' | 'rules' = 'chat') {
  const seam = createFixtureSeam(view, () => NOW);
  setMomoHomeSeam(seam);
  resetMomoHomeStore();
  const host = window.document.createElement('div');
  window.document.body.appendChild(host as any);
  const root = createRoot(host as any);
  await act(async () => root.render(createElement(MomoHomePage, { tab, now: NOW })));
  await flush();
  const body = window.document.body as any;
  const btn = (label: string) => [...body.querySelectorAll('button')].find((b: any) => b.textContent.trim() === label) as any;
  return {
    body,
    btn,
    text: () => body.textContent as string,
    click: async (label: string) => {
      await act(async () => btn(label).click());
      await flush();
    },
    set: async (f: (v: MomoView) => MomoView) => {
      await act(async () => seam.script(f));
      await flush();
    },
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
      body.innerHTML = '';
    },
  };
}

test('first run: a machine that comes online is picked, and with none to pick there is no button without a name', async () => {
  const first = scenarioView('first-run');
  const none = {
    ...first,
    home: {
      ...first.home,
      machines: first.home.machines.map((m) => ({
        ...m,
        status: 'not-set-up' as const,
      })),
    },
  };
  const m = await mountView(none);
  assert.equal(
    [...m.body.querySelectorAll('button')].filter((b: any) => b.textContent.startsWith('Continue with')).length,
    0,
    'no nameless Continue',
  );
  await m.set((v) => ({
    ...v,
    home: {
      ...v.home,
      machines: v.home.machines.map((x) => (x.machineId === 'this-mac' ? { ...x, status: 'online' } : x)),
    },
  }));
  assert.ok(m.btn('Continue with This Mac'));
  assert.equal(m.body.querySelector('[role=radio][aria-checked=true]').getAttribute('tabindex'), '0');
  await m.close();
});

test('Edit starts from the line as the home has it now, not as it was when the note was opened', async () => {
  const m = await mountView(fixtureView(), 'notes');
  await m.set((v) => ({
    ...v,
    notes: v.notes.map((n) => ({
      ...n,
      lines: n.lines.map((l) => (l.id === 'l-3' ? { ...l, text: 'Raj left in June' } : l)),
    })),
  }));
  const card = [...m.body.querySelectorAll('li')].find((li: any) => li.textContent.includes('Raj left in June')) as any;
  await act(async () => ([...card.querySelectorAll('button')].find((b: any) => b.textContent === 'Edit') as any).click());
  assert.equal(m.body.querySelector('textarea[aria-label="Edit line"]').value, 'Raj left in June');
  await m.close();
});

test('empty Notes offer Connect only while Google is not connected', async () => {
  const connected = await mountView(scenarioView('empty'), 'notes');
  assert.equal(connected.btn('Connect Gmail and Calendar'), undefined);
  assert.ok(connected.text().includes('MoMo writes down what it learns.'));
  await connected.close();
  const empty = scenarioView('empty');
  const off = await mountView({ ...empty, home: { ...empty.home, sources: [] } }, 'notes');
  await off.click('Connect Gmail and Calendar');
  assert.equal(off.btn('Connect Gmail and Calendar'), undefined, 'the fixture home went on to the setup step');
  await off.close();
});

test('a time the home refuses goes back to the saved one', async () => {
  const m = await mount(null, 'rules', 'MoMo isn’t running on this machine right now.');
  const time = () => m.body.querySelector('input[type=time]') as any;
  await m.type('input[type=time]', '09:30');
  await flush();
  assert.ok(m.text().includes('MoMo isn’t running on this machine right now.'));
  assert.equal(time().value, '08:00');
  await m.close();
});

test('two settings changed one after the other both reach the home, each once', async () => {
  const seam = createFixtureSeam(fixtureView(), () => NOW);
  const sent: unknown[] = [];
  let answer: () => void = () => {};
  seam.act = (a) => {
    sent.push(a.type === 'settings.set' ? a.patch : a);
    return new Promise((done) => (answer = () => done({ ok: true })));
  };
  setMomoHomeSeam(seam);
  resetMomoHomeStore();
  const host = window.document.createElement('div');
  window.document.body.appendChild(host as any);
  const root = createRoot(host as any);
  await act(async () => root.render(createElement(MomoHomePage, { tab: 'rules', now: NOW })));
  await flush();
  const [brief, from] = [...(window.document.body as any).querySelectorAll('input[type=time]')];
  const type = async (el: any, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(el, value);
      el.dispatchEvent(new window.Event('input', { bubbles: true }));
      el.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    await flush();
  };
  await type(brief, '07:15');
  await act(async () => brief.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true })));
  await type(from, '23:00');
  assert.deepEqual(sent, [{ briefTime: '07:15' }], 'the second waits for the first');
  await act(async () => answer());
  await flush();
  assert.deepEqual(sent, [{ briefTime: '07:15' }, { quietFrom: '23:00' }]);
  await act(async () => answer());
  await act(async () => root.unmount());
  host.remove();
});

test('a form drawn again leaves the keyboard where the person has put it', async () => {
  const at = () => window.document.activeElement as any;
  const press = async (el: any) => {
    el.focus();
    await act(async () => el.click());
    await flush();
  };
  const rules = await mountView(fixtureView(), 'rules');
  await rules.click('Add a rule');
  const form = rules.body.querySelector('form[aria-label="Add a rule"]');
  assert.equal(at(), form.querySelector('input'), 'it opens in its first field');
  const then = form.querySelector('select');
  then.focus();
  await act(async () => {
    then.value = then.options[1].value;
    then.dispatchEvent(new (window as any).Event('change', { bubbles: true }));
  });
  assert.equal(at(), then);
  await rules.close();

  const notes = await mountView(fixtureView(), 'notes');
  const why = [...notes.body.querySelectorAll('li')].flatMap((li: any) => {
    const named = (text: string) => [...li.querySelectorAll('button')].find((b: any) => b.textContent.trim() === text) as any;
    return named('Edit') && named('Why MoMo thinks this') ? [named] : [];
  })[0];
  await press(why('Edit'));
  assert.equal(at(), notes.body.querySelector('textarea[aria-label="Edit line"]'));
  await press(why('Why MoMo thinks this'));
  assert.equal(at(), why('Why MoMo thinks this'));
  await notes.close();

  // the edit box of an approval, while a message is written below it and the home sends the card anew
  const chat = await mountView(fixtureView());
  await chat.click('Edit');
  assert.equal(at(), chat.body.querySelector('textarea[aria-label="Message"]'));
  const message = window.document.body.appendChild(window.document.createElement('textarea') as any) as any;
  message.focus();
  await chat.set((v) => ({
    ...v,
    chat: v.chat.map((row: any) => (row.approval ? { ...row, approval: { ...row.approval, title: `${row.approval.title} now` } } : row)),
  }));
  assert.match(chat.text(), / now/);
  assert.equal(at(), message);
  await chat.close();
});
