// The icon of a file mention by file type (picker row, composer chip, bubble chip, path link): one lookup from the path's kind.

import type { LucideIcon } from 'lucide-react';
import { fileKind, type FileKind } from '../../lib/fileIcon';
import {
  Atom,
  BookOpen,
  Braces,
  CodeXml,
  File,
  FileArchive,
  FileCode,
  FileCog,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileTerminal,
  FileText,
  FileType,
  Folder,
  Hash,
  Package,
  Presentation,
} from './icons';

const ICONS: Record<FileKind, LucideIcon> = {
  folder: Folder,
  html: CodeXml,
  typescript: FileCode,
  react: Atom,
  javascript: FileCode,
  python: FileCode,
  rust: FileCode,
  css: Braces,
  code: FileCode,
  json: FileJson,
  markdown: FileText,
  pdf: FileType,
  image: FileImage,
  spreadsheet: FileSpreadsheet,
  word: FileText,
  slides: Presentation,
  notebook: BookOpen,
  shell: FileTerminal,
  config: FileCog,
  archive: FileArchive,
  build: Package,
  hash: Hash,
  text: FileText,
  file: File,
};

/** The icon component for a path (`isDir` for a folder written without its trailing `/`). */
export function fileIcon(path: string, isDir = false): LucideIcon {
  return ICONS[fileKind(path, isDir)];
}

export function FileTypeIcon({ path, isDir = false, size = 15 }: { path: string; isDir?: boolean; size?: number }) {
  const Icon = fileIcon(path, isDir);
  return <Icon size={size} className="file-type-icon" data-kind={fileKind(path, isDir)} aria-hidden="true" />;
}
