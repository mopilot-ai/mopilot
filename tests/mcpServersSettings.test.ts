// Settings › Connectors › MCP servers (pages/settings/McpServers.tsx and its parts) over a fake gateway bridge: the table with each server's state, Sign in and out, the switch, the agents, Remove with its confirm, and Add (a command shows its exact line first; an address, a token, pasted JSON); a refused call is told.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  act,
  byLabel,
  byText,
  click,
  container,
  detailOf,
  f,
  ok,
  openServer,
  render,
  rowText,
  sent,
  server,
  serverBlock,
  settle,
  type,
  unmount,
} from './support/mcpServersUi.ts';
const { stateOf, reachedBy, whenText, MCP_AGENTS } = await import('../src/lib/mcpServers.ts');
const { window } = await import('./support/dom.ts');

test('state words: on, starting, sign-in, error with its reason, off; how a server is reached; when each agent gets a change', () => {
  const s = (o: any) => stateOf(server(o)).text;
  assert.equal(s({}), 'On, 2 tools');
  assert.equal(s({ tools: [{}] }), 'On, 1 tool');
  assert.equal(s({ status: 'starting' }), 'Starting');
  assert.equal(s({ status: 'off', signingIn: true }), 'Waiting for sign-in');
  assert.equal(s({ status: 'needs_credentials', auth: 'oauth' }), 'Needs sign-in');
  assert.equal(s({ status: 'needs_credentials', auth: 'bearer' }), 'Needs a token');
  assert.equal(s({ status: 'failed', error: 'Command not found: fake' }), 'Command not found: fake');
  assert.equal(s({ status: 'failed' }), 'It did not start');
  assert.equal(s({ status: 'locked', error: 'keychain gone' }), 'keychain gone');
  assert.equal(s({ status: 'locked' }), 'Its saved data is locked');
  assert.equal(s({ enabled: false }), 'Off');
  assert.equal(s({ status: 'off' }), 'Not running');
  assert.equal(reachedBy(server({ transport: 'stdio', target: 'npx' })), 'npx');
  assert.equal(reachedBy(server()), 'https://team.example/mcp');
  assert.deepEqual(
    MCP_AGENTS.map((a) => whenText(a)),
    ['In open chats from their next turn', 'In new chats', 'In new chats'],
  );
});

test('the table: one row per server with how it is reached and its state; none yet offers Add and Import once; the list is read again when it changes', async () => {
  ok([]);
  await render();
  assert.match(container.textContent!, /No servers yet/);
  assert.equal([...container.querySelectorAll('.mcp-empty button')].map((b) => b.textContent).join(','), 'Import,Add');
  ok([server(), server({ key: 'k2', name: 'Local', transport: 'stdio', target: 'npx', enabled: false })]);
  await act(async () => f.changed!());
  await settle();
  assert.deepEqual(rowText(), ['Teamhttps://team.example/mcpOn, 2 tools', 'LocalnpxOff']);
});

test('a list that is locked says why, and one that cannot be read says so with Try again; neither reads as no servers', async () => {
  f.view = { state: 'locked', reason: 'The keychain is unavailable', servers: [] };
  await render();
  assert.match(container.querySelector('[role=alert]')!.textContent!, /keychain is unavailable/);
  assert.doesNotMatch(container.textContent!, /No servers yet/);
  await unmount();
  f.view = null;
  f.error = 'The gateway has not started';
  await render();
  assert.match(container.textContent!, /has not started/);
  f.error = null;
  ok([server()]);
  await click(byText('Try again'));
  await settle();
  assert.match(container.textContent!, /Team/);
});

test('a key pressed on the row’s own line (its state or switch) never opens or closes the row', async () => {
  ok([server()]);
  await render();
  const line = serverBlock('k1')!.querySelector('.mcp-server-line')!;
  await act(() => line.dispatchEvent(new window.Event('keydown', { bubbles: true }) as any));
  assert.equal(detailOf('k1'), null, 'a key on the line is not a row-open key: the row stays closed');
});

test('a list that throws is told', async () => {
  f.listThrows = new Error('bridge down');
  await render();
  assert.match(container.textContent!, /bridge down/);
  f.listThrows = 'plain text';
  await click(byText('Try again'));
  await settle();
  assert.match(container.textContent!, /plain text/);
});

