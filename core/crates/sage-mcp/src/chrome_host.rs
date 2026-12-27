//! sage-mcp as the native messaging host of MoPilot's Chrome extension on Windows (#6672), as the Swift one
//! (native/sage-mcp ChromeHost.swift) is on macOS. Chrome starts it with the calling extension's origin and speaks its native
//! messaging on stdio: each message is a 4-byte length in native byte order, then that many bytes of JSON. It reads one
//! message, passes it to MoPilot's main as one line, `{"type":"hello","pid","origin","request"}`, writes main's one-line
//! answer back as one message, and ends. Main checks by the kernel's word who connected and who started it
//! (electron/capabilities/browser/chromeHostWindows.cjs); this decides only whether the one that answers is MoPilot.
//!
//! The note main leaves beside the manifest Chrome started this from (`run.json`) says where MoPilot is: this run's loopback
//! address, key and process, and the app to start when it isn't running. A loopback port is anyone's once MoPilot has quit,
//! so an answer that gives something counts only with that key, and nothing is sent that a stranger could use.

use serde_json::{json, Value};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// What the first argument of a native messaging host starts with: the extension that calls it.
pub const ORIGIN: &str = "chrome-extension://";
/// Where Chrome finds the host's manifest, in the user's part of the registry (chromeNativeHost.cjs HOST_NAME).
const KEY: &str = r"Software\Google\Chrome\NativeMessagingHosts\ai.mopilot.code.chrome";
/// The longest message either side has to say; Chrome would let a host be sent 4 GB.
const MAX: usize = 64 * 1024;
/// How long a listening port may take to accept.
const CONNECT: Duration = Duration::from_secs(5);
/// How long main may take: its first look at a Chrome reads the program's signature, which takes seconds on a busy machine.
const ANSWER: Duration = Duration::from_secs(30);
/// How long the app is given to start before it is started again: longer than the extension asks for after one press
/// (hostPairing.mjs LAUNCH_FOR_MS).
const STARTING: Duration = Duration::from_secs(35);

/// Serves Chrome's one message, for the extension at `origin`.
pub fn run(origin: &str) {
    serve(origin, registered(KEY).as_deref(), &mut io::stdin(), &mut io::stdout(), &open);
}

/// Answers the one message on `stdin`, or nothing when Chrome went away before it. `folder`: where MoPilot's note is, None
/// when it isn't set up here; `start`: starts the app at a path, and says whether it could.
fn serve(origin: &str, folder: Option<&Path>, stdin: &mut dyn Read, stdout: &mut dyn Write, start: &dyn Fn(&str) -> bool) {
    let mut length = [0; 4];
    if stdin.read_exact(&mut length).is_err() {
        return;
    }
    let answer = match request(stdin, u32::from_ne_bytes(length) as usize) {
        Some(request) => ask(origin, folder, &request, start),
        None => json!({ "type": "error", "reason": "unreadable request" }),
    };
    // Chrome may have gone meanwhile: then nobody reads it
    let _ = say(stdout, &answer);
}

fn request(stdin: &mut dyn Read, length: usize) -> Option<Value> {
    let mut body = vec![0; (1..=MAX).contains(&length).then_some(length)?];
    stdin.read_exact(&mut body).ok()?;
    serde_json::from_slice(&body).ok()
}

fn say(stdout: &mut dyn Write, answer: &Value) -> io::Result<()> {
    let body = answer.to_string();
    let mut message = (body.len() as u32).to_ne_bytes().to_vec();
    message.extend_from_slice(body.as_bytes());
    stdout.write_all(&message)?;
    // the process ends with exit, which leaves what is buffered unwritten
    stdout.flush()
}

