// Whether the side pane around a component is closed (kept mounted for its browser pages and shells): what reads git, files or a command's output stops meanwhile, and reads once when the pane opens. State and drafts stay. A file tab in a chat's worktree is the exception (FilePreview's whileClosed).
import { createContext, useContext } from 'react';

export const PaneClosed = createContext(false);
export const usePaneClosed = () => useContext(PaneClosed);
