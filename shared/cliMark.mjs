// The line main adds to a message the `mopilot` command line sends, so the transcript, an export and the phone can say where it came from (read back by shared/userText.mjs).

/** The mark itself, on a line of its own after the message. */
export const CLI_MARK = '[Sent from the command line]';

/** `text` with the mark after it. */
export const withCliMark = (text) => `${text}\n\n${CLI_MARK}`;

/** The mark at the message's end, or before only the lines Claude Code adds after the text for its attachments; the same place as the side panel's tab line. */
export const CLI_MARK_RE = /\n\n\[Sent from the command line\](?=(?:\n(?:@.+|\[[^\n]+ couldn't be attached\]))*\s*$)/;

// every one of them: messages taken back together are joined by a blank line, so a mark can sit between two
const CLI_MARKS_RE = new RegExp(`${CLI_MARK_RE.source}|\\n\\n\\[Sent from the command line\\](?=\\n\\n)`, 'g');

/** `text` as the person reads or edits it: without the mark. What is sent unedited keeps the mark. */
export const withoutCliMark = (text) => text.replace(CLI_MARKS_RE, '');
