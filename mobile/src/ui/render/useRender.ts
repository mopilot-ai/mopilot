// Connects the renderers to the app: the design system's tokens become a RenderTheme and the catalog's words become RenderStrings, so a screen can mount a renderer with no theme or strings of its own.
import { useMemo } from 'react';
import { monoFamily, serifFamily } from '../../fonts';
import { typoHeading } from '../../typography';
import { typo, typoWeight, useTokens } from '../ds';
import { useTranslation } from '../i18n';
import type { RenderStrings, RenderTheme } from './contract';

/** The renderers' colours, fonts and sizes from the design system's palette of the current scheme. */
export function useRenderTheme(): RenderTheme {
  const tokens = useTokens();
  return useMemo(
    () => ({
      ink: tokens.ink,
      inkMuted: tokens.ink2,
      inkFaint: tokens.ink3,
      link: tokens.info,
      line: tokens.line,
      surface: tokens.surface,
      sunken: tokens.sunken,
      codeInk: tokens.ink,
      codeBg: tokens.sunken,
      quoteBar: tokens.line,
      addBg: tokens.addBg,
      delBg: tokens.delBg,
      syntax: {
        keyword: tokens.claude,
        string: tokens.ok,
        comment: tokens.ink3,
        number: tokens.info,
        title: tokens.accent,
        // not the accent orange: it reads at under 3:1 on the light code box
        built_in: tokens.warn,
      },
      fonts: { sans: 'System', serif: serifFamily(), mono: monoFamily() },
      sizes: {
        body: typo.reply.fontSize as number,
        sans: typo.subhead.fontSize as number,
        sansLine: typo.subhead.lineHeight as number,
        small: typo.footnote.fontSize as number,
        smallLine: typo.footnote.lineHeight as number,
        code: typo.caption.fontSize as number,
      },
      weights: { regular: typoWeight.regular, semibold: typoWeight.semibold },
      headings: Object.fromEntries([1, 2, 3, 4, 5, 6].map((depth) => [depth, typoHeading[depth] as RenderTheme['headings'][number]])),
      dark: tokens.bg === '#151515',
    }),
    [tokens],
  );
}

/** The slots a renderer fills itself ("{n}"): handed to the catalog as themselves, so the translated sentence keeps them in its own order. */
const SLOTS = { n: '{n}', lang: '{lang}', alt: '{alt}', from: '{from}', to: '{to}', text: '{text}' };

/** The renderers' words in the shown language. */
export function useRenderStrings(): RenderStrings {
  const { t } = useTranslation();
  return useMemo(() => {
    const word = (key: string) => t(`render.${key}`, SLOTS);
    return {
      copy: word('copy'),
      copied: word('copied'),
      codeBlock: word('codeBlock'),
      codeBlockLanguage: word('codeBlockLanguage'),
      image: word('image'),
      imageNamed: word('imageNamed'),
      diagram: word('diagram'),
      formula: word('formula'),
      diagramFailed: word('diagramFailed'),
      diffAdded: word('diffAdded'),
      diffRemoved: word('diffRemoved'),
      diffHunk: word('diffHunk'),
      diffLineAdded: word('diffLineAdded'),
      diffLineRemoved: word('diffLineRemoved'),
      diffLine: word('diffLine'),
      diffMore: word('diffMore'),
      diffBinary: word('diffBinary'),
    };
  }, [t]);
}
