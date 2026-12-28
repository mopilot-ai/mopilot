// The side panel's model and permission menus (sidePanel.mjs). The model menu is laid out like the app's composer picker (src/components/harnessPicker/FirstTierPicker.tsx): it opens on the effort, under a row naming the harness and model that leads to the harness list with the models (More models for older versions); and a permission menu with each row's one-line difference. A pick goes to MoPilot, which applies it as the app's composer does (electron/app/chromePanelOptions.cjs); a chat's harness picked moves the chat there with its next message, as the app's picker does.
import { trackMenuSpace } from './panelMenuLayout.mjs';

/**
 * @typedef {{ id: string, label: string }} Effort
 * @typedef {{ id: string, label: string, description: string | null, efforts: Effort[], defaultEffort: string | null, more: boolean }} Model
 * @typedef {{ id: string, label: string, detail: string, disabled?: string, full?: boolean }} Permission `full`: the row turns on Full access (an older MoPilot marks none)
 * @typedef {{ models: Model[], model: string | null, effort: string | null, harness: string | null, automatic?: boolean, automaticEffort?: boolean, recommendedModel?: string | null, nativeModel?: boolean,
 *   harnessId?: string, switching?: boolean, menuOwner?: string, basicAccount?: { email: string | null, plan: string | null }, account?: { serving?: string | null }, permission: { title: string, value: string | null, next?: string, rows: Permission[] } | null }} Options
 */

export class PanelMenus {
  /**
   * @param {object} o
   * @param {any} o.document
   * @param {(method: string, params?: object) => Promise<any>} o.request one request to MoPilot
   * @param {(text: string, retry?: () => unknown) => void} o.onError the panel's error line
   * @param {(text: string) => void} [o.onOver] takes what it says back
   * @param {(harness: string) => void} o.onHarness the next new chat's harness picked
   * @param {() => void} [o.onModelMenu] the model menu was opened: the harnesses it lists are asked again
   */
  constructor(o) {
    this.o = o;
    trackMenuSpace(o.document);
    /** @type {{ harness?: string, chatId?: string } | null} the chat the menus are for, or the next new chat's harness */
    this.target = null;
    /** @type {Options | null} */
    this.now = null;
    this.more = false;
    /** the model menu's level: the effort ('effort') or the harnesses and models ('list'); it opens on the effort */
    this.view = 'effort';
    /** @type {Permission | null} the Full access row its question is up for, in the menu's place */
    this.full = null;
    /** @type {any} that question's Cancel */
    this.cancel = null;
    /** @type {Permission | null} the row whose question the menu holds now */
    this.drawn = null;
    /** the latest load: an older answer never replaces it */
    this.seq = 0;
    /** whether its question is out */
    this.asking = false;
    /** why the menus couldn't be read, as the panel says it */
    this.said = '';
    /** @type {(string | null)[] | null} what the menus were read for: their owner, then the chat's harness, account and model */
    this.observed = null;
    /** @type {{ id: string, label: string }[]} the harnesses a chat can run on now */
    this.harnesses = [];
    const $ = (/** @type {string} */ id) => o.document.getElementById(id);
    this.$ = $;
    $('model').addEventListener('click', () => this.toggle('model-menu'));
    $('perm').addEventListener('click', () => this.toggle('perm-menu'));
  }

  /** The harnesses the menu offers. */
  setHarnesses(/** @type {{ id: string, label: string }[]} */ list) {
    // the list is asked again each time the menu opens, and the answer is usually the same: the rows are not drawn again then, so a press that began on one is not lost to a row that was replaced under it
    const same =
      list.length === this.harnesses.length && list.every((h, i) => h.id === this.harnesses[i].id && h.label === this.harnesses[i].label);
    this.harnesses = list;
    if (!same) this.render();
  }

  /** The model and effort a message goes with: what the menu shows (none before it has loaded). */
  get pick() {
    if (this.target?.chatId || this.now?.nativeModel) return {};
    return this.now?.model
      ? {
          model: this.now.automatic ? null : this.now.model,
          ...(this.now.effort && !this.now.automaticEffort ? { effort: this.now.effort } : {}),
        }
      : {};
  }

  /** Current metadata invalidates menu snapshots; sending text itself never writes the snapshot back to the chat. */
  observe(chatId, state) {
    if (this.target?.chatId !== chatId || typeof state?.harness !== 'string') return;
    const seen = [state.menuOwner ?? null, state.harness, state.account ?? null, state.model ?? null];
    if (JSON.stringify(seen) === JSON.stringify(this.observed)) return;
    this.observed = seen;
    return this.load({ chatId });
  }

