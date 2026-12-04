// A local page in a browser tab: the address bar shows its path (Chinese names as text), Enter on it reloads, and a typed file: address never loads.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, change, clearRoot, fixture, input, setup, submit } from './support/browser-panel-ui/fixture';
import { displayHost, isLocalPage } from '../src/components/panels/browserPanel/auxiliary.tsx';

afterEach(() => clearRoot());
const URL_ = 'file:///Users/me/trip/%E4%B9%9D%E5%B7%9E%E8%A1%8C%E7%A8%8B.html';
const PATH = '/Users/me/trip/九州行程.html';

test('displayHost: a file: address is its decoded path, web addresses read as before', () => {
  assert.equal(displayHost(URL_), PATH);
  assert.equal(displayHost('https://www.example.com/a?b=1'), 'example.com');
  assert.equal(displayHost('http://localhost:3000/x'), 'localhost:3000/x');
  assert.equal(displayHost('file:///a/%E0%A4%A.html'), 'file:///a/%E0%A4%A.html');
  assert.equal(isLocalPage(URL_), true);
  assert.equal(isLocalPage('https://a.test/'), false);
});

test('the bar shows the page path, focused or not; Enter on it reloads and a typed address does not load a file', async () => {
  await setup({ tab: { url: URL_, title: 'x' } });
  fixture.guestUrl = URL_;
  assert.equal(input().value, PATH);
  await act(async () => void input().focus());
  assert.equal(input().value, PATH);
  fixture.calls.length = 0;
  await submit();
  assert.deepEqual(
    fixture.calls.filter((c: any) => c[0] === 'loadURL'),
    [['loadURL', URL_]],
  );
  fixture.calls.length = 0;
  await change('.browser-addr input', 'file:///etc/hosts');
  await submit();
  const loads = fixture.calls.filter((c: any) => c[0] === 'loadURL');
  assert.ok(loads.every((c: any) => !String(c[1]).startsWith('file:')));
  assert.equal(loads.length, 0);
});
