// Settings → About, the update channel: which ones an account is offered, what a pick saves, and the sign-in a channel waits for.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  calls,
  ctl,
  responses,
  resetCtl,
  defaultState,
  useStore,
  render,
  click,
  text,
  button,
  row,
  pick,
  options,
  lastPrefs,
  toggle,
} from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { Settings } = await import('../src/components/pages/Settings.tsx');

const section = (s: string) => render(h(Settings, { section: s }));
beforeEach(() => {
  resetCtl();
  useStore.setState(defaultState(), true);
});

test('auto update and the update channel write prefs; an account is offered only the channels it gets', async () => {
  const shown = async (user: any, updateChannel: string, use?: (host: HTMLElement) => Promise<void>) => {
    ctl.mopilotUser = user;
    ctl.mopilot = { signedIn: !!user };
    useStore.setState({ prefs: { ...useStore.getState().prefs, updateChannel } });
    const { host, unmount } = await section('about');
    const channel = [...host.querySelectorAll('.settings-row')].some((r) => r.textContent?.includes('Update channel'));
    const said = channel ? [text(row(host, 'Update channel').querySelector('.select-btn'))] : [];
    if (channel) {
      await click(row(host, 'Update channel').querySelector('.select-btn')!);
      said.push(...options(row(host, 'Update channel')));
    }
    await use?.(host);
    await unmount();
    return said;
  };
  assert.deepEqual(await shown({ internal: true }, 'dogfood'), ['Dogfood', 'Stable', 'Beta', 'Dogfood']);
  const stable = async (host: HTMLElement) => {
    await pick(row(host, 'Update channel'), 'Stable');
    assert.deepEqual(lastPrefs(), { updateChannel: 'stable' });
    await toggle(host, 'Update automatically');
    assert.deepEqual(lastPrefs(), { autoUpdate: false });
  };
  assert.deepEqual(await shown({ features: ['beta'] }, 'beta', stable), ['Beta', 'Stable', 'Beta']);
  // one channel is nothing to pick: an account that was not invited, and nobody signed in
  assert.deepEqual(await shown({ features: [] }, 'stable'), []);
  assert.deepEqual(await shown(null, 'stable'), []);
  // an invitation that ended leaves the way back to Stable, and says why Beta does not come
  const ended = async (host: HTMLElement) => {
    assert.equal(text(row(host, 'Update channel').querySelector('.settings-row-desc')), 'This account gets Stable updates only');
    await pick(row(host, 'Update channel'), 'Stable');
    assert.deepEqual(lastPrefs(), { updateChannel: 'stable' });
  };
  assert.deepEqual(await shown({ features: [] }, 'beta', ended), ['Beta', 'Stable', 'Beta']);
  // signed out, the channel picked while signed in stays, to be left or signed in for
  assert.deepEqual(await shown(null, 'dogfood'), ['Dogfood', 'Stable', 'Dogfood']);
});

test('signed out with Dogfood or Beta chosen, the version row offers the sign-in instead of calling the app up to date', async () => {
  useStore.setState({ prefs: { ...useStore.getState().prefs, updateChannel: 'dogfood' } });
  const checkedAt = Date.UTC(2026, 0, 1, 12);
  const shown = async (update: any, mopilot: any, use?: (version: HTMLElement) => Promise<void>) => {
    ctl.update = { version: '1.0.0', ...update };
    ctl.mopilot = mopilot;
    calls.length = 0;
    const { host, unmount } = await section('about');
    const version = row(host, 'Version');
    const said = text(version.querySelector('.settings-row-desc'));
    await use?.(version);
    await unmount();
    return said;
  };
  const press = (name: string) => (version: HTMLElement) => click(button(version, name));
  const asked = () => calls.filter(([call]) => call === 'toast' || String(call).startsWith('mopilot.'));
  const idle = { status: 'idle', checkedAt };
  responses['mopilot.signIn'] = { ok: true };
  assert.equal(await shown(idle, {}, press('Sign in')), 'Sign in to MoPilot to get Dogfood updates again.');
  assert.deepEqual(asked(), [['mopilot.signIn'], ['toast', 'Signed in to MoPilot', 'success']]);
  assert.equal(await shown(idle, { signingIn: true }, press('Cancel')), 'Finish signing in in your browser…');
  assert.deepEqual(asked(), [['mopilot.cancelSignIn']]);
  // an update on its way says so; the sign-in stays offered
  assert.equal(await shown({ status: 'checking' }, {}, press('Sign in')), 'Checking for updates…');
  useStore.setState({ prefs: { ...useStore.getState().prefs, updateChannel: 'beta' } });
  assert.equal(await shown(idle, {}, press('Sign in')), 'Sign in with an invited MoPilot account to get Beta updates.');
  // signed in, on Stable, or in a build without the account service there is nothing to sign in for
  const upToDate = `Up to date · checked ${new Date(checkedAt).toLocaleTimeString()}`;
  assert.equal(await shown(idle, { signedIn: true, user: { features: [] } }), upToDate);
  assert.equal(await shown(idle, { signedIn: true, user: { features: ['beta'] } }), upToDate);
  ctl.mopilotService = false;
  assert.equal(await shown(idle, {}), upToDate);
  ctl.mopilotService = true;
  useStore.setState({ prefs: { ...useStore.getState().prefs, updateChannel: 'stable' } });
  assert.equal(await shown(idle, {}), upToDate);
});
