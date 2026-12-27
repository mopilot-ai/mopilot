// Remote switches, as the main process resolved them (electron/platform/flags.cjs): a kill flag is on when this build
// ships it on and the server hasn't switched it off; a toggle flag may also be turned on by the server.
import { useSyncExternalStore } from 'react';
import { native } from './native';

export type FlagKey =
  | 'harness.codex.enabled'
  | 'harness.claude.enabled'
  | 'tier.basic.enabled'
  | 'acp.signInMethods'
  | 'host.unattended'
  | 'host.machinePage'
  | 'host.codePair'
  | 'hosts.nativeSessions'
  | `harness.acp.${string}.enabled`
  | 'shared.computerUse.enabled'
  | 'shared.computerUse.unattended'
  | 'shared.computerUse.parityTools'
  | 'shared.computerUse.hideBeforeAction'
  | 'app.update.stealth'
  | 'shared.codeHost.pages'
  | 'shared.fallback.chain'
  | 'shared.compat.updateCard'
  | 'shared.worktrees.flow'
  | 'shared.computerAccess.enabled'
  | 'shared.browser.extension'
  | 'shared.browser.panelCdp'
  | 'shared.browser.parityTools'
  | 'shared.browser.turnTrace'
  | 'momo.outputs'
  | 'shared.browser.devPreview'
  | 'shared.browser.agentCursor'
  | 'shared.browser.viewTabs'
  | 'shared.browser.import'
  | 'shared.browser.loginAssist'
  | 'shared.browser.siteRiskRemote'
  | 'shared.browser.chromeRelay'
  | 'shared.browser.chromeExtension'
  | 'shared.visionFallback'
  | 'shared.dictation.enabled'
  | 'shared.dictation.local'
  | 'shared.dictation.chatgptStream'
  | 'channel.claude.sdkMcp'
  | 'channel.codex.threadConfigMcp'
  | 'channel.acp.sessionMcp'
  | 'chat.replyToMessage'
  | 'chat.rewindKeepFiles'
  | 'plugins.claude'
  | 'plugins.codex'
  | 'plugins.acp'
  | 'codex.disableUserNodeRepl'
  | 'native.codex.enabled'
  | 'native.codex.inAppBrowser'
  | 'native.claude.chrome'
  | 'codex.browser.chromeExtension'
  | 'shared.browser.chromeExtensionByDefault'
  | 'shared.browser.chromeExtensionAutoAdd'
  | 'shared.browser.chromePageTree'
  | 'shared.browser.chromePageDiff'
  | 'shared.browser.chromePageText'
  | 'data.legacyMirror'
  | 'remote.folderPicker'
  | 'shared.perf.probe'
  | 'momo.enabled'
  | 'momo.hostLink'
  | 'superagent'
  | 'molly'
  | 'molly.asks'
  | 'molly.slack'
  | 'phone.lockScreenTriage'
  | 'remote.enabled'
  | 'chat.approvalTarget'
  | 'chat.switchKeepsAccess'
  | 'ui.emptyHints'
  | 'cli.enabled'
  | 'host.cloud'
  | 'host.enabled';

export function isEnabled(key: FlagKey): boolean {
  return native.flags.isEnabled(key);
}

/** A first-class harness the server hasn't switched off. */
export const harnessEnabled = (h: 'codex' | 'claude') => isEnabled(`harness.${h}.enabled`);

/** The first-class harnesses the server hasn't switched off, in picker order. */
export function useEnabledHarnesses(): ('codex' | 'claude')[] {
  const codex = useFlag('harness.codex.enabled');
  const claude = useFlag('harness.claude.enabled');
  return [...(codex ? ['codex' as const] : []), ...(claude ? ['claude' as const] : [])];
}

/** A flag in a component: re-renders when main pushes a changed snapshot. */
export function useFlag(key: FlagKey): boolean {
  // a test's or a partial preload's bridge may have no flags: the switch reads as off rather than failing the window
  return useSyncExternalStore(
    (cb) => (native.flags?.onChanged ? native.flags.onChanged(cb) : () => undefined),
    () => native.flags?.isEnabled?.(key) === true,
  );
}
