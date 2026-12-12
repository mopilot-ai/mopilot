// The choices a New chat start sends to the Mac or a Host: this Mac's own project/worktree/skills, or a Host's explicit folder, uploaded images and its own account. Split out of NewChat.tsx so that screen's own render and state stay the whole of its file.
import type { CredentialSource } from './machines';
import type { useMacFolder } from './useMacFolder';
import type { useMachinePick } from './useMachinePick';

export function startPicks(o: {
  harness: string;
  text: string;
  model: string | null;
  effort: string | null;
  permission: string | null;
  account: string | null;
  project: string | null;
  worktree: boolean;
  attachments: string[];
  skills: string[];
  where: ReturnType<typeof useMachinePick>;
  macFolder: ReturnType<typeof useMacFolder>;
  source?: CredentialSource | null;
}) {
  const { harness, text, model, effort, permission, where } = o;
  // A Host receives explicit uploaded images, its folder and its own account; local project/worktree/skill references remain here.
  return o.where.remote
    ? {
        harness,
        text,
        projectId: null,
        model,
        effort,
        permission,
        account: null,
        worktree: false,
        attachments: o.attachments,
        hostId: where.host,
        folder: where.folder,
        ...(o.source ? { credential: { source: o.source } } : {}),
      }
    : {
        harness,
        text,
        projectId: o.project,
        model,
        effort,
        permission,
        account: o.account,
        worktree: o.worktree && !!o.project,
        attachments: o.attachments,
        ...(o.macFolder.folder ? { folder: o.macFolder.folder } : {}),
        ...(o.skills.length ? { skills: o.skills } : {}),
      };
}