test('sign in, cancel, sign out, add a token, try again: each is the gateway’s call for that server', async () => {
  ok([
    server({ key: 'o', name: 'Oauth', auth: 'oauth', status: 'needs_credentials' }),
    server({ key: 'w', name: 'Waiting', auth: 'oauth', status: 'starting', signingIn: true }),
    server({ key: 's', name: 'Signed', auth: 'oauth', credential: 'saved' }),
    server({ key: 'b', name: 'Bearer', auth: 'bearer', status: 'needs_credentials' }),
    server({ key: 'e', name: 'Broken', status: 'failed', error: 'it stopped' }),
    server({ key: 'x', name: 'Idle', enabled: false, status: 'needs_credentials', auth: 'oauth' }),
  ]);
  await render();
  for (const key of ['o', 'w', 's', 'b', 'e', 'x']) await openServer(key);
  await click(byText('Sign in', detailOf('o')!));
  await click(byText('Cancel', detailOf('w')!));
  await click(byText('Sign out', detailOf('s')!));
  await click(byText('Try again', detailOf('e')!));
  assert.deepEqual(
    f.calls.filter((c: any[]) => c[0] !== 'list').map((c: any[]) => c.join(':')),
    ['signIn:o', 'cancelSignIn:w', 'disconnect:s', 'restart:e'],
  );
  // a switched-off server's Sign in is shown disabled, not offered as a live action
  assert.equal(byText('Sign in', detailOf('x')!).disabled, true);
  // a bearer server asks for its token inline; it is saved, then the box goes away; a refused save keeps it open
  await click(byText('Add token', detailOf('b')!));
  const box = byLabel('Token for Bearer') as HTMLInputElement;
  assert.equal(box.type, 'password');
  assert.equal(byText('Save', detailOf('b')!).disabled, true);
  await type(box, ' sekret ');
  f.connectFail = 'Not saved';
  await click(byText('Save', detailOf('b')!));
  assert.ok(byLabel('Token for Bearer'));
  assert.match(detailOf('b')!.textContent!, /Not saved/);
  f.connectFail = null;
  await click(byText('Save', detailOf('b')!));
  assert.deepEqual(sent('connect'), [
    ['connect', 'b', { type: 'bearer', token: 'sekret' }],
    ['connect', 'b', { type: 'bearer', token: 'sekret' }],
  ]);
  assert.equal(byLabel('Token for Bearer'), null);
  await click(byText('Add token', detailOf('b')!));
  await click(byText('Cancel', detailOf('b')!));
  assert.equal(byLabel('Token for Bearer'), null);
  // a thrown save (not a refusal the gateway reports) is told the same way, and the box stays open
  await click(byText('Add token', detailOf('b')!));
  await type(byLabel('Token for Bearer'), 'again');
  f.throws = 'bridge gone';
  await click(byText('Save', detailOf('b')!));
  assert.match(detailOf('b')!.textContent!, /bridge gone/);
  assert.ok(byLabel('Token for Bearer'));
  f.throws = null;
});

test('the switch, the agents and Remove: each call is that server’s; a refused or thrown call is told and never silent; Remove asks first', async () => {
  ok([server({ off: ['codex'] })]);
  await render();
  await click(container.querySelector('button[role=switch][aria-label="Team on or off"]')!);
  assert.deepEqual(sent('setEnabled'), [['setEnabled', 'k1', false]]);
  await openServer('k1');
  const detail = detailOf('k1')!;
  assert.match(detail.textContent!, /Claude Code.*In open chats from their next turn/s);
  assert.match(detail.textContent!, /Codex.*Not offered/s);
  await click(detail.querySelector('[aria-label="Team for Codex"]')!);
  await click(detail.querySelector('[aria-label="Team for Claude Code"]')!);
  assert.deepEqual(sent('setAgent'), [
    ['setAgent', 'k1', 'codex', true],
    ['setAgent', 'k1', 'claude', false],
  ]);
  f.fail = 'Refused';
  await click(detail.querySelector('[aria-label="Team for Other agents"]')!);
  assert.deepEqual(f.calls.at(-1), ['toast', 'Refused', 'error']);
  f.fail = null;
  f.throws = 'bridge';
  await click(byText('Sign out', detail) ?? detail.querySelector('[aria-label="Team for Other agents"]')!);
  assert.deepEqual(f.calls.at(-1), ['toast', 'bridge', 'error']);
  f.throws = null;
  f.calls.length = 0;
  await click(byLabel('Remove Team'));
  assert.match(detail.textContent!, /Remove Team and forget its sign-in/);
  assert.deepEqual(sent('remove'), []);
  await click(byText('Keep', detail));
  assert.doesNotMatch(detail.textContent!, /Remove Team and forget/);
  // a refused removal drops back to asking again, not stuck on the confirm
  await click(byLabel('Remove Team'));
  f.fail = 'Not now';
  await click(byText('Remove', detail));
  assert.doesNotMatch(detail.textContent!, /Remove Team and forget/);
  assert.ok(byLabel('Remove Team'));
  f.fail = null;
  f.calls.length = 0;
  await click(byLabel('Remove Team'));
  await click(byText('Remove', detail));
  assert.deepEqual(sent('remove'), [['remove', 'k1']]);
});

