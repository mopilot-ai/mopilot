// The composer's contenteditable input: atomic skill, chat, tab and file reference chips, and serializing the draft to prompt text.

import { noteRenderer, type BusyWhy } from '../../lib/rendererNote';
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent, type ClipboardEvent, type Ref } from 'react';
import { createPortal } from 'react-dom';
import type { Attachment } from '../../store/types';
import { openSkill } from '../markdown/SkillLink';
import { SkillGlyph } from '../markdown/SkillGlyph';
import { openPath } from '../../session/open';
import { modKey } from '../../lib/platform';
import { sessionMentions } from '../../lib/sessionMentions';
import { tabMentions } from '../../../shared/tabMentions.mjs';
import { fileMentions } from '../../lib/fileMentions';
import { fileBaseName } from '../../lib/fileIcon';
import { FileTypeIcon } from '../ui/FileTypeIcon';
import { deleteAdjacentSkill } from '../../lib/skillDeletion';
import { useCommandHighlight } from './useCommandHighlight';
import { useComposerComposition } from '../../lib/composerComposition';
import { imeComposing } from '../../lib/focus';
import { readEditor, caretOffset, placeCaret, selectedText } from '../../lib/composerEditorDocument';
import type { slashCommandPresentation } from '../../lib/composerSkills';
import { editComposerList, restoreComposerLists, startComposerList } from '../../lib/composerLists';
import { clearComposerBoundaries, holdTrailingNewline, pasteComposerBlocks } from '../../lib/composerBlockEdit';

export type ComposerInputElement = HTMLDivElement & {
  value: string;
  selectionStart: number;
  setSelectionRange: (start: number, end: number) => void;
  replaceRange: (start: number, end: number, text: string) => void;
  /**
   * Puts the caret at `position` once the editor shows `text`: now if it already does, else in the render that draws it,
   * in the same step as the pick, so a key typed right after lands there (#1719). A frame later is too late, and a
   * focused editor redrawn with new text otherwise keeps its old caret offset.
   */
  setCaretAfter: (text: string, position: number) => void;
  /** Skill chips have zero prompt characters, so their identity is needed to tell their two caret edges apart. */
  setCaretAfterSkill: (attachment: Attachment) => void;
};

type Reference =
  | (ReturnType<typeof sessionMentions>[number] & { kind: 'chat' })
  | (ReturnType<typeof tabMentions>[number] & { kind: 'tab' })
  | { kind: 'file'; start: number; end: number; token: string; title: string; path: string };

/**
 * Chat, browser tab and `@path` file references in a draft, in order; each stays an atomic chip holding its serialized
 * token. A file mention is one only outside a chat or tab token (fileMentions already skips markdown links).
 */
export function references(text: string): Reference[] {
  const tokens: Reference[] = [
    ...sessionMentions(text).map((m) => ({ ...m, kind: 'chat' as const })),
    ...tabMentions(text).map((m) => ({ ...m, kind: 'tab' as const })),
  ];
  const files = fileMentions(text).map((m) => ({ ...m, kind: 'file' as const, title: m.token }));
  return [...tokens, ...files].sort((a, b) => a.start - b.start);
}

/** Render serialized references with DOM text APIs, so titles cannot inject markup. */
function referenceFragment(text: string, hosts?: HTMLElement[]) {
  const out = document.createDocumentFragment();
  let at = 0;
  for (const m of references(text)) {
    out.append(document.createTextNode(text.slice(at, m.start)));
    const token = document.createElement('span');
    token.className =
      m.kind === 'tab' ? 'composer-session-token composer-tab-token' : m.kind === 'file' ? 'composer-file-token' : 'composer-session-token';
    token.dataset.sessionToken = m.token;
    if (m.kind === 'file') token.dataset.filePath = m.path;
    token.contentEditable = 'false';
    if (m.kind === 'file') {
      // the chip shows the file's icon and name; the token it serializes to keeps the whole path
      const icon = document.createElement('span');
      icon.className = 'composer-file-icon';
      // React draws the icon into this host (a portal, as a skill chip's); a pasted fragment gets it when the draft is redrawn
      icon.dataset.fileIconPath = m.path;
      hosts?.push(icon);
      const name = document.createElement('span');
      name.textContent = fileBaseName(m.path.replaceAll('\\', '/'));
      token.append(icon, name);
    } else token.textContent = m.title;
    token.title = m.kind === 'tab' ? `${m.title}\n${m.url}` : m.kind === 'file' ? m.path : m.title;
    out.append(token);
    at = m.end;
  }
  out.append(document.createTextNode(text.slice(at)));
  return out;
}

