"use strict";

import { useMemo, useCallback, useRef, useEffect } from 'react';
import EnrichedMarkdownTextNativeComponent from '../EnrichedMarkdownTextNativeComponent';
import EnrichedMarkdownNativeComponent from '../EnrichedMarkdownNativeComponent';
import { isLinkRecognitionEqual, toNativeLinkRecognition } from "../utils/regexParser.js";
import { normalizeMarkdownStyle } from '../normalizeMarkdownStyle';
import { isLinkPillContentEqual, normalizeLinkPillContent } from "../linkPillContent.js";
import { dispatchLinkContextMenuItem, isLinkContextMenuItemsEqual, normalizeLinkContextMenuItems } from "../linkContextMenuUtils.js";
import { resolveAccessibilityLabels } from "../accessibilityLabelDefaults.js";
import { useAdmonitionTitles } from "../admonitionDefaults.js";
import { NOT_COLLECTED, useBlockSlots, useCollectedMarkdown } from "./useBlockSlots.js";
import { hasRenderers } from "../blockRenderers.js";
import { useImageSources } from "./useImageSources.js";
import { useLinksChange } from "../linkOccurrences.js";
import { useStreamingEffects } from "../streamingEffects.js";
import { useMarkdownStreamEnded, useMarkdownStreamSnapshot } from "../markdownStream.js";
import { normalizeMenuItem, normalizeLegacyBooleanMenuItem } from "../normalizeMenuItem.js";
import { processColor } from 'react-native';
import { isDev } from "../utils/isDev.js";
import { jsx as _jsx } from "react/jsx-runtime";
// Default English labels for the built-in selection menu actions. Defaults are
// resolved here (JS-side) so the native code always receives a concrete string.
const DEFAULT_COPY_LABEL = 'Copy';
const DEFAULT_COPY_AS_MARKDOWN_LABEL = 'Copy as Markdown';
const DEFAULT_COPY_IMAGE_URL_LABEL = 'Copy Image URL';
const DEFAULT_COPY_IMAGE_URLS_LABEL = 'Copy {count} Image URLs';

/**
 * Resolves `pluralLabels` into a per-count template table (index = image count,
 * 0..100) the native side can index without any locale logic. `Intl.PluralRules`
 * selects the CLDR category for each count; missing categories fall back to the
 * required `other`. Index 1 uses the singular `label` (the single-image case).
 * Native uses `other` (copyImageUrlsLabel) for counts > 100, and falls back to
 * the singular/`{count}` templates entirely when this returns an empty array
 * (no plural labels set, or `Intl.PluralRules` unavailable).
 */
const buildPluralTemplates = (pluralLabels, singularLabel) => {
  if (!pluralLabels) return [];
  const IntlRef = Intl;
  if (typeof IntlRef.PluralRules !== 'function') return [];
  let pluralRules;
  try {
    // TODO: expose `copyImageUrl.pluralLocale?: string` so i18n apps can force
    // a locale independent of the device. Today this resolves to the JS
    // runtime's default locale, so on an English device only `one` and `other`
    // ever fire even when richer plural labels are configured.
    pluralRules = new IntlRef.PluralRules();
  } catch {
    return [];
  }
  const {
    other
  } = pluralLabels;
  const byCategory = {
    zero: pluralLabels.zero ?? other,
    one: pluralLabels.one ?? other,
    two: pluralLabels.two ?? other,
    few: pluralLabels.few ?? other,
    many: pluralLabels.many ?? other,
    other
  };
  const templates = [];
  for (let n = 0; n <= 100; n++) {
    // The literal single-image case uses the (non-plural) singular label; every
    // other count uses its CLDR category form.
    templates.push(n === 1 ? singularLabel : byCategory[pluralRules.select(n)] ?? other);
  }
  return templates;
};
const NO_BLOCKS = [];
let warnedStreamingAnimation = false;
const NO_HIGHLIGHTS = [];
const IGNORED_HIGHLIGHT = {
  start: 0,
  end: 0,
  color: 0,
  borderRadius: 0,
  padding: 0
};

