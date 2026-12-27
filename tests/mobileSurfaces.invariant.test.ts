// The screens outside the main structure (Changes, Terminal, Scheduled, Bots, MoMo) and the system surfaces (widget, Live Activity) use the shared tokens: no orange, amber, green, serif or old glass line, and the native colour is the app's accent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..', 'mobile');
const src = path.join(root, 'src');

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.tsx$/.test(e.name) ? [p] : [];
  });

const surfaces = [
  ...walk(path.join(src, 'screens')).filter(
    (f) => /\/(Review|Terminal|Bots|Scheduled|useChannelsPage|Momo[A-Za-z]*)\.tsx$/.test(f) || f.includes('/momoPhone/'),
  ),
  ...['DiffView', 'FileView', 'LineNote', 'MirrorGate', 'TerminalInput'].map((n) => path.join(src, 'components', `${n}.tsx`)),
  path.join(src, 'share', 'ShareCard.tsx'),
];

const BANNED =
  /theme\.(orange|amber|warn|ok|okSoft|info|infoSoft|claude|claudeSoft|codex|codexSoft|warnSoft|glassLine)\b|serifFamily|\bserif\b|shadow(Color|Opacity|Radius|Offset)|elevation:/;

test('the surfaces outside the main structure use no orange, amber, green, serif, shadow or glass line', () => {
  assert.ok(surfaces.length > 25);
  const bad = surfaces.filter((f) =>
    BANNED.test(
      readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, ''),
    ),
  );
  assert.deepEqual(
    bad.map((f) => path.relative(src, f)),
    [],
  );
});

test('no surface writes a numeric border radius', () => {
  const bad = surfaces.filter((f) => /\bborder(?:Top|Bottom)?(?:Left|Right)?Radius\s*:\s*\d/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(
    bad.map((f) => path.relative(src, f)),
    [],
  );
});

test('the Live Activity and the widgets colour with the accent, never amber, and use text styles not point sizes', () => {
  const live = readFileSync(path.join(root, 'plugins/LiveActivity/LiveActivity.swift'), 'utf8');
  const widgets = readFileSync(path.join(root, 'plugins/Widgets/StatusWidgets.swift'), 'utf8');
  for (const swift of [live, widgets]) {
    assert.match(swift, /private let accent = /);
    assert.doesNotMatch(swift, /amber|orange|\.font\(\.system\(size:/);
  }
  assert.match(live, /kind == "needs" \? accent/);
  assert.match(widgets, /digest\.count > 0 \? accent/);
  assert.match(readFileSync(path.join(root, 'plugins/Widgets/WidgetDigest.swift'), 'utf8'), /return "All clear"/);
});
