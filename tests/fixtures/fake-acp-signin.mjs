// The fake ACP agent's sign-ins (tests/fixtures/fake-acp-agent.mjs): the auth methods it lists, the terminal login
// they may point at, authenticate, and a browser sign-in that waits until the user finishes.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import process from 'node:process';
import { waitForAcpLoginRelease } from './acp-login-gate.mjs';

/** `--login <state dir>`: the terminal login a harness's authMethods point at (terminalLogin); exits once signed in. */
export async function terminalLogin(argv) {
  if (argv[2] !== '--login') return;
  await waitForAcpLoginRelease(argv[3]);
  fs.mkdirSync(argv[3], { recursive: true });
  fs.writeFileSync(path.join(argv[3], 'authed'), '');
  process.stdout.write('Logged in.\n');
  process.exit(0);
}

/** initialize's authMethods: a terminal-auth method running this agent with --login (terminalLogin), or the profile's. */
export const authMethods = (profile, state) =>
  profile.terminalLogin
    ? [
        {
          id: 'terminal',
          name: 'Log in in terminal',
          // as a real agent names itself: its own binary when the fixture gives one (MoPilot runs no other program)
          _meta: {
            'terminal-auth': process.env?.FAKE_ACP_BIN
              ? { command: process.env.FAKE_ACP_BIN, args: ['--login', state], label: 'fake login' }
              : { command: process.execPath, args: [process.argv[1], '--login', state], label: 'fake login' },
          },
        },
      ]
    : (profile.authMethods ?? []);

/** Whether session/new may go: needsAuth refuses it until $FAKE_ACP_STATE/authed exists. */
export const authed = (profile, state) => !profile.needsAuth || (state && fs.existsSync(path.join(state, 'authed')));

/**
 * authenticate: signs in ($FAKE_ACP_STATE/authed). With browserLogin it first waits like a browser sign-in, until
 * $FAKE_ACP_STATE/browser-ok exists (signed in) or browser-fail does (fails with its text as the agent's message).
 */
export async function authenticate(profile, state) {
  // profile.keyEnv: a key sign-in, taken only when the variable holds profile.keyValue
  if (profile.keyEnv && process.env[profile.keyEnv] !== profile.keyValue) throw new Error('The key was refused');
  const at = (f) => path.join(state ?? '.', f);
  // a headless CLI prints its link and device code on stderr
  if (profile.browserLogin && !profile.splitLink) {
    const device = 'Open https://login.example.test/device and enter code ABCD-1234\n';
    const flood = Array.from({ length: 12 }, (_, i) => `https://login.example.test/n${i}`).join(' ');
    for (const line of ['Starting login\n', device, device, `${flood}\n`]) process.stderr?.write?.(line);
  }
  if (profile.splitLink) {
    // a link cut in two writes, and a full stop after it
    process.stderr?.write?.('Go to https://login.example.test/sp');
    await new Promise((r) => setTimeout(r, 40));
    process.stderr?.write?.('lit?x=1. Then enter code WXYZ-9876\nmore');
    await new Promise((r) => setTimeout(r, 40));
    process.stderr?.write?.(' text\n');
  }
  // agy's way (profile.loopbackLogin): a link whose redirect is a loopback address, and a listener there that finishes the sign-in when the redirect reaches it with the link's `state`
  if (profile.loopbackLogin) {
    const state = 'ST-FAKE-1';
    /** @type {string | null} */
    let got = null;
    const server = http.createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://localhost');
      const ok = u.pathname === '/auth/callback' && u.searchParams.get('state') === state && u.searchParams.has('code');
      if (ok) got = u.searchParams.get('code');
      res.writeHead(ok ? 200 : 400).end();
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
    const redirect = encodeURIComponent(`http://localhost:${/** @type {any} */ (server.address()).port}/auth/callback`);
    process.stderr?.write?.(
      `Open https://accounts.example.test/o/oauth2/auth?response_type=code&code_challenge=fake&redirect_uri=${redirect}&state=${state}\n`,
    );
    while (got === null) {
      if (fs.existsSync(at('browser-fail'))) throw new Error(fs.readFileSync(at('browser-fail'), 'utf8').trim());
      await new Promise((r) => setTimeout(r, 25));
    }
    server.close();
    if (state) {
      fs.mkdirSync(at('.'), { recursive: true });
      fs.writeFileSync(at('authed'), '');
    }
    return {};
  }
  while (profile.browserLogin && !fs.existsSync(at('browser-ok'))) {
    if (fs.existsSync(at('browser-fail'))) throw new Error(fs.readFileSync(at('browser-fail'), 'utf8').trim());
    await new Promise((r) => setTimeout(r, 50));
  }
  if (state) {
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(path.join(state, 'authed'), '');
  }
  return {};
}
