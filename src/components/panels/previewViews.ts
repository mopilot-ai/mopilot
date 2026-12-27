// The one table of file viewers that load on demand: a preview kind names its component.
import { type ComponentType, lazy, type LazyExoticComponent } from 'react';
import type { FilePreviewKind } from '../../../shared/filePreview.mjs';

export type PreviewViewProps = {
  path: string;
  /** a new value means the file was written again, or Refresh was pressed */
  revision?: string;
  /** the file's text, for the kinds that are read as text; null for the ones that read the file themselves */
  text: string | null;
  onRetry: () => void;
};

export const previewViews: Partial<Record<FilePreviewKind, LazyExoticComponent<ComponentType<PreviewViewProps>>>> = {
  notebook: lazy(() => import('./FileNotebookPreview').then((m) => ({ default: m.FileNotebookPreview }))),
  database: lazy(() => import('./FileDatabasePreview').then((m) => ({ default: m.FileDatabasePreview }))),
  book: lazy(() => import('./FileBookPreview').then((m) => ({ default: m.FileBookPreview }))),
};
