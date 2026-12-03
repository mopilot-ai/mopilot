//! Per-session translation of ACP updates into a thread's turns and items (`stream` is its streamed messages). One turn is one session/prompt through to its
//! stop reason; updates that arrive with no prompt running (an unattended burst) get a turn of their own. What it says
//! collects in `out` until its caller takes it, so a failure partway keeps what came before it, as the JS's emits had gone
//! out by the time it threw.

use crate::agents::{agent_item, child_session_of, child_status_of, is_agent_call, parent_of, Agent};
use crate::blocks::block_text;
use crate::compaction::is_compact_command;
use crate::emit::{Emit, Item, TurnId};
use crate::ordered::Ordered;
use crate::reads::{at, first, is, status_of, string, text_of, text_or_empty};
use crate::stop::{acp_stop, Note, Stop};
use crate::stream::{message_item, thought_item, Kind, Stream};
use crate::tools::tool_item;
use crate::Thrown;
use jsvalue::js::{given, join, strict_equals, truthy};
use jsvalue::value::{Object, Text, Value};
use std::collections::hash_map::{Entry, HashMap};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::Arc;

/// The user's text in a prompt.
fn prompt_text(user: Option<&Value>) -> Result<Text, Thrown> {
    let Some(Value::Array(blocks)) = at(user, "content") else { return Ok(Text::default()) };
    let texts = blocks.iter().filter(|block| is(block.field("type"), "text"));
    join(&texts.map(|block| block.field("text").cloned().unwrap_or(Value::Null)).collect::<Vec<_>>(), "")
}

/// What `...value` puts in an object literal: an object's entries, or an array's or a string's by index.
fn spread(value: Option<&Value>) -> Vec<(Text, Value)> {
    match value {
        Some(Value::Object(object)) => object.entries().to_vec(),
        Some(Value::Array(items)) => items.iter().enumerate().map(|(at, item)| (at.to_string().as_str().into(), item.clone())).collect(),
        Some(Value::String(text)) => {
            text.units().enumerate().map(|(at, unit)| (at.to_string().as_str().into(), Value::String(unit.into()))).collect()
        }
        _ => Vec::new(),
    }
}

/// Plan entries as the turn plan the thread shows. What the JS threw on, this refuses: a plan that is no list and a null
/// entry.
fn plan_steps(entries: Option<&Value>) -> Result<Value, Thrown> {
    let entries = match given(entries) {
        None => &[][..],
        Some(Value::Array(entries)) => entries,
        Some(_) => return Err("an ACP plan's entries are no list".into()),
    };
    let step = |entry: &Value| {
        if *entry == Value::Null {
            return Err("an ACP plan's entry is null".to_string());
        }
        let status = match entry.field("status") {
            status if is(status, "in_progress") => "inProgress",
            status if is(status, "completed") => "completed",
            _ => "pending",
        };
        let text = Value::String(text_or_empty(entry.field("content"))?);
        Ok(Value::Object(Object::of([("step", text), ("status", Value::text(status))])))
    };
    entries.iter().map(step).collect::<Result<Vec<_>, _>>().map(Value::Array)
}

/// A to-do list an agent keeps with a tool of its own (opencode's `todowrite`, claude-agent-acp's TodoWrite): Claude Code's
/// TodoWrite, which the chat shows as the turn's plan, not as a tool row. It is known by its name only: another tool may
/// take a `todos` list too.
fn is_todo_call(tc: &Object) -> bool {
    let name = given(at(tc.get("_meta"), "toolName")).or(given(tc.get("name"))).or(given(tc.get("title")));
    string(name).is_some_and(|name| name.lossy().eq_ignore_ascii_case("todowrite"))
}

/// A finished call's run time, as Claude Code's rows show it: from when it was first seen to now, when that is known.
fn timed(item: &mut Item, started: Option<f64>, now: f64) {
    let Some(started) = started.filter(|started| now > *started) else { return };
    let Some(item) = item.plain_mut() else { return };
    if is(item.get("type"), "commandExecution") || is(item.get("type"), "mcpToolCall") {
        item.set("durationMs", Value::Number((now - started).round()));
    }
}

/// An update's fields onto a call's. `__proto__` is left out: in JS an assignment of it changed the object's prototype, not
/// its fields.
fn merge(tc: &mut Object, update: &Object) {
    let wanted = |(key, value): &&(Text, Value)| !key.is("sessionUpdate") && !key.is("__proto__") && *value != Value::Null;
    tc.assign(update.entries().iter().filter(wanted).map(|(key, value)| (key, value)).collect());
}

/// A tool call's item: a sub-agent launch (remembered, with the turn it is in) as a collab item, else its tool card.
fn item_of(agents: &mut HashMap<Text, Agent>, thread: &Value, cwd: &Value, tc: &Object, turn: &TurnId) -> Result<Item, Thrown> {
    let agent = match agents.entry(text_of(tc.get("toolCallId"))?) {
        Entry::Occupied(agent) => agent.into_mut(),
        Entry::Vacant(free) if is_agent_call(tc) => free.insert(Agent::new(turn.clone(), tc.clone())),
        Entry::Vacant(_) => return tool_item(tc, cwd).map(Item::Plain),
    };
    agent.tc = tc.clone();
    agent_item(tc, thread, agent)
}

