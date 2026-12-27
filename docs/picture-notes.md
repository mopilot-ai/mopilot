# Notes on a picture

A picture shown large, from any place in a chat or the file viewer, and a paused frame of a video in the file viewer
offer **Add notes** where the chat has a message box on screen. A click places a numbered pin, a drag a box; each has a
short text. Tab walks the notes, the arrows move the chosen one (Shift sizes a box), Delete removes it, and Cmd/Ctrl+Z
undoes. Escape asks only when there are notes.

**Add to message** puts one PNG with the marks drawn at the picture's own size (scaled down past 8000 pixels a side or
20 MB) and a numbered list naming the picture into that chat's draft, after what was typed. Nothing is sent, and the
original file is not changed. While it is added the notes are locked, and Cancel or Escape stops the add. Unfinished
notes are kept until they are added or discarded, for as long as the window is open; a video's come back when Add notes
is pressed within the same second of the same, unchanged recording. A local file's pixels are readable only with a per-run token of the app (`electron/platform/assetProtocol.cjs`).