export function ComposerInput({
  ref,
  value,
  commandPresentation,
  attachments,
  disabled,
  busyWhy = null,
  hidden,
  placeholder,
  onChange,
  onKeyDown,
  onPaste,
  onSelect,
  onSessionOpen,
  onSessionSend,
}: {
  ref: Ref<ComposerInputElement>;
  value: string;
  commandPresentation?: ReturnType<typeof slashCommandPresentation>;
  attachments: Attachment[];
  disabled: boolean;
  /** why it is busy, for the record of what it refused (components/composer/useBusyRelease.ts) */
  busyWhy?: BusyWhy | null;
  hidden: boolean;
  placeholder: string;
  onChange: (text: string, attachments: Attachment[], caret: number) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  onPaste: (event: ClipboardEvent<HTMLDivElement>) => void;
  onSelect: (text: string, caret: number) => void;
  onSessionOpen?: (id: string) => void;
  onSessionSend?: (id: string) => void;
}) {
  const elRef = useRef<ComposerInputElement | null>(null);
  const rendered = useRef('');
  // Browser edits can replace text nodes even when they serialize to the same draft.
  const editRevision = useRef(0);
  const previousRanges = useRef<NonNullable<typeof commandPresentation>['ranges']>([]);
  const nextRanges = commandPresentation?.ranges ?? [];
  if (
    nextRanges.length !== previousRanges.current.length ||
    nextRanges.some(({ start, end }, i) => start !== previousRanges.current[i].start || end !== previousRanges.current[i].end)
  )
    previousRanges.current = nextRanges;
  const commandRanges = previousRanges.current;
  // a caret position setCaretAfter asked for, placed by the render that draws its text
  const pendingCaret = useRef<{ text: string; position: number } | null>(null);
  const pendingSkillCaret = useRef<Attachment | null>(null);
  const [iconHosts, setIconHosts] = useState<HTMLElement[]>([]);
  const [sessionMenu, setSessionMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const archive = useRef(new Map<string, Attachment>());
  const sequence = useRef(0);
  // a busy editor takes no edit of any kind: the plain keys are refused below, and what an input method composed meanwhile
  // (which the browser does not let beforeinput cancel) is drawn away again, rather than half the keys landing (#5402)
  const busy = useRef(disabled);
  busy.current = disabled;
  const busyWhyRef = useRef(busyWhy);
  busyWhyRef.current = busyWhy;
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const composition = useComposerComposition(() => {
    if (!busy.current) return sync();
    noteRenderer({ what: 'composerRefused', inputType: 'insertCompositionText', count: 1, why: busyWhyRef.current ?? undefined });
    rendered.current = '';
    redraw();
  });
  const editingList = useRef(false);
  const { composing } = composition;
  const skills = attachments.flatMap((a) =>
    a.kind === 'skill' ? [{ a, offset: Math.max(0, Math.min(value.length, a.textOffset ?? 0)) }] : [],
  );
  const signature = JSON.stringify([value, skills.map(({ a, offset }) => [a.path, a.displayName ?? a.name, offset]), editRevision.current]);
  useEffect(() => {
    if (!sessionMenu) return;
    const dismiss = (event: globalThis.KeyboardEvent | MouseEvent) => {
      if (event.type === 'keydown') {
        const key = event as globalThis.KeyboardEvent;
        if (key.key === 'Escape' && !imeComposing(key)) setSessionMenu(null);
      } else if (!(event.target as HTMLElement)?.closest('[role="menu"]')) setSessionMenu(null);
    };
    document.addEventListener('keydown', dismiss);
    document.addEventListener('mousedown', dismiss);
    return () => {
      document.removeEventListener('keydown', dismiss);
      document.removeEventListener('mousedown', dismiss);
    };
  }, [sessionMenu]);

  // Busy (a send preparing its references, a chat starting) blocks edits but keeps the editor focusable: Chromium moves
  // the focus of an editor that turns contentEditable=false to <body>, so Esc and the next message went nowhere (#1658).
  useLayoutEffect(() => {
    const el = elRef.current;
    if (!el || !disabled) return;
    // what it refuses is noted once a second at most, as a count (content-free: the kind of input, never what it was)
    let refused = 0;
    let kind = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      if (refused) noteRenderer({ what: 'composerRefused', inputType: kind, count: refused, why: busyWhyRef.current ?? undefined });
      refused = 0;
    };
    const block = (event: Event) => {
      event.preventDefault();
      refused += 1;
      kind = (event as InputEvent).inputType || 'input';
      timer ??= setTimeout(flush, 1000);
    };
    el.addEventListener('beforeinput', block);
    return () => {
      el.removeEventListener('beforeinput', block);
      clearTimeout(timer);
      flush();
    };
  }, [disabled]);

  useLayoutEffect(() => {
    const el = elRef.current;
    if (!el || composing.current || rendered.current === signature) return;
    const focused = document.activeElement === el;
    const caret = focused ? caretOffset(el) : value.length;
    const hosts: HTMLElement[] = [];
    let picked: HTMLElement | undefined;
    el.replaceChildren();
    let at = 0;
    for (const { a, offset } of [...skills].sort((a, b) => a.offset - b.offset)) {
      el.append(referenceFragment(value.slice(at, offset), hosts));
      const mention = document.createElement('span');
      mention.className = 'composer-skill';
      mention.dataset.skillId = String(++sequence.current);
      archive.current.set(mention.dataset.skillId, a);
      mention.contentEditable = 'false';
      mention.title = a.path;
      const icon = document.createElement('span');
      hosts.push(icon);
      const label = document.createElement('span');
      label.textContent = a.displayName ?? a.name;
      mention.append(icon, label);
      el.append(mention);
      if (a === pendingSkillCaret.current) picked = mention;
      at = offset;
    }
    el.append(referenceFragment(value.slice(at), hosts));
    restoreComposerLists(el);
    holdTrailingNewline(el, value);
    rendered.current = signature;
    setIconHosts(hosts);
    const asked = pendingCaret.current?.text === value ? pendingCaret.current.position : null;
    pendingCaret.current = null;
    pendingSkillCaret.current = null;
    if (picked) {
      const range = document.createRange();
      range.setStartAfter(picked);
      range.collapse(true);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    } else if (asked !== null) placeCaret(el, Math.min(asked, value.length));
    else if (focused) placeCaret(el, Math.min(caret, value.length));
  });

  const revalidateHighlight = useCommandHighlight(elRef, rendered, signature, commandRanges, composition.active);

  const sync = () => {
    const el = elRef.current!;
    clearComposerBoundaries(el);
    const next = readEditor(el);
    const nextSkills = next.mentions.flatMap(({ id, offset }) => {
      const a = archive.current.get(id);
      return a ? [{ ...a, textOffset: offset }] : [];
    });
    const nextAttachments = [...attachments.filter((a) => a.kind !== 'skill'), ...nextSkills];
    rendered.current = JSON.stringify([
      next.text,
      nextSkills.map((a) => [a.path, a.displayName ?? a.name, a.textOffset]),
      ++editRevision.current,
    ]);
    // chips pasted or removed since the last draw: their icon hosts come from the editor itself
    setIconHosts((prev) => {
      const next = [
        ...prev.filter((h) => h.dataset.fileIconPath === undefined && h.isConnected),
        ...el.querySelectorAll<HTMLElement>('[data-file-icon-path]'),
      ];
      return next.length === prev.length && next.every((h, i) => h === prev[i]) ? prev : next;
    });
    const caret = caretOffset(el);
    // an edit in the browser drew no render of ours: a newline it left at the end is held again here
    holdTrailingNewline(el, next.text);
    onChange(next.text, nextAttachments, caret);
  };

  return (
    <>
      <div
        ref={(el) => {
          elRef.current = el as ComposerInputElement | null;
          if (el)
            Object.defineProperties(el, {
              value: { configurable: true, get: () => readEditor(el).text },
              selectionStart: { configurable: true, get: () => caretOffset(el) },
              setSelectionRange: { configurable: true, value: (start: number, end: number) => placeCaret(el, start, end) },
              setCaretAfter: {
                configurable: true,
                value: (text: string, position: number) => {
                  if (readEditor(el).text === text) {
                    pendingCaret.current = null;
                    placeCaret(el, Math.min(position, text.length));
                  } else pendingCaret.current = { text, position };
                },
              },
              setCaretAfterSkill: {
                configurable: true,
                value: (attachment: Attachment) => {
                  pendingSkillCaret.current = attachment;
                },
              },
              replaceRange: {
                configurable: true,
                value: (start: number, end: number, text: string) => {
                  el.focus();
                  placeCaret(el, start, end);
                  const container = document.createElement('div');
                  container.append(referenceFragment(text));
                  document.execCommand('insertHTML', false, container.innerHTML);
                  sync();
                  // after what was inserted, by the draft's text: Chromium can leave the caret before a chip it just inserted
                  placeCaret(el, start + text.length);
                },
              },
            });
          if (typeof ref === 'function') return ref(elRef.current);
          if (ref) ref.current = elRef.current;
        }}
        className={`composer-input composer-editor ${hidden ? 'voice-hidden' : ''}`}
        role="textbox"
        aria-label="Message"
        aria-multiline="true"
        aria-disabled={disabled}
        aria-description={composition.active ? undefined : commandPresentation?.hint}
        data-command-hint={composition.active ? undefined : commandPresentation?.hint}
        data-placeholder={!composition.active && !value && !skills.length ? placeholder : ''}
        contentEditable
        spellCheck={false}
        suppressContentEditableWarning
        // An IME can draw marked text before it updates the serialized draft.
        onCompositionStart={composition.start}
        onCompositionEnd={composition.end}
        onBlur={composition.blur}
        onInput={(e) => {
          if (composing.current || editingList.current) return revalidateHighlight();
          if (!disabled && (e.nativeEvent as InputEvent).inputType === 'insertText') {
            editingList.current = true;
            try {
              startComposerList(e.currentTarget as ComposerInputElement);
            } finally {
              editingList.current = false;
            }
          }
          sync();
        }}
        onKeyDown={(e) => {
          onKeyDown(e);
          let listEdited = false;
          editingList.current = true;
          try {
            listEdited = editComposerList(
              e.currentTarget as ComposerInputElement,
              e.nativeEvent,
              e.defaultPrevented || disabled || composing.current,
            );
          } finally {
            editingList.current = false;
          }
          if (listEdited) {
            e.preventDefault();
            sync();
          }
          if (deleteAdjacentSkill(e.currentTarget, e.nativeEvent, e.defaultPrevented || disabled || composing.current)) {
            e.preventDefault();
            sync();
          }
          if (!e.defaultPrevented && e.key === 'Escape' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        onSelect={() => onSelect(elRef.current!.value, elRef.current!.selectionStart)}
        onClick={(e) => {
          const session = (e.target as HTMLElement).closest<HTMLElement>('[data-session-token]');
          if (session) {
            // the selector above guarantees the attribute
            const mention = sessionMentions(session.dataset.sessionToken!)[0];
            if (mention) onSessionOpen?.(mention.id);
            return;
          }
          const mention = (e.target as HTMLElement).closest<HTMLElement>('[data-skill-id]');
          const a = mention && archive.current.get(mention.dataset.skillId!);
          if (a) {
            if (modKey(e)) openPath(a.path);
            else openSkill(a.path);
          }
        }}
        onContextMenu={(e) => {
          const token = (e.target as HTMLElement).closest<HTMLElement>('[data-session-token]');
          const mention = token && sessionMentions(token.dataset.sessionToken!)[0];
          if (mention && onSessionSend && !disabled) {
            e.preventDefault();
            setSessionMenu({ id: mention.id, x: e.clientX, y: e.clientY });
          }
        }}
        onCopy={(e) => {
          const text = selectedText(e.currentTarget);
          if (text === null) return;
          e.preventDefault();
          e.clipboardData.setData('text/plain', text);
        }}
        onCut={(e) => {
          const text = selectedText(e.currentTarget);
          if (text === null) return;
          e.preventDefault();
          e.clipboardData.setData('text/plain', text);
          // busy: the selection is copied, not removed
          if (disabled) return;
          document.execCommand('delete');
          sync();
        }}
        onPaste={(e) => {
          if (disabled) return e.preventDefault();
          onPaste(e);
          if (e.defaultPrevented) return;
          e.preventDefault();
          // Plain text only: pasting another page must not introduce editable skill markup.
          const text = e.clipboardData.getData('text/plain');
          const container = document.createElement('div');
          container.append(referenceFragment(text));
          if (restoreComposerLists(container) || references(text).length) {
            pasteComposerBlocks(e.currentTarget, container.innerHTML);
          } else document.execCommand('insertText', false, text);
        }}
      />
      {sessionMenu && (
        <div role="menu" className="menu" style={{ position: 'fixed', left: sessionMenu.x, top: sessionMenu.y, zIndex: 1000 }}>
          <button
            role="menuitem"
            onClick={() => {
              onSessionOpen?.(sessionMenu.id);
              setSessionMenu(null);
            }}
          >
            Open chat
          </button>
          <button
            role="menuitem"
            onClick={() => {
              onSessionSend?.(sessionMenu.id);
              setSessionMenu(null);
            }}
          >
            Send message
          </button>
          <button role="menuitem" onClick={() => setSessionMenu(null)}>
            Close
          </button>
        </div>
      )}
      {iconHosts.map((host, index) =>
        createPortal(
          host.dataset.fileIconPath === undefined ? <SkillGlyph size={14} /> : <FileTypeIcon path={host.dataset.fileIconPath} size={14} />,
          host,
          String(index),
        ),
      )}
    </>
  );
}
