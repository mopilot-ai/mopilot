// Per-turn Auto routing badge shown after each Auto-routed message: harness icon and name, model and effort.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import type { ReactNode } from 'react';
import { useStore } from '../../../store/core';
import { autoRouteHarnessName, autoRouteModelName, formatAutoRoute } from '../../../session/harness/autoRoute';
import { HarnessMark, hasHarnessMark } from '../../harness/marks';
import { Tooltip } from '../../ui/Popover';
import type { TurnAutoRoute as TurnAutoRouteData } from '../../../../shared/model/session';
import styles from './turnAutoRoute.module.css';

/** The compact harness · model · effort summary shown after an Auto-routed message. */
export function TurnAutoRoute({ route }: { route: TurnAutoRouteData }) {
  const harness = useStore((s) => autoRouteHarnessName(route.harness, s.basicHarnesses));
  const model = useStore((s) => autoRouteModelName(route, { codex: s.models, claude: s.claude?.models, basic: s.basicHarnesses }));
  const { text, tip } = formatAutoRoute(harness, model, route);
  return (
    <Tooltip label={tip}>
      <span
        className={`${styles.badge}${route.fallback ? ` ${styles.fallback}` : ''}`}
        data-auto-route-mode={route.mode}
        data-auto-route-fallback={route.fallback ? 'true' : undefined}
        aria-label={tip}
      >
        {hasHarnessMark(route.harness) && (
          <span className={styles.icon} aria-hidden="true">
            <HarnessMark harness={route.harness} label={harness} size={12} />
          </span>
        )}
        <span className={styles.text}>{text}</span>
      </span>
    </Tooltip>
  );
}

/** Keeps the turn's action buttons and its Auto-route badge on one footer row without hiding the badge on earlier turns. */
export function TurnAutoRouteFooter({
  route,
  afterEdited,
  children,
}: {
  route: TurnAutoRouteData;
  afterEdited?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={`${styles.footer}${afterEdited ? ` ${styles.afterEdited}` : ''}`}>
      {children}
      <TurnAutoRoute route={route} />
    </div>
  );
}
