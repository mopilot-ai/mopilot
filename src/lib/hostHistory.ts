// What `host.gitHistory` takes and answers: a machine's commits and branches, and one commit's or branch comparison's patch (host/src/hostRead.mjs history).
import type { CommitInfo, HistoryCommit, HistoryRef } from '../../shared/gitHistory.mjs';

export type HostHistoryQuery = { path: string } & (
  | { op: 'commits'; skip?: number; query?: string }
  | { op: 'refs' }
  | { op: 'commit'; sha: string }
  | { op: 'compare'; ref: string }
);
export type HostHistory = {
  isRepo: boolean;
  commits?: HistoryCommit[];
  more?: boolean;
  refs?: HistoryRef[];
  patch?: string;
  truncated?: boolean;
  unreadable?: boolean;
  gone?: boolean;
  missing?: boolean;
  info?: CommitInfo;
};
