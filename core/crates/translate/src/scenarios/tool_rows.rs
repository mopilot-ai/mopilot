//! A basic harness's calls as the rows a Claude Code chat shows: how long each ran, a to-do list as the turn's plan, and a
//! web call that keeps its row when its last update no longer says what it is.

use super::*;

fn at(id: u64, mut input: Json, now: u64) -> Json {
    input["id"] = json!(id);
    input["now"] = json!(now);
    serde_json::from_slice(&dispatch("translate.event", input.to_string().as_bytes()).expect("a reply")).expect("JSON")
}

fn call_at(id: u64, call: Json, now: u64) -> Json {
    at(id, json!({ "op": "update", "update": call, "turnId": "t" }), now)
}

fn begun() -> u64 {
    let id = open();
    at(id, json!({ "op": "begin", "turnId": "t" }), 1_000);
    id
}

#[test]
fn a_finished_call_says_how_long_it_ran() {
    let id = begun();
    call_at(id, json!({ "sessionUpdate": "tool_call", "toolCallId": "c", "kind": "execute", "title": "ls", "status": "pending" }), 1_000);
    let done = call_at(id, json!({ "sessionUpdate": "tool_call_update", "toolCallId": "c", "status": "completed" }), 3_500);
    assert_eq!(done["emits"][0][1]["item"]["durationMs"], 2_500);
    // a call first seen in an update is timed from then; one that arrives finished ran for no time this saw
    call_at(
        id,
        json!({ "sessionUpdate": "tool_call_update", "toolCallId": "m", "title": "mcp__fs__read", "status": "in_progress" }),
        4_000,
    );
    let tool = call_at(id, json!({ "sessionUpdate": "tool_call_update", "toolCallId": "m", "status": "failed" }), 4_250);
    assert_eq!(tool["emits"][0][1]["item"]["durationMs"], 250);
    let quick = call_at(id, json!({ "sessionUpdate": "tool_call", "toolCallId": "q", "kind": "execute", "status": "completed" }), 5_000);
    assert_eq!(quick["emits"][0][1]["item"]["durationMs"], Json::Null);
    // an edit's row has no run time
    call_at(
        id,
        json!({ "sessionUpdate": "tool_call", "toolCallId": "e", "kind": "edit", "status": "pending",
        "content": [{ "type": "diff", "path": "/w/a", "oldText": "a", "newText": "b" }] }),
        5_000,
    );
    let edit = call_at(id, json!({ "sessionUpdate": "tool_call_update", "toolCallId": "e", "status": "completed" }), 6_000);
    assert_eq!(edit["emits"][0][1]["item"]["type"], "fileChange");
    assert_eq!(edit["emits"][0][1]["item"].get("durationMs"), None);
    // a call Stop cut off ran until the turn ended
    call_at(id, json!({ "sessionUpdate": "tool_call", "toolCallId": "s", "kind": "execute", "status": "in_progress" }), 7_000);
    let ended = at(id, json!({ "op": "end", "stopReason": "cancelled" }), 9_000);
    assert_eq!(ended["emits"][0][1]["item"]["durationMs"], 2_000);
    assert_eq!(ended["emits"][0][1]["item"]["cutOff"], true);
    assert_eq!(close(id), b"true");
}

#[test]
fn a_to_do_list_is_the_turns_plan_and_no_row() {
    let id = begun();
    // opencode's first call names the tool before its input arrives: nothing shows yet
    let first = call_at(
        id,
        json!({ "sessionUpdate": "tool_call", "toolCallId": "td", "name": "todowrite", "title": "todowrite", "kind": "other", "status": "pending", "rawInput": {} }),
        1_000,
    );
    assert_eq!(methods(&first), Vec::<&str>::new());
    let todos = json!([{ "content": "Read", "status": "completed" }, { "content": "Fix", "status": "in_progress" }, { "content": "Test", "status": "pending" }]);
    let listed = call_at(
        id,
        json!({ "sessionUpdate": "tool_call_update", "toolCallId": "td", "status": "in_progress", "rawInput": { "todos": todos } }),
        1_100,
    );
    assert_eq!(methods(&listed), ["turn/plan/updated"]);
    assert_eq!(
        listed["emits"][0][1]["plan"],
        json!([{ "step": "Read", "status": "completed" }, { "step": "Fix", "status": "inProgress" }, { "step": "Test", "status": "pending" }])
    );
    // its result and the turn's end add no row
    let done = call_at(id, json!({ "sessionUpdate": "tool_call_update", "toolCallId": "td", "status": "completed", "content": [] }), 1_200);
    assert_eq!(methods(&done), ["turn/plan/updated"]);
    // another tool that takes a todos list is a row; a list with a null entry shows nothing and fails nothing
    let other = call_at(
        id,
        json!({ "sessionUpdate": "tool_call", "toolCallId": "t2", "title": "mcp__linear__bulk_create", "status": "completed", "rawInput": { "todos": [] } }),
        1_300,
    );
    assert_eq!(methods(&other), ["item/completed"]);
    let broken = call_at(
        id,
        json!({ "sessionUpdate": "tool_call", "toolCallId": "t4", "title": "TodoWrite", "rawInput": { "todos": [null] } }),
        1_300,
    );
    assert_eq!((methods(&broken), broken.get("thrown")), (Vec::<&str>::new(), None));
    // an update for one this never saw begin
    let late = call_at(
        id,
        json!({ "sessionUpdate": "tool_call_update", "toolCallId": "t3", "_meta": { "toolName": "TodoWrite" }, "status": "completed" }),
        1_400,
    );
    assert_eq!(methods(&late), Vec::<&str>::new());
    // a call already shown as a row stays one, even when a later update names the to-do tool
    call_at(id, json!({ "sessionUpdate": "tool_call", "toolCallId": "r", "title": "other", "status": "pending" }), 1_500);
    let row = call_at(
        id,
        json!({ "sessionUpdate": "tool_call_update", "toolCallId": "r", "_meta": { "toolName": "todowrite" }, "rawInput": { "todos": [] } }),
        1_600,
    );
    assert_eq!(methods(&row), ["item/completed"]);
    let ended = at(id, json!({ "op": "end", "stopReason": "end_turn" }), 2_000);
    assert_eq!(methods(&ended), ["item/completed", "turn/completed"]);
    assert_eq!(ended["emits"][0][1]["item"]["id"], "r");
    assert_eq!(close(id), b"true");
}