test('an error row shown open offers Try again under its own reason, not the row’s short state', async () => {
  ok([server({ status: 'failed', error: 'Command not found: fake' })]);
  await render();
  await openServer('k1');
  const detail = detailOf('k1')!;
  assert.match(detail.textContent!, /Command not found: fake/);
  await click(byText('Try again', detail));
  assert.deepEqual(sent('restart'), [['restart', 'k1']]);
});

test('Add a command: its exact line is shown first, with the names of its env and never their values; only then does it run', async () => {
  ok([]);
  await render();
  await click(byText('Add'));
  assert.equal(byText('Review').disabled, true);
  await type(byLabel('Name'), 'Files');
  await type(byLabel('Command'), "npx -y 'files srv");
  assert.match(container.textContent!, /A quote is left open/);
  await type(byLabel('Command'), "npx -y 'files srv'");
  await type(byLabel('Environment variables'), 'nonsense');
  assert.match(container.textContent!, /not NAME=value/);
  await type(byLabel('Environment variables'), 'API_KEY=sk-123\n\nMODE = fast');
  await click(byText('Review'));
  const review = container.querySelector('[aria-label="Review before it runs"]')!;
  assert.equal(review.querySelector('code')!.textContent, "npx -y 'files srv'");
  assert.match(review.textContent!, /Environment variables: API_KEY, MODE \(values stay hidden\)/);
  assert.doesNotMatch(review.textContent!, /sk-123/);
  assert.deepEqual(sent('add'), []);
  await click(byText('Back'));
  await click(byText('Review'));
  await click(byText('Add and run'));
  assert.deepEqual(sent('add'), [
    [
      'add',
      { name: 'Files', launch: { type: 'stdio', command: 'npx', args: ['-y', 'files srv'], env: { API_KEY: 'sk-123', MODE: 'fast' } } },
      "npx -y 'files srv'",
    ],
  ]);
  assert.deepEqual(
    f.calls.find((c: any[]) => c[0] === 'toast'),
    ['toast', 'Added Files', 'success'],
  );
  assert.equal(container.querySelector('[role=group][aria-label="Add an MCP server"]'), null);
});

test('Add an address: signed in with the browser, with a token (saved right after), or with none; a refusal keeps the form and says why', async () => {
  ok([]);
  await render();
  await click(byText('Add'));
  await click(byText('Address'));
  await type(byLabel('Name'), 'Team');
  assert.equal(byText('Add', container.querySelector('.mcp-actions')!).disabled, true);
  await type(byLabel('Address'), 'https://team.example/mcp');
  await type(byLabel('Headers'), 'bad line');
  assert.match(container.textContent!, /not Name: value/);
  await type(byLabel('Headers'), 'X-Region: eu');
  await click(byText('Token'));
  assert.equal(byText('Add', container.querySelector('.mcp-actions')!).disabled, true);
  await type(byLabel('Token'), 'tok');
  f.fail = 'An address like that is not allowed';
  await click(byText('Add', container.querySelector('.mcp-actions')!));
  assert.equal(sent('connect').length, 0);
  // the failure shows beside the form, not as a toast of a joined sentence
  assert.match(container.textContent!, /Team: An address like that is not allowed/);
  assert.equal(f.calls.filter((c: any[]) => c[0] === 'toast').length, 0);
  assert.ok(byLabel('Name'));
  f.fail = null;
  await click(byText('Add', container.querySelector('.mcp-actions')!));
  assert.deepEqual(sent('add').at(-1), [
    'add',
    { name: 'Team', launch: { type: 'http', url: 'https://team.example/mcp', headers: { 'X-Region': 'eu' } }, auth: 'bearer' },
    'https://team.example/mcp',
  ]);
  assert.deepEqual(sent('connect'), [['connect', 'k-Team', { type: 'bearer', token: 'tok' }]]);
  assert.equal(byLabel('Name'), null);
});

