// Every method's checks in the dispatcher, in order (guard, secure desktop, control, floor, grant, tier), on a fake desktop.
using System.Text.Json.Nodes;

namespace MoPilot.ComputerUse.Core.Tests;

public class ServiceTests
{
    const string Token = "0123456789abcdef0123456789abcdef";
    readonly FakeDesktop desktop = new();
    readonly FakeLock desktopLock = new();
    readonly List<(string, JsonObject)> notes = [];
    readonly List<int> sleeps = [];
    readonly Service service;

    public ServiceTests()
    {
        service = new Service(new LaunchConfig(@"\\.\pipe\x", Token, 9, ["contoso.exe"]), desktop, desktopLock, "1.2.3", inline: true, sleepMs: sleeps.Add);
        service.Notify = (m, p) => notes.Add((m, p));
    }

    (JsonNode? Result, HelperError? Error) Call(string method, JsonObject? p = null, JsonNode? turn = null)
    {
        (JsonNode?, HelperError?) got = (null, null);
        var answered = false;
        service.Dispatch(method, p ?? new JsonObject(), turn, (r, e) => { got = (r, e); answered = true; });
        Assert.True(answered, $"{method} did not answer");
        return got;
    }

    JsonObject Ok(string method, JsonObject? p = null, JsonNode? turn = null)
    {
        var (r, e) = Call(method, p, turn);
        Assert.Null(e?.Message);
        return (JsonObject)r!;
    }

    HelperError Err(string method, JsonObject? p = null, JsonNode? turn = null)
    {
        var (_, e) = Call(method, p, turn);
        Assert.NotNull(e);
        return e!;
    }

    void Acquire() => Ok("control.acquire");

    [Fact]
    public void HelloSaysWhoItIs()
    {
        var h = Ok("hello", J.Obj(("token", Token)));
        Assert.Equal(42, (int)h["pid"]!);
        Assert.Equal("1.2.3", (string)h["version"]!);
        Assert.Equal("win32", (string)h["platform"]!);
        Assert.True((bool)h["permissions"]!["accessibility"]!);
        Assert.Empty(Ok("ping"));
        Assert.True((bool)Ok("permissions.status")["screenRecording"]!);
        Assert.True((bool)Ok("permissions.request")["inputMonitoring"]!);
        Assert.False((bool)Ok("permissions.openSettings")["opened"]!);
    }

    [Fact]
    public void SimpleReads()
    {
        Assert.Equal(12.5, (double)Ok("input.idle")["seconds"]!);
        Assert.Equal("person", (string)Ok("input.escape")["sender"]!);
        Assert.Equal("notepad.exe", (string)Ok("apps.list")["apps"]![0]!["bundleId"]!);
        var displays = Ok("displays.list")["displays"]!.AsArray();
        Assert.Equal(1280, (double)displays[0]!["width"]!);
        Assert.Equal(1.5, (double)displays[0]!["scale"]!);
        Assert.Equal(-1280, (double)displays[1]!["x"]!);
        Assert.Equal(5, (double)Ok("input.cursor")["x"]!);
        Assert.False((bool)Ok("glow.start")["shown"]!);
        Assert.True((bool)Ok("glow.stop")["ok"]!);
        Assert.True((bool)Ok("apps.restore")["ok"]!);
        Assert.True((bool)Ok("app.cancel")["cancelled"]!);
    }

    [Fact]
    public void DenySetReplacesMainsExtraIdsOnly()
    {
        var count = (int)Ok("deny.set", J.Obj(("bundleIds", J.Arr(["x.exe", "y.exe"]))))["rules"]!;
        Assert.Equal(WindowsApps.Deny.Count + 2, count);
        Assert.Null(service.Policy.Deny.RuleFor("contoso.exe"));
        Assert.NotNull(service.Policy.Deny.RuleFor("consent.exe"));
        Assert.Equal("invalid_params", Err("deny.set").Reason);
    }

