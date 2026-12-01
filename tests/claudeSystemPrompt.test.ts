// What MoPilot appends to Claude Code's own system prompt (electron/harness/claude/sessionOptions.cjs): Claude in Chrome's
// first-input guidance only when it is on, the tool namespaces this app serves, and always how to write Bash commands the
// CLI's parser reads without stopping to ask, which it does in every mode but Full access.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildSessionOptions, SHELL_COMMAND_GUIDANCE } = require('../electron/harness/claude/sessionOptions.cjs');
const { INPUT_GUIDANCE } = require('../electron/harness/claude/chromeTabs.cjs');
const { toolNamespaceNote } = require('../electron/plugins/contract/vendorSkills.cjs');

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-claude-prompt-'));
const base = { type: 'preset', preset: 'claude_code', snapshot: true };

test("each Chrome setting appends its notes to Claude Code's own prompt, ending with the Bash command guidance", () => {
  const withChrome = { ...base, append: `${INPUT_GUIDANCE}\n\n${toolNamespaceNote({ nativeChrome: true })}\n\n${SHELL_COMMAND_GUIDANCE}` };
  const without = { ...base, append: `${toolNamespaceNote({ nativeChrome: false })}\n\n${SHELL_COMMAND_GUIDANCE}` };
  assert.deepEqual(buildSessionOptions({ cwd }, { nativeChrome: true }).systemPrompt, withChrome);
  assert.deepEqual(buildSessionOptions({ cwd }, { nativeChrome: false }).systemPrompt, without);
  assert.deepEqual(buildSessionOptions({ cwd }, {}).systemPrompt, without);
  // the guidance does not depend on the mode (a chat may leave Full access mid-conversation)
  assert.deepEqual(buildSessionOptions({ cwd, permission: 'full-access' }, {}).systemPrompt, without);
});

test('the Bash command guidance says why Claude Code asks and how to avoid it', () => {
  assert.match(
    SHELL_COMMAND_GUIDANCE,
    /asks the user to approve one it cannot read for sure, in every mode but Full access \(bypassPermissions\)/,
  );
  assert.match(SHELL_COMMAND_GUIDANCE, /Edit files with the Edit or Write tools, not with a script piped through the shell/);
  assert.match(SHELL_COMMAND_GUIDANCE, /write it to a file with the Write tool and run that file/);
  assert.match(SHELL_COMMAND_GUIDANCE, /Don't put code in a heredoc, even a quoted one/);
  assert.match(SHELL_COMMAND_GUIDANCE, /no zsh-only forms/);
  // Claude Code's own prompt passes commit messages through a heredoc, and the attribution line is not ASCII
  assert.match(
    SHELL_COMMAND_GUIDANCE,
    /commit messages and pull request bodies.*`git commit -F <file>` or `gh pr create --body-file <file>`/,
  );
  assert.match(SHELL_COMMAND_GUIDANCE, /takes precedence over advice to pass them, or edit files, through a heredoc/);
});
