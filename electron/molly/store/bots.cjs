// The bots table: one row per bot (name, home slug, the harness and model it runs on, its permission, whether it is paused, and its settings), and the changes to it.

const COLUMNS = 'id, name, slug, purpose, harness, model, effort, permission, paused, settings, created_at, updated_at';

const parseSettings = (text) => {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};

const rowOf = (r) =>
  r == null
    ? null
    : {
        id: r.id,
        name: r.name,
        slug: r.slug,
        purpose: r.purpose,
        harness: r.harness,
        model: r.model ?? null,
        effort: r.effort ?? null,
        permission: r.permission,
        paused: r.paused === 1,
        settings: parseSettings(r.settings),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };

/** @param {import('node:sqlite').DatabaseSync} db @param {{ now: () => number }} o */
function createBots(db, { now }) {
  return {
    list() {
      return db.prepare(`SELECT ${COLUMNS} FROM bots ORDER BY created_at, name`).all().map(rowOf);
    },
    get(id) {
      return rowOf(db.prepare(`SELECT ${COLUMNS} FROM bots WHERE id = ?`).get(id));
    },
    bySlug(slug) {
      return rowOf(db.prepare(`SELECT ${COLUMNS} FROM bots WHERE slug = ?`).get(slug));
    },
    /** A new bot; the caller has already checked the name and picked a free slug. */
    create({ id, name, slug, purpose = '', harness, model = null, effort = null, permission = 'default' }) {
      const at = now();
      db.prepare(
        'INSERT INTO bots (id, name, slug, purpose, harness, model, effort, permission, paused, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)',
      ).run(id, name, slug, purpose, harness, model, effort, permission, at, at);
      return this.get(id);
    },
    /** Changes one bot's fields; returns the row as saved (null when there is no such bot). */
    update(id, patch = {}) {
      const current = this.get(id);
      if (!current) return null;
      const next = {
        name: typeof patch.name === 'string' && patch.name ? patch.name : current.name,
        purpose: typeof patch.purpose === 'string' ? patch.purpose : current.purpose,
        harness: typeof patch.harness === 'string' && patch.harness ? patch.harness : current.harness,
        model: 'model' in patch ? patch.model || null : current.model,
        effort: 'effort' in patch ? patch.effort || null : current.effort,
        permission: typeof patch.permission === 'string' && patch.permission ? patch.permission : current.permission,
        paused: typeof patch.paused === 'boolean' ? (patch.paused ? 1 : 0) : current.paused ? 1 : 0,
        slug: typeof patch.slug === 'string' && patch.slug ? patch.slug : current.slug,
      };
      db.prepare(
        'UPDATE bots SET name = ?, purpose = ?, harness = ?, model = ?, effort = ?, permission = ?, paused = ?, slug = ?, updated_at = ? WHERE id = ?',
      ).run(next.name, next.purpose, next.harness, next.model, next.effort, next.permission, next.paused, next.slug, now(), id);
      return this.get(id);
    },
    /** Replaces one bot's settings (look around, tidy-up, who may ask, connectors); returns the row as saved. */
    setSettings(id, settings) {
      db.prepare('UPDATE bots SET settings = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(settings ?? {}), now(), id);
      return this.get(id);
    },
    /** Removes the record; the home folder and its files stay on disk for the owner. Reports the row removed. */
    remove(id) {
      const current = this.get(id);
      if (!current) return null;
      db.prepare('DELETE FROM bots WHERE id = ?').run(id);
      return current;
    },
  };
}

module.exports = { createBots };