    [Fact]
    public void ControlLifecycle()
    {
        Assert.False((bool)Ok("control.state")["controlling"]!);
        Assert.Equal("not_controlling", Err("control.resume").Reason);
        Acquire();
        Assert.True(desktopLock.Held);
        Assert.True(service.IsActive);
        desktop.FakeGuard.OnPause(PauseReason.Takeover);
        Assert.Equal("takeover", (string)Ok("control.state")["paused"]!);
        Assert.Equal(("control.paused", "takeover"), (notes[0].Item1, (string)notes[0].Item2["reason"]!));
        // a second pause while paused says nothing more
        desktop.FakeGuard.OnPause(PauseReason.Escape);
        Assert.Single(notes);
        Assert.Null(Ok("control.resume")["paused"]);
        Assert.True(desktop.FakeGuard.IsActive());
        Ok("control.release");
        Assert.False(desktopLock.Held);
        Assert.False(service.IsActive);
    }

    [Fact]
    public void TheLockIsOnePerUser()
    {
        desktopLock.Busy = "another MoPilot (pid 1)";
        var e = Err("control.acquire");
        Assert.Equal("lock_busy", e.Reason);
        Assert.Contains("another MoPilot", e.Message);
    }

    [Fact]
    public void RevokedTurnsAreStoppedAndLetGoOfTheLock()
    {
        var turn = new JsonObject { ["chat"] = "c", ["turn"] = 4 };
        Ok("control.acquire", turn: turn);
        Assert.Equal("invalid_params", Err("turn.revoke", J.Obj(("chat", "c"))).Reason);
        Assert.True((bool)Ok("turn.revoke", J.Obj(("chat", "c"), ("turn", 4)))["released"]!);
        Assert.False(desktopLock.Held);
        var e = Err("input.click", J.Obj(("x", 1), ("y", 1)), turn.DeepClone());
        Assert.Equal("aborted", e.Reason);
        Assert.Contains("ended or was stopped", e.Message);
        Ok("control.release", turn: turn.DeepClone());
        Assert.False((bool)Ok("turn.revoke", J.Obj(("chat", "c"), ("turn", 5), ("thread", "t")))["released"]!);
    }

    [Fact]
    public void NoInputWithoutTheGuard()
    {
        Acquire();
        desktop.FakeGuard.CanInstall = false;
        var e = Err("input.click", J.Obj(("x", 1), ("y", 1)));
        Assert.Equal("guard_unavailable", e.Reason);
        Assert.Equal(8, e.Code);
        Assert.Empty(desktop.Calls);
    }

    [Theory]
    [InlineData("Winlogon")]
    [InlineData(null)]
    public void NothingOnTheSecureDesktop(string? name)
    {
        Acquire();
        desktop.Desktop = name;
        foreach (var m in new[] { "input.click", "input.type", "screenshot", "ax.snapshot", "text.focused", "apps.open" })
        {
            var e = Err(m, J.Obj(("x", 1), ("y", 1), ("text", "a"), ("bundleId", "notepad.exe")));
            Assert.Equal("target_refused", e.Reason);
            Assert.Contains("secure desktop", e.Message);
        }
        Assert.Empty(desktop.Calls);
        Assert.Null(desktop.LastCapture);
    }

    [Fact]
    public void InputNeedsControlAndNoPause()
    {
        Assert.Equal("not_controlling", Err("input.click", J.Obj(("x", 1), ("y", 1))).Reason);
        Acquire();
        desktop.FakeGuard.OnPause(PauseReason.Escape);
        var e = Err("input.key", J.Obj(("key", "a")));
        Assert.Equal("paused", e.Reason);
        Assert.Contains("escape", e.Message);
    }

