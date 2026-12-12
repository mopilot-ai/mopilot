# Running tasks on the phone

A paired phone reads a chat's running sub-agents and background commands with `chat.tasks` and ends one with `chat.taskStop`. Both exist only while the Mac's `phone.runningTasks` flag is on; `machine.hello` says `capabilities.runningTasks: true` then, and a phone shows nothing for any other value, so an older Mac hides it.

`chat.tasks` answers `{ now, tasks }`. A task is `{ id, kind: 'agent' | 'command', title, startedAt?, toolUses?, latestTool?, stoppable, output? }`; `now` and `startedAt` are the Mac's clock. `taskId` asks for that command's latest output (4,000 characters). At most 20 tasks.

Only what the Mac's main process knows is listed. Where it cannot know, nothing is listed rather than a guess:

| Harness | Listed | Stop | Not listed |
| --- | --- | --- | --- |
| Claude Code | the CLI's running background tasks, with tool count, latest tool and a command's output | the task, while its CLI runs | anything after an app restart until the CLI reports it |
| Codex | background commands as last read (after a turn ends, then every 3 s) and sub-agents whose turn runs | the process, or the agent's turn | the running turn's own commands; start times of work not seen starting |
| ACP agents | sub-agent calls of the running turn that the agent marks as such | none | background commands; anything after the turn ends |
| A chat on a machine, read through the Mac | Claude Code tasks the machine reports | none | Codex and ACP; a chat read straight from its Host |
