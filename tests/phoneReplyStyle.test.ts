// The native reply's style comes from the tokens: sizes from the type scale, colours from the theme, a quiet code block and hairlines only.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { replyStyle, type ReplyTheme } from '../mobile/src/presentation/replyStyle.ts';
import { typo } from '../mobile/src/typography.ts';

// distinct stand-ins for the two palettes: the style must pick the right key, not a value
const palette = (tag: string) =>
  ({ ink: `${tag}-ink`, ink2: `${tag}-ink2`, fill: `${tag}-fill`, line: `${tag}-line`, accent: `${tag}-accent` }) as ReplyTheme;
const themes = { light: palette('light'), dark: palette('dark') };
const device = { monoFamily: 'Menlo', hairline: 0.5 };

describe('native reply style', () => {
  for (const scheme of ['light', 'dark'] as const) {
    const theme = themes[scheme];
    const style = replyStyle(theme, device) as Record<string, Record<string, unknown>>;
    it(`${scheme}: prose is the reply token and headings are semibold`, () => {
      assert.equal(style.paragraph.fontSize, typo.reply.fontSize);
      assert.equal(style.paragraph.lineHeight, typo.reply.lineHeight);
      assert.equal(style.paragraph.marginBottom, 14);
      assert.equal(style.h1.fontSize, 20);
      assert.equal(style.h2.fontWeight, '600');
      assert.equal(style.h5.fontSize, typo.subhead.fontSize);
    });
    it(`${scheme}: links, code and quotes use the theme`, () => {
      assert.equal((style.link as { color: string }).color, theme.accent);
      assert.equal(style.codeBlock.backgroundColor, theme.fill);
      assert.equal(style.codeBlock.borderRadius, 12);
      assert.equal(style.code.fontFamily, 'Menlo');
      assert.equal(style.blockquote.color, theme.ink2);
      assert.equal(style.thematicBreak.height, 0.5);
      assert.equal(style.table.borderColor, theme.line);
      assert.equal(style.strong.fontWeight, 'bold');
    });
  }
});