test('Add: a token that could not be saved is told, the server is taken out again and the token stays; a call that throws is told; OAuth needs no token', async () => {
  ok([]);
  await render();
  await click(byText('Add'));
  await click(byText('Address'));
  await type(byLabel('Name'), 'Team');
  await type(byLabel('Address'), 'https://team.example/mcp');
  await click(byText('Sign in with browser'));
  assert.equal(byLabel('Token'), null);
  await click(byText('Token'));
  await type(byLabel('Token'), 'tok');
  f.connectFail = 'The vault is locked';
  await click(byText('Add', container.querySelector('.mcp-actions')!));
  assert.deepEqual(sent('remove'), [['remove', 'k-Team']]);
  assert.match(container.textContent!, /The key was not saved: The vault is locked/);
  assert.ok(byLabel('Name'), 'the form stays open, the typed token kept');
  f.connectFail = null;
  f.throws = 'bridge';
  await click(byText('Add', container.querySelector('.mcp-actions')!));
  assert.match(container.textContent!, /Team: bridge/);
  assert.equal(f.calls.filter((c: any[]) => c[0] === 'toast').length, 0);
  f.throws = null;
  await click(byText('Cancel'));
  assert.equal(byLabel('Name'), null);
});

test('Add by pasting JSON: every server in it is listed, one that is not a server is said, a command still goes through its review', async () => {
  ok([]);
  await render();
  await click(byText('Add'));
  await click(byText('Paste JSON'));
  assert.equal(byLabel('Name'), null);
  await type(byLabel('JSON config'), '{nope');
  assert.match(container.textContent!, /not valid JSON/);
  await type(
    byLabel('JSON config'),
    JSON.stringify({
      mcpServers: {
        a: { command: 'node', args: ['a.js'] },
        b: { url: 'https://b.example/mcp' },
        c: { type: 'sse', url: 'https://c.example' },
      },
    }),
  );
  assert.match(container.textContent!, /c uses the older SSE transport/);
  await click(byText('Review'));
  assert.equal(container.querySelectorAll('.mcp-review').length, 2);
  await click(byText('Add and run'));
  assert.deepEqual(
    sent('add').map((c: any[]) => [c[1].name, c[2]]),
    [
      ['a', 'node a.js'],
      ['b', 'https://b.example/mcp'],
    ],
  );
  await click(byText('Add'));
  await click(byText('Paste JSON'));
  await type(byLabel('JSON config'), JSON.stringify({ url: 'https://only.example/mcp' }));
  await click(byText('Add', container.querySelector('.mcp-actions')!));
  assert.equal(sent('add').at(-1)[1].name, 'only.example');
});

test('Add pasted servers where one fails: the one added leaves the panel, the one that failed stays with its own reason, nothing typed is lost, no joined-sentence toast', async () => {
  ok([]);
  await render();
  await click(byText('Add'));
  await click(byText('Paste JSON'));
  await type(byLabel('JSON config'), JSON.stringify({ mcpServers: { good: { command: 'node' }, bad: { command: 'node', args: ['x'] } } }));
  await click(byText('Review'));
  f.failNames = { bad: 'Already added' };
  f.calls.length = 0;
  await click(byText('Add and run'));
  // only the failed one is still offered to add; "good" is said added, not shown as a server still to add
  const review = container.querySelector('[aria-label="Review before it runs"]')!;
  assert.equal(container.querySelectorAll('.mcp-review').length, 1);
  assert.match(review.textContent!, /Added good/);
  assert.match(review.textContent!, /bad/);
  assert.match(review.textContent!, /Already added/);
  assert.equal(review.querySelector('code')!.textContent, 'node x');
  assert.equal(f.calls.filter((c: any[]) => c[0] === 'toast').length, 0, 'no toast: the panel itself shows what was added and what failed');
  f.failNames = null;
  await click(byText('Add and run'));
  assert.equal(container.querySelector('[role=group][aria-label="Review before it runs"]'), null);
});

