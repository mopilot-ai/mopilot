// Native ACP forms stay beside the composer; drafts are private to this window and survive card remounts.
import { type KeyboardEvent, useId, useRef, useState } from 'react';
import { useSession } from '../../store/session/useSession';
import { native } from '../../lib/native';
import {
  acpFormDefaults,
  validateAcpAnswer,
  type AcpAnswer,
  type AcpDelivery,
  type AcpField,
  type AcpQuestion,
  type AcpValue,
} from '../../../shared/acpForm.mjs';
import { parseAcpNumber } from '../../../shared/acpNumber.mjs';
import { busyField } from '../../lib/focus';
import { AlertCircle, Check, MessageCircleQuestion } from '../ui/icons';
import { HostAskedCard } from './HostAskedCard';

const drafts = new Map<string, Record<string, AcpValue>>();
/** Small option lists render as direct choice tiles; longer lists stay compact in a styled select. */
const INLINE_CHOICE_LIMIT = 6;

export function AcpQuestions({ threadId, readOnly }: { threadId: string; readOnly: boolean }) {
  const questions = useSession(threadId).questions;
  return (
    <>
      {questions.map((q) =>
        q.asked?.length ? (
          <HostAskedCard key={q.id} question={q} asked={q.asked} threadId={threadId} readOnly={readOnly} />
        ) : (
          <AcpFormCard key={q.id} question={q} threadId={threadId} readOnly={readOnly} />
        ),
      )}
    </>
  );
}

export function AcpFormCard({ question: q, threadId, readOnly }: { question: AcpQuestion; threadId: string; readOnly: boolean }) {
  const [values, setValues] = useState(() => drafts.get(q.id) ?? acpFormDefaults(q.form));
  const [result, setResult] = useState<AcpDelivery | null>(null);
  const busy = useRef(false);
  const status = q.status === 'pending' ? (result?.status ?? 'pending') : q.status;
  const locked = readOnly || status !== 'pending';
  const change = (field: AcpField, value: AcpValue | undefined) => {
    const next = Object.assign(Object.create(null), values);
    if (value === undefined) delete next[field.key];
    else next[field.key] = value;
    drafts.delete(q.id);
    drafts.set(q.id, next);
    // No disk persistence or cross-window draft sharing; bound this window's retained drafts.
    if (drafts.size > 128) drafts.delete(drafts.keys().next().value!);
    setValues(next);
    setResult(null);
  };
  const answer = async (action: AcpAnswer['action']) => {
    if (locked || busy.current) return;
    let payload: AcpAnswer;
    try {
      const content = Object.assign(Object.create(null), values);
      for (const f of q.form.fields)
        if (action === 'accept' && (f.type === 'number' || f.type === 'integer') && Object.hasOwn(content, f.key)) {
          if (content[f.key] === '') delete content[f.key];
          else content[f.key] = parseAcpNumber(content[f.key]);
        }
      payload = validateAcpAnswer(q.form, action === 'accept' ? { action, content } : { action });
    } catch {
      setResult({ status: 'pending', error: 'Check the required fields and allowed values.' });
      return;
    }
    busy.current = true;
    setResult({ status: 'sending' });
    try {
      setResult(await native.session.answerQuestion(threadId, q.id, payload));
    } catch {
      // A rejected IPC may have delivered the answer. Main must confirm pending before another attempt.
      try {
        const snapshot = await native.session.snapshot(threadId);
        const current = snapshot?.questions.find((question) => question.id === q.id);
        setResult(current ?? { status: 'retired', error: 'This question is no longer available.' });
      } catch {
        setResult({ status: 'failed', error: 'Delivery could not be confirmed. Your draft is kept in this window.' });
      }
    } finally {
      busy.current = false;
    }
  };
  const titleId = useId();
  const singleField = q.form.fields.length === 1;
  const heading = typeof q.message === 'string' ? q.message.trim() : '';
  // A single raw-key field whose description is the heading shows it once, so the
  // required marker belongs on the heading (FormField omits its own header then).
  const solo = singleField ? q.form.fields[0] : undefined;
  const soloPrompt = solo?.description?.trim() ?? '';
  const headingRequired = Boolean(solo?.required && soloPrompt && solo.title === solo.key && soloPrompt === heading);
  const errorText = result?.error || q.error;
  return (
    <section className="approval-card acp-form-card" aria-label={`${q.harness} question`}>
      <div className="approval-top acp-form-head">
        <div className="approval-kind">
          <MessageCircleQuestion size={16} strokeWidth={1.6} />
          <span>{q.harness} needs input</span>
          {q.toolCallId && (
            <span className="acp-form-tool" title={q.toolCallId}>
              Tool: {q.toolCallId}
            </span>
          )}
        </div>
        {heading && (
          <div className="approval-message" id={titleId}>
            {heading}
            {headingRequired && (
              <span className="acp-field-req" aria-hidden="true">
                {' '}
                *
              </span>
            )}
          </div>
        )}
      </div>
      <div className="approval-body acp-form-body">
        {q.form.fields.map((f) => (
          <FormField
            key={f.key}
            field={f}
            value={values[f.key]}
            disabled={locked}
            singleField={singleField}
            cardHeading={heading}
            cardHeadingId={heading ? titleId : undefined}
            change={(value) => change(f, value)}
          />
        ))}
        {errorText && (
          <p className="acp-form-alert" role="alert">
            <AlertCircle size={14} strokeWidth={1.8} />
            <span>{errorText}</span>
          </p>
        )}
        {readOnly && <p className="acp-form-note">Answer from the main chat. Drafts stay in the window where you type them.</p>}
        {status === 'written' && (
          <p className="acp-form-status" role="status">
            Response written to the agent. Receipt is not confirmed.
          </p>
        )}
        {status === 'answered' && (
          <p className="acp-form-status" role="status">
            Answered.
          </p>
        )}
        {(status === 'cancelled' || status === 'retired') && (
          <p className="acp-form-status" role="status">
            This question is no longer available.
          </p>
        )}
      </div>
      <div className="approval-foot acp-form-foot">
        <button type="button" className="ap-btn deny acp-form-cancel" disabled={locked} onClick={() => void answer('cancel')}>
          Cancel
        </button>
        <button type="button" className="ap-btn deny" disabled={locked} onClick={() => void answer('decline')}>
          Decline
        </button>
        <button type="button" className="ap-btn allow solo" disabled={locked} onClick={() => void answer('accept')}>
          {status === 'sending' ? 'Sending…' : 'Submit'}
        </button>
      </div>
    </section>
  );
}

