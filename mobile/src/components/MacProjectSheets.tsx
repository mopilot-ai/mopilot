// Where a new chat on the Mac runs: the Project sheet and, for a Mac that offers it, the "Other folder…" sheet it opens (useMacFolder.ts).
import type { Project, Owned } from '../remote/client';
import { folderChip } from '../remote/folders';
import { recentFolders, type useMacFolder } from '../remote/useMacFolder';
import { useTheme } from '../theme';
import { Chip } from './Glass';
import { Icon } from './Icon';
import { ProjectSheet } from './NewChatSheets';
import { OtherFolderSheet } from './OtherFolderSheet';

/** The project chip: its name and, when the Mac said, the branch its folder is on. */
export const projectChip = (project: Project | undefined, worktree: boolean) =>
  project ? [project.label, worktree ? 'new worktree' : project.branch].filter(Boolean).join(' · ') : 'No project';

export function MacProjectChip({
  macFolder,
  project,
  worktree,
  open,
}: {
  macFolder: ReturnType<typeof useMacFolder>;
  project?: Project;
  worktree: boolean;
  open: () => void;
}) {
  const theme = useTheme();
  return (
    <Chip
      label="Project"
      value={macFolder.folder ? folderChip(macFolder.folder) : projectChip(project, worktree)}
      icon={<Icon name="arrow.triangle.branch" glyph="⑂" size={15} color={theme.ink} />}
      onPress={open}
    />
  );
}

export function MacProjectSheets({
  sheet,
  open,
  dismissSheet,
  here,
  pairId,
  request,
  projects,
  project,
  worktree,
  setWorktree,
  macFolder,
}: {
  /** Which sheet of the page is up. */
  sheet: string | null;
  open: (sheet: 'folder') => void;
  /** Both child sheets own their hardware Back binding through BottomSheet. */
  dismissSheet: () => void;
  /** The chat runs on this Mac: a machine has a folder sheet of its own. */
  here: boolean;
  pairId: string | null;
  request: Owned;
  projects: Project[];
  project: string | null;
  worktree: boolean;
  setWorktree: (on: boolean) => void;
  macFolder: ReturnType<typeof useMacFolder>;
}) {
  const offered = here && macFolder.offered;
  return (
    <>
      <ProjectSheet
        open={sheet === 'project'}
        close={dismissSheet}
        projects={projects}
        project={project}
        worktree={worktree}
        pick={macFolder.pickProject}
        setWorktree={setWorktree}
        folder={macFolder.folder}
        other={offered ? () => open('folder') : undefined}
      />
      {offered && (
        <OtherFolderSheet
          open={sheet === 'folder'}
          close={dismissSheet}
          request={request}
          recent={recentFolders(pairId)}
          pick={macFolder.pick}
        />
      )}
    </>
  );
}