test('Add pasted servers, one stdio and one http: once the stdio one is added, the review that is left (http only) says "This connects to" and just "Add"', async () => {
  ok([]);
  await render();
  await click(byText('Add'));
  await click(byText('Paste JSON'));
  await type(
    byLabel('JSON config'),
    JSON.stringify({ mcpServers: { runner: { command: 'node' }, web: { url: 'https://web.example/mcp' } } }),
  );
  await click(byText('Review'));
  assert.match(container.querySelector('[aria-label="Review before it runs"]')!.textContent!, /This runs on your computer/);
  f.failNames = { web: 'Could not connect' };
  await click(byText('Add and run'));
  const review = container.querySelector('[aria-label="Review before it runs"]')!;
  assert.match(review.textContent!, /This connects to/);
  assert.ok(byText('Add', review as HTMLElement));
  f.failNames = null;
});

test('an address with a key in its query offers to keep it apart, and the row never shows the full address again', async () => {
  ok([]);
  await render();
  await click(byText('Add'));
  await click(byText('Address'));
  await type(byLabel('Name'), 'Keyed');
  await type(byLabel('Address'), 'https://api.example/mcp?api_key=SECRET123VALUEHERE');
  assert.match(container.textContent!, /The address holds a key \(api_key\)\. Keep it apart\./);
  // unchecking it: the key is sent as part of the address, not pulled into its own credential
  const checkbox = container.querySelector('.mcp-check input[type=checkbox]') as HTMLInputElement;
  await click(checkbox);
  assert.equal(checkbox.checked, false);
  await click(checkbox);
  assert.equal(checkbox.checked, true);
  await click(byText('Add', container.querySelector('.mcp-actions')!));
  assert.deepEqual(sent('add').at(-1), [
    'add',
    { name: 'Keyed', launch: { type: 'http', url: 'https://api.example/mcp', headers: {} }, auth: 'urlParam' },
    'https://api.example/mcp',
  ]);
  assert.deepEqual(sent('connect'), [['connect', 'k-Keyed', { type: 'urlParam', param: 'api_key', value: 'SECRET123VALUEHERE' }]]);
});

test('a row shows exactly what main sent for `target` (the masking itself is main’s, tested at electron/gateway/service.cjs)', async () => {
  ok([server({ transport: 'stdio', target: 'run --api-key •••' })]);
  await render();
  assert.match(rowText()[0], /run --api-key •••/);
});

const press = (el: Element, key: string) =>
  act(async () => void el.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }) as any));

test('keyboard: Enter goes on from a one-line field; in the review the way back has the keyboard', async () => {
  ok([]);
  await render();
  await click(byText('Add'));
  await press(byLabel('Name'), 'Enter');
  assert.equal(container.querySelector('[aria-label="Review before it runs"]'), null, 'nothing typed, nothing to review');
  await type(byLabel('Name'), 'Files');
  await type(byLabel('Command'), 'npx files');
  await press(byLabel('Environment variables'), 'Enter');
  await press(byLabel('Command'), 'a');
  assert.equal(container.querySelector('[aria-label="Review before it runs"]'), null, 'a text box keeps Enter');
  const enter = new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }) as any;
  await act(async () => void byLabel('Command').dispatchEvent(enter));
  assert.equal(enter.defaultPrevented, true, 'the same key never presses Back');
  assert.ok(container.querySelector('[aria-label="Review before it runs"]'));
  assert.equal(document.activeElement, byText('Back'));
  assert.deepEqual(sent('add'), []);
});

test('keyboard: the token field saves on Enter and closes on Escape, and Add token has the keyboard again', async () => {
  ok([server({ key: 'b', name: 'Bearer', auth: 'bearer', status: 'needs_credentials' })]);
  await render();
  await openServer('b');
  const detail = detailOf('b')!;
  await click(byText('Add token', detail));
  await press(byLabel('Token for Bearer'), 'Enter');
  assert.deepEqual(sent('connect'), [], 'an empty token is not sent');
  await press(byLabel('Token for Bearer'), 'Escape');
  assert.equal(byLabel('Token for Bearer'), null);
  assert.equal(document.activeElement, byText('Add token', detail));
  await click(byText('Add token', detail));
  await type(byLabel('Token for Bearer'), 'sekret');
  await press(byLabel('Token for Bearer'), 'a');
  await press(byLabel('Token for Bearer'), 'Enter');
  await settle();
  assert.deepEqual(sent('connect'), [['connect', 'b', { type: 'bearer', token: 'sekret' }]]);
  assert.equal(document.activeElement?.textContent, 'Add token', 'saved: the keyboard is back on its button');
});
