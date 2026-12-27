"use strict";

import NativeEnrichedMarkdownParser from "./NativeEnrichedMarkdownParser.js";
import { setNativeMarkdownStreams } from "./markdownStream.js";

// Streams keep their text in the parser module's C++ buffers. Set here, in the package's entry,
// so a stream created before any view has rendered has it too; the web entry never sets it.
setNativeMarkdownStreams(NativeEnrichedMarkdownParser);
export { default as EnrichedMarkdownText, default } from "./native/EnrichedMarkdownText.js";
export { DEFAULT_ACCESSIBILITY_LABELS, resolveAccessibilityLabels } from "./accessibilityLabelDefaults.js";
export { createMarkdownStream } from "./markdownStream.js";
export { registerKaTeX } from "./native/registerKaTeX.js";
export { DEFAULT_ADMONITION_TITLES } from "./admonitionDefaults.js";
export { EnrichedMarkdownTextInput } from './EnrichedMarkdownTextInput';
//# sourceMappingURL=index.js.map