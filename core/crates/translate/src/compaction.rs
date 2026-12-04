//! How a compaction reads in a chat (shared/compaction.mjs): the compaction item, the user's own /compact, and the summary
//! templates of harnesses that report a compaction only as an agent message. The rule reads the text, never the harness's
//! name: a reply is a summary only by its shape.

use crate::agents::child_session_of;
use crate::emit::{Item, TurnId};
use crate::reads::{is, string, text_from};
use crate::translator::Translator;
use crate::Thrown;
use jsvalue::js::join;
use jsvalue::value::{Object, Text, Value};
use jsvalue::{trim, trim_end, trim_start, unit_length};

/// The headings each template always writes, in order. opencode 1.18 runs its compaction agent as one more assistant message
/// in the prompt, told to keep every section even when empty.
const SUMMARY_TEMPLATES: [[&[u8]; 5]; 1] =
    [[b"## Objective", b"## Important Details", b"## Work State", b"## Next Move", b"## Relevant Files"]];
/// Headings of a template, in order from its first, that make text a summary: one heading alone is a plain section.
const SUMMARY_MIN_HEADS: usize = 2;
/// Text that opens like a summary is held back this long at most while its second heading is awaited.
const HOLD_CHARS: usize = 2000;

/// What an agent message's text so far is.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shape {
    /// it opens with a template's first two headings
    Summary,
    /// it can't be one
    Reply,
    /// it could still be either, held back at most `HOLD_CHARS`
    Open,
}

/// The compaction item every translator emits. `summary` is the only record of the turns before the compaction, so it is kept.
pub fn compaction_item(id: Text, trigger: Option<&str>, summary: Option<&Text>) -> Object {
    let summary = summary.map(|summary| trim(summary.as_bytes())).filter(|summary| !summary.is_empty());
    let trigger = trigger.map_or(Value::Null, Value::text);
    let mut item = Object::of([("type", Value::text("contextCompaction")), ("id", Value::String(id)), ("trigger", trigger)]);
    if let Some(summary) = summary {
        item.push("summary", Value::String(text_from(summary)));
    }
    item
}

/// `/^\s*\/compact(?:\s|$)/.test(text)`: the user's own /compact, with its optional instructions.
pub fn is_compact_command(text: &[u8]) -> bool {
    let Some(rest) = trim_start(text).strip_prefix(b"/compact") else { return false };
    rest.is_empty() || trim_start(rest).len() < rest.len()
}

fn lines(text: &[u8]) -> Vec<&[u8]> {
    text.split(|byte| *byte == b'\n').collect()
}

fn is_heading(line: &[u8]) -> bool {
    line.starts_with(b"## ")
}

/// How many of `heads` the text's headings are, in order from the first (which opens it), with no other heading among them.
fn heads_matched(text: &[u8], heads: &[&[u8]]) -> usize {
    let lines = lines(trim(text));
    if trim_end(lines[0]) != heads[0] {
        return 0;
    }
    let found: Vec<&[u8]> = lines.iter().map(|line| trim_end(line)).filter(|line| is_heading(line)).collect();
    let matched = found.iter().zip(heads).take_while(|(found, head)| *found == *head).count();
    if matched == found.len() {
        matched
    } else {
        0
    }
}

/// What an agent message's text so far is: a summary once it opens with a template's first two headings, a reply once it
/// can't be one, and open while it could still be either (its first heading, its first section, a heading still arriving).
pub fn summary_start(text: &[u8]) -> Shape {
    let text = trim_start(text);
    let lines = lines(text);
    for heads in &SUMMARY_TEMPLATES {
        if lines.len() == 1 && heads[0].starts_with(trim_end(text)) {
            return Shape::Open;
        }
        if lines.len() == 1 || trim_end(lines[0]) != heads[0] {
            continue;
        }
        let (last, done) = lines.split_last().unwrap_or((&lines[0], &[]));
        if let Some(second) = done[1..].iter().map(|line| trim_end(line)).find(|line| is_heading(line)) {
            return if second == heads[1] { Shape::Summary } else { Shape::Reply };
        }
        // a heading line still arriving, or the first section still being written
        if last.starts_with(b"#") && heads[1].starts_with(trim_end(last)) {
            return Shape::Open;
        }
        if is_heading(last) {
            return Shape::Reply;
        }
        return if unit_length(text) > HOLD_CHARS { Shape::Reply } else { Shape::Open };
    }
    Shape::Reply
}

/// Whether a whole agent message is a compaction summary: its `## ` headings are a template's, in order from the first, at
/// least its first two. A summary cut off still is one; a reply with a single matching section, or headings of its own, is
/// not.
pub fn is_compaction_summary(text: &[u8]) -> bool {
    SUMMARY_TEMPLATES.iter().any(|heads| heads_matched(text, heads) >= SUMMARY_MIN_HEADS)
}