    [Fact]
    public void ClicksGoThroughTheFloorTheGrantAndTheTier()
    {
        Acquire();
        var click = Ok("input.click", J.Obj(("x", 10), ("y", 20), ("count", 2), ("bundleIds", J.Arr(["notepad.exe"]))));
        Assert.Equal("notepad.exe", (string)click["target"]!["bundleId"]!);
        Assert.Equal(["move 10,20", "click 10,20 Left 2 None"], desktop.Calls[^2..]);

        desktop.At = (_, _) => [new Target(9, "electron.exe")];
        Assert.Contains("MoPilot", Err("input.click", J.Obj(("x", 1), ("y", 1))).Message);
        desktop.At = (_, _) => [new Target(300, "consent.exe")];
        Assert.Contains("User Account Control", Err("input.click", J.Obj(("x", 1), ("y", 1))).Message);
        desktop.At = (_, _) => [new Target(300, "contoso.exe")];
        Assert.Contains("blocked by MoPilot", Err("input.click", J.Obj(("x", 1), ("y", 1))).Message);
        desktop.At = (_, _) => [new Target(300, "other.exe", Name: "Other")];
        Assert.Contains("not approved (Other)", Err("input.click", J.Obj(("x", 1), ("y", 1), ("bundleIds", J.Arr(["notepad.exe"])))).Message);
        desktop.At = (_, _) => [new Target(300, "chrome.exe")];
        Assert.Contains("view only", Err("input.click", J.Obj(("x", 1), ("y", 1))).Message);
        desktop.At = (_, _) => [new Target(300, "cmd.exe")];
        Ok("input.click", J.Obj(("x", 1), ("y", 1)));
        Assert.Contains("clicks and scrolling only", Err("input.click", J.Obj(("x", 1), ("y", 1), ("button", "right"))).Message);
        Assert.Contains("clicks and scrolling only", Err("input.click", J.Obj(("x", 1), ("y", 1), ("modifiers", "ctrl"))).Message);
        desktop.At = (_, _) => [new Target(300, "x.exe", Elevated: true)];
        Assert.Contains("administrator", Err("input.click", J.Obj(("x", 1), ("y", 1))).Message);
        desktop.At = (_, _) => [];
        Assert.Contains("target unknown", Err("input.click", J.Obj(("x", 1), ("y", 1))).Message);
    }

    [Fact]
    public void AWindowThatComesInFrontBeforeTheButtonGoesDownGetsNoClick()
    {
        Acquire();
        var calls = 0;
        desktop.At = (_, _) => ++calls == 1 ? [FakeDesktop.Notepad] : [new Target(300, "windowsterminal.exe")];
        var e = Err("input.click", J.Obj(("x", 1), ("y", 1)));
        Assert.Contains("came in front at the last moment", e.Message);
        Assert.Equal(["move 1,1"], desktop.Calls);
        calls = 0;
        desktop.At = (_, _) => ++calls == 1 ? [FakeDesktop.Notepad] : [];
        Assert.Contains("came in front", Err("input.click", J.Obj(("x", 1), ("y", 1))).Message);
    }

    [Fact]
    public void BadClickParams()
    {
        Acquire();
        Assert.Equal("invalid_params", Err("input.click", J.Obj(("x", 1))).Reason);
        Assert.Equal("invalid_params", Err("input.click", J.Obj(("x", 1), ("y", 1), ("button", "fourth"))).Reason);
        Assert.Equal("invalid_params", Err("input.click", J.Obj(("x", 1), ("y", 1), ("modifiers", "hyper"))).Reason);
    }

    [Fact]
    public void AClickStopsWhenControlEndsOnTheWay()
    {
        Acquire();
        desktop.At = (_, _) =>
        {
            desktop.FakeGuard.OnPause(PauseReason.Escape);
            return [FakeDesktop.Notepad];
        };
        Assert.Equal("aborted", Err("input.click", J.Obj(("x", 1), ("y", 1))).Reason);
        Assert.Empty(desktop.Calls);
    }

