// The pinned Orca text is listed, licensed and kept apart: every vendored file is in the manifest, every listed file exists, the MIT notice ships, and the copied words name MoPilot's tools rather than Orca's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const vendor = path.join(root, 'shared/molly/vendor/orca');
const manifest = JSON.parse(fs.readFileSync(path.join(vendor, 'manifest.json'), 'utf8'));

test('the manifest and the vendor folder agree', () => {
  assert.equal(manifest.licence, 'MIT');
  assert.equal(manifest.commit, '67cc3daf724f19847760e8f4065463a787f1865c');
  const listed = new Set(manifest.files.map((f: any) => f.path));
  // every file, in subfolders too (the templates)
  const present = fs
    .readdirSync(vendor, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => path.relative(vendor, path.join(d.parentPath, d.name)))
    .filter((f) => !['README.md', 'NOTICE', 'manifest.json'].includes(f));
  assert.deepEqual([...listed].sort(), present.sort());
  for (const file of manifest.files) {
    assert.ok(fs.existsSync(path.join(vendor, file.path)), file.path);
    assert.ok(file.from.length > 0, file.path);
    assert.equal(file.change, 'adapted: MoPilot tool names; product names, mascots and links removed');
  }
});

test('the MIT notice ships with the copied text', () => {
  const notice = fs.readFileSync(path.join(vendor, 'NOTICE'), 'utf8');
  assert.match(notice, /MIT License/);
  assert.match(notice, /Copyright \(c\) 2026 Lovecast Inc\./);
  assert.match(notice, /Permission is hereby granted/);
  assert.match(fs.readFileSync(path.join(vendor, 'README.md'), 'utf8'), /67cc3daf724f19847760e8f4065463a787f1865c/);
});

test('the copied words point at MoPilot tools and carry no Orca product names', async () => {
  const { BOT_TOOLS_TEXT, BOT_RULES_TEXT } = await import('../shared/molly/vendor/orca/preamble.mjs');
  const text = `${BOT_TOOLS_TEXT}\n${BOT_RULES_TEXT}`;
  assert.match(text, /bot_item_list/);
  assert.match(text, /bot_worker_start/);
  assert.doesNotMatch(text, /\bOrca\b/i);
  assert.doesNotMatch(text, /orca-cli|orcad/i);
});

test('the copied background prompts carry no Orca product names either', async () => {
  const { prWaitPrompt, lookAroundPrompt, tidyUpPrompt } = await import('../shared/molly/vendor/orca/rhythms.mjs');
  const text = [
    prWaitPrompt({ name: 'n', url: 'u', attempt: 1, maxAttempts: 2, worker: 'w', change: 'c', itemNumber: 1 }),
    lookAroundPrompt({ focus: '', open: [], started: [], dismissed: [], max: 3 }),
    tidyUpPrompt({ numbered: '', maxLossPercent: 20 }),
  ].join('\n');
  assert.doesNotMatch(text, /\bOrca\b/i);
  assert.doesNotMatch(text, /orca-cli|orcad|orca:\/\//i);
});

test('the copied templates and skills carry no Orca product names, and each template names only skills that exist', async () => {
  const { BOT_TEMPLATES, TEMPLATE_SKILLS } = await import('../shared/molly/templates.mjs');
  const text = JSON.stringify(BOT_TEMPLATES) + Object.values(TEMPLATE_SKILLS).join('\n');
  assert.doesNotMatch(text, /\bOrca\b|\borca\b/);
  assert.equal(BOT_TEMPLATES.length, 24);
  for (const t of BOT_TEMPLATES) for (const s of t.skills ?? []) assert.ok(TEMPLATE_SKILLS[s], `${t.id}: ${s}`);
  assert.equal(
    BOT_TEMPLATES.some((t: any) => 'mascot' in t),
    false,
  );
});