#[test]
fn a_web_call_keeps_its_row_when_its_last_update_says_only_that_it_finished() {
    let id = begun();
    let page = json!({ "sessionUpdate": "tool_call", "toolCallId": "f", "kind": "fetch", "title": "webfetch", "status": "pending", "rawInput": { "url": "https://x" } });
    assert_eq!(call_at(id, page, 1_000)["emits"][0][1]["item"]["type"], "webSearch");
    let done = call_at(id, json!({ "sessionUpdate": "tool_call_update", "toolCallId": "f", "status": "completed", "content": [] }), 1_500);
    assert_eq!(done["emits"][0][1]["item"]["action"], json!({ "type": "openPage", "url": "https://x" }));
    // finished, it is let go: the turn's end does not show it again
    assert_eq!(methods(&at(id, json!({ "op": "end", "stopReason": "end_turn" }), 2_000)), ["turn/completed"]);
    assert_eq!(close(id), b"true");
}

#[test]
fn a_replayed_call_runs_for_the_time_its_records_say() {
    let header = json!({ "threadId": "chat", "cwd": "/w", "auto": "seed" });
    let records = [
        json!({ "t": "user", "turnId": "t", "user": { "id": "u" }, "at": 1_000 }),
        json!({ "t": "update", "turnId": "t", "update": { "sessionUpdate": "tool_call", "toolCallId": "c", "kind": "execute", "status": "pending" }, "at": 2_000 }),
        json!({ "t": "update", "turnId": "t", "update": { "sessionUpdate": "tool_call_update", "toolCallId": "c", "status": "completed" }, "at": 5_000 }),
        json!({ "t": "end", "turnId": "t", "stopReason": "end_turn", "at": 5_100 }),
    ];
    let lines: Vec<String> = std::iter::once(header.to_string()).chain(records.iter().map(Json::to_string)).collect();
    let reply: Json = serde_json::from_slice(&dispatch("translate.replay", lines.join("\n").as_bytes()).expect("a reply")).expect("JSON");
    let call = reply["turns"][0]["items"].as_array().expect("items").iter().find(|item| item["id"] == "c").expect("the call").clone();
    assert_eq!(call["durationMs"], 3_000);
    // a record with no time of its own gives none
    let untimed = [
        json!({ "t": "user", "turnId": "t", "user": { "id": "u" } }),
        json!({ "t": "update", "turnId": "t", "update": { "sessionUpdate": "tool_call", "toolCallId": "c", "kind": "execute", "status": "pending" } }),
        json!({ "t": "update", "turnId": "t", "update": { "sessionUpdate": "tool_call_update", "toolCallId": "c", "status": "completed" }, "at": 1_733_000_000_000u64 }),
        json!({ "t": "update", "turnId": "t", "update": { "sessionUpdate": "tool_call", "toolCallId": "d", "kind": "execute", "status": "pending" }, "at": 1_733_000_000_000u64 }),
        json!({ "t": "update", "turnId": "t", "update": { "sessionUpdate": "tool_call_update", "toolCallId": "d", "status": "completed" }, "at": "later" }),
    ];
    let lines: Vec<String> = std::iter::once(header.to_string()).chain(untimed.iter().map(Json::to_string)).collect();
    let reply: Json = serde_json::from_slice(&dispatch("translate.replay", lines.join("\n").as_bytes()).expect("a reply")).expect("JSON");
    let items = reply["turns"][0]["items"].as_array().expect("items");
    assert_eq!(items.iter().map(|item| item["durationMs"].clone()).collect::<Vec<_>>()[1..], [Json::Null, Json::Null]);
}