    [Fact]
    public void ScrollMoveButtonAndRelease()
    {
        Acquire();
        Ok("input.scroll", J.Obj(("x", 3), ("y", 4), ("dy", -5), ("units", "line")));
        Assert.Equal("scroll 3,4 0 -5 True", desktop.Calls[^1]);
        Ok("input.scroll", J.Obj(("x", 3), ("y", 4), ("dx", 2)));
        Assert.Equal("scroll 3,4 2 0 False", desktop.Calls[^1]);
        Ok("input.move", J.Obj(("x", 7), ("y", 8)));
        Assert.Equal("move 7,8", desktop.Calls[^1]);
        Ok("input.button", J.Obj(("button", "right"), ("down", true), ("x", 1), ("y", 2)));
        Assert.Equal("button Right down 1,2", desktop.Calls[^1]);
        // letting go needs no target check
        desktop.At = (_, _) => [new Target(300, "consent.exe")];
        Ok("input.button", J.Obj(("down", false)));
        Assert.Equal("button Left up 5,6", desktop.Calls[^1]);
        Assert.Equal("invalid_params", Err("input.button", J.Obj(("button", "x"))).Reason);
        Ok("control.release");
        Ok("input.release", J.Obj(("keys", J.Arr(["shift+a", "bogus"])), ("buttons", J.Arr(["left", "x"]))));
        Assert.Equal(["key 41 Shift up", "button Left up 5,6"], desktop.Calls[^2..]);
    }

    [Fact]
    public void ADragAlwaysLetsGo()
    {
        Acquire();
        Ok("input.drag", J.Obj(("x1", 0), ("y1", 0), ("x2", 12), ("y2", 24)));
        Assert.Equal("button Left down 0,0", desktop.Calls[1]);
        Assert.Equal("move 12,24", desktop.Calls[^2]);
        Assert.Equal("button Left up 12,24", desktop.Calls[^1]);
        Assert.Equal(12, sleeps.Count);
        Assert.Equal("invalid_params", Err("input.drag", J.Obj(("x1", 0), ("y1", 0))).Reason);

        desktop.Calls.Clear();
        var moves = 0;
        desktop.At = (_, _) => [FakeDesktop.Notepad];
        sleeps.Clear();
        var s = new Service(new LaunchConfig(@"\\.\pipe\x", Token, 9, []), desktop, new FakeLock(), inline: true, sleepMs: _ =>
        {
            if (++moves == 3) desktop.FakeGuard.OnPause(PauseReason.Takeover);
        });
        (JsonNode?, HelperError?) got = (null, null);
        s.Dispatch("control.acquire", new JsonObject(), null, (_, _) => { });
        s.Dispatch("input.drag", J.Obj(("x1", 0), ("y1", 0), ("x2", 12), ("y2", 0)), null, (r, e) => got = (r, e));
        Assert.Equal("aborted", got.Item2!.Reason);
        Assert.StartsWith("button Left up", desktop.Calls[^1]);
        // the drag to an end that is refused never starts
        desktop.Calls.Clear();
        Ok("control.acquire");
        desktop.At = (x, _) => x > 5 ? [new Target(300, "consent.exe")] : [FakeDesktop.Notepad];
        Err("input.drag", J.Obj(("x1", 0), ("y1", 0), ("x2", 12), ("y2", 0)));
        Assert.Empty(desktop.Calls);
    }

    [Fact]
    public void Keys()
    {
        Acquire();
        Ok("input.key", J.Obj(("key", "ctrl+s")));
        Assert.Equal("key 53 Ctrl", desktop.Calls[^1]);
        Assert.Equal("invalid_params", Err("input.key", J.Obj(("key", "nope"))).Reason);
        Assert.Contains("alt+tab", Err("input.key", J.Obj(("key", "alt+tab"))).Message);
        Assert.Contains("Windows-key", Err("input.key", J.Obj(("key", "win+r"))).Message);
        desktop.Keyboard = [new Target(300, "pwsh.exe")];
        Assert.Contains("clicks and scrolling only", Err("input.key", J.Obj(("key", "a"))).Message);
    }

