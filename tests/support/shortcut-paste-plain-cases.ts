// Edit → Paste and Match Style against the real App fixture: the menu's command reaches src/lib/plainPaste.ts, and a field outside the composer pastes as itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { native } from '../../src/lib/native.ts';

export function registerPastePlainCases(fx: any) {
  const { reset, mount, cmd, unmount } = fx;
  test("the Paste and Match Style menu command pastes in a field outside the composer as that field's own match-style paste", async () => {
    reset();
    await mount();
    const bridge = native as any;
    const was = bridge.clipboard;
    let asked = 0;
    bridge.clipboard = { ...was, pasteMatchStyle: async () => void asked++ };
    try {
      document.body.focus();
      await cmd('paste-plain');
      assert.equal(asked, 1);
    } finally {
      bridge.clipboard = was;
      await unmount();
    }
  });
}