/// An update a sub-agent made (its own tool call or message), kept as that agent's transcript: the agent's item, for the turn
/// that launched it to replace, if there is anything new to show.
fn nested(
    agent: &mut Agent,
    nested_of: &mut HashMap<Text, Text>,
    thread: &Value,
    cwd: &Value,
    update: &Object,
) -> Result<Option<Item>, Thrown> {
    // a background child that says something is running: it reopening after the chat's next turn settled it
    if agent.child.is_some() {
        agent.open = true;
    }
    let kind = update.get("sessionUpdate");
    if is(kind, "tool_call") || is(kind, "tool_call_update") {
        let id = text_of(update.get("toolCallId"))?;
        nested_of.insert(id.clone(), text_of(agent.tc.get("toolCallId"))?);
        let mut tc = agent.calls.get(&id).cloned().unwrap_or_else(|| Object::of([("toolCallId", Value::String(id.clone()))]));
        merge(&mut tc, update);
        agent.calls.insert(id.clone(), tc.clone());
        let item = tool_item(&tc, cwd)?;
        if is(item.get("status"), "inProgress") {
            agent.running.set(id.clone(), tc);
        } else {
            agent.running.delete(&id);
        }
        match agent.items.iter_mut().find(|held| string(held.get("id")) == Some(&id)) {
            Some(held) => *held = Arc::new(item),
            None => agent.items.push(Arc::new(item)),
        }
    } else {
        let delta = block_text(update.get("content"))?;
        if delta.is_empty() {
            return Ok(None);
        }
        let message = is(kind, "agent_message_chunk");
        let kind = if message { "agentMessage" } else { "reasoning" };
        match agent.items.last_mut().filter(|last| is(last.get("type"), kind)) {
            Some(last) => extended(Arc::make_mut(last), message, &delta),
            None => {
                let mut id = text_of(agent.tc.get("toolCallId"))?;
                id.push_str(&format!(":{}{}", if message { 'm' } else { 'r' }, agent.count));
                agent.count += 1;
                agent.items.push(Arc::new(if message { message_item(id, delta) } else { thought_item(id, delta) }));
            }
        }
    }
    agent_item(&agent.tc, thread, agent).map(Some)
}

/// A JS translator's state. `turn_id` is JS's `this.turnId`: null until a turn begins, and undefined (`None`) for a
/// transcript's turn with no id.
pub struct Translator {
    pub turn_id: TurnId,
    pub(crate) stream: Option<Stream>,
    tools: Ordered<Object>,
    /// when each running call was first seen, for its run time
    started: HashMap<Text, f64>,
    /// a to-do call's merged state, by id: it shows as the turn's plan, never as an item
    todos: HashMap<Text, Object>,
    /// sub-agent calls by tool call id
    agents: HashMap<Text, Agent>,
    /// a sub-agent's own call id, and that sub-agent's call id
    nested_of: HashMap<Text, Text>,
    /// a background child session's id, and the call that launched it (opencode 2.x's child updates)
    children: HashMap<Text, Text>,
    /// stream items in this turn: ids count per turn, so a replayed turn and its live stream agree
    pub(crate) count: u64,
    /// the current turn's prompt is the user's /compact
    pub(crate) manual: bool,
    pub thread: Value,
    cwd: Value,
    /// what this translator's `auto-` turn ids start from, and how many it has made
    auto: Text,
    autos: u64,
    /// `Date.now()` as the caller read it
    pub now: f64,
    /// the time a transcript's record says it happened, while it is replayed (a replay runs at `now` 0); NaN for a record
    /// that says none, which times nothing
    pub(crate) at: Option<f64>,
    pub out: Vec<Emit>,
}

impl Translator {
    /// A translator for `{ threadId, cwd, auto }`.
    pub fn new(header: &Object) -> Self {
        let field = |key| header.get(key).cloned().unwrap_or(Value::Null);
        let auto = string(header.get("auto")).cloned().unwrap_or_default();
        let (thread, cwd) = (field("threadId"), field("cwd"));
        Translator {
            turn_id: Some(Value::Null),
            stream: None,
            tools: Ordered::default(),
            started: HashMap::new(),
            todos: HashMap::new(),
            agents: HashMap::new(),
            nested_of: HashMap::new(),
            children: HashMap::new(),
            count: 0,
            manual: false,
            thread,
            cwd,
            auto,
            autos: 0,
            now: 0.0,
            at: None,
            out: Vec::new(),
        }
    }

    pub(crate) fn is_running(&self) -> bool {
        self.turn_id.as_ref().is_some_and(truthy)
    }

    /// The id of a turn nobody named, in place of the JS's `crypto.randomUUID()`: `auto` is one per translator, from JS.
    pub(crate) fn next_auto(&mut self) -> Value {
        self.autos += 1;
        let mut id = Text::from("auto-");
        id.push_text(&self.auto);
        id.push_str(&format!("-{}", self.autos - 1));
        Value::String(id)
    }

    pub(crate) fn emit_item(&mut self, started: bool, turn: TurnId, item: Item) {
        self.out.push(Emit::Item { started, turn, item });
    }

