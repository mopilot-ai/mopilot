// What the fake Claude CLI answers to rewind_files: it lists notes.txt as the changed file, and a real (not dry) rewind writes the file back, so a spec can tell a restored file from one left alone.
import fs from 'node:fs';
import path from 'node:path';

export function fakeRewindFiles(r, log) {
  const notes = path.join(process.cwd(), 'notes.txt');
  log({ kind: 'rewind', uuid: r.user_message_id, dryRun: !!r.dry_run, file: notes });
  if (!r.dry_run) fs.writeFileSync(notes, 'restored by the fake rewind\n');
  return { canRewind: true, filesChanged: [notes], insertions: 1, deletions: 0 };
}
