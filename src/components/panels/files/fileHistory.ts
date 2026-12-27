// A file's last commits, read from git in the file's folder, with the path the file had in each.

import { blameFailure } from '../../../lib/gitBlame';
import { native } from '../../../lib/native';
import { dirname, fileName } from '../../../lib/paths';
import { isWin } from '../../../lib/platform';

export type FileCommit = { sha: string; author: string; time: number; subject: string; path: string };
export type FileHistory = { commits: FileCommit[] } | { error: string };

export const HISTORY_MAX = 30;

/** `git log` records, each a line of fields and then the path the commit holds the file at. */
export function parseHistory(output: string): FileCommit[] {
  return output.split('\x1e').flatMap((record) => {
    // `-z` leaves a name as it is (else one that is not ASCII comes quoted and escaped), ending each field with NUL
    const [head, ...names] = record.split('\0');
    const [sha, author, time, subject] = head.split('\x1f');
    const path = names.map((n) => n.replace(/^\n/, '')).find(Boolean);
    return sha && path ? [{ sha, author, time: Number(time) * 1000, subject, path }] : [];
  });
}

export async function readHistory(path: string): Promise<FileHistory> {
  const args = ['log', '--follow', `-${HISTORY_MAX}`, '--no-show-signature', '--name-only', '-z', '--format=%x1e%H%x1f%an%x1f%at%x1f%s'];
  const answer = await native.git.run(dirname(path), [...args, '--', fileName(path, isWin)]);
  if (answer.ok) return { commits: parseHistory(answer.stdout) };
  if (/does not have any commits/i.test(answer.stderr)) return { commits: [] };
  return { error: blameFailure(answer) };
}