    pub fn begin_turn(&mut self, id: TurnId, user: Option<&Value>) -> Result<(), Thrown> {
        if self.is_running() && !strict_equals(self.turn_id.as_ref(), id.as_ref()) {
            self.end_turn(Some(&Value::text("cancelled")), None, None)?;
        }
        if strict_equals(self.turn_id.as_ref(), id.as_ref()) {
            return Ok(());
        }
        self.turn_id = id.clone();
        self.stream = None;
        self.count = 0;
        // a turn the harness wakes the chat for means its background child is done; a new message from the person
        // leaves a child that outlived its turn running (its next update says so again)
        if user.is_none() {
            self.settle_children()?;
        }
        // a prompt the language can't read still starts its turn: the JS threw here, and every item after went to a turn no
        // window had heard of
        let prompt = prompt_text(user);
        self.manual = prompt.as_ref().is_ok_and(|text| is_compact_command(text.as_bytes()));
        self.out.push(Emit::TurnStarted { id: id.clone(), at: self.now / 1e3 });
        if user.is_some_and(truthy) {
            let mut item = vec![("type".into(), Value::text("userMessage"))];
            item.extend(spread(user));
            self.emit_item(false, id, Item::Plain(Object::from_entries(item)));
        }
        prompt.map(|_| ())
    }

    /// One session/update. `turn` is main's turn for it (null outside a prompt, undefined for "whichever is running");
    /// `replaces` is the text of the open message it replaces (`chunk`).
    pub fn on_update(&mut self, update: Option<Value>, turn: TurnId, replaces: Option<&Value>) -> Result<(), Thrown> {
        let turn = turn.or_else(|| self.turn_id.clone());
        let Some(Value::Object(u)) = update else { return Ok(()) };
        let kind = u.get("sessionUpdate");
        // a background child's status (opencode's ext notification): the only signal that says it is done
        if is(kind, "opencode/child_status") {
            return self.child_status(&u);
        }
        let (message, thought, plan) = (is(kind, "agent_message_chunk"), is(kind, "agent_thought_chunk"), is(kind, "plan"));
        let (call, call_update) = (is(kind, "tool_call"), is(kind, "tool_call_update"));
        // state updates (modes, commands, config, usage) belong to the session, not a turn
        if !message && !thought && !plan && !call && !call_update {
            return self.state_update(&u, turn);
        }
        if !plan {
            let child = child_session_of(Some(&u));
            let parent = match parent_of(Some(&u))? {
                Some(parent) => Some(parent),
                // a child update names its own session: the launch it belongs to now, not an earlier round that saw its id
                None => child
                    .as_ref()
                    .and_then(|child| self.children.get(child).cloned())
                    // a call of a sub-agent whose parent the harness didn't name (claude-agent-acp names it; opencode does not)
                    .or_else(|| text_of(u.get("toolCallId")).ok().and_then(|id| self.nested_of.get(&id).cloned())),
            };
            if let Some(agent) = parent.filter(|parent| !parent.is_empty()).and_then(|parent| self.agents.get_mut(&parent)) {
                let item = nested(agent, &mut self.nested_of, &self.thread, &self.cwd, &u)?;
                let Some(item) = item else { return Ok(()) };
                let turn = agent.turn.clone();
                self.emit_item(false, turn, item);
                return Ok(());
            }
            // a child session this translator hasn't seen launched is not the chat's own work
            if child.is_some() {
                return Ok(());
            }
        }
        if !self.is_running() {
            let id = turn.filter(|id| *id != Value::Null).unwrap_or_else(|| self.next_auto());
            self.begin_turn(Some(id), None)?;
        }
        let tid = self.turn_id.clone();
        if message {
            return self.chunk(Kind::Message, u.get("content"), string(u.get("messageId")).cloned(), replaces);
        }
        if thought {
            return self.chunk(Kind::Thought, u.get("content"), None, replaces);
        }
        if plan {
            self.out.push(Emit::Plan { turn: tid, plan: plan_steps(u.get("entries"))? });
            return Ok(());
        }
        self.close_stream();
        if self.todo(&u, call, tid.clone())? {
            return Ok(());
        }
        if call {
            self.tool_call(u, tid)
        } else {
            self.tool_call_update(&u, tid)
        }
    }

    /// The clock a call's run time is read on: a replayed record's own time, else now.
    fn clock(&self) -> f64 {
        self.at.unwrap_or(self.now)
    }

