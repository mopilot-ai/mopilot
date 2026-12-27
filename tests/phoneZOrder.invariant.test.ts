// A zIndex is compared with everything on the page, not only with its neighbours: a chat's header (zIndex 1) stood in front of the page's sheets, stayed bright over their
// scrim and could be pressed under them. So a part that is put in front stands in a group of its own (isolation), and this list says whose.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.join(import.meta.dirname, '../mobile/src');
const read = (file: string) => fs.readFileSync(path.join(SRC, file), 'utf8');
/** Each file that uses zIndex, and the file that ends its reach. */
const GROUPS: Record<string, string> = {
  'chat/ChatTop.tsx': 'chat/ChatFrame.tsx',
  'components/SettingsFrame.tsx': 'components/SettingsFrame.tsx',
  // both menus open inside the chat's header, which is in the frame's group
};
/** The developer's probe is meant to stand over everything. */
const OVER_ALL = ['components/PerfProbe.tsx'];

test('what is put in front with zIndex stays in a group of its own, under the page’s sheets', () => {
  const users = (fs.readdirSync(SRC, { recursive: true }) as string[])
    .filter((file) => /\.tsx?$/.test(file) && /\bzIndex:/.test(read(file)))
    .filter((file) => !OVER_ALL.includes(file));
  assert.deepEqual(users.sort(), Object.keys(GROUPS).sort(), 'a new zIndex needs a group: isolation on the view that should contain it');
  for (const frame of new Set(Object.values(GROUPS))) assert.match(read(frame), /isolation: 'isolate'/, frame);
});