/// MoPilot's answer, or that it isn't running, after starting it when that is what the extension asks for.
fn ask(origin: &str, folder: Option<&Path>, request: &Value, start: &dyn Fn(&str) -> bool) -> Value {
    let note = folder.map(note).unwrap_or_default();
    if let Some(answer) = hear(&note, origin, request) {
        return answer;
    }
    // the user pressed "Open MoPilot" in Chrome: the extension asks again until the app it starts answers
    let wanted = folder.filter(|_| request["type"] == "open" && request["what"] == "app");
    if wanted.is_some_and(|folder| started(folder, &note, start)) {
        return json!({ "type": "none", "starting": true, "reason": "Starting MoPilot" });
    }
    json!({ "type": "none", "reason": "MoPilot isn't running" })
}

/// The note MoPilot left in `folder`; null without one that can be read.
fn note(folder: &Path) -> Value {
    std::fs::read(folder.join("run.json")).ok().and_then(|text| serde_json::from_slice(&text).ok()).unwrap_or_default()
}

/// What the MoPilot of `note` answers, or None when nobody does or it isn't MoPilot that did.
fn hear(note: &Value, origin: &str, request: &Value) -> Option<Value> {
    let mut stream = connect(note["address"].as_str()?)?;
    let_in_front(note);
    let hello = json!({ "type": "hello", "pid": std::process::id(), "origin": origin, "request": request });
    stream.write_all(format!("{hello}\n").as_bytes()).ok()?;
    let mut line = String::new();
    BufReader::new(stream.take(MAX as u64)).read_line(&mut line).ok()?;
    vouched(serde_json::from_str(&line).ok()?, note)
}

/// A connection to `address`, which is on this computer whatever the note says.
fn connect(address: &str) -> Option<TcpStream> {
    let address = address.parse::<SocketAddr>().ok().filter(|a| a.ip().is_loopback())?;
    let stream = TcpStream::connect_timeout(&address, CONNECT).ok()?;
    stream.set_read_timeout(Some(ANSWER)).ok()?;
    Some(stream)
}

/// The answer without its key, when it has the note's. Main gives none to a program that isn't this one, and a refusal
/// gives nothing away: that alone is passed on without one, and no more of it than that.
fn vouched(mut answer: Value, note: &Value) -> Option<Value> {
    let key = answer.as_object_mut()?.remove("key");
    if key.is_some_and(|key| key.is_string() && key == note["key"]) {
        return Some(answer);
    }
    matches!(answer["type"].as_str(), Some("refused" | "error")).then(|| json!({ "type": answer["type"], "reason": answer["reason"] }))
}

/// Whether the app `note` names is starting: started now, or by an ask less than STARTING ago. MoPilot takes the mark of
/// that away once it serves.
fn started(folder: &Path, note: &Value, start: &dyn Fn(&str) -> bool) -> bool {
    let mark = folder.join("starting");
    let age = std::fs::metadata(&mark).and_then(|m| m.modified()).ok().and_then(|at| at.elapsed().ok());
    if age.is_some_and(|age| age < STARTING) {
        return true;
    }
    let Some(app) = note["app"].as_str() else {
        return false;
    };
    // marked first: Windows may take seconds to start it, and another press comes meanwhile. A mark that can't be left only
    // has the next ask start it once more, which shows the one that runs
    let _ = std::fs::write(&mark, std::process::id().to_string());
    let starts = start(app);
    if !starts {
        let _ = std::fs::remove_file(&mark);
    }
    starts
}

/// The folder of the manifest that `key` names for the user, as Chrome reads it.
#[cfg(windows)]
fn registered(key: &str) -> Option<PathBuf> {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
    let key = wide(key);
    // the longest path Windows has, with its end
    let mut path = vec![0u16; 32_768];
    let mut bytes = (path.len() * 2) as u32;
    let into = path.as_mut_ptr().cast();
    let none = std::ptr::null_mut();
    // SAFETY: `key` ends with a NUL, a null name is the key's default value, and `bytes` is the size of the buffer at `into`
    let failed = unsafe { RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), std::ptr::null(), RRF_RT_REG_SZ, none, into, &mut bytes) };
    if failed != 0 {
        return None;
    }
    // `bytes` counts the NUL a string read this way always ends with
    let manifest = String::from_utf16_lossy(&path[..(bytes as usize / 2).saturating_sub(1)]);
    Path::new(&manifest).parent().map(Path::to_path_buf)
}

