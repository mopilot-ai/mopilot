// request_secret's card: why the agent needs it, one masked field, Save and Decline. The value goes straight to main
// (secrets:answer) and is never part of the card's answer.
import { useState } from 'react';
import { errorText } from '../../../lib/ignored';
import { native, type SageApprovalParams } from '../../../lib/native';
import { toast } from '../../../store/core';
import { Lock } from '../../ui/icons';
import { SecretField } from '../../ui/SecretField';
import { humanClick, useSourceLabel } from './shared';

export function SecretCard({ id, threadId, params }: { id: string; threadId: string; params: SageApprovalParams }) {
  const agent = useSourceLabel(threadId, params);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  // the saved one was deleted (in Settings, or in another window) while the card was up
  const [deleted, setDeleted] = useState(false);
  const saved = params.saved && !deleted;
  const answer = (reply: { value?: string } | null) => {
    setBusy(true);
    native.secrets.answer(id, reply).then(
      (took) => {
        // a card that was answered goes by itself
        if (took) return;
        setBusy(false);
        if (!reply || reply.value !== undefined) return;
        setDeleted(true);
        toast('That secret was deleted. Enter it again.', 'error');
      },
      (error) => {
        setBusy(false);
        toast(`Couldn't save the secret: ${errorText(error)}`, 'error');
      },
    );
  };
  // a saved one is handed over by leaving the field empty
  const reply = value ? { value } : saved ? {} : null;
  const save = () => {
    if (reply && !busy) answer(reply);
  };
  return (
    <div className="approval-card sage-approval" data-kind="secretRequest">
      <div className="approval-top">
        <div className="approval-kind">
          <Lock size={18} />
          <span>Secret</span>
        </div>
        <div className="approval-message">{`${agent} asks for ${params.name}`}</div>
        <div className="secret-reason">{params.reason}</div>
        <SecretField
          label={String(params.name)}
          placeholder={saved ? 'Saved. Leave empty to use it.' : 'Paste it here'}
          value={value}
          onChange={setValue}
          onEnter={save}
        />
      </div>
      <div className="approval-foot">
        <button type="button" className="ap-btn deny" disabled={busy} onClick={humanClick(() => answer(null))}>
          Decline
        </button>
        <button type="button" className="ap-btn allow solo" disabled={!reply || busy} onClick={humanClick(save)}>
          {saved && !value ? 'Use saved' : 'Save'}
        </button>
      </div>
    </div>
  );
}