function FieldHeader({
  field: f,
  hideRawKey,
  duplicateHeading,
  labelId,
  descId,
  asLegend = false,
}: {
  field: AcpField;
  hideRawKey: boolean;
  duplicateHeading: boolean;
  labelId?: string;
  descId?: string;
  asLegend?: boolean;
}) {
  if (hideRawKey) {
    if (duplicateHeading) return null;
    const prompt = (
      <>
        {f.description}
        {f.required && (
          <span className="acp-field-req" aria-hidden="true">
            *
          </span>
        )}
      </>
    );
    return asLegend ? (
      <legend className="acp-field-prompt">{prompt}</legend>
    ) : (
      <span id={labelId} className="acp-field-prompt">
        {prompt}
      </span>
    );
  }
  const title = (
    <>
      <span>{f.title}</span>
      {f.required && (
        <span className="acp-field-req" aria-hidden="true">
          *
        </span>
      )}
    </>
  );
  return (
    <>
      {asLegend ? (
        <legend className="acp-field-label">{title}</legend>
      ) : (
        <span id={labelId} className="acp-field-label">
          {title}
        </span>
      )}
      {f.description && (
        <span id={descId} className="acp-field-desc">
          {f.description}
        </span>
      )}
    </>
  );
}

function FormField({
  field: f,
  value,
  disabled,
  singleField,
  cardHeading,
  cardHeadingId,
  change,
}: {
  field: AcpField;
  value: AcpValue | undefined;
  disabled: boolean;
  singleField: boolean;
  cardHeading: string;
  cardHeadingId?: string;
  change: (value: AcpValue | undefined) => void;
}) {
  const labelId = useId();
  const description = f.description?.trim() ?? '';
  const hideRawKey = singleField && Boolean(description) && f.title === f.key;
  const duplicateHeading = hideRawKey && description === cardHeading;
  const groupLabelId = duplicateHeading ? cardHeadingId : labelId;
  // A visible header carries the field's instruction; the control points at it as its description.
  const helpId = f.description && !hideRawKey ? `${labelId}-help` : undefined;

  if (f.type === 'array') {
    return (
      <fieldset
        disabled={disabled}
        className="acp-field acp-field-group"
        aria-labelledby={duplicateHeading ? cardHeadingId : undefined}
        aria-describedby={helpId}
      >
        <FieldHeader field={f} hideRawKey={hideRawKey} duplicateHeading={duplicateHeading} descId={helpId} asLegend />
        <div className="question-options">
          {f.options!.map((o) => {
            const checked = Array.isArray(value) && value.includes(o.value);
            return (
              <label key={o.value} className={`question-option acp-check-option${checked ? ' sel' : ''}${disabled ? ' disabled' : ''}`}>
                <input
                  className="acp-check-input"
                  type="checkbox"
                  aria-required={f.required || undefined}
                  checked={checked}
                  disabled={disabled}
                  onChange={(event) => {
                    const selected = Array.isArray(value) ? value : [];
                    change(event.target.checked ? [...selected, o.value] : selected.filter((v) => v !== o.value));
                  }}
                />
                <span className={`question-check${checked ? ' on' : ''}`} aria-hidden="true">
                  {checked && <Check size={12} strokeWidth={2.5} />}
                </span>
                <span className="question-option-copy">
                  <span className="question-option-label">{o.label}</span>
                  {o.description && <span className="question-option-desc">{o.description}</span>}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
    );
  }

  if (f.type === 'boolean' || (f.options && f.options.length <= INLINE_CHOICE_LIMIT)) {
    const choices: { key: string; val: boolean | string; label: string; description: string | null }[] =
      f.type === 'boolean'
        ? [
            { key: 'true', val: true, label: 'Yes', description: null },
            { key: 'false', val: false, label: 'No', description: null },
          ]
        : f.options!.map((o) => ({ key: o.value, val: o.value, label: o.label, description: o.description }));
    const allowUnset = f.type === 'boolean' || !f.required;
    const onRadioKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
      if (disabled) return;
      const step =
        event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      const radios = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=radio]'));
      const focused = radios.indexOf(document.activeElement as HTMLButtonElement);
      const current = focused === -1 ? choices.findIndex((o) => o.val === value) : focused;
      const next = current === -1 ? (step === 1 ? 0 : choices.length - 1) : (current + step + choices.length) % choices.length;
      change(choices[next].val);
      radios[next]?.focus();
    };
    const hasSelection = choices.some((o) => o.val === value);
    return (
      <div className="acp-field">
        <FieldHeader field={f} hideRawKey={hideRawKey} duplicateHeading={duplicateHeading} labelId={labelId} descId={helpId} />
        <div
          className={f.type === 'boolean' ? 'acp-bool-group' : 'question-options'}
          role="radiogroup"
          aria-labelledby={groupLabelId}
          aria-describedby={helpId}
          aria-required={f.required || undefined}
          onKeyDown={onRadioKeyDown}
        >
          {choices.map((o, index) => {
            const selected = value === o.val;
            return (
              <button
                key={o.key}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={selected || (!hasSelection && index === 0) ? 0 : -1}
                className={`question-option ${f.type === 'boolean' ? 'acp-bool-option' : 'acp-choice-option'}${selected ? ' sel' : ''}`}
                disabled={disabled}
                onClick={() => change(selected && allowUnset ? undefined : o.val)}
              >
                <span className={`acp-radio${selected ? ' on' : ''}`} aria-hidden="true">
                  {selected && <Check size={11} strokeWidth={2.7} />}
                </span>
                <span className="question-option-copy">
                  <span className="question-option-label">{o.label}</span>
                  {o.description && <span className="question-option-desc">{o.description}</span>}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const selectedOption = f.options?.find((o) => o.value === value);
  if (f.options) {
    // The selected option's description changes with every pick, so it is a description
    // (aria-describedby) of the select rather than part of its name.
    const optionDescId = `${labelId}-desc`;
    const describedBy = [helpId, selectedOption?.description ? optionDescId : undefined].filter(Boolean).join(' ') || undefined;
    return (
      <div className="acp-field">
        <FieldHeader field={f} hideRawKey={hideRawKey} duplicateHeading={duplicateHeading} labelId={labelId} descId={helpId} />
        <select
          className="text-input acp-form-select"
          aria-labelledby={groupLabelId}
          aria-describedby={describedBy}
          aria-required={f.required || undefined}
          disabled={disabled}
          value={value === undefined ? '' : `v:${String(value)}`}
          onChange={(e) => change(e.target.value === '' ? undefined : e.target.value.slice(2))}
        >
          <option value="">Choose…</option>
          {f.options.map((o) => (
            <option key={o.value} value={`v:${o.value}`}>
              {o.label}
            </option>
          ))}
        </select>
        {selectedOption?.description && (
          <span id={optionDescId} className="acp-field-desc">
            {selectedOption.description}
          </span>
        )}
      </div>
    );
  }
  const inputAriaLabel = duplicateHeading ? description : undefined;
  return (
    <label className="acp-field">
      <FieldHeader field={f} hideRawKey={hideRawKey} duplicateHeading={duplicateHeading} descId={helpId} />
      <input
        className="text-input acp-form-input"
        aria-label={inputAriaLabel}
        aria-required={f.required || undefined}
        type="text"
        maxLength={4096}
        inputMode={f.type === 'string' ? 'text' : 'decimal'}
        {...busyField(disabled)}
        value={value === undefined ? '' : String(value)}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}
