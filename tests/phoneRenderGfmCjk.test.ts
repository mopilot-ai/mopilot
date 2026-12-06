// The v2 renderer on the owner's reply (#4644): a table straight after a paragraph line is a table, `**…**` after full-width punctuation is bold, and a half-arrived table never shows as source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draw, style, byText } from './support/phone/markdown-kit';

const REPLY = `正面宽 21.5″ 对上 LMC1575 (21.41″)。**LG 官方的 30″ 嵌入框 MK2030NST 只配 2.0 立方英尺的 LMC2075，这台没有配套的嵌入框。**清单里的微波炉卡片改成了三个办法：
| 办法 | 花费 | 说明 |
|---|---|---|
| **推荐**：换 LG LMC2075ST + MK2030NST 嵌入框 | 约 $259 + $259 ≈ **$520** | 外观和现在这台一样，官方配套。 |
| Bosch 500 HMB50152UC（原生嵌入式） | **$999** | 不用嵌入框，最整齐 |`;

test('the owner’s reply draws a table and both bold runs, with no markup left', async () => {
  const { host } = await draw(REPLY);
  const text = host.textContent!;
  assert.ok(!text.includes('|---|') && !text.includes('**') && !text.includes('| 办法'), text);
  for (const cell of ['办法', '花费', '说明', 'Bosch 500 HMB50152UC（原生嵌入式）', '$999', '不用嵌入框，最整齐'])
    assert.ok(byText(host, cell), cell);
  assert.equal(style(byText(host, 'LG 官方的 30″ 嵌入框 MK2030NST 只配 2.0 立方英尺的 LMC2075，这台没有配套的嵌入框。')).fontWeight, '600');
  assert.equal(style(byText(host, '推荐')).fontWeight, '600', 'bold inside a cell');
  assert.equal(style(byText(host, '$520')).fontWeight, '600');
});

test('emphasis and strikethrough close next to CJK punctuation and letters, as on the Mac', async () => {
  const cases: [string, string, Record<string, string>][] = [
    ['**更便宜，但落地时间不对**。', '更便宜，但落地时间不对', { fontWeight: '600' }],
    ['选**「机票与交通」**那组', '「机票与交通」', { fontWeight: '600' }],
    ['这是*强调。*字', '强调。', { fontStyle: 'italic' }],
    ['~~旧航班(停飞)~~的', '旧航班(停飞)', { textDecorationLine: 'line-through' }],
  ];
  for (const [md, inner, want] of cases) {
    const { host } = await draw(md);
    assert.ok(!/[*~]/.test(host.textContent!), `${md} shows its marks: ${host.textContent}`);
    for (const [key, value] of Object.entries(want)) assert.equal(style(byText(host, inner))[key], value, md);
  }
});

test('Latin keeps the CommonMark rules, and an underscore inside a word stays literal as on the Mac', async () => {
  assert.equal((await draw('**foo.**bar')).host.textContent, '**foo.**bar');
  assert.equal((await draw('这是_强调。_字')).host.textContent, '这是_强调。_字');
});

test('a table still arriving is never source: the header is a paragraph only until its delimiter, then a half row is a row', async () => {
  const { host } = await draw('| 办法 | 花费 |\n|---|---|\n| 推荐 | 约 $2', { streaming: true });
  assert.ok(!host.textContent!.includes('|'), host.textContent!);
  assert.ok(byText(host, '约 $2'));
});

test('a table interrupts a paragraph, sits in a list item, keeps alignment, links and code in its cells, and scrolls sideways', async () => {
  const { host } = await draw('前文：\n| a | b |\n|:--|--:|\n| `x` | [l](https://example.com) |\n\n- item\n\n  | c |\n  |---|\n  | 9 |');
  assert.ok(!host.textContent!.includes('|'), host.textContent!);
  for (const cell of ['a', 'b', 'x', 'l', 'c', '9']) assert.ok(byText(host, cell), cell);
  assert.equal(style(byText(host, 'b')).textAlign, 'right');
  assert.equal(style(byText(host, 'a')).textAlign, 'left');
  assert.ok(host.querySelector('[role="link"]'), 'a link in a cell stays a link');
  assert.ok(host.querySelector('[data-horizontal="true"]'), 'a table scrolls sideways');
});
