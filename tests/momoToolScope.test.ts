// MoMo's tools are default deny (#2139, electron/momo/contract/toolIsolation.cjs): every tool the app registers is decided, on
// exactly one list: one a MoMo chat may use (momoTool) or one it never gets (NOT_MOMO). The registrars and spec lists are
// booted with stand-ins and their names collected; a file that registers tools and isn't booted here fails too, so a new
// tool can't slip past the decision. Each tool a MoMo chat may use also has a trust class (electron/momo/toolTrust.cjs,
// #2283), so none skips MoMo's trust gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ELECTRON, registeredTools } from './support/registered-tools.ts';

export const GUARDS = ['electron/'];

const require = createRequire(import.meta.url);
const { momoTool, NOT_MOMO, NOT_MOMO_FAMILIES, MOMO_TOOLS, CHAT_TOOLS } = require('../electron/momo/contract/toolIsolation.cjs');
const { trustClassOf, CLASSES: TRUST_CLASSES } = require('../electron/momo/toolTrust.cjs');

/** Every file under electron/ that registers a tool in the registry (a register call given a tool, or a spec list). */
function registeringFiles(dir = '', out: string[] = []): string[] {
  for (const e of fs.readdirSync(path.join(ELECTRON, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'chrome-extension') registeringFiles(rel, out);
    } else if (rel.endsWith('.cjs')) {
      const text = fs.readFileSync(path.join(ELECTRON, rel), 'utf8');
      if (/\b(?:registry|capabilities|o\.registry|this\.o\.registry)\??\.register\(/.test(text) || /^const SPECS = /m.test(text))
        out.push(`electron/${rel}`);
    }
  }
  return out;
}

const decided = (name: string) => momoTool(name) !== (NOT_MOMO.includes(name) || NOT_MOMO_FAMILIES.some((re: RegExp) => re.test(name)));

test('every tool the app registers is decided for MoMo: allowed or kept out, never both, never neither', () => {
  const { names } = registeredTools();
  assert.ok(names.size > 100, `only ${names.size} tools found`);
  assert.deepEqual(
    [...names].filter((n) => !decided(n)).sort(),
    [],
    'decide each for MoMo chats: MOMO_TOOLS / MOMO_FAMILIES or NOT_MOMO in electron/momo/contract/toolIsolation.cjs',
  );
  // every name on the lists is a real tool
  assert.deepEqual(
    [...MOMO_TOOLS, ...NOT_MOMO].filter((n) => !names.has(n)),
    [],
  );
  // MoMo's own memory, the browser and computer use are in; every chat tool is out
  for (const n of [
    'momo_memory_search',
    'momo_routine_propose',
    'browser_navigate',
    'computer_click',
    'desktop_key',
    'show_pane',
    'wrap_up',
  ])
    assert.equal(momoTool(n), true, n);
  for (const n of [
    ...CHAT_TOOLS,
    'open_terminal_tab',
    'run_in_terminal',
    'read_terminal',
    'stop_terminal_tab',
    'design_check',
    'set_pr_monitor',
  ])
    assert.equal(momoTool(n), false, n);
});

test('every file that registers tools is booted here, so a new one is decided too', () => {
  const { booted } = registeredTools();
  assert.deepEqual(
    registeringFiles().filter((f) => !booted.includes(f)),
    [],
  );
  // the scan sees each way a file registers tools
  assert.ok(registeringFiles().includes('electron/app/ipc/prMonitor.cjs'));
  assert.ok(registeringFiles().includes('electron/capabilities/tools/computerSpecs.cjs'));
});

test("#2283: every tool a MoMo chat may use has a trust class, so a new browser or computer-use tool can't skip MoMo's trust gate", () => {
  const { names } = registeredTools();
  const allowed = [...names].filter((n) => momoTool(n));
  assert.deepEqual(
    allowed.filter((n) => trustClassOf(n) === null).sort(),
    [],
    'classify each in CLASSES in electron/momo/toolTrust.cjs: own, read, navigate or act',
  );
  // and every classified name is a real tool MoMo may use
  assert.deepEqual(
    Object.values(TRUST_CLASSES)
      .flat()
      .filter((n: any) => !names.has(n) || !momoTool(n)),
    [],
  );
  // what sends data out is never a read: navigation, typing, form fills, clicks, keys, uploads and scripts
  for (const n of ['browser_navigate', 'chrome_navigate', 'sage_browser_navigate', 'browser_tabs_create'])
    assert.equal(trustClassOf(n), 'navigate', n);
  // and what reads a page is a private read, which taints the chat
  for (const n of ['browser_get_page_text', 'browser_read_page', 'chrome_get_page_text', 'chrome_read_page', 'sage_browser_snapshot'])
    assert.equal(trustClassOf(n), 'page', n);
  for (const n of [
    'computer_type',
    'computer_click',
    'computer_key',
    'desktop_type',
    'desktop_key',
    'chrome_form_input',
    'browser_form_input',
    'sage_browser_type',
    'sage_browser_click',
    'browser_file_upload',
    'chrome_file_upload',
    'browser_javascript_exec',
    'chrome_javascript_tool',
    'browser_batch',
  ])
    assert.equal(trustClassOf(n), 'act', n);
});
