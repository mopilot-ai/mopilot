// The app lets nothing be selected (.app in src/styles/app/base.css). Text that is there to be read says otherwise: without that it can be
// neither copied nor quoted, and "Add to chat" on a machine's file never came up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { appCss } from './support/app-css.ts';

/** The views of a file, a diff, a document or a command's output, each by the element that holds its text. */
const READ = [
  '.remote-file-text',
  '.file-markdown-preview',
  '.file-legacy-preview',
  '.preview-table-scroll table',
  '.pdf-page-text',
  '.cp-diffs',
  '.pr-body',
  '.pr-files',
  '.cloud-status',
  '.cloud-file',
  '.setup-output',
  '.host-step-output',
  '.approval-diffs',
  '.sage-gate-command',
  '.plan-pane-scroll',
  '.skill-pane-content',
  '.skill-detail-body',
  '.thread-scroll',
];

test('the text of a file, a diff or a command can be selected, though the app selects nothing by default', () => {
  const says = new Map<string, string>();
  const failedCommit = readFileSync(new URL('../src/components/panels/finishButton.module.css', import.meta.url), 'utf8');
  postcss.parse(appCss() + failedCommit).walkRules((rule) => {
    rule.walkDecls('user-select', (d) => rule.selectors.forEach((s) => says.set(s, d.value)));
  });
  assert.equal(says.get('.app'), 'none');
  assert.deepEqual(
    [...READ, '.output'].filter((s) => says.get(s) !== 'text'),
    [],
  );
});
