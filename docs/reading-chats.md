# Reading a chat

- **Question cards** draw inline Markdown in the question, options and descriptions (code, bold, italic,
  strikethrough, a link as its text; no blocks, images, headings or HTML). The answer sent back is the agent's own
  string. An answered card shows a chosen option without its marks and typed words as typed. Other places that show a question show the words without the marks (`src/lib/questionText.ts`).
- **Read aloud** is an action of a finished reply. The system voice reads the words sentence by sentence through
  `speechSynthesis`; nothing is sent anywhere. Code blocks are a short pause, addresses are skipped, and the paragraph
  being read is marked. One reply reads at a time across windows. It stops when its chat leaves the screen, is archived
  or deleted, when its window closes, and when dictation or a voice chat starts; none starts while the microphone is on
  (`src/session/readAloud.ts`). Without a
  system voice the action is absent.
- **Line height** and **Chat width** (Settings > Appearance > Advanced) apply to every chat and its message box. Normal
  sets no override.
- **Open chats where you left off** (Settings > General, off by default): a chat left above its end stands there again
  when a new message or reply has arrived since, fetching earlier pages to reach it. Otherwise, or when that message is gone, it opens at the end. A jump
  to a searched or quoted message wins. The place is chat metadata (`readingPlace`) and is deleted with the chat.
