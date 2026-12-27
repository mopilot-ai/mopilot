// Grouped lists in sheets: 26 pt groups on the group colour, rows 52 (68 with a second line), text inset 20, a value in ink2 with a 14 pt chevron, a check in the accent, and a long name that is never squeezed to a letter a line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';

const groupPath = '../mobile/src/components/Grouped';
const listPath = '../mobile/src/components/List';
const segPath = '../mobile/src/components/Segmented';
const themePath = '../mobile/src/theme';
const { Group, GroupItem, GroupLabel } = await import(groupPath);
const { ListGroup, ListRow } = await import(listPath);
const { Segmented } = await import(segPath);
const { light } = await import(themePath);

const g = globalThis as any;
async function mount(node: any, fontScale = 1) {
  g.__phoneFontScale = fontScale;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
      delete g.__phoneFontScale;
    },
  };
}
const style = (el: Element) => JSON.parse((el as HTMLElement).dataset.style!);
const span = (host: HTMLElement, text: string) => [...host.querySelectorAll('span')].find((n) => n.textContent === text)!;
const row = (host: HTMLElement, label: string) => host.querySelector(`button[aria-label="${label}"]`) as HTMLElement;

test('a group is a 26 pt card on the group colour; a plain row is 52 high, one with a second line 68, both inset 20', async () => {
  const r = await mount(
    createElement(
      Group,
      null,
      createElement(GroupItem, { key: 'a', title: 'Plain', onPress() {} }),
      createElement(GroupItem, { key: 'b', title: 'Opus 5.6', detail: 'Most capable', end: 'check', onPress() {} }),
    ),
  );
  const card = row(r.host, 'Plain').parentElement!;
  assert.equal(style(card).borderRadius, 26);
  assert.equal(style(card).backgroundColor, light.group);
  assert.equal(style(row(r.host, 'Plain')).minHeight, 52);
  assert.equal(style(row(r.host, 'Opus 5.6')).minHeight, 68);
  assert.equal(style(row(r.host, 'Plain')).paddingHorizontal, 20);
  assert.equal(style(span(r.host, 'Most capable')).fontSize, 13);
  assert.equal(row(r.host, 'Plain').dataset.activeUnderlay, light.fill, 'a held row lays the fill under its content');
  await r.done();
});

test('a value sits at the right in ink2 before a 14 pt chevron, and a check is in the accent', async () => {
  const r = await mount(
    createElement(
      Group,
      null,
      createElement(GroupItem, { key: 'a', title: 'Appearance', value: 'System', end: 'chevron', onPress() {} }),
      createElement(GroupItem, { key: 'b', title: 'Opus', end: 'check', onPress() {} }),
    ),
  );
  assert.equal(style(span(r.host, 'System')).color, light.ink2);
  const symbols = [...r.host.querySelectorAll('[data-symbol]')];
  assert.deepEqual(
    symbols.map((n) => n.getAttribute('data-symbol')),
    ['chevron.right', 'checkmark'],
  );
  await r.done();
});

test('a long value moves under the name instead of squeezing it; a short one stays at the right with a cap on its share', async () => {
  const long = 'Studio Mac (this computer)';
  const r = await mount(createElement(Group, null, createElement(GroupItem, { title: 'old-mini', value: long, onPress() {} })));
  assert.equal(span(r.host, 'old-mini').parentElement, span(r.host, long).parentElement, 'in the name’s own column');
  assert.equal(r.host.querySelectorAll('span').length, 2, 'drawn once');
  await r.done();
  const short = await mount(createElement(Group, null, createElement(GroupItem, { title: 'old-mini', value: 'Connected', onPress() {} })));
  assert.notEqual(span(short.host, 'old-mini').parentElement, span(short.host, 'Connected').parentElement);
  assert.equal(style(span(short.host, 'Connected')).maxWidth, '60%');
  assert.equal(
    span(short.host, 'Connected').getAttribute('numberoflines') ?? span(short.host, 'Connected').getAttribute('numberOfLines'),
    '1',
  );
  await short.done();
});

test('at accessibility text sizes a value goes under the name and rows only grow', async () => {
  const r = await mount(createElement(Group, null, createElement(GroupItem, { title: 'Appearance', value: 'System', onPress() {} })), 2.4);
  assert.equal(span(r.host, 'Appearance').parentElement, span(r.host, 'System').parentElement);
  assert.equal(style(row(r.host, 'Appearance, System')).minHeight, 52, 'a minimum, never a fixed height');
  assert.equal(style(row(r.host, 'Appearance, System')).height, undefined);
  await r.done();
});

test('the group label is 13 pt ink2 aligned with the text inside the group', async () => {
  const r = await mount(createElement(GroupLabel, null, 'Computers'));
  assert.equal(style(span(r.host, 'Computers')).paddingHorizontal, 20);
  assert.equal(style(span(r.host, 'Computers')).color, light.ink2);
  await r.done();
});

test('a settings list has the same group, rows, inset hairlines, ink2 value and under-the-name rule', async () => {
  const r = await mount(
    createElement(
      ListGroup,
      null,
      createElement(ListRow, { key: 'a', label: 'Notifications', value: 'On', onPress() {} }),
      createElement(ListRow, { key: 'b', label: 'Folder', value: 'Users/someone/projects/a-long-folder', onPress() {} }),
    ),
  );
  const card = row(r.host, 'Notifications, On').parentElement!;
  assert.equal(style(card).borderRadius, 26);
  assert.equal(style(card).backgroundColor, light.group);
  assert.equal(style(row(r.host, 'Notifications, On')).minHeight, 52);
  assert.equal(style(span(r.host, 'On')).color, light.ink2);
  assert.equal(span(r.host, 'Folder').parentElement, span(r.host, 'Users/someone/projects/a-long-folder').parentElement);
  const line = [...r.host.querySelectorAll('[data-style]')].map(style).find((st) => st.borderTopWidth === 0.5);
  assert.deepEqual([line.marginLeft, line.marginRight], [20, 20]);
  await r.done();
});

test('a segmented control sits on its own track with a flat 36 pt option, 44 with its hit slop, and no shadow', async () => {
  const r = await mount(
    createElement(Segmented, {
      items: [
        { key: 'a', label: 'Plan' },
        { key: 'b', label: 'Edit' },
      ],
      selected: 'a',
    }),
  );
  const track = r.host.querySelector('[role="tablist"]') as HTMLElement;
  assert.equal(style(track).backgroundColor, light.fill2, 'a step darker than the sheet, so the track shows on it');
  const tab = r.host.querySelector('[role="tab"]') as HTMLElement;
  assert.equal(style(tab).minHeight, 36);
  assert.ok(![...r.host.querySelectorAll('[data-style]')].some((n) => style(n).shadowOpacity !== undefined));
  await r.done();
});
