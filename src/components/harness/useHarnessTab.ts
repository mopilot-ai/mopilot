// Which section of a harness's page is on screen (Codex's and Claude Code's Settings pages).
import { useState } from 'react';
import { useEffectOn } from '../../lib/effects';
import { useSearchHits } from '../../lib/searchHit';
import { HARNESS_TABS, isHarnessTab, type HarnessTab } from '../../lib/settingsNav';

/** The section `tab` names (the first for none), until another is pressed; a search hit goes back to the one its route names. */
export function useHarnessTab(tab: string | undefined) {
  const named = isHarnessTab(tab) ? tab : HARNESS_TABS[0].id;
  const [shown, setShown] = useState<HarnessTab>(named);
  const pressed = useSearchHits();
  useEffectOn([pressed], () => {
    setShown(named);
  });
  return [shown, setShown] as const;
}
