// Bug bash 2026-12-26: the buttons of MoMo’s home banners, cards, Tasks and Rules, each with what main receives for it.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { tapIpc } from './fixtures/ipcTap';
import { momoSetupDone } from './fixtures/momo';
import { openHome, showHome } from './fixtures/momoHome';
import { fixtureView, scenarioView } from '../../src/components/momo/home/homeFixtures';
import { FIXTURE_ROWS } from '../../shared/momoRowsFixture';

const env = { MOPILOT_MOMO_DEV: '1' };
const files = (d: Parameters<typeof codexCliLogin>[0]) => codexCliLogin(d);
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();

test.describe('MoMo’s home', () => {
  test.use({ harnesses: 'claude', env, seed: { files, ...momoSetupDone } });

  test('banners, cards, Tasks and Rules', async ({ page, harness }) => {
    test.setTimeout(150_000);
    await openHome(page);
    const intents = await tapIpc(harness, 'momoHome:intent', {
      value: { ok: true },
    });
    const sent = (intent: object) => intents.expectCall([intent]);
    const view = fixtureView();
    const home = (patch: Partial<typeof view.home>) => ({
      ...view,
      home: { ...view.home, ...patch },
    });
    const runsOn = page.getByRole('dialog', { name: 'Where MoMo runs' });
    const title = page.locator('.settings-title');

    await showHome(page, scenarioView('asleep'));
    await press(page, 'Move MoMo');
    await expect(runsOn).toBeVisible();
    await showHome(page, scenarioView('needs-update'));
    await press(page, 'Move MoMo instead');
    await expect(runsOn).toBeVisible();

    await showHome(page, scenarioView('move-stuck'));
    await press(page, 'Run MoMo here again');
    const sheet = page.getByRole('alertdialog', {
      name: 'Run MoMo on Studio again?',
    });
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    await expect(sheet).toHaveCount(0);
    await press(page, 'Run MoMo here again');
    await sheet.getByRole('button', { name: 'Run MoMo here again' }).click();
    await sent({ kind: 'reclaim', moveId: 'm2', toId: 'mac-mini' });

    const problem = {
      id: 'day:brief_failed',
      code: 'brief_failed',
      cause: 'The morning brief didn’t run.',
      fix: { id: 'retry-brief', label: 'Try the brief again' },
      also: [{ id: 'open-log', label: 'Open the log' }],
      since: null,
    };
    await showHome(page, { ...view, problems: [problem] });
    await press(page, 'Try the brief again');
    await sent({ kind: 'fix', id: 'retry-brief' });
    await press(page, 'Open the log');
    await sent({ kind: 'fix', id: 'open-log' });

    await showHome(
      page,
      home({
        state: 'running',
        access: {
          code: 'entitlement_revoked',
          cause: 'Update MoPilot to go on.',
          fix: { id: 'update-app', label: 'Update MoPilot' },
        },
      }),
    );
    await press(page, 'Update MoPilot');
    await expect(title).toHaveText('About');
    await showHome(
      page,
      home({
        movedAway: {
          machine: { machineId: 'mac-mini', name: 'Mac mini' },
          at: Date.now(),
        },
      }),
    );
    await press(page, 'Open Mac mini');
    await expect(title).toHaveText('Connections');

    // the home's notice after a press stays until Got it
    await showHome(page, view, 'Rules');
    await intents.once({
      value: { ok: true, notice: 'Google could not be reached.' },
    });
    await press(page, 'Ignore');
    await expect(page.getByRole('status').filter({ hasText: 'Google could not be reached.' })).toBeVisible();
    await sent({ kind: 'signal.ignore', id: 'sig-1' });
    await press(page, 'Got it');
    await expect(page.getByText('Google could not be reached.')).toHaveCount(0);
    await press(page, 'Make it a rule');
    await sent({ kind: 'signal.make', id: 'sig-1' });

    const off = view.rules.map((r) => (r.id === 'r-deliveries' ? { ...r, state: 'off' as const } : r));
    await showHome(page, { ...view, rules: off }, 'Rules');
    const rule = (text: RegExp) => page.getByRole('button', { name: text });
    await rule(/^Deliveries/).click();
    await press(page, 'Turn on');
    await sent({ kind: 'rule.turnOn', id: 'r-deliveries' });
    await rule(/^Deliveries/).click();
    await expect(page.getByRole('button', { name: 'Turn on' })).toHaveCount(0);
    await rule(/^Client replies/).click();
    await press(page, 'Turn off');
    await sent({ kind: 'rule.turnOff', id: 'r-clients' });
    await press(page, 'Edit');
    const edit = page.getByRole('form', { name: 'Edit rule' });
    await edit.getByRole('combobox').selectOption('stay_quiet');
    await edit.getByRole('checkbox').check();
    await edit.getByRole('button', { name: 'Save' }).click();
    await sent({
      kind: 'rule.edit',
      id: 'r-clients',
      text: 'Client replies → tell me right away',
      effect: 'stay_quiet',
      inBrief: true,
    });
    await expect(edit).toHaveCount(0);
    await press(page, 'Add a rule');
    const add = page.getByRole('form', { name: 'Add a rule' });
    await add.getByRole('button', { name: 'Cancel' }).click();
    await expect(add).toHaveCount(0);
    await press(page, 'Add a rule');
    await add.getByRole('textbox').fill('Shop mail → stay quiet');
    await add.getByRole('combobox').selectOption('stay_quiet');
    await add.getByRole('textbox').press('Enter');
    await sent({
      kind: 'rule.add',
      text: 'Shop mail → stay quiet',
      effect: 'stay_quiet',
    });

    const brief = page.getByRole('region', { name: 'Morning brief' });
    // one change at a time: the next waits until the home has answered this one
    const patch = async (p: object) => {
      await sent({ kind: 'settings.set', patch: p });
      await expect(brief).toHaveAttribute('aria-busy', 'false');
    };
    await brief.getByRole('checkbox', { name: 'Send a brief' }).click();
    await patch({ briefOn: false });
    await brief.getByRole('checkbox', { name: 'Show text on the lock screen' }).click();
    await patch({ previews: true });
    await brief.getByLabel('Time', { exact: true }).fill('07:15');
    await patch({ briefTime: '07:15' });
    await brief.getByLabel('Quiet hours from').fill('23:00');
    await patch({ quietFrom: '23:00' });
    await brief.getByLabel('Quiet hours to').fill('06:30');
    await patch({ quietTo: '06:30' });
    await brief.getByLabel('Tell me now at most').fill('3');
    await patch({ dailyCap: 3 });
    // a refused change goes back to the saved value, with the cause
    await showHome(page, view, 'Rules');
    await intents.once({
      value: {
        ok: false,
        cause: 'MoMo isn’t running on this machine right now.',
      },
    });
    await brief.getByLabel('Time', { exact: true }).fill('09:45');
    await expect(brief.getByRole('alert')).toContainText('MoMo isn’t running');
    await expect(brief.getByLabel('Time', { exact: true })).toHaveValue('08:00');

    await showHome(page, view, 'Tasks');
    const task = (name: RegExp) => page.getByRole('button', { name });
    const detail = (name: string) => page.getByRole('region', { name, exact: true });
    await task(/^Export the Q3 report/).click();
    await detail('Export the Q3 report').getByRole('button', { name: 'Retry' }).click();
    await sent({ kind: 'task.retry', id: 't-failed' });
    await detail('Export the Q3 report').getByRole('button', { name: 'Run on another machine' }).click();
    await sent({
      kind: 'task.runElsewhere',
      id: 't-failed',
      machineId: 'studio',
    });
    await task(/^Summarise the vendor contracts/).click();
    await detail('Summarise the vendor contracts').getByRole('button', { name: 'Install Codex on Mac mini' }).click();
    await sent({ kind: 'fix', id: 'install-agent:mac-mini:Codex' });
    await task(/^Build the Acme quote sheet/).click();
    const stop = detail('Build the Acme quote sheet for 200 seats').getByRole('button', { name: 'Stop', exact: true });
    await stop.click();
    const sure = page.getByRole('alertdialog', { name: 'Stop this task?' });
    await sure.getByRole('button', { name: 'Cancel' }).click();
    await expect(stop).toBeFocused();
    await stop.click();
    await sure.getByRole('button', { name: 'Stop', exact: true }).click();
    await sent({ kind: 'task.stop', id: 't-quote' });
    await expect(sure).toHaveCount(0);
    await task(/^AWS invoice/).click();
    await press(page, 'Stop watching');
    await sent({ kind: 'task.stopWatching', id: 't-aws' });
    await showHome(page, scenarioView('empty'), 'Tasks');
    await press(page, 'Ask MoMo');
    await expect(page.getByRole('navigation', { name: 'MoMo views' }).getByRole('button', { name: 'Chat' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    const rows = FIXTURE_ROWS.filter((r) => r.id === 'question:pending' || r.id === 'result:task-1:1');
    await showHome(page, { ...view, chat: rows });
    await press(page, 'Work');
    await sent({
      kind: 'question.answer',
      id: 'ask-pending',
      optionId: 'work',
    });
    await press(page, 'Review');
    await sent({ kind: 'task.act', id: 'task-1', fixId: 'review' });
  });
});