    /// A launch that started a child session in the background: remember it, so the child's own updates reach its page.
    /// opencode 2.x's launch completes with a handle (`rawOutput.metadata` names the child) while the child runs.
    fn note_child(&mut self, id: &Text, tc: &Object, turn: &TurnId) -> Result<(), Thrown> {
        let meta = at(tc.get("rawOutput"), "metadata");
        // only the background handle says a child runs; a foreground Task/Agent returns its report and stays as it was
        if !is(at(meta, "status"), "running") {
            return Ok(());
        }
        // a launch may be named only by its completion update: make its Agent here, so item_of keeps the handle out of the
        // report and its child updates have a page
        if !self.agents.contains_key(id) && is_agent_call(tc) {
            self.agents.insert(id.clone(), Agent::new(turn.clone(), tc.clone()));
        }
        let Some(agent) = self.agents.get_mut(id) else { return Ok(()) };
        agent.background = true;
        agent.open = true;
        // a handle that names no child still must not become the report; it just has no page to stream into
        let Some(child) = string(at(meta, "sessionID")).cloned() else { return Ok(()) };
        agent.child = Some(child.clone());
        // a follow-up call continues the same child: the round that launched it is done (a repeated update is not one)
        let previous = self.children.insert(child, id.clone()).filter(|previous| previous != id);
        if let Some(previous) = previous {
            self.settle_agent(&previous)?;
        }
        Ok(())
    }

    /// A background child's status: `created`/`running` keep its run open; a terminal one settles it where it launched.
    /// opencode sends these as `opencode/session/child_update` ext notifications (electron/harness/quirks/opencode.cjs).
    fn child_status(&mut self, update: &Object) -> Result<(), Thrown> {
        let Some(child) = child_session_of(Some(update)) else { return Ok(()) };
        let Some(id) = self.children.get(&child).cloned() else { return Ok(()) };
        let Some(agent) = self.agents.get_mut(&id) else { return Ok(()) };
        let was_open = agent.open;
        match child_status_of(Some(update)).map(|status| status.lossy()).as_deref() {
            Some("completed") => agent.open = false,
            Some("failed") => {
                agent.open = false;
                agent.tc.set("status", Value::text("failed"));
            }
            Some("interrupted") | Some("cancelled") => {
                agent.open = false;
                agent.tc.set("cancelled", Value::Bool(true));
            }
            Some("created") | Some("running") => {
                agent.open = true;
                // nothing to redraw when a running child stays running
                if was_open {
                    return Ok(());
                }
            }
            // a status this version doesn't know changes nothing
            _ => return Ok(()),
        }
        let item = agent_item(&agent.tc, &self.thread, agent)?;
        let turn = agent.turn.clone();
        self.emit_item(false, turn, item);
        Ok(())
    }

    /// Settle every background child: a stored transcript's process is gone, so its open runs have no more to show. A live
    /// child that says it is running again reopens on its next status.
    pub fn settle_children(&mut self) -> Result<(), Thrown> {
        let open: Vec<Text> = self.agents.iter().filter(|(_, agent)| agent.open).map(|(id, _)| id.clone()).collect();
        for id in open {
            self.settle_agent(&id)?;
        }
        Ok(())
    }

    /// Settle a background child's run in the turn that launched it: re-emitted so its page and row show the end.
    #[inline(never)]
    fn settle_agent(&mut self, id: &Text) -> Result<(), Thrown> {
        let Some(agent) = self.agents.get_mut(id) else { return Ok(()) };
        agent.open = false;
        let item = agent_item(&agent.tc, &self.thread, agent)?;
        let turn = agent.turn.clone();
        self.emit_item(false, turn, item);
        Ok(())
    }

    /// A to-do call's update as the turn's plan; whether it was one. Its first call can come before its input does, so the
    /// call is known by its name too, and a list it has not sent yet shows nothing.
    fn todo(&mut self, update: &Object, call: bool, turn: TurnId) -> Result<bool, Thrown> {
        let id = text_of(update.get("toolCallId"))?;
        let held = if call { None } else { self.todos.get(&id) };
        // what the update says of itself decides a call this has not taken for one: every other update costs no copy
        if held.is_none() && (!is_todo_call(update) || self.tools.get(&id).is_some()) {
            return Ok(false);
        }
        let mut tc = held.cloned().unwrap_or_else(|| Object::of([("toolCallId", Value::String(id.clone()))]));
        merge(&mut tc, update);
        // a list it can't read (a null entry) shows nothing, rather than failing each of the call's updates
        if let Some(todos @ Value::Array(_)) = at(tc.get("rawInput"), "todos") {
            if let Ok(plan) = plan_steps(Some(todos)) {
                self.out.push(Emit::Plan { turn, plan });
            }
        }
        self.todos.insert(id, tc);
        Ok(true)
    }

    fn tool_call(&mut self, tc: Object, turn: TurnId) -> Result<(), Thrown> {
        let id = text_of(tc.get("toolCallId"))?;
        self.note_child(&id, &tc, &turn)?;
        self.tools.set(id.clone(), tc.clone());
        let item = item_of(&mut self.agents, &self.thread, &self.cwd, &tc, &turn)?;
        let running = item.in_progress();
        self.emit_item(running, turn, item);
        // a call is held until it says it is done: a web item has no status of its own, and its last update may not repeat
        // what it is
        if status_of(&tc) == "inProgress" {
            self.started.insert(id, self.clock());
        } else {
            self.tools.delete(&id);
        }
        Ok(())
    }

