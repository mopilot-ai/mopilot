// The Changes pane's header: the scope and its menu with the commit and branch pickers, the shown counts, the toolbar and its two menus.
import { useState, type ReactNode } from 'react';
import type { ChangesSource } from '../../lib/changesSource';
import { scopeLabel, type PaneScope } from '../../lib/changesScopes';
import type { DiffFile } from '../diff/DiffView';
import { diffTotals } from '../../lib/diff';
import { relPath } from '../../lib/paths';
import { Menu, MenuItem, Tooltip, useAnchor } from '../ui/Popover';
import { Segmented } from '../pages/settings/Controls';
import { ChangesScopePicker, type PickerKind } from './ChangesScopePicker';
import { ChevronDown, RefreshCw, WrapText, ChevronsUpDown, Ellipsis, FileSearch, Files } from '../ui/icons';

/** The two ways a diff is read, as the segmented control's segments. */
const DIFF_MODES = [
  { value: 'unified' as const, label: 'Unified' },
  { value: 'split' as const, label: 'Split' },
];

export function ChangesHead({
  source,
  scope,
  setScope,
  inThread,
  lastTurnOnly,
  files,
  fileCwd,
  view,
  anyCollapsed,
  onRefresh,
  onToggleAll,
  onJump,
  langIcon,
  children,
}: {
  source: ChangesSource;
  scope: PaneScope;
  setScope: (next: PaneScope) => void;
  inThread: boolean;
  lastTurnOnly: boolean;
  /** the files the pane shows (null: not read yet): what the counts and Jump to file go by */
  files: DiffFile[] | null;
  fileCwd: string;
  view: {
    wrap: boolean;
    split: boolean;
    showFiles: boolean;
    setWrap(v: boolean): void;
    setSplit(v: boolean): void;
    setShowFiles(v: boolean): void;
  };
  anyCollapsed: boolean;
  onRefresh: () => void;
  onToggleAll: () => void;
  onJump: (path: string) => void;
  langIcon: (path: string) => ReactNode;
  /** the options menu's items */
  children: ReactNode;
}) {
  const { lastTurn } = source.capabilities;
  const { history } = source.capabilities;
  const optMenu = useAnchor();
  const jumpMenu = useAnchor();
  const scopeMenu = useAnchor();
  const [picking, setPicking] = useState<PickerKind | null>(null);
  const closePicker = () => setPicking(null);
  const totals = diffTotals(files ?? []);
  const { wrap, split, showFiles } = view;
  const collapseLabel = anyCollapsed ? 'Expand all diffs' : 'Collapse all diffs';
  const picker = (kind: PickerKind, label: string, checked: boolean) =>
    history.on ? (
      <MenuItem checked={checked} onSelect={() => setPicking(kind)}>
        {label}
      </MenuItem>
    ) : (
      <MenuItem disabled description={history.reason}>
        {label}
      </MenuItem>
    );

  return (
    <div className="cp-head">
      <button ref={scopeMenu.ref} className="cp-scope" onClick={scopeMenu.toggle}>
        <span>{scopeLabel(scope)}</span>
        <ChevronDown size={14} strokeWidth={2} />
        {files && (
          <span className="diff-stat">
            <span className="plus">+{totals.added}</span> <span className="minus">-{totals.removed}</span>
          </span>
        )}
      </button>
      <div className="cp-toolbar">
        <Tooltip label="Changes options">
          <button ref={optMenu.ref} className="cp-tool" onClick={optMenu.toggle} aria-label="Changes options">
            <Ellipsis size={16} strokeWidth={1.6} />
          </button>
        </Tooltip>
        <Tooltip label="Jump to file">
          <button ref={jumpMenu.ref} className="cp-tool" onClick={jumpMenu.toggle} aria-label="Jump to file">
            <FileSearch size={16} strokeWidth={1.6} />
          </button>
        </Tooltip>
        <Tooltip label="Refresh">
          <button className="cp-tool" onClick={onRefresh} aria-label="Refresh">
            <RefreshCw size={16} strokeWidth={1.6} />
          </button>
        </Tooltip>
        <Tooltip label="Word wrap">
          <button className={`cp-tool ${wrap ? 'on' : ''}`} onClick={() => view.setWrap(!wrap)} aria-label="Word wrap" aria-pressed={wrap}>
            <WrapText size={16} strokeWidth={1.6} />
          </button>
        </Tooltip>
        <Tooltip label={collapseLabel}>
          <button className="cp-tool" aria-label={collapseLabel} onClick={onToggleAll}>
            <ChevronsUpDown size={16} strokeWidth={1.6} />
          </button>
        </Tooltip>
        {/* the mode says its own name: an icon-only chip left the user to click to find out what it did */}
        <Segmented
          className="cp-mode"
          label="Diff mode"
          value={split ? 'split' : 'unified'}
          options={DIFF_MODES}
          onChange={(mode) => view.setSplit(mode === 'split')}
        />
        <Tooltip label={showFiles ? 'Hide files' : 'Show files'}>
          <button
            className={`cp-tool ${showFiles ? 'on' : ''}`}
            onClick={() => view.setShowFiles(!showFiles)}
            aria-label={showFiles ? 'Hide files' : 'Show files'}
            aria-pressed={showFiles}
          >
            <Files size={16} strokeWidth={1.6} />
          </button>
        </Tooltip>
      </div>
      <Menu anchor={optMenu.anchor} open={optMenu.open} onClose={optMenu.close} placement="bottom-end" width={220}>
        {children}
      </Menu>
      <Menu anchor={jumpMenu.anchor} open={jumpMenu.open} onClose={jumpMenu.close} placement="bottom-end" width={280}>
        {(files ?? []).map((f) => (
          <MenuItem key={f.path} icon={langIcon(f.path)} onSelect={() => onJump(f.path)}>
            {relPath(f.path, fileCwd)}
          </MenuItem>
        ))}
      </Menu>
      <Menu anchor={scopeMenu.anchor} open={scopeMenu.open} onClose={scopeMenu.close} placement="bottom-start" width={220}>
        {inThread &&
          (lastTurn.on ? (
            <MenuItem checked={scope === 'turn'} onSelect={() => setScope('turn')}>
              Last Turn
            </MenuItem>
          ) : (
            <MenuItem disabled description={lastTurn.reason}>
              Last Turn
            </MenuItem>
          ))}
        {!lastTurnOnly && (
          <>
            <MenuItem checked={scope === 'uncommitted'} onSelect={() => setScope('uncommitted')}>
              Uncommitted changes
            </MenuItem>
            <MenuItem checked={scope === 'branch'} onSelect={() => setScope('branch')}>
              Branch changes
            </MenuItem>
            {picker('commits', 'Commits', scope.startsWith('commit:'))}
            {picker('refs', 'Compare with…', scope.startsWith('compare:'))}
          </>
        )}
        {lastTurnOnly && (
          <MenuItem disabled description="Turn off Show only last turn changes in Settings → Git">
            Git-based diffs are off
          </MenuItem>
        )}
      </Menu>
      <ChangesScopePicker
        kind={picking}
        history={source.history}
        anchor={scopeMenu.anchor}
        onClose={closePicker}
        selected={scope}
        onPick={(next) => {
          closePicker();
          setScope(next);
        }}
      />
    </div>
  );
}
