// File references in prompt text as the window reads them (`@path`, `@"path with space"`, a bubble's `[label](path)`): the
// shared scanner (shared/fileMentionText.mjs) with every type the highlighter and viewer know as a bare name's type.

import { filePreviewKind, previewExtension } from '../../shared/filePreview.mjs';
import { fileMentionPath as sharedPath, scanFileMentions } from '../../shared/fileMentionText.mjs';
import { langFromPath } from './highlight';

export interface FileMention {
  /** Where the reference starts, and where it ends (trailing punctuation left out). */
  start: number;
  end: number;
  /** The reference as written: `@path`, `@"path"`, or a markdown link. */
  token: string;
  /** The path, as the harness reads it. */
  path: string;
  /** A markdown link's text (the name a reply or a Codex message shows). */
  label?: string;
}

/** Text files no viewer or highlighter claims, still named bare often enough. */
const PLAIN = new Set(['txt', 'log', 'ini', 'cfg', 'conf', 'env', 'lock', 'rtf', 'jsonl', 'ipynb', 'plist', 'zip', 'gz', 'tgz']);

/** A file type people name bare (`@notes.md`, `@Design.pdf`), so `@john.doe` stays a name. */
function knownExtension(path: string) {
  return filePreviewKind(path) !== 'source' || langFromPath(path) !== 'text' || PLAIN.has(previewExtension(path));
}

/** Whether a word after `@` names a file (or a folder, written with its trailing `/` as the @ menu inserts one). */
export function fileMentionPath(path: string) {
  return sharedPath(path, knownExtension);
}

/** The file references in a text, in order; an `@` inside a markdown link is the link's. `links`: read the links too (a bubble). */
export function fileMentions(text: string, { links = false } = {}): FileMention[] {
  return scanFileMentions(text, { known: knownExtension, links });
}