// Colors go to native as signed 32-bit ARGB, the same on iOS and Android.
const toNativeHighlights = highlights => {
  if (!highlights || highlights.length === 0) return NO_HIGHLIGHTS;
  const result = [];
  for (const {
    start,
    end,
    color,
    borderRadius,
    padding
  } of highlights) {
    const processed = processColor(color);
    if (typeof processed !== 'number') {
      if (isDev) {
        console.warn(`[EnrichedMarkdownText] Ignoring highlight ${start}-${end}: its color is not a plain color.`);
      }
      // An empty range keeps the later entries at their index in `highlights`.
      result.push(IGNORED_HIGHLIGHT);
      continue;
    }
    result.push({
      start: Math.trunc(start),
      end: Math.trunc(end),
      color: processed > 0x7fffffff ? processed - 0x100000000 : processed,
      borderRadius: borderRadius ?? 0,
      padding: padding ?? 0
    });
  }
  return result;
};
const toRenderedTextBlockKind = kind => kind === 'code' || kind === 'table' ? kind : 'text';
const defaultMd4cFlags = {
  underline: false,
  superscript: false,
  subscript: false,
  strikethrough: false,
  latexMath: true,
  highlight: false,
  hardSoftBreaks: false,
  preserveBlankLines: false,
  preserveWindowsPaths: false,
  admonitions: true
};
export const EnrichedMarkdownText = ({
  markdown: markdownProp = '',
  stream,
  markdownStyle = {},
  containerStyle,
  onLinkPress,
  onLinkLongPress,
  onImagePress,
  onTextPress,
  highlights,
  onRenderedTextChange,
  onHighlightLayout,
  onTaskListItemPress,
  enableTaskListItemToggle = true,
  onCopyPress,
  onLatexError,
  onCodeBlockPress,
  enableCodeBlockWrapToggle = true,
  enableBlockContextMenu = true,
  enableLinkPreview,
  selectable = true,
  md4cFlags = defaultMd4cFlags,
  allowFontScaling = true,
  maxFontSizeMultiplier,
  allowTrailingMargin = false,
  flavor = 'commonmark',
  streaming: streamingProp,
  streamingAnimation,
  streamingConfig,
  onStreamingEnd,
  spoilerOverlay = 'particles',
  copyLinksAs = 'label',
  contextMenuItems,
  linkContextMenuItems,
  imageRequestHeaders,
  renderers,
  resolveImageSource,
  onLinksChange,
  linkPillContent,
  linkRecognition,
  selectionMenuConfig,
  onSelectionCopy,
  accessibilityLabels,
  admonitionTitles,
  selectionColor,
  selectionHandleColor,
  textBreakStrategy,
  lineBreakStrategyIOS,
  writingDirection = 'first-strong',
  numberOfLines,
  ellipsizeMode,
  ...rest
}) => {
  // An equal config keeps the previous object, so an inline literal does not
  // re-send the prop on every render.
  const linkRecognitionRef = useRef(undefined);
  const nativeLinkRecognition = useMemo(() => {
    const next = toNativeLinkRecognition(linkRecognition);
    if (!isLinkRecognitionEqual(linkRecognitionRef.current, next)) {
      linkRecognitionRef.current = next;
    }
    return linkRecognitionRef.current;
  }, [linkRecognition]);
  const normalizedStyleRef = useRef(null);
  const normalized = normalizeMarkdownStyle(markdownStyle);
  // normalizeMarkdownStyle returns cached objects for structurally equal inputs,
  // so this referential check is sufficient to preserve a stable prop reference.
  if (normalizedStyleRef.current !== normalized) {
    normalizedStyleRef.current = normalized;
  }
  const normalizedStyle = normalizedStyleRef.current;

  // Keyed on the flag values, not the object, so an inline `md4cFlags` literal
  // neither re-sends the prop nor re-parses for `renderers` on every render.
  const underline = md4cFlags.underline ?? false;
  const superscript = md4cFlags.superscript ?? false;
  const subscript = md4cFlags.subscript ?? false;
  const latexMath = md4cFlags.latexMath ?? true;
  const highlight = md4cFlags.highlight ?? false;
  const hardSoftBreaks = md4cFlags.hardSoftBreaks ?? false;
  const preserveBlankLines = md4cFlags.preserveBlankLines ?? false;
  const preserveWindowsPaths = md4cFlags.preserveWindowsPaths ?? false;
  // Admonitions are a GitHub-flavor feature; force them off in commonmark so
  // `> [!NOTE]` renders as a plain blockquote.
  const admonitions = flavor === 'github' ? md4cFlags.admonitions ?? true : false;
  // GitHub flavor always parses strikethrough, so the flag cannot change the
  // result there; force it off so toggling it does not invalidate anything.
  const strikethrough = flavor === 'github' ? false : md4cFlags.strikethrough ?? false;
  const normalizedMd4cFlags = useMemo(() => ({
    underline,
    superscript,
    subscript,
    strikethrough,
    latexMath,
    highlight,
    hardSoftBreaks,
    preserveBlankLines,
    preserveWindowsPaths,
    admonitions
  }), [underline, superscript, subscript, strikethrough, latexMath, highlight, hardSoftBreaks, preserveBlankLines, preserveWindowsPaths, admonitions]);
  const contextMenuCallbacksRef = useRef(new Map());
  useEffect(() => {
    const callbacksMap = new Map();
    if (contextMenuItems) {
      for (const item of contextMenuItems) {
        callbacksMap.set(item.text, item.onPress);
      }
    }
    contextMenuCallbacksRef.current = callbacksMap;
  }, [contextMenuItems]);
  const nativeContextMenuItems = useMemo(() => contextMenuItems?.filter(item => item.visible !== false).map(item => ({
    text: item.text,
    icon: item.icon
  })), [contextMenuItems]);
  const linkContextMenuItemsRef = useRef(linkContextMenuItems);
  linkContextMenuItemsRef.current = linkContextMenuItems;
  // Callbacks change on most renders; native only needs to hear about the menus
  // when what they show changes.
  const nativeLinkContextMenuItemsRef = useRef([]);
  const nativeLinkContextMenuItems = useMemo(() => {
    const next = normalizeLinkContextMenuItems(linkContextMenuItems);
    if (!isLinkContextMenuItemsEqual(nativeLinkContextMenuItemsRef.current, next)) {
      nativeLinkContextMenuItemsRef.current = next;
    }
    return nativeLinkContextMenuItemsRef.current;
  }, [linkContextMenuItems]);
  const handleLinkContextMenuItemPress = useCallback(event => {
    const {
      url,
      pattern,
      itemText
    } = event.nativeEvent;
    dispatchLinkContextMenuItem(linkContextMenuItemsRef.current, pattern, itemText, url);
  }, []);
  const nativeImageRequestHeaders = useMemo(() => imageRequestHeaders ? Object.entries(imageRequestHeaders).map(([name, value]) => ({
    name,
    value
  })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0) : undefined, [imageRequestHeaders]);

  // An equal map keeps the previous array, so passing the prop inline does not
  // re-send it to native on every render.
  const linkPillContentRef = useRef(undefined);
  const nativeLinkPillContent = useMemo(() => {
    const next = normalizeLinkPillContent(linkPillContent);
    if (!isLinkPillContentEqual(linkPillContentRef.current, next)) {
      linkPillContentRef.current = next;
    }
    return linkPillContentRef.current;
  }, [linkPillContent]);
  const handleContextMenuItemPress = useCallback(e => {
    const {
      itemText,
      selectedText,
      selectionStart,
      selectionEnd
    } = e.nativeEvent;
    const callback = contextMenuCallbacksRef.current.get(itemText);
    callback?.({
      text: selectedText,
      selection: {
        start: selectionStart,
        end: selectionEnd
      }
    });
  }, []);
  const handleLinkPress = useCallback(e => {
    const {
      url
    } = e.nativeEvent;
    onLinkPress?.({
      url
    });
  }, [onLinkPress]);
  const handleLinkLongPress = useCallback(e => {
    const {
      url
    } = e.nativeEvent;
    onLinkLongPress?.({
      url
    });
  }, [onLinkLongPress]);
  const handleImagePress = useCallback(e => {
    const {
      url,
      altText
    } = e.nativeEvent;
    onImagePress?.({
      url,
      altText
    });
  }, [onImagePress]);
  const handleTextPress = useCallback(e => {
    const {
      index,
      text
    } = e.nativeEvent;
    onTextPress?.({
      index,
      text
    });
  }, [onTextPress]);
  const nativeHighlights = useMemo(() => toNativeHighlights(highlights), [highlights]);
  const handleRenderedTextChange = useCallback(e => {
    const {
      text,
      blocks
    } = e.nativeEvent;
    onRenderedTextChange?.({
      text,
      blocks: blocks.map(({
        start,
        end,
        kind
      }) => ({
        start,
        end,
        kind: toRenderedTextBlockKind(kind)
      }))
    });
  }, [onRenderedTextChange]);
  const handleHighlightLayout = useCallback(e => {
    onHighlightLayout?.({
      highlights: e.nativeEvent.highlights.map(({
        index,
        x,
        y,
        width,
        height
      }) => ({
        index,
        x,
        y,
        width,
        height
      }))
    });
  }, [onHighlightLayout]);
  const handleTaskListItemPress = useCallback(e => {
    const {
      index,
      checked,
      text
    } = e.nativeEvent;
    onTaskListItemPress?.({
      index,
      checked,
      text
    });
  }, [onTaskListItemPress]);
  const handleCopyPress = useCallback(e => {
    const {
      code,
      language
    } = e.nativeEvent;
    onCopyPress?.({
      code,
      language
    });
  }, [onCopyPress]);
  const handleStreamingEnd = useCallback(() => onStreamingEnd?.(), [onStreamingEnd]);
  const handleLatexError = useCallback(e => {
    const {
      source,
      message,
      displayMode
    } = e.nativeEvent;
    onLatexError?.({
      source,
      message: message || undefined,
      displayMode
    });
  }, [onLatexError]);
  const handleCodeBlockPress = useCallback(e => {
    const {
      code,
      language
    } = e.nativeEvent;
    onCodeBlockPress?.({
      code,
      language
    });
  }, [onCodeBlockPress]);
  const handleSelectionCopy = useCallback(e => {
    const {
      text,
      format,
      selectionStart,
      selectionEnd,
      markdown
    } = e.nativeEvent;
    onSelectionCopy?.({
      text,
      format: format,
      selection: {
        start: selectionStart,
        end: selectionEnd
      },
      markdown
    });
  }, [onSelectionCopy]);
  if (isDev && streamingAnimation !== undefined && !warnedStreamingAnimation) {
    warnedStreamingAnimation = true;
    console.warn('[react-native-enriched-markdown] `streamingAnimation` is deprecated: use `streaming`, and turn it off when the stream ends. ' + 'Like `streaming`, it holds back incomplete blocks and repairs half-written syntax while it is on.');
  }
  const isGFM = flavor === 'github';
  const renderersEnabled = hasRenderers(renderers);
  const collectEnabled = renderersEnabled || resolveImageSource != null || onLinksChange != null;
  // With nothing here reading the text (only github collects), the stream's frames re-render only
  // NativeMarkdown.
  const readsStream = collectEnabled && isGFM;
  const followedStream = readsStream ? undefined : stream;
  const streamSnapshot = useMarkdownStreamSnapshot(readsStream ? stream : undefined);
  const streamEnded = useMarkdownStreamEnded(stream);
  const markdown = streamSnapshot?.text ?? markdownProp;
  const streaming = streamingProp ?? streamingAnimation ?? (streamEnded != null && !streamEnded);
  const tableMode = streamingConfig?.tableMode ?? 'progressive';
  const codeBlockMode = streamingConfig?.codeBlockMode ?? 'progressive';
  const mediaMode = streamingConfig?.mediaMode ?? 'progressive';
  const {
    animation,
    animationDuration,
    animationLength,
    animationStartColor,
    animationEndColor
  } = useStreamingEffects(streamingConfig?.animation);
  const smooth = streamingConfig?.smooth ?? false;
  const normalizedStreamingConfig = useMemo(() => ({
    tableMode,
    codeBlockMode,
    mediaMode,
    animation,
    animationDuration,
    animationLength,
    animationStartColor,
    animationEndColor,
    smooth
  }), [tableMode, codeBlockMode, mediaMode, animation, animationDuration, animationLength, animationStartColor, animationEndColor, smooth]);
  const normalizedSelectionMenuConfig = useMemo(() => {
    // The boolean acceptance is confined to this wrapper boundary via a single
    // `as unknown` cast; the public type only exposes the object shape.
    const config = selectionMenuConfig;
    const copy = normalizeMenuItem(config?.copy, true, DEFAULT_COPY_LABEL);
    const copyAsMarkdown = normalizeLegacyBooleanMenuItem(config?.copyAsMarkdown, 'selectionMenuConfig', 'copyAsMarkdown', true, DEFAULT_COPY_AS_MARKDOWN_LABEL);
    const copyImageUrl = normalizeLegacyBooleanMenuItem(config?.copyImageUrl, 'selectionMenuConfig', 'copyImageUrl', true, DEFAULT_COPY_IMAGE_URL_LABEL);
    const pluralLabels = config?.copyImageUrl?.pluralLabels;
    return {
      copyAsMarkdown: copyAsMarkdown.enabled,
      copyImageUrl: copyImageUrl.enabled,
      copyLabel: copy.label,
      copyAsMarkdownLabel: copyAsMarkdown.label,
      copyImageUrlLabel: copyImageUrl.label,
      copyImageUrlsLabel: pluralLabels?.other ?? DEFAULT_COPY_IMAGE_URLS_LABEL,
      copyImageUrlPluralTemplates: buildPluralTemplates(pluralLabels, copyImageUrl.label)
    };
  }, [selectionMenuConfig]);
  const resolvedAccessibilityLabels = useMemo(() => resolveAccessibilityLabels(accessibilityLabels), [accessibilityLabels]);
  const resolvedAdmonitionTitles = useAdmonitionTitles(admonitionTitles);

  // One parse on the JS thread serves both: the slot children land in the same
  // commit as the markdown they describe, the image sources before it is drawn.
  const nativeStream = nativeStreamOf(streamSnapshot);
  const collectStreaming = useMemo(() => ({
    enabled: streaming,
    tableMode,
    codeBlockMode,
    mediaMode
  }), [streaming, tableMode, codeBlockMode, mediaMode]);
  const collected = useCollectedMarkdown(markdown, nativeStream?.streamId ?? 0, nativeStream?.length ?? 0, normalizedMd4cFlags, isGFM, collectEnabled, collectStreaming);
  const slotChildren = useBlockSlots(renderersEnabled ? collected.blocks : NO_BLOCKS, renderers);
  const imageSources = useImageSources(collected.images, resolveImageSource, resolveImageSource != null && isGFM);
  useLinksChange(collected.links, onLinksChange, collected !== NOT_COLLECTED);
  const sharedProps = {
    ...streamProps(nativeStream, markdown),
    linkRecognition: nativeLinkRecognition,
    markdownStyle: normalizedStyle,
    onLinkPress: handleLinkPress,
    onLinkLongPress: handleLinkLongPress,
    onImagePress: handleImagePress,
    enableImagePress: onImagePress != null,
    onTextPress: handleTextPress,
    enableTextPress: onTextPress != null,
    highlights: nativeHighlights,
    onRenderedTextChange: handleRenderedTextChange,
    enableRenderedTextChange: onRenderedTextChange != null,
    onHighlightLayout: handleHighlightLayout,
    onTaskListItemPress: handleTaskListItemPress,
    enableTaskListItemToggle,
    onCopyPress: handleCopyPress,
    onLatexError: handleLatexError,
    onCodeBlockPress: handleCodeBlockPress,
    enableCodeBlockPress: onCodeBlockPress != null,
    enableBlockContextMenu,
    enableLinkPreview: onLinkLongPress == null && (enableLinkPreview ?? true),
    selectable,
    md4cFlags: normalizedMd4cFlags,
    isGFM,
    allowFontScaling,
    maxFontSizeMultiplier,
    allowTrailingMargin,
    streaming,
    streamingConfig: normalizedStreamingConfig,
    onStreamingEnd: handleStreamingEnd,
    spoilerOverlay,
    copyLinksAs,
    style: containerStyle,
    contextMenuItems: nativeContextMenuItems,
    linkContextMenuItems: nativeLinkContextMenuItems,
    onLinkContextMenuItemPress: handleLinkContextMenuItemPress,
    imageRequestHeaders: nativeImageRequestHeaders,
    linkPillContent: nativeLinkPillContent,
    selectionMenuConfig: normalizedSelectionMenuConfig,
    accessibilityLabels: resolvedAccessibilityLabels,
    onContextMenuItemPress: handleContextMenuItemPress,
    onSelectionCopy: handleSelectionCopy,
    selectionColor,
    selectionHandleColor,
    textBreakStrategy,
    lineBreakStrategyIOS,
    writingDirection,
    numberOfLines,
    ellipsizeMode,
    ...rest
  };
  return isGFM ? /*#__PURE__*/_jsx(NativeMarkdown, {
    stream: followedStream,
    Component: EnrichedMarkdownNativeComponent,
    nativeProps: {
      ...sharedProps,
      enableCodeBlockWrapToggle,
      imageSources,
      admonitionTitles: resolvedAdmonitionTitles
    },
    children: slotChildren
  }) : /*#__PURE__*/_jsx(NativeMarkdown, {
    stream: followedStream,
    Component: EnrichedMarkdownTextNativeComponent,
    nativeProps: sharedProps
  });
};

// A native stream's text stays in C++: the component descriptor puts it in `markdown`.
const nativeStreamOf = snapshot => snapshot != null && snapshot.streamId !== 0 ? snapshot : null;
const streamProps = (nativeStream, markdown) => ({
  // Never real markdown, so leaving the stream sends `markdown` again.
  markdown: nativeStream ? `\0stream:${nativeStream.streamId}` : markdown,
  streamId: nativeStream?.streamId ?? 0,
  streamLength: nativeStream?.length ?? 0
});

/** The native view; given `stream`, it follows the stream's frames itself. */
function NativeMarkdown({
  stream,
  Component,
  nativeProps,
  children
}) {
  const snapshot = useMarkdownStreamSnapshot(stream);
  const props = snapshot != null ? {
    ...nativeProps,
    ...streamProps(nativeStreamOf(snapshot), snapshot.text)
  } : nativeProps;
  return /*#__PURE__*/_jsx(Component, {
    ...props,
    children: children
  });
}
export default EnrichedMarkdownText;
//# sourceMappingURL=EnrichedMarkdownText.js.map