// A Jira issue a new chat starts from (src/store/chatCreation.ts), read again with its text just before the chat starts.
import { native } from '../lib/native';
import type { JiraSource } from '../lib/native/jira';

/** The Jira issue at `url`, read again with its text quoted for the agent; throws why not. */
export async function fetchedJira(url: string): Promise<Extract<JiraSource, { ok: true }> & { context: string }> {
  const issue = await native.jira.issue(url);
  if (!issue.ok) throw new Error(issue.error);
  if (typeof issue.context !== 'string') throw new Error('Jira returned incomplete issue data. Try again.');
  return { ...issue, context: issue.context };
}
