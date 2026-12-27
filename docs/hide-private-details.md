# Hide private details

One switch (View menu, search palette, Settings > Appearance; off by default, kept over a restart, every window) draws gray bars over mail addresses, phone numbers, IP addresses, API keys and tokens, home folder names and signed-in account names while others see the screen. The title bar shows a mark that turns it off.

- What counts: `shared/privateDetails.mjs`, whose tests also list what stays visible. It prefers missing a rare form over graying ordinary numbers in code.
- Screen only: `src/lib/privacy/engine.ts` highlights ranges with the CSS Custom Highlight API and re-reads changed blocks; stored, copied, searched and sent text never changes. Terminal rows are read as wrapped lines.
- Where a highlight cannot reach: title attributes are written masked; system notifications, the menu-bar list and its tooltip too, with the names a window gives main; and inputs holding such a value are covered until focused.
- A button that copies chat or file text (messages, code, diffs, shell commands, MoMo's mail draft and messages, side session briefs, skill paths, request log lines, crash output) asks for a second click ("Copy with hidden details"), no sooner than 0.6 s after the first; the rest of a double-click and a held Enter do not count. Menu items, shortcuts and selection copy ask nothing.
- Account names that are common words (admin, dev, test) are not hidden on their own; a Latin name needs 3 characters, another script 2.
- Not covered: web pages in the browser pane, previews drawn in frames (HTML, PDF, visualizations), images, and native select lists.
- Off, nothing is mounted: no observer, listener or style.
