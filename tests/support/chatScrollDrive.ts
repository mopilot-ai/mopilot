// Compiles the chat scroll's core with its Swift driver and returns what the driver printed, for the chat scroll test files (each says itself that it needs a Mac, so CI sees it).
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Why the driver cannot be built here (no Swift compiler), or false. */
export function swiftMissing(): string | false {
  try {
    execFileSync('swiftc', ['--version'], { stdio: 'ignore' });
    return false;
  } catch {
    return 'needs swiftc';
  }
}

/** Compiles the core with the driver (as main.swift: top-level code is only allowed there) and returns what the driver printed. */
export function drive(): Record<string, any> {
  const dir = mkdtempSync(join(tmpdir(), 'chat-scroll-'));
  try {
    const file = (path: string) => new URL(path, import.meta.url).pathname;
    copyFileSync(file('../fixtures/mobile/ChatScrollDriver.swift'), join(dir, 'main.swift'));
    const drivers = ['Sim', 'ReviewScenarios', 'GapScenarios', 'FindingScenarios', 'MeasuredScenarios'];
    const sources = [
      ...['ChatScroll', 'ChatRowShift'].map((name) => file(`../../mobile/modules/mopilot-chat-surface/ios/${name}.swift`)),
      ...drivers.map((name) => file(`../fixtures/mobile/ChatScroll${name}.swift`)),
    ];
    execFileSync('swiftc', ['-o', join(dir, 'drv'), ...sources, join(dir, 'main.swift')], { stdio: 'pipe', timeout: 240_000 });
    return JSON.parse(execFileSync(join(dir, 'drv'), { encoding: 'utf8' }));
  } finally {
    rmSync(dir, { recursive: true });
  }
}