    fn tool_call_update(&mut self, update: &Object, turn: TurnId) -> Result<(), Thrown> {
        let id = text_of(update.get("toolCallId"))?;
        let known = self.tools.get(&id);
        let seen = known.is_some();
        let mut tc = known.cloned().unwrap_or_else(|| Object::of([("toolCallId", Value::String(id.clone()))]));
        merge(&mut tc, update);
        self.note_child(&id, &tc, &turn)?;
        let mut item = item_of(&mut self.agents, &self.thread, &self.cwd, &tc, &turn)?;
        if !seen {
            self.started.insert(id.clone(), self.clock());
        }
        let running = item.in_progress();
        if status_of(&tc) == "inProgress" {
            self.tools.set(id, tc);
        } else {
            self.tools.delete(&id);
            timed(&mut item, self.started.remove(&id), self.clock());
        }
        // a later update can change the card (a diff arrives): the item is replaced in place
        self.emit_item(running && !seen, turn, item);
        Ok(())
    }

    /// A tool call still running when its turn ended, finished as the stop says. A sub-agent's own calls still running end
    /// with it.
    fn finish_tool(&mut self, mut tc: Object, turn: &TurnId, status: &'static str) -> Result<(), Thrown> {
        let id = text_of(tc.get("toolCallId"))?;
        if let Some(agent) = self.agents.get_mut(&id) {
            agent.running.clear();
        }
        let interrupted = status == "interrupted";
        tc.set("status", Value::text(if status == "completed" { "completed" } else { "failed" }));
        tc.set("cancelled", Value::Bool(interrupted));
        let mut item = item_of(&mut self.agents, &self.thread, &self.cwd, &tc, turn)?;
        timed(&mut item, self.started.remove(&id), self.clock());
        // Stop cut it off: the chat reads "Interrupted" on it rather than a failure (a sub-agent already reads "stopped")
        if interrupted && !self.agents.contains_key(&id) {
            item.mark_cut_off();
        }
        self.emit_item(false, turn.clone(), item);
        Ok(())
    }

    /// End the running turn, if there is one. It ends whatever it holds: a call the language can't read is the one thing
    /// left out, where the JS threw and left the chat's turn running for good, and every later turn's end throwing again.
    pub fn end_turn(&mut self, stop: Option<&Value>, error: Option<&Value>, provider: Option<&Value>) -> Result<(), Thrown> {
        if !self.is_running() {
            return Ok(());
        }
        let turn = self.turn_id.clone();
        self.close_stream();
        // clear first: what follows can't take the running turn with it
        self.turn_id = Some(Value::Null);
        let mut thrown = None;
        let stopped = acp_stop(stop, error, provider).unwrap_or_else(|failure| {
            thrown = Some(failure);
            Stop { status: "failed", error: Value::Null, note: None }
        });
        let tools: Vec<Object> = self.tools.values().cloned().collect();
        for tc in tools {
            if let Err(failure) = self.finish_tool(tc, &turn, stopped.status) {
                thrown.get_or_insert(failure);
            }
        }
        self.tools.clear();
        self.started.clear();
        self.todos.clear();
        // a reply cut off or a usage limit says so in the chat (its id is the turn's, so a replay shows the same note)
        if let Some(note) = stopped.note {
            match text_of(turn.as_ref()) {
                Ok(id) => self.emit_note(note, &id, &turn),
                Err(failure) => {
                    thrown.get_or_insert(failure);
                }
            }
        }
        let error = if truthy(&stopped.error) { Value::Object(Object::of([("message", stopped.error)])) } else { Value::Null };
        self.out.push(Emit::TurnCompleted { id: turn, status: stopped.status, error, at: self.now / 1e3 });
        thrown.map_or(Ok(()), Err)
    }

    fn emit_note(&mut self, note: Note, turn_text: &Text, turn: &TurnId) {
        let mut id = Text::from(note.kind);
        id.push_str("-");
        id.push_text(turn_text);
        let item = Object::of([
            ("type", Value::text("statusNote")),
            ("id", Value::String(id)),
            ("kind", Value::text(note.kind)),
            ("text", note.text),
        ]);
        self.emit_item(false, turn.clone(), Item::Plain(item));
    }

    /// One transcript record (history replay).
    pub fn replay(&mut self, record: Value) -> Result<(), Thrown> {
        if record == Value::Null {
            return Err("an ACP transcript's record is null".into());
        }
        let Value::Object(mut record) = record else { return Ok(()) };
        let kind = record.get("t");
        let turn = record.get("turnId");
        if is(kind, "user") {
            return self.begin_turn(turn.cloned(), record.get("user"));
        }
        if is(kind, "update") {
            let turn = turn.cloned();
            return self.on_update(record.remove("update"), turn, None);
        }
        if is(kind, "end") {
            if strict_equals(self.turn_id.as_ref(), turn) {
                return self.end_turn(record.get("stopReason"), record.get("error"), record.get("providerError"));
            }
        } else if is(kind, "diff") {
            // what a turn changed in its folder, as a transcript may say it
            if let Some(diff) = string(record.get("diff")) {
                self.out.push(Emit::Diff { turn: turn.cloned(), diff: diff.clone() });
            }
        } else if is(kind, "card") {
            // a card a machine's Host closed, as the app wrote its outcome from the Host's journal item: a note in the turn the card belonged to
            if let (Some(line), Some(request)) =
                (string(record.get("line")).filter(|line| !line.as_bytes().is_empty()), string(record.get("requestId")))
            {
                let mut id = Text::from("card-");
                id.push_text(request);
                let item = Object::of([
                    ("type", Value::text("statusNote")),
                    ("id", Value::String(id)),
                    ("kind", Value::text("card")),
                    ("text", Value::String(line.clone())),
                ]);
                self.emit_item(false, turn.cloned(), Item::Plain(item));
            }
        }
        Ok(())
    }