    [Fact]
    public void AHeldKeyComesUpAndLetsGoOnAPause()
    {
        Acquire();
        Ok("input.key", J.Obj(("key", "shift"), ("holdMs", 120)));
        Assert.Equal(["key 10 None down", "key 10 None up"], desktop.Calls);
        Assert.Equal([50, 50, 20], sleeps);
        desktop.Calls.Clear();
        sleeps.Clear();
        var s = new Service(new LaunchConfig(@"\\.\pipe\x", Token, 9, []), desktop, new FakeLock(), inline: true,
            sleepMs: _ => desktop.FakeGuard.OnPause(PauseReason.Escape));
        s.Dispatch("control.acquire", new JsonObject(), null, (_, _) => { });
        s.Dispatch("input.key", J.Obj(("key", "a"), ("holdMs", 999_999)), null, (_, _) => { });
        Assert.Equal(["key 41 None down", "key 41 None up"], desktop.Calls);
    }

    [Fact]
    public void TypingStopsBetweenCharactersAndNeverIntoAPasswordBox()
    {
        Acquire();
        Assert.Equal(3, (int)Ok("input.type", J.Obj(("text", "héy")))["typed"]!);
        Assert.Equal(["type h", "type é", "type y"], desktop.Calls);
        Assert.Equal("invalid_params", Err("input.type").Reason);
        desktop.Password = true;
        Assert.Contains("a password field", Err("input.type", J.Obj(("text", "secret"))).Message);
        Assert.Contains("a password field", Err("input.paste").Message);
        desktop.Password = false;
        desktop.Calls.Clear();
        desktop.OnType = c => { if (c == "b") desktop.FakeGuard.OnPause(PauseReason.Escape); };
        var e = Err("input.type", J.Obj(("text", "abcd")));
        Assert.Equal("aborted", e.Reason);
        Assert.Contains("after 2 characters", e.Message);
        Assert.Equal(["type a", "type b"], desktop.Calls);
    }

    [Fact]
    public void TypingStopsWhenAnotherAppComesInFront()
    {
        Acquire();
        desktop.OnType = c => { if (c == "b") desktop.Keyboard = [new Target(300, "credentialuibroker.exe")]; };
        var e = Err("input.type", J.Obj(("text", "abcd")));
        Assert.Equal("target_refused", e.Reason);
        Assert.Contains("credential prompt", e.Message);
        Assert.Contains("after 2 characters", e.Message);
        Assert.Equal(["type a", "type b"], desktop.Calls);
        desktop.Keyboard = [FakeDesktop.Notepad];
        desktop.OnType = c => { if (c == "a") throw new InvalidOperationException("boom"); };
        Assert.Equal("internal", Err("input.type", J.Obj(("text", "a"))).Reason);
    }

    [Fact]
    public void TheClipboardIsWorkedOffThePipe()
    {
        using var s = new Service(new LaunchConfig(@"\\.\pipe\x", Token, 9, []), desktop, new FakeLock());
        var done = new CountdownEvent(2);
        var results = new List<JsonNode?>();
        s.Dispatch("pasteboard.save", new JsonObject(), null, (r, _) => { lock (results) results.Add(r); done.Signal(); });
        s.Dispatch("pasteboard.restore", new JsonObject(), null, (r, _) => { lock (results) results.Add(r); done.Signal(); });
        Assert.True(done.Wait(5000));
        Assert.Equal(2, results.Count);
    }

    [Fact]
    public void TheGuardAsksWhetherAPidIsMoPilots()
    {
        Assert.True(desktop.FakeGuard.IsMoPilotPid(9));
        Assert.True(desktop.FakeGuard.IsMoPilotPid(42));
        Assert.False(desktop.FakeGuard.IsMoPilotPid(100));
    }

    [Fact]
    public void PasteIsCtrlV()
    {
        Acquire();
        Ok("input.paste");
        Assert.Equal("key 56 Ctrl", desktop.Calls[^1]);
        desktop.Keyboard = [new Target(300, "keepass.exe")];
        Assert.Contains("password manager", Err("input.paste").Message);
    }