  /** No menus: a new chat that no harness can start yet. Why the last chat's couldn't be read is over with it. */
  clear() {
    this.seq++;
    this.asking = false;
    this.o.onOver?.(this.said);
    this.said = '';
    this.target = this.now = this.observed = null;
    this.#shut();
    this.render();
  }

  /** Reads the menus for a chat or a new chat's harness. */
  async load(/** @type {{ harness?: string, chatId?: string }} */ target) {
    if (this.target?.chatId !== target.chatId || this.target?.harness !== target.harness) this.observed = null;
    this.target = target;
    this.#shut();
    this.now = null;
    await this.#ask(target);
  }

  /**
   * Asks for the menus. Until they are read the chat's model and permissions can't be changed, so why they couldn't be is
   * said with Retry, and opening the model menu asks again as well.
   */
  async #ask(/** @type {{ harness?: string, chatId?: string }} */ target) {
    const seq = ++this.seq;
    this.asking = true;
    this.o.onOver?.(this.said);
    this.said = '';
    this.render();
    try {
      const now = await this.o.request('options', target);
      if (seq !== this.seq) return;
      this.now = now;
      // read with the owner they name: the chat's next read asks for them again only when something has changed since
      if (now.menuOwner && this.observed) this.observed[0] = now.menuOwner;
    } catch (e) {
      if (seq !== this.seq) return;
      this.said = String(/** @type {Error} */ (e).message);
      this.o.onError(this.said, () => this.load(target));
    }
    this.asking = false;
    this.render();
  }

  /** Closes the two, whose rows are about to be another chat's or nobody's. The + menu has none of those and stays: a read comes by itself, not by a press. */
  #shut() {
    this.full = null;
    this.$('model-menu').hidden = true;
    this.$('perm-menu').hidden = true;
  }

  /** Closes both, and the + menu (one menu open at a time). */
  close() {
    this.#shut();
    this.$('plus-menu').hidden = true;
  }

  toggle(/** @type {string} */ id) {
    const open = this.$(id).hidden;
    this.close();
    this.$(id).hidden = !open;
    if (open && id === 'model-menu') {
      this.view = 'effort';
      if (this.target && !this.now && !this.asking) void this.#ask(this.target);
    }
    if (open) this.render();
    // a harness still starting (or failing its check once) when the panel loaded may be ready now
    if (open && id === 'model-menu') this.o.onModelMenu?.();
  }

  /** The two buttons, and the menus' rows as they are now. */
  render() {
    const { document } = this.o;
    const $ = this.$;
    const now = this.now;
    const models = now?.models ?? [];
    const model = models.find((m) => m.id === now?.model) ?? null;
    const effort = model?.efforts.find((e) => e.id === now?.effort) ?? null;
    $('model').hidden = !this.target;
    $('model').textContent = model ? `${model.label}${effort ? ` ${effort.label}` : ''}` : (now?.harness ?? 'Choose model');
    const perm = now?.permission ?? null;
    $('perm').hidden = !now;
    $('perm').disabled = !perm;
    // a pick the running turn or the harness has not taken yet is what the next message goes with, and says so after its name
    const picked = perm?.next ?? perm?.value;
    const access = perm?.rows.find((r) => r.id === picked)?.label;
    // a harness without modes decides by itself what it may do
    $('perm').textContent = !perm
      ? `Set by ${now?.harness ?? 'the harness'}`
      : access
        ? `${access}${perm.next ? ' · next' : ''}`
        : perm.title;
    $('perm').title = perm?.next ? `${access} from the next turn` : '';

    const item = (
      /** @type {string} */ label,
      /** @type {string} */ detail,
      /** @type {boolean} */ on,
      /** @type {() => void} */ pick,
      disabled = '',
    ) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `menu-item${on ? ' on' : ''}`;
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', String(on));
      const name = document.createElement('span');
      name.textContent = label;
      b.append(name);
      if (detail || disabled) {
        const small = document.createElement('small');
        small.textContent = disabled || detail;
        b.append(small);
      }
      b.disabled = !!disabled;
      b.addEventListener('click', pick);
      return b;
    };
    const head = (/** @type {string} */ text) => {
      const h = document.createElement('h4');
      h.textContent = text;
      return h;
    };

    const main = models.filter((m) => !m.more);
    const more = models.filter((m) => m.more);
    const harness = now?.harnessId ?? this.target?.harness;
    const harnessLabel = this.harnesses.find((h) => h.id === harness)?.label ?? now?.harness ?? '';
    /** a row that moves between the menu's two levels */
    const nav = (/** @type {string} */ cls, /** @type {string} */ label, /** @type {() => void} */ go, text = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `menu-item ${cls}`;
      b.setAttribute('aria-label', label);
      if (text) b.textContent = text;
      b.addEventListener('click', () => {
        go();
        this.render();
      });
      return b;
    };
    const span = (/** @type {string} */ cls, /** @type {string} */ text) => {
      const x = document.createElement('span');
      x.className = cls;
      x.textContent = text;
      return x;
    };
    const rows = [];
    if (this.view === 'effort') {
      // the effort, under the harness and model it is for: that row leads to the list
      const title = nav('effort-title', 'Select harness and model', () => (this.view = 'list'));
      // as the app's head: a name only where there are levels to name; a model with none shows just its line.
      // Automatic (Codex, Claude Code) follows the model's own default: named with the level it runs at
      const auto = !!now?.automaticEffort && !!model?.efforts.length;
      if (model?.efforts.length)
        title.append(span('effort-name', auto ? `Automatic${effort ? ` · ${effort.label}` : ''}` : (effort?.label ?? 'Default')));
      title.append(span('effort-model', [harnessLabel, model?.label].filter(Boolean).join(' · ') || 'Choose model'));
      rows.push(title);
      if (model?.efforts.length)
        rows.push(
          head('Effort'),
          ...model.efforts.map((e) =>
            item(e.label, '', !auto && e.id === now?.effort, () => void this.choose(now?.automatic ? '' : model.id, e.id, true)),
          ),
          ...(now?.automaticEffort === undefined
            ? []
            : [
                item(
                  'Automatic',
                  "Follows the model's default effort",
                  auto,
                  () => void this.choose(now.automatic ? '' : model.id, null, true),
                ),
              ]),
        );
      // the account the chat runs on, named under the levels as the app's picker names it: the email, else the plan; nothing known, no row
      const who = now?.basicAccount ? (now.basicAccount.email ?? now.basicAccount.plan) : (now?.account?.serving ?? null);
      if (who) {
        const line = document.createElement('div');
        line.className = 'hp-account';
        line.textContent = who;
        rows.push(line);
      }
    } else {
      rows.push(nav('hp-back', 'Back to effort', () => (this.view = 'effort'), '‹ Harness'));
      // one harness is no choice; the one a waiting switch goes to says when it applies
      if (this.harnesses.length > 1)
        rows.push(
          ...this.harnesses.map((h) =>
            item(
              h.label,
              h.id === harness && now?.switching ? 'From your next message' : '',
              h.id === harness,
              () => void this.harness(h.id),
            ),
          ),
        );
      // a model's description is its tooltip, as in the app's list; an unpinned chat checks the model it runs on, the recommended one
      const current = now?.automatic ? now.recommendedModel : now?.model;
      const modelRow = (/** @type {Model} */ m) => {
        const b = item(m.label, '', m.id === current, () => void this.choose(m.id));
        if (m.description) b.title = m.description;
        return b;
      };
      rows.push(head('Models'), ...main.map(modelRow));
      if (more.length) {
        const t = document.createElement('button');
        t.type = 'button';
        t.className = 'menu-item more';
        t.textContent = this.more ? 'Fewer models' : 'More models';
        t.setAttribute('aria-expanded', String(this.more));
        t.addEventListener('click', () => {
          this.more = !this.more;
          this.render();
        });
        rows.push(t);
        if (this.more) rows.push(...more.map(modelRow));
      }
    }
    // what is missing here, and why
    if (!now) {
      const line = document.createElement('p');
      line.className = 'none';
      line.textContent = this.asking ? 'Loading…' : this.said;
      rows.push(line);
    }
    $('model-rows').replaceChildren(...rows);
    const level = (/** @type {Permission} */ r) =>
      item(r.label, r.id === perm?.next ? 'From the next turn' : r.detail, r.id === picked, () => void this.permit(r.id), r.disabled);
    // a question that is up stays as it is: drawn again it would lose the focus on Cancel, or a press that began on it
    if (!this.full) $('perm-menu').replaceChildren(...(perm ? [head(perm.title), ...perm.rows.map(level)] : []));
    else if (this.drawn !== this.full) $('perm-menu').replaceChildren(this.#question(this.full));
    this.drawn = this.full;
  }

  /** Full access is asked about in the menu's place: one question and its two answers, never a second Full access beside the first. */
  #question(/** @type {Permission} */ row) {
    const make = (/** @type {string} */ tag, /** @type {string} */ text) => {
      const e = this.o.document.createElement(tag);
      e.textContent = text;
      return e;
    };
    const answer = (/** @type {string} */ label, /** @type {() => void} */ run) => {
      const b = make('button', label);
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.addEventListener('click', (/** @type {any} */ e) => {
        // the second press of a double click on the row lands here, and answers nothing
        if (this.full === row && !(e.detail > 1)) run();
      });
      return b;
    };
    this.cancel = answer('Cancel', () => {
      this.close();
      this.$('perm').focus();
    });
    const on = answer('Turn on', () => void this.#apply(row.id));
    on.className = 'primary';
    const answers = make('div', '');
    answers.append(this.cancel, on);
    const [title, what] = [`Turn on ${row.label}?`, 'Edits files, runs commands and acts on websites without asking.'];
    const box = make('div', '');
    box.className = 'menu-ask';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', `${title} ${what}`);
    box.append(make('strong', title), make('p', what), answers);
    return box;
  }

  /**
   * A model (and effort) picked: the effort stays when the new model has it, else the model's own default; Automatic stays
   * Automatic. `effortId` null picks Automatic (the model's own default from then on).
   */
  async choose(/** @type {string} */ modelId, /** @type {string | null} */ effortId = '', effortOnly = false) {
    const now = this.now;
    // a menu that loaded has its target
    const target = /** @type {{ harness?: string, chatId?: string }} */ (this.target);
    if (!now) return;
    // only a model the menu lists
    const model = now.models.find((m) => m.id === (modelId || now.recommendedModel));
    if (!model) return;
    const keep = now.automaticEffort ? null : model.efforts.some((e) => e.id === now.effort) ? now.effort : model.defaultEffort;
    const effort = effortId === null ? null : effortId || keep;
    this.close();
    try {
      // Native ACP owns an unselected model; changing its effort must not create a model default to replay later.
      const choice = effortOnly && now.nativeModel ? null : modelId || null;
      await this.o.request('choose', { ...target, model: choice, effort });
      // the menu shows the pick once MoPilot has it
      if (this.target === target && this.now === now)
        this.now = {
          ...now,
          model: model.id,
          automatic: !modelId,
          ...(now.automaticEffort === undefined ? { effort } : { automaticEffort: !effort, effort: effort ?? model.defaultEffort }),
        };
      if (now.menuOwner && this.#on(target)) return await this.#ask(target);
    } catch (e) {
      // menus replaced since by another change retire it
      if (this.target === target) this.o.onError(String(/** @type {Error} */ (e).message));
    }
    this.render();
  }

  /** A harness picked: the next new chat's, or the one the open chat's next message moves it to (its own: no switch). */
  async harness(/** @type {string} */ id) {
    const target = this.target;
    this.close();
    if (!target?.chatId) {
      this.o.onHarness(id);
      return;
    }
    try {
      await this.o.request('switch', { chatId: target.chatId, harness: id });
    } catch (e) {
      if (this.target === target) this.o.onError(String(/** @type {Error} */ (e).message));
      return;
    }
    // the menus now follow the harness the next message goes to
    if (this.target === target) await this.load(target);
  }

  /** A row of the permission menu picked: Full access is turned on after its question, any other at once. */
  async permit(/** @type {string} */ value) {
    const perm = this.now?.permission;
    const row = perm?.rows.find((r) => r.id === value);
    if (!perm || !row) return;
    if ((row.full || value === 'full-access') && value !== (perm.next ?? perm.value)) {
      this.full = row;
      this.render();
      // on the answer that changes nothing: an Enter still held down turns nothing on
      this.cancel.focus();
      return;
    }
    await this.#apply(value);
  }

  async #apply(/** @type {string} */ value) {
    // a row or the question was pressed, so the menus are read and have their target
    const now = /** @type {Options} */ (this.now);
    const target = /** @type {{ harness?: string, chatId?: string }} */ (this.target);
    const permission = /** @type {NonNullable<Options['permission']>} */ (now.permission);
    this.close();
    try {
      const r = await this.o.request('permit', { ...target, value });
      // MoPilot says when the pick waits for the next message, and what runs until then; an older one says nothing
      if (this.target === target && this.now === now)
        this.now = { ...now, permission: { ...permission, value, next: undefined, ...r?.permission } };
      if (now.menuOwner && this.#on(target)) return await this.#ask(target);
    } catch (e) {
      if (this.target === target) this.o.onError(String(/** @type {Error} */ (e).message));
    }
    this.render();
  }

  /**
   * Whether the panel is still on the chat a pick was made in (or on the same new chat). An open chat's menus are then read again at once:
   * a pick can change more than its own row (it leaves Plan), and the chat's next read would close what the user has opened by then.
   * An older MoPilot names no owner and does not say that a pick waits: there the menus stay as the pick left them.
   */
  #on(/** @type {{ harness?: string, chatId?: string }} */ target) {
    return this.target?.chatId === target.chatId && this.target?.harness === target.harness;
  }
}
