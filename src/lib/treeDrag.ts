// A file or folder dragged out of a file tree: what a row carries and what the message box reads back.

export const TREE_DRAG_TYPE = 'application/x-mopilot-tree-path';
/** `path` is absolute on `machine` (null: this Mac). */
export type TreeDrag = { path: string; isDir: boolean; machine: string | null };

/** The props that make a tree row draggable. Only the message box reads its type, so a drop anywhere else does nothing. */
export function treeDrag(path: string, isDir: boolean, machine: string | null = null) {
  return {
    draggable: true,
    onDragStart: (e: { dataTransfer: DataTransfer }) => {
      e.dataTransfer.setData(TREE_DRAG_TYPE, JSON.stringify({ path, isDir, machine } satisfies TreeDrag));
      e.dataTransfer.effectAllowed = 'copy';
    },
  };
}

/** What a drop carries from a tree, null when it is something else (files from the Finder). */
export function readTreeDrag(data: DataTransfer): TreeDrag | null {
  const raw = data.types.includes(TREE_DRAG_TYPE) ? data.getData(TREE_DRAG_TYPE) : '';
  return raw ? (JSON.parse(raw) as TreeDrag) : null;
}