/// Only Windows keeps hosts in a registry, and only there is this program one.
#[cfg(not(windows))]
fn registered(_key: &str) -> Option<PathBuf> {
    None
}

/// Opens the app as the Start menu would: a program of its own, which holds none of the pipes Chrome gave this one, in its
/// own folder (in this program's, MoPilot would keep an update from replacing that one).
#[cfg(windows)]
fn open(app: &str) -> bool {
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let folder = Path::new(app).parent().unwrap_or(Path::new("")).to_string_lossy();
    let (verb, file, folder) = (wide("open"), wide(app), wide(&folder));
    let (window, args) = (std::ptr::null_mut(), std::ptr::null());
    // a file that isn't there is not asked for: Windows may say so in a window of its own
    // SAFETY: the strings end with a NUL and outlive the call, which takes no window and no parameters here
    Path::new(app).exists()
        && unsafe { ShellExecuteW(window, verb.as_ptr(), file.as_ptr(), args, folder.as_ptr(), SW_SHOWNORMAL) } as usize > 32
}

#[cfg(not(windows))]
fn open(_app: &str) -> bool {
    false
}

/// Lets the MoPilot of `note` come in front of Chrome, with its question or its window: Windows lets a program there only
/// when the one in front started it, as Chrome did this one, or when such a one names it.
#[cfg(windows)]
fn let_in_front(note: &Value) {
    let pid = note["pid"].as_u64().unwrap_or_default() as u32;
    // SAFETY: any number may be given for a process; with none of it, or Chrome not in front, nothing changes, and
    // MoPilot's button blinks in the taskbar instead
    unsafe { windows_sys::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow(pid) };
}

#[cfg(not(windows))]
fn let_in_front(_note: &Value) {}