    /// `step` at the time `now`: what it said, and why it stopped short. A panic is such a stop: nothing here is unsafe, so
    /// what it leaves is what a thrown error left in the JS, and the session goes on with its translator, where a panic
    /// reaching the handle would close it and lose the turn.
    pub fn run(&mut self, now: f64, step: impl FnOnce(&mut Translator) -> Result<(), Thrown>) -> Option<Thrown> {
        self.now = now;
        match catch_unwind(AssertUnwindSafe(|| step(self))) {
            Ok(result) => result.err(),
            Err(_) => Some("the translator panicked".into()),
        }
    }
}

/// `item` with `delta` on the end of its text, or of its summary.
fn extended(item: &mut Object, message: bool, delta: &Text) {
    let key = if message { "text" } else { "summary" };
    let held = item.get(key);
    let mut text = string(if message { held } else { first(held) }).cloned().unwrap_or_default();
    text.push_text(delta);
    let text = Value::String(text);
    item.set(key, if message { text } else { Value::Array(vec![text]) });
}

#[cfg(test)]
mod agent_tests {
    // The translator's background sub-agent bookkeeping: launch, child updates and status, follow-ups, and the settle rules.

    use super::*;
    use crate::emit::write_item;
    use jsvalue::json::parse;

    fn object(text: &str) -> Object {
        parse(text).and_then(|value| value.as_object().cloned()).expect("an object")
    }