    [Fact]
    public void FocusedTextAndInsert()
    {
        var f = Ok("text.focused");
        Assert.Equal("hello", (string)f["value"]!);
        Assert.Equal(1, (int)f["selection"]!["location"]!);
        desktop.FocusedValue = desktop.FocusedValue! with { Value = new string('x', 20_001), SelectionStart = null };
        f = Ok("text.focused");
        Assert.True((bool)f["truncated"]!);
        Assert.Equal(1000, ((string)f["value"]!).Length);
        Assert.Null(f["selection"]);
        desktop.FocusedValue = desktop.FocusedValue with { Value = null };
        Assert.Null(Ok("text.focused")["value"]);

        Acquire();
        Assert.Equal("ax", (string)Ok("text.insert", J.Obj(("text", "hi")))["route"]!);
        desktop.InsertResult = TextInsert.CaretUnplaced;
        var unplaced = Ok("text.insert", J.Obj(("text", "hi")));
        Assert.True((bool)unplaced["ok"]!);
        Assert.False((bool)unplaced["caret"]!);
        desktop.InsertResult = TextInsert.Rejected;
        Assert.Equal("rejected", (string)Ok("text.insert", J.Obj(("text", "hi")))["reason"]!);
        desktop.FocusedValue = desktop.FocusedValue with { Settable = false };
        Assert.Equal("not_settable", (string)Ok("text.insert", J.Obj(("text", "hi")))["reason"]!);
        Assert.Equal("invalid_params", Err("text.insert").Reason);

        desktop.FocusedValue = desktop.FocusedValue with { Info = new ElementInfo("AXTextField", "AXSecureTextField", null, null, null) };
        Assert.Contains("a password field", Err("text.focused").Message);
        Assert.Contains("a password field", Err("text.insert", J.Obj(("text", "x"))).Message);
        desktop.FocusedValue = null;
        Assert.Contains("target unknown", Err("text.focused").Message);
        Assert.Contains("target unknown", Err("text.insert", J.Obj(("text", "x"))).Message);
    }

    [Fact]
    public void PressAndFocusAnElementById()
    {
        Acquire();
        var button = new FakeElement(new ElementInfo("AXButton", null, "OK", null, new Rect(10, 10, 20, 10)));
        desktop.Elements["100:0.0.1"] = button;
        var r = Ok("ax.press", J.Obj(("pid", 100), ("id", "0.0.1"), ("expectElement", J.Obj(("role", "AXButton"), ("title", "OK")))));
        Assert.Equal(20, (double)r["center"]!["x"]!);
        Assert.Equal(1, button.Presses);
        Ok("ax.focus", J.Obj(("pid", 100), ("id", "0.0.1")));
        Assert.Equal(1, button.Focuses);
        Assert.Equal("element_changed", Err("ax.press", J.Obj(("pid", 100), ("id", "0.0.1"), ("expectElement", J.Obj(("role", "AXButton"), ("title", "Cancel"))))).Reason);
        Assert.Equal("element_gone", Err("ax.press", J.Obj(("pid", 100), ("id", "0.9"))).Reason);
        desktop.Elements["100:0.2"] = new FakeElement(new ElementInfo("AXButton", null, "Hidden", null, new Rect(0, 0, 0, 0)));
        Assert.Equal("element_gone", Err("ax.press", J.Obj(("pid", 100), ("id", "0.2"))).Reason);
        Assert.Equal("invalid_params", Err("ax.press", J.Obj(("pid", 100))).Reason);
        Assert.Contains("password manager", Err("ax.press", J.Obj(("pid", 7), ("id", "0.0"))).Message);
        Assert.Equal("element_gone", Err("ax.press", J.Obj(("pid", 55), ("id", "0.0"))).Reason);
    }