/// `text` as Windows' calls take it: UTF-16 with a NUL at its end.
#[cfg(windows)]
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testkit::{Broken, Buf};
    use std::cell::RefCell;
    use std::net::TcpListener;
    use std::thread;
    use std::time::SystemTime;

    const EXTENSION: &str = "chrome-extension://abc/";

    /// A folder of its own for a test's note.
    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sage-mcp-chrome-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("a folder");
        dir
    }

    /// `body` as Chrome sends it, with the length it says it has.
    fn message(body: &[u8], length: usize) -> Vec<u8> {
        [&(length as u32).to_ne_bytes(), body].concat()
    }

    /// What Chrome gets back for `request`, with the note in `folder` and the app's start answering `starts`; and the apps
    /// started.
    fn answered(folder: Option<&Path>, request: &Value, starts: bool) -> (Value, Vec<String>) {
        let body = request.to_string();
        let mut out = Vec::new();
        let opened = RefCell::new(Vec::new());
        let start = |app: &str| {
            opened.borrow_mut().push(app.to_string());
            starts
        };
        serve(EXTENSION, folder, &mut message(body.as_bytes(), body.len()).as_slice(), &mut out, &start);
        let (length, answer) = out.split_at(4);
        assert_eq!(u32::from_ne_bytes(length.try_into().expect("a length")) as usize, answer.len());
        (serde_json::from_slice(answer).expect("JSON"), opened.into_inner())
    }

    /// A MoPilot that answers one connection with `line`; what it was told.
    fn mopilot(line: &'static str) -> (String, thread::JoinHandle<Value>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("a port");
        let address = listener.local_addr().expect("its address").to_string();
        let told = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("the host connects");
            let mut hello = String::new();
            BufReader::new(stream.try_clone().expect("a clone")).read_line(&mut hello).expect("hello");
            stream.write_all(line.as_bytes()).expect("answered");
            serde_json::from_str(&hello).expect("JSON")
        });
        (address, told)
    }

    fn leave(folder: &Path, note: &Value) {
        std::fs::write(folder.join("run.json"), note.to_string()).expect("a note");
    }

    #[test]
    fn the_extension_s_message_reaches_mopilot_with_who_asks_and_its_answer_comes_back_without_the_key() {
        let dir = folder("answer");
        let (address, told) = mopilot("{\"type\":\"claim\",\"code\":\"c\",\"key\":\"k\"}\n");
        leave(&dir, &json!({ "address": address, "key": "k", "app": "MoPilot.exe" }));
        let request = json!({ "type": "claim", "auto": true });
        assert_eq!(answered(Some(&dir), &request, true), (json!({ "type": "claim", "code": "c" }), vec![]));
        let hello = json!({ "type": "hello", "pid": std::process::id(), "origin": EXTENSION, "request": request });
        assert_eq!(told.join().expect("MoPilot"), hello);
        std::fs::remove_dir_all(&dir).expect("removed");
    }

    #[test]
    fn another_program_on_the_port_mopilot_had_is_not_believed() {
        let dir = folder("stranger");
        let nobody = json!({ "type": "none", "reason": "MoPilot isn't running" });
        for (said, heard) in [
            // no key, or another one
            ("{\"type\":\"claim\",\"code\":\"theirs\"}\n", nobody.clone()),
            ("{\"type\":\"claim\",\"code\":\"theirs\",\"key\":\"x\"}\n", nobody.clone()),
            // not MoPilot's language
            ("HTTP/1.1 400 Bad Request\r\n", nobody.clone()),
            ("[1]\n", nobody.clone()),
            ("", nobody.clone()),
            // a refusal gives nothing, so it needs no key, and brings nothing else along
            ("{\"type\":\"refused\",\"reason\":\"no pid\",\"code\":\"theirs\"}\n", json!({ "type": "refused", "reason": "no pid" })),
            ("{\"type\":\"error\",\"reason\":\"unknown request\"}\n", json!({ "type": "error", "reason": "unknown request" })),
        ] {
            let (address, told) = mopilot(said);
            leave(&dir, &json!({ "address": address, "key": "k" }));
            assert_eq!(answered(Some(&dir), &json!({ "type": "claim" }), true), (heard, vec![]), "{said}");
            told.join().expect("the program");
        }
        // a note without a key vouches for no answer, not even one without a key
        let (address, told) = mopilot("{\"type\":\"claim\",\"code\":\"theirs\",\"key\":null}\n");
        leave(&dir, &json!({ "address": address }));
        assert_eq!(answered(Some(&dir), &json!({ "type": "claim" }), true).0, nobody);
        told.join().expect("the program");
        std::fs::remove_dir_all(&dir).expect("removed");
    }

    #[test]
    fn open_mopilot_starts_the_app_once_until_it_has_had_time_to_start() {
        let dir = folder("start");
        let open_app = json!({ "type": "open", "what": "app" });
        let starting = json!({ "type": "none", "starting": true, "reason": "Starting MoPilot" });
        let nobody = json!({ "type": "none", "reason": "MoPilot isn't running" });
        // MoPilot was closed: it left no address, or one where nobody listens any more
        let gone = TcpListener::bind("127.0.0.1:0").expect("a port").local_addr().expect("its address").to_string();
        for note in [json!({ "app": "MoPilot.exe" }), json!({ "app": "MoPilot.exe", "address": gone, "key": "k" })] {
            leave(&dir, &note);
            assert_eq!(answered(Some(&dir), &open_app, false), (nobody.clone(), vec!["MoPilot.exe".into()]), "it could not start");
            assert_eq!(answered(Some(&dir), &open_app, true), (starting.clone(), vec!["MoPilot.exe".into()]));
            assert_eq!(answered(Some(&dir), &open_app, true), (starting.clone(), vec![]), "it is starting already");
            // it did not come up: the next press starts it again
            let long_ago = SystemTime::now() - STARTING - Duration::from_secs(5);
            let mark = std::fs::File::options().write(true).open(dir.join("starting")).expect("the mark");
            mark.set_modified(long_ago).expect("an earlier time");
            drop(mark);
            assert_eq!(answered(Some(&dir), &open_app, true).1, vec!["MoPilot.exe".to_string()]);
            std::fs::remove_file(dir.join("starting")).expect("taken away, as MoPilot does");
        }
        // another press while Windows is still starting it finds that it is
        leave(&dir, &json!({ "app": "MoPilot.exe" }));
        assert_eq!(answered(Some(&dir), &open_app, false).0, nobody);
        assert!(started(&dir, &json!({ "app": "MoPilot.exe" }), &|_| answered(Some(&dir), &open_app, true) == (starting.clone(), vec![])));
        std::fs::remove_file(dir.join("starting")).expect("taken away, as MoPilot does");
        // nothing else starts it, and a build with no app to start (a developer's) starts nothing
        for request in [json!({ "type": "claim" }), json!({ "type": "open", "what": "try" }), json!(7)] {
            assert_eq!(answered(Some(&dir), &request, true), (nobody.clone(), vec![]), "{request}");
        }
        leave(&dir, &json!({ "address": "not an address" }));
        assert_eq!(answered(Some(&dir), &open_app, true), (nobody.clone(), vec![]));
        // never another computer's address, and no note at all
        leave(&dir, &json!({ "address": "192.0.2.1:80", "key": "k" }));
        assert_eq!(answered(Some(&dir), &open_app, true), (nobody.clone(), vec![]));
        std::fs::remove_dir_all(&dir).expect("removed");
        assert_eq!(answered(Some(&dir), &open_app, true), (nobody.clone(), vec![]));
        assert_eq!(answered(None, &open_app, true), (nobody, vec![]));
    }

    #[test]
    fn a_message_that_cannot_be_read_is_an_error_and_none_at_all_is_no_answer() {
        let unreadable = json!({ "type": "error", "reason": "unreadable request" });
        for (body, length) in [("", 0), ("{}", MAX + 1), ("{", 1), ("{}", 9)] {
            let out = Buf::default();
            serve(EXTENSION, None, &mut message(body.as_bytes(), length).as_slice(), &mut out.clone(), &open);
            assert_eq!(serde_json::from_str::<Value>(&out.text()[4..]).expect("JSON"), unreadable, "{body} {length}");
        }
        let out = Buf::default();
        serve(EXTENSION, None, &mut [1, 0].as_slice(), &mut out.clone(), &open);
        assert_eq!(out.text(), "");
        // Chrome went away: the answer goes nowhere
        serve(EXTENSION, None, &mut message(b"{}", 2).as_slice(), &mut Broken::default(), &open);
        serve(EXTENSION, None, &mut message(b"{}", 2).as_slice(), &mut Broken { writes: true }, &open);
    }

    #[test]
    fn a_key_nobody_wrote_and_an_app_that_is_not_there_are_nothing() {
        assert_eq!(registered(r"Software\MoPilot\no such key"), None);
        assert!(!open("no such app.exe"));
    }

    #[cfg(windows)]
    #[test]
    fn the_manifest_s_folder_is_read_from_the_user_s_registry_and_an_app_is_opened() {
        let key = format!(r"Software\MoPilot test {}", std::process::id());
        let reg = |args: &[&str]| std::process::Command::new("reg.exe").args(args).status().expect("reg.exe runs").success();
        let named = format!(r"HKCU\{key}");
        assert!(reg(&["add", &named, "/ve", "/t", "REG_SZ", "/d", r"C:\Users\王 & co\host\ai.mopilot.code.chrome.json", "/f"]));
        let read = registered(&key);
        assert!(reg(&["delete", &named, "/f"]));
        assert_eq!(read, Some(PathBuf::from(r"C:\Users\王 & co\host")));
        // it runs by itself, in its own folder: what it leaves there shows both
        let dir = folder("opened & 王");
        let app = dir.join("app.cmd");
        std::fs::write(&app, "@echo yes> done\r\n").expect("an app");
        assert!(open(app.to_str().expect("a path")));
        for _ in 0..600 {
            if dir.join("done").exists() {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        assert!(dir.join("done").exists());
    }
}