    fn started() -> Translator {
        let mut translator = Translator::new(&object(r#"{"threadId":"chat","cwd":"/w","auto":"a"}"#));
        translator.begin_turn(Some(Value::text("t1")), None).expect("a turn");
        translator
    }

    fn send(translator: &mut Translator, update: &str) {
        translator.on_update(Some(parse(update).expect("an update")), Some(Value::text("t1")), None).expect("an update");
    }

    fn json(item: &Item) -> Value {
        let mut out = Vec::new();
        write_item(&mut out, item);
        parse(std::str::from_utf8(&out).expect("utf-8")).expect("json")
    }

    fn items(translator: &Translator) -> Vec<Value> {
        translator
            .out
            .iter()
            .filter_map(|emit| match emit {
                Emit::Item { item, .. } => Some(json(item)),
                _ => None,
            })
            .collect()
    }

    fn agent(translator: &Translator, key: &str) -> Value {
        items(translator)
            .into_iter()
            .filter(|item| item.field("type") == Some(&Value::text("collabAgentToolCall")))
            .rfind(|item| item.field("agent").and_then(|run| run.field("key")) == Some(&Value::text(key)))
            .expect("the agent's item")
    }

    fn field(run: &Value, key: &str) -> Value {
        run.field("agent").and_then(|agent| agent.field(key)).cloned().unwrap_or(Value::Null)
    }

    fn launch(call: &str, child: &str, status: &str) -> String {
        format!(
            r#"{{"sessionUpdate":"tool_call_update","toolCallId":"{call}","status":"completed","rawOutput":{{"metadata":{{"sessionID":"{child}","status":"{status}"}}}}}}"#
        )
    }

    fn call(call: &str) -> String {
        format!(
            r#"{{"sessionUpdate":"tool_call","toolCallId":"{call}","name":"subagent","title":"subagent","kind":"think","status":"pending","rawInput":{{}}}}"#
        )
    }

    fn child(text: &str) -> String {
        format!(
            r#"{{"sessionUpdate":"agent_message_chunk","content":{{"type":"text","text":"{text}"}},"_meta":{{"opencode/child-session":{{"id":"c","parentID":"p","depth":1}}}}}}"#
        )
    }

    fn status(value: &str) -> String {
        format!(
            r#"{{"sessionUpdate":"opencode/child_status","status":"{value}","_meta":{{"opencode/child-session":{{"id":"c","status":"{value}"}}}}}}"#
        )
    }

    #[test]
    fn a_background_launch_streams_its_child_and_settles_on_its_status() {
        let mut translator = started();
        send(&mut translator, &call("oc"));
        send(
            &mut translator,
            r#"{"sessionUpdate":"tool_call_update","toolCallId":"oc","status":"in_progress","rawInput":{"description":"capture","prompt":"p","agent":"general"}}"#,
        );
        send(
            &mut translator,
            r#"{"sessionUpdate":"tool_call_update","toolCallId":"oc","status":"completed","content":[{"type":"content","content":{"type":"text","text":"The subagent is working in the background."}}],"rawOutput":{"metadata":{"sessionID":"c","status":"running"}}}"#,
        );
        assert_eq!(field(&agent(&translator, "oc"), "status"), Value::text("running"));
        assert_eq!(field(&agent(&translator, "oc"), "report"), Value::Null, "the handle is not the report");
        send(&mut translator, &child("done"));
        assert_eq!(field(&agent(&translator, "oc"), "report"), Value::text("done"));
        assert_eq!(field(&agent(&translator, "oc"), "transcript"), Value::text("full"));
        send(&mut translator, &status("completed"));
        assert_eq!(field(&agent(&translator, "oc"), "status"), Value::text("completed"));
    }

    #[test]
    fn a_follow_up_call_for_the_same_child_takes_its_next_updates() {
        let mut translator = started();
        send(&mut translator, &call("oc-A"));
        send(&mut translator, &launch("oc-A", "c", "running"));
        send(
            &mut translator,
            r#"{"sessionUpdate":"tool_call","toolCallId":"c:1","title":"sleep 8","kind":"execute","status":"in_progress","rawInput":{"command":"sleep 8"},"_meta":{"opencode/child-session":{"id":"c","parentID":"p","depth":1}}}"#,
        );
        assert_eq!(translator.children.get(&Text::from("c")), Some(&Text::from("oc-A")));
        send(&mut translator, &call("oc-B"));
        send(&mut translator, &launch("oc-B", "c", "running"));
        assert_eq!(translator.children.get(&Text::from("c")), Some(&Text::from("oc-B")));
        // a repeated completion for the same call is not a new round
        send(&mut translator, &launch("oc-B", "c", "running"));
        send(
            &mut translator,
            r#"{"sessionUpdate":"tool_call_update","toolCallId":"c:1","status":"completed","_meta":{"opencode/child-session":{"id":"c","parentID":"p","depth":1}}}"#,
        );
        let next = agent(&translator, "oc-B");
        let held = next.field("agentItems").and_then(|items| items.as_array()).expect("items");
        let step = held.iter().find(|item| item.field("id") == Some(&Value::text("c:1"))).expect("the child's tool");
        assert_eq!(step.field("status"), Some(&Value::text("completed")));
        assert_eq!(field(&agent(&translator, "oc-A"), "status"), Value::text("completed"), "the earlier round settled");
    }

    #[test]
    fn a_foreground_task_keeps_its_result_and_settles_at_the_turn_end() {
        let mut translator = started();
        send(
            &mut translator,
            r#"{"sessionUpdate":"tool_call","toolCallId":"task","title":"Explore","kind":"think","status":"in_progress","rawInput":{"description":"Explore","prompt":"p","subagent_type":"explore"},"_meta":{"claudeCode":{"toolName":"Task"}}}"#,
        );
        send(
            &mut translator,
            r#"{"sessionUpdate":"tool_call_update","toolCallId":"task","status":"completed","content":[{"type":"content","content":{"type":"text","text":"Found it."}}],"rawOutput":{"metadata":{"sessionID":"x","status":"completed"}}}"#,
        );
        translator.end_turn(Some(&Value::text("end_turn")), None, None).expect("an end");
        assert_eq!(field(&agent(&translator, "task"), "status"), Value::text("completed"));
        assert_eq!(field(&agent(&translator, "task"), "report"), Value::text("Found it."));
    }

    #[test]
    fn an_unnamed_background_handle_is_not_a_report_and_settles_when_children_are() {
        let mut translator = started();
        send(&mut translator, &call("oc"));
        send(
            &mut translator,
            r#"{"sessionUpdate":"tool_call_update","toolCallId":"oc","status":"completed","content":[{"type":"content","content":{"type":"text","text":"The subagent is working in the background."}}],"rawOutput":{"metadata":{"status":"running"}}}"#,
        );
        assert_eq!(field(&agent(&translator, "oc"), "status"), Value::text("running"));
        assert_eq!(field(&agent(&translator, "oc"), "report"), Value::Null);
        translator.settle_children().expect("a settle");
        assert_eq!(field(&agent(&translator, "oc"), "status"), Value::text("completed"));
    }

    #[test]
    fn a_child_status_maps_failures_and_a_running_round() {
        let mut translator = started();
        send(&mut translator, &call("oc"));
        send(&mut translator, &launch("oc", "c", "running"));
        send(&mut translator, &status("completed"));
        assert_eq!(field(&agent(&translator, "oc"), "status"), Value::text("completed"));
        // a later round reopens the run on screen
        send(&mut translator, &status("running"));
        assert_eq!(field(&agent(&translator, "oc"), "status"), Value::text("running"));
        // and a running status for a run already open redraws nothing
        let running = items(&translator).len();
        send(&mut translator, &status("running"));
        assert_eq!(items(&translator).len(), running);
        send(&mut translator, &status("failed"));
        assert_eq!(field(&agent(&translator, "oc"), "status"), Value::text("failed"));
        send(&mut translator, &status("interrupted"));
        assert_eq!(field(&agent(&translator, "oc"), "status"), Value::text("stopped"));
        // a status this version doesn't know leaves a running child running, and redraws nothing
        let running = items(&translator).len();
        send(&mut translator, r#"{"sessionUpdate":"opencode/child_status","_meta":{"opencode/child-session":{"id":"c"}}}"#);
        assert_eq!(items(&translator).len(), running);
        // an unknown child's status is not the chat's own work
        let before = items(&translator).len();
        send(
            &mut translator,
            r#"{"sessionUpdate":"opencode/child_status","status":"completed","_meta":{"opencode/child-session":{"id":"other","status":"completed"}}}"#,
        );
        assert_eq!(items(&translator).len(), before);
    }

    #[test]
    fn a_child_update_whose_launch_is_unknown_is_dropped() {
        let mut translator = started();
        send(
            &mut translator,
            r#"{"sessionUpdate":"tool_call","toolCallId":"c:1","title":"ls","kind":"execute","status":"pending","_meta":{"opencode/child-session":{"id":"other","parentID":"p","depth":1}}}"#,
        );
        assert!(items(&translator).is_empty());
    }

    #[test]
    fn a_background_child_outlives_its_turn_and_settles_on_a_wake_or_a_person() {
        let mut translator = started();
        send(&mut translator, &call("oc"));
        send(&mut translator, &launch("oc", "c", "running"));
        translator.end_turn(Some(&Value::text("end_turn")), None, None).expect("an end");
        assert_eq!(field(&agent(&translator, "oc"), "status"), Value::text("running"), "its turn's end does not finish it");
        // a person's next message leaves a running child running
        translator
            .begin_turn(Some(Value::text("t2")), Some(&parse(r#"{"content":[{"type":"text","text":"meanwhile"}]}"#).expect("user")))
            .expect("a turn");
        assert_eq!(field(&agent(&translator, "oc"), "status"), Value::text("running"));
        // a wake with no user settles it
        translator.begin_turn(Some(Value::text("t3")), None).expect("a turn");
        assert_eq!(field(&agent(&translator, "oc"), "status"), Value::text("completed"));
    }

    #[test]
    fn a_launch_named_only_by_its_completion_gets_an_agent() {
        let mut translator = started();
        send(
            &mut translator,
            r#"{"sessionUpdate":"tool_call_update","toolCallId":"oc","name":"subagent","kind":"think","status":"completed","content":[{"type":"content","content":{"type":"text","text":"The subagent is working in the background."}}],"rawOutput":{"metadata":{"sessionID":"c","status":"running"}}}"#,
        );
        assert_eq!(field(&agent(&translator, "oc"), "status"), Value::text("running"));
        assert_eq!(field(&agent(&translator, "oc"), "report"), Value::Null);
    }

    #[test]
    fn a_status_for_a_child_whose_agent_is_gone_changes_nothing() {
        let mut translator = started();
        translator.children.insert(Text::from("ghost-child"), Text::from("ghost-call"));
        send(
            &mut translator,
            r#"{"sessionUpdate":"opencode/child_status","status":"completed","_meta":{"opencode/child-session":{"id":"ghost-child","status":"completed"}}}"#,
        );
        assert!(items(&translator).is_empty());
    }

    #[test]
    fn settling_an_agent_that_is_not_held_does_nothing() {
        let mut translator = Translator::new(&object(r#"{"threadId":"chat","cwd":"/w","auto":"a"}"#));
        translator.settle_agent(&Text::from("none")).expect("a settle");
        assert!(items(&translator).is_empty());
    }

    #[test]
    fn a_plain_tool_with_a_child_metadata_is_not_a_launch() {
        let mut translator = started();
        send(
            &mut translator,
            r#"{"sessionUpdate":"tool_call","toolCallId":"sh","title":"shell","kind":"execute","status":"pending","rawInput":{"command":"ls"}}"#,
        );
        send(
            &mut translator,
            r#"{"sessionUpdate":"tool_call_update","toolCallId":"sh","status":"completed","rawOutput":{"metadata":{"sessionID":"c","status":"running"}}}"#,
        );
        assert!(items(&translator).iter().all(|item| item.field("type") != Some(&Value::text("collabAgentToolCall"))));
    }

    #[test]
    fn a_status_without_a_child_meta_and_no_open_children_change_nothing() {
        let mut translator = Translator::new(&object(r#"{"threadId":"chat","cwd":"/w","auto":"a"}"#));
        translator.settle_children().expect("a settle");
        assert!(items(&translator).is_empty());
        translator.begin_turn(Some(Value::text("t1")), None).expect("a turn");
        send(&mut translator, r#"{"sessionUpdate":"opencode/child_status","status":"completed"}"#);
        assert!(items(&translator).is_empty());
    }

    #[test]
    fn a_claude_named_parent_still_takes_its_nested_calls() {
        let mut translator = started();
        send(
            &mut translator,
            r#"{"sessionUpdate":"tool_call","toolCallId":"task","title":"Explore","kind":"think","status":"in_progress","rawInput":{"description":"Explore","prompt":"p"},"_meta":{"claudeCode":{"toolName":"Task"}}}"#,
        );
        send(
            &mut translator,
            r#"{"sessionUpdate":"tool_call","toolCallId":"n1","title":"grep","kind":"search","status":"completed","rawInput":{"pattern":"p"},"_meta":{"claudeCode":{"parentToolUseId":"task"}}}"#,
        );
        let run = agent(&translator, "task");
        let held = run.field("agentItems").and_then(|items| items.as_array()).expect("items");
        assert_eq!(held.len(), 1);
        assert_eq!(field(&run, "transcript"), Value::text("full"));
    }
}
