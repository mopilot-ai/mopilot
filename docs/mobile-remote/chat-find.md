# Find in a chat (phone)

Off unless a build sets `EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT=1`. Chat menu > **Find** puts "[ term ] 2/7 ^ v x" under the header.

- Searches prompts, replies and plans as they are drawn, the same rows the Mac's ⌘F searches; tool steps and MoPilot's own notes are not searched. Matching is `src/lib/textFind.ts`, shared with the Mac.
- The newest match comes first. The matching row is tinted, scrolled to, and its words are shown under the field.
- **Search earlier messages** (or Previous at the oldest match) reads pages of `chat.read` until an older match turns up, the chat starts, a page fails, ten pages have been read, or you press Stop. A machine chat read directly from its Host has no earlier pages, so Find covers what the phone holds.
- The term and the matches live in memory only. Pages read by Find join the chat like any earlier page, so the only copy on disk is the sealed page cache, under its own limits.