impl Translator {
    /// A session-level update: only opencode 2.x's own compaction notice is shown (the rest is state, not a turn's). An item
    /// says a compaction happened, so none is made while it runs: a completed one is the item with its summary, a failed one
    /// a note with the harness's reason, and a cancelled one leaves the chat as it was.
    pub(crate) fn state_update(&mut self, u: &Object, turn: TurnId) -> Result<(), Thrown> {
        // a sub-agent compacting its own session says nothing about the chat's
        if !is(u.get("sessionUpdate"), "compaction_update") || child_session_of(Some(u)).is_some() {
            return Ok(());
        }
        let failed = is(u.get("status"), "failed");
        let Some(id) = string(u.get("compactionId")).cloned() else { return Ok(()) };
        if !failed && !is(u.get("status"), "completed") {
            return Ok(());
        }
        if !self.is_running() {
            let id = turn.filter(|id| *id != Value::Null).unwrap_or_else(|| self.next_auto());
            self.begin_turn(Some(id), None)?;
        }
        self.close_stream();
        let item = if failed {
            let mut text = Text::from("Couldn\u{2019}t compact");
            if let Some(reason) = string(u.get("error")).filter(|reason| !reason.as_bytes().is_empty()) {
                text.push_str(": ");
                text.push_text(reason);
            }
            Object::of([
                ("type", Value::text("statusNote")),
                ("id", Value::String(id)),
                ("kind", Value::text("compaction")),
                ("text", Value::String(text)),
            ])
        } else {
            let summary = match u.get("summary") {
                Some(Value::Array(blocks)) => {
                    let texts = blocks.iter().filter(|block| is(block.field("type"), "text"));
                    Some(join(&texts.map(|block| block.field("text").cloned().unwrap_or(Value::Null)).collect::<Vec<_>>(), "")?)
                }
                _ => None,
            };
            compaction_item(id, Some(if self.manual { "manual" } else { "auto" }), summary.as_ref())
        };
        let turn = self.turn_id.clone();
        self.emit_item(false, turn, Item::Plain(item));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn object(text: &str) -> Object {
        jsvalue::json::parse(text).and_then(|value| value.as_object().cloned()).expect("an object")
    }

    fn started() -> Translator {
        let mut translator = Translator::new(&object(r#"{"threadId":"chat","cwd":"/w","auto":"a"}"#));
        translator.begin_turn(Some(Value::text("t1")), None).expect("a turn");
        translator
    }

    fn send(translator: &mut Translator, update: &str) {
        let update = jsvalue::json::parse(update).expect("an update");
        translator.on_update(Some(update), Some(Value::text("t1")), None).expect("an update");
    }

    fn items(translator: &Translator) -> Vec<Value> {
        translator
            .out
            .iter()
            .filter_map(|emit| match emit {
                crate::emit::Emit::Item { item, .. } => {
                    let mut out = Vec::new();
                    crate::emit::write_item(&mut out, item);
                    jsvalue::json::parse(std::str::from_utf8(&out).expect("utf-8"))
                }
                _ => None,
            })
            .collect()
    }

    const SUMMARY: &str =
        "## Objective\n- Ship\n\n## Important Details\n- x\n\n## Work State\n- y\n\n## Next Move\n1. z\n\n## Relevant Files\n- a.ts\n";

    #[test]
    fn a_compaction_item_keeps_a_summary_it_was_given() {
        let id = Text::from("c");
        let plain = compaction_item(id.clone(), None, None);
        assert_eq!(plain.get("trigger"), Some(&Value::Null));
        assert_eq!(plain.get("summary"), None);
        let blank = compaction_item(id.clone(), Some("auto"), Some(&"   ".into()));
        assert_eq!(blank.get("trigger"), Some(&Value::text("auto")));
        assert_eq!(blank.get("summary"), None);
        let kept = compaction_item(id, Some("manual"), Some(&"  said \n".into()));
        assert_eq!(kept.get("summary"), Some(&Value::text("said")));
    }

    #[test]
    fn compact_is_the_command_alone_or_with_instructions() {
        for text in ["/compact", "  /compact", "\n/compact focus", "/compact\tx", "/compact\u{a0}x", "\u{feff}/compact"] {
            assert!(is_compact_command(text.as_bytes()), "{text:?}");
        }
        for text in ["/compacted", "x /compact", "/compac", "", "compact"] {
            assert!(!is_compact_command(text.as_bytes()), "{text:?}");
        }
    }

    #[test]
    fn a_whole_message_is_a_summary_by_its_headings() {
        let yes = |text: &str| is_compaction_summary(text.as_bytes());
        assert!(yes(SUMMARY));
        assert!(yes(&format!("\n{}\n", SUMMARY.replace('\n', "  \n"))));
        assert!(yes(&SUMMARY[..SUMMARY.find("## Work State").expect("a heading")]));
        assert!(!yes("## Objective\nShip the fix."));
        assert!(!yes("## Objective\nShip the fix.\n\n## Next Move\n1. Test it"));
        assert!(!yes(&SUMMARY.replace("## Work State", "## Status")));
        assert!(!yes(&format!("Here it is:\n{SUMMARY}")));
        assert!(!yes(&format!("{SUMMARY}\n\n## Notes\n- extra")));
        assert!(!yes(""));
    }

    #[test]
    fn a_message_in_progress_is_read_as_far_as_it_goes() {
        let shape = |text: &str| summary_start(text.as_bytes());
        for text in [
            "",
            "  \n#",
            "## Objective",
            "## Obj",
            "## Objective\n- Sign in\n",
            "## Objective\n- Sign in\n\n## Imp",
            "## Objective\n- Sign in\n\n#",
        ] {
            assert_eq!(shape(text), Shape::Open, "{text:?}");
        }
        assert_eq!(shape("## Objective\n- Sign in\n\n## Important Details\n"), Shape::Summary);
        for text in ["## Objective\n- Ship\n\n## Next Move\n", "## Objective\n- Ship\n\n## Next", "## Objectives\n", "Done."] {
            assert_eq!(shape(text), Shape::Reply, "{text:?}");
        }
        assert_eq!(shape(&format!("## Objective\n{}", "x".repeat(2001))), Shape::Reply);
        assert_eq!(shape(&format!("## Objective\n{}", "x".repeat(1980))), Shape::Open);
        // the limit counts units, as the JS's length does: 1100 of these are 2200 units in 4400 bytes
        assert_eq!(shape(&format!("## Objective\n{}", "\u{1f600}".repeat(1100))), Shape::Reply);
        assert_eq!(shape(&format!("## Objective\n{}", "\u{4e2d}".repeat(1000))), Shape::Open);
    }

    #[test]
    fn a_compaction_update_is_the_compaction_item_once_it_is_done() {
        let mut translator = started();
        send(&mut translator, r#"{"sessionUpdate":"compaction_update","compactionId":"k1","status":"in_progress"}"#);
        // an item reads as "Context compacted", so nothing is made before it is
        assert!(items(&translator).is_empty());
        send(
            &mut translator,
            r#"{"sessionUpdate":"compaction_update","compactionId":"k1","status":"completed","summary":[{"type":"text","text":"was "},{"type":"image"},{"type":"text","text":"here"}]}"#,
        );
        let made = items(&translator);
        assert_eq!(made.len(), 1);
        assert_eq!(made[0].field("type"), Some(&Value::text("contextCompaction")));
        assert_eq!(made[0].field("id"), Some(&Value::text("k1")));
        assert_eq!(made[0].field("summary"), Some(&Value::text("was here")));
        assert_eq!(made[0].field("trigger"), Some(&Value::text("auto")));
        // no summary is still a compaction; a cancelled, unnamed or statusless one leaves the chat as it was
        for update in [
            r#"{"sessionUpdate":"compaction_update","compactionId":"k2","status":"completed","summary":null}"#,
            r#"{"sessionUpdate":"compaction_update","compactionId":"k3","status":"cancelled","summary":null}"#,
            r#"{"sessionUpdate":"compaction_update","status":"completed"}"#,
            r#"{"sessionUpdate":"compaction_update","compactionId":"k5"}"#,
        ] {
            send(&mut translator, update);
        }
        let all = items(&translator);
        assert_eq!(all.len(), 2);
        assert_eq!(all[1].field("summary"), None);
        // one that arrives with no turn running opens a turn of its own
        let mut idle = Translator::new(&object(r#"{"threadId":"chat","cwd":"/w","auto":"a"}"#));
        send(&mut idle, r#"{"sessionUpdate":"compaction_update","compactionId":"k6","status":"completed"}"#);
        assert!(idle.is_running());
        assert_eq!(items(&idle).len(), 1);
    }

    #[test]
    fn a_compaction_that_failed_says_why_and_never_reads_as_done() {
        let mut translator = started();
        send(
            &mut translator,
            r#"{"sessionUpdate":"compaction_update","compactionId":"k1","status":"failed","error":"Nothing to compact yet"}"#,
        );
        send(&mut translator, r#"{"sessionUpdate":"compaction_update","compactionId":"k2","status":"failed","error":""}"#);
        let made = items(&translator);
        assert_eq!(made[0].field("type"), Some(&Value::text("statusNote")));
        assert_eq!(made[0].field("kind"), Some(&Value::text("compaction")));
        assert_eq!(made[0].field("text"), Some(&Value::text("Couldn\u{2019}t compact: Nothing to compact yet")));
        assert_eq!(made[1].field("text"), Some(&Value::text("Couldn\u{2019}t compact")));
    }

    #[test]
    fn a_sub_agents_compaction_is_not_the_chats() {
        let mut translator = started();
        for status in ["completed", "failed"] {
            send(
                &mut translator,
                &format!(
                    r#"{{"sessionUpdate":"compaction_update","compactionId":"k","status":"{status}","_meta":{{"opencode/child-session":{{"id":"c"}}}}}}"#
                ),
            );
        }
        assert!(items(&translator).is_empty());
    }

    #[test]
    fn a_compaction_the_person_asked_for_says_so() {
        let mut translator = started();
        translator.manual = true;
        send(&mut translator, r#"{"sessionUpdate":"compaction_update","compactionId":"k1","status":"completed"}"#);
        assert_eq!(items(&translator)[0].field("trigger"), Some(&Value::text("manual")));
    }
}