    [Fact]
    public void Screenshots()
    {
        var s = Ok("screenshot", J.Obj(("maxSide", 800), ("display", 2)));
        Assert.Equal("AQID", (string)s["png"]!);
        Assert.Equal("image/png", (string)s["mimeType"]!);
        Assert.Equal(2.0, (double)s["pixelsPerPoint"]!);
        Assert.Equal(800, desktop.LastCapture!.MaxSide);
        Assert.Equal(2, desktop.LastCapture.DisplayId);
        Assert.True(desktop.LastCapture.Hide(new Target(9, "electron.exe")));
        Assert.True(desktop.LastCapture.Hide(new Target(300, "contoso.exe")));
        Assert.False(desktop.LastCapture.Hide(FakeDesktop.Notepad));

        desktop.NextShot = desktop.NextShot with { Included = ["notepad.exe"], Shown = [] };
        s = Ok("screenshot", J.Obj(("includeBundleIds", J.Arr(["notepad.exe"])), ("format", "jpeg"), ("quality", 0.5),
            ("region", J.Obj(("x", 1), ("y", 2), ("width", 3), ("height", 4)))));
        Assert.Equal("AQID", (string)s["jpeg"]!);
        Assert.Equal("image/jpeg", (string)s["mimeType"]!);
        Assert.Equal("notepad.exe", (string)s["included"]![0]!);
        Assert.Empty(s["shown"]!.AsArray());
        Assert.Equal(new Rect(1, 2, 3, 4), desktop.LastCapture.Region);
        Assert.True(desktop.LastCapture.Jpeg);
        Assert.Equal(0.5, desktop.LastCapture.Quality);

        Ok("screenshot", J.Obj(("pid", 100)));
        Assert.Equal(100, desktop.LastCapture.Pid);
        Assert.Contains("password manager", Err("screenshot", J.Obj(("pid", 7))).Message);
        Assert.Contains("not approved", Err("screenshot", J.Obj(("pid", 100), ("bundleIds", J.Arr(["x.exe"])))).Message);
    }

    [Fact]
    public void TreeAndTargets()
    {
        var tree = Ok("ax.snapshot", J.Obj(("maxDepth", 99), ("maxNodes", 99999)));
        Assert.Equal("snapshot 100 60 5000", desktop.Calls[^1]);
        Assert.Equal("Notepad", (string)tree["app"]!["name"]!);
        desktop.Keyboard = [];
        Assert.Contains("unknown", Err("ax.snapshot").Message);
        Ok("ax.snapshot", J.Obj(("pid", 100)));
        Assert.Equal("snapshot 100 25 1500", desktop.Calls[^1]);

        var t = Ok("target.info", J.Obj(("x", 1), ("y", 2)));
        Assert.Equal("notepad.exe", (string)t["bundleId"]!);
        Assert.Equal("full", (string)t["tier"]!);
        Assert.Null(t["refused"]);
        desktop.At = (_, _) => [new Target(300, "consent.exe")];
        Assert.Equal("User Account Control", (string)Ok("target.info", J.Obj(("x", 1), ("y", 2)))["refused"]!);
        Assert.Contains("target unknown", Err("target.info").Message);
        desktop.Keyboard = [new Target(301, "chrome.exe")];
        Assert.Equal("read", (string)Ok("target.info")["tier"]!);
    }

    [Fact]
    public void ResolveAndOpenApps()
    {
        var apps = Ok("apps.resolve", J.Obj(("queries", J.Arr(["notepad", "keepass", "self", "missing"]))))["apps"]!.AsArray();
        Assert.Equal(100, (int)apps[0]!["app"]!["pid"]!);
        Assert.Null(apps[0]!["refused"]);
        Assert.Equal("password manager", (string)apps[1]!["refused"]!);
        Assert.Equal("MoPilot", (string)apps[2]!["refused"]!);
        Assert.Null(apps[3]!["app"]);
        Assert.Equal("invalid_params", Err("apps.resolve").Reason);

        Assert.Equal("notepad.exe", (string)Ok("apps.open", J.Obj(("bundleId", "notepad.exe")))["bundleId"]!);
        Assert.Contains("password manager", Err("apps.open", J.Obj(("bundleId", "keepass.exe"))).Message);
        Assert.Contains("not approved", Err("apps.open", J.Obj(("bundleId", "notepad.exe"), ("bundleIds", J.Arr(["x.exe"])))).Message);
        Assert.Contains("password manager", Err("apps.open", J.Obj(("bundleId", "winpass"))).Message);
        Assert.Contains("MoPilot", Err("apps.open", J.Obj(("bundleId", "winself"))).Message);
        Assert.DoesNotContain(desktop.Calls, c => c is "open winpass" or "open winself");
        Assert.Equal("invalid_params", Err("apps.open").Reason);
    }

