// The fake ACP agent's sessions (fake-acp-agent.mjs): a session's folder and history on disk ($FAKE_ACP_STATE), so session/load and resume find it after a restart, and what a session answers about its modes and config.
import fs from 'node:fs';
import path from 'node:path';

/** save(id, session) and saved(id) for the state folder `state` (null: nothing is kept). */
export function savedSession(state) {
  const file = (id) => (state ? path.join(state, `${encodeURIComponent(id)}.json`) : null);
  return {
    save(id, s) {
      const f = file(id);
      if (!f) return;
      fs.mkdirSync(state, { recursive: true });
      fs.writeFileSync(f, JSON.stringify({ cwd: s.cwd, history: s.history }));
    },
    saved(id) {
      const f = file(id);
      try {
        return f ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
      } catch {
        return null;
      }
    },
  };
}

/** For a profile: `configOptions(s)`, its options at the session's values, and `reopened(s)`, what session/load and session/resume answer (the session's modes and config, as session/new does). */
export function sessionAnswers(profile) {
  const configOptions = (s) => (profile.configOptions ?? []).map((o) => ({ ...o, currentValue: s.config[o.id] }));
  const reopened = (s) => ({
    ...(profile.modes ? { modes: { ...profile.modes, currentModeId: s.mode } } : {}),
    ...(profile.configOptions ? { configOptions: configOptions(s) } : {}),
  });
  return { configOptions, reopened };
}