    [Fact]
    public void ClipboardSettleAndShutdown()
    {
        Assert.Equal(3, (int)Ok("pasteboard.save")["items"]!);
        Assert.True((bool)Ok("pasteboard.restore")["restored"]!);
        Assert.False((bool)Ok("pasteboard.restore", J.Obj(("apply", false)))["restored"]!);
        var settle = Ok("screen.settle", J.Obj(("capMs", 50), ("minMs", 200)));
        Assert.Equal(50, (int)settle["settleMs"]!);
        Assert.False((bool)settle["stable"]!);
        string? quit = null;
        service.Quit = w => quit = w;
        Ok("shutdown");
        Assert.Equal("shutdown", quit);
    }

    [Theory]
    [InlineData("speech.status")]
    [InlineData("record.start")]
    [InlineData("activity.sample")]
    [InlineData("ocr.elements")]
    [InlineData("apps.hideOthers")]
    [InlineData("app.click")]
    [InlineData("script.run")]
    public void MacOnlyMethodsAreUnsupported(string method)
    {
        var e = Err(method);
        Assert.Equal("unsupported", e.Reason);
        Assert.Equal(15, e.Code);
    }

    [Fact]
    public void LandsOnMoPilotAsksWhereTheEventGoes()
    {
        desktop.At = (_, _) => [new Target(9, "electron.exe")];
        Assert.True(desktop.FakeGuard.LandsOnMoPilot(GuardEvent.Mouse, 1, 1));
        Assert.False(desktop.FakeGuard.LandsOnMoPilot(GuardEvent.Key, 1, 1));
        desktop.Keyboard = [];
        Assert.False(desktop.FakeGuard.LandsOnMoPilot(GuardEvent.Key, 1, 1));
    }

    [Fact]
    public void ExceptionsBecomeInternalErrors()
    {
        desktop.At = (_, _) => throw new InvalidOperationException("boom");
        var e = Err("target.info", J.Obj(("x", 1), ("y", 1)));
        Assert.Equal("internal", e.Reason);
        Assert.Equal("boom", e.Message);
    }

    [Fact]
    public void TheWorkQueueRunsInOrderOffTheCaller()
    {
        using var s = new Service(new LaunchConfig(@"\\.\pipe\x", Token, 9, []), desktop, new FakeLock());
        var done = new CountdownEvent(2);
        var order = new List<string>();
        s.Dispatch("input.cursor", new JsonObject(), null, (_, _) => { lock (order) order.Add("direct"); });
        s.Dispatch("target.info", J.Obj(("x", 1), ("y", 1)), null, (_, _) => { lock (order) order.Add("a"); done.Signal(); });
        s.Dispatch("apps.resolve", J.Obj(("queries", J.Arr(["notepad"]))), null, (_, _) => { lock (order) order.Add("b"); done.Signal(); });
        Assert.True(done.Wait(5000));
        Assert.Equal(["direct", "a", "b"], order);
    }

    [Fact]
    public void AQueuedRequestOfATurnRevokedWhileItWaitedIsStopped()
    {
        using var s = new Service(new LaunchConfig(@"\\.\pipe\x", Token, 9, []), desktop, new FakeLock());
        var gate = new ManualResetEventSlim();
        var done = new ManualResetEventSlim();
        HelperError? error = null;
        desktop.At = (_, _) => { gate.Wait(); return [FakeDesktop.Notepad]; };
        s.Dispatch("target.info", J.Obj(("x", 1), ("y", 1)), null, (_, _) => { });
        s.Dispatch("target.info", J.Obj(("x", 1), ("y", 1)), new JsonObject { ["chat"] = "c", ["turn"] = 1 }, (_, e) => { error = e; done.Set(); });
        s.Turns.Revoke("c", null, 1);
        gate.Set();
        Assert.True(done.Wait(5000));
        Assert.Equal("aborted", error!.Reason);
    }
}
