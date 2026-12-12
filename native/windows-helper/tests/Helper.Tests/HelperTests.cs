// The built helper on a real Windows desktop: the protocol's methods against the test window, and each safety guard
// (Esc, take-over, the deny floor, MoPilot itself, password boxes, the secure desktop, the pipe's peer check, the lock).
using System.Drawing;
using System.Text.Json.Nodes;
using System.Windows.Forms;
using Xunit.Abstractions;

namespace MoPilot.ComputerUse.Helper.Tests;

public sealed class HelperTests(ITestOutputHelper output) : IDisposable
{
    readonly List<IDisposable> owned = [];

    T Own<T>(T d) where T : IDisposable
    {
        owned.Add(d);
        return d;
    }

    public void Dispose()
    {
        for (var i = owned.Count - 1; i >= 0; i--) owned[i].Dispose();
    }

    static JsonObject P(params (string K, JsonNode? V)[] kv)
    {
        var o = new JsonObject();
        foreach (var (k, v) in kv) o[k] = v;
        return o;
    }

    static IEnumerable<JsonObject> Nodes(JsonNode? n)
    {
        if (n is not JsonObject o) yield break;
        yield return o;
        foreach (var c in o["children"]?.AsArray() ?? [])
            foreach (var d in Nodes(c)) yield return d;
    }

    static JsonObject NodeTitled(JsonObject tree, string title) => Nodes(tree["root"]).First(n => (string?)n["title"] == title);

    static (double X, double Y) Center(JsonObject node)
    {
        var f = node["frame"]!;
        return ((double)f["x"]! + (double)f["w"]! / 2, (double)f["y"]! + (double)f["h"]! / 2);
    }

    static Bitmap Decode(JsonObject shot) => new(new MemoryStream(Convert.FromBase64String((string)shot["png"]!)));

    /// <summary>The colour at a global point in a screenshot result.</summary>
    static Color At(JsonObject shot, double x, double y)
    {
        using var img = Decode(shot);
        var d = shot["display"]!;
        var k = (double)shot["pixelsPerPoint"]!;
        return img.GetPixel((int)((x - (double)d["x"]!) * k), (int)((y - (double)d["y"]!) * k));
    }

    static bool IsBlack(Color c) => c.R < 8 && c.G < 8 && c.B < 8;
    static bool IsTestBlue(Color c) => Math.Abs(c.R - 30) < 12 && Math.Abs(c.G - 144) < 12 && Math.Abs(c.B - 255) < 12;

    (HelperProcess H, TestWindow W, JsonObject Tree) Setup(string[]? deny = null)
    {
        var w = Own(TestWindow.Start());
        var h = Own(HelperProcess.Start(output, deny));
        var tree = h.Call("ax.snapshot", P(("pid", w.Pid)));
        return (h, w, tree);
    }

    /// <summary>Waits until keystrokes reach the test window: right after a click, the runner's console can still be in
    /// front, and the helper (rightly) refuses to type into a terminal.</summary>
    void AwaitKeyboard(HelperProcess h, TestWindow w)
    {
        if (KeyboardReaches(h, w, 2500)) return;
        // seen on the runner: after some tests the console keeps the foreground through the helper's clicks. Say what the
        // window received, then bring it forward as a person would (Alt lets a process set the foreground)
        output.WriteLine($"keystrokes did not reach the test window after clicks; its log: {string.Join(" | ", w.Log)}; the helper's: {h.Log}");
        var controlling = (bool)h.Call("control.state")["controlling"]!;
        if (controlling) h.Call("control.release");
        Person.Key(0x12);
        Win.SetWindowPos(w.Hwnd, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002);
        Win.SetForegroundWindow(w.Hwnd);
        if (controlling) h.Call("control.acquire");
        Assert.True(KeyboardReaches(h, w, 2500), $"keystrokes never reached the test window: {h.Call("target.info").ToJsonString()}");
    }

    static bool KeyboardReaches(HelperProcess h, TestWindow w, int ms)
    {
        var deadline = Environment.TickCount64 + ms;
        var tries = 0;
        while (Environment.TickCount64 < deadline)
        {
            if ((int)h.Call("target.info")["pid"]! == w.Pid) return true;
            // a click can leave the console in front on the runner: click the window's own background again
            if (++tries % 5 == 0 && (bool)h.Call("control.state")["controlling"]!)
            {
                Win.GetWindowRect(w.Hwnd, out var r);
                h.Call("input.click", P(("x", r.Right - 40), ("y", r.Bottom - 40)));
            }
            Thread.Sleep(100);
        }
        return false;
    }

    /// <summary>The window's client area: a point inside it that is only background.</summary>
    static (double X, double Y) Background(JsonObject tree)
    {
        var button = NodeTitled(tree, "Press me");
        var f = button["frame"]!;
        return ((double)f["x"]! + (double)f["w"]! + 150, (double)f["y"]! + 5);
    }

    [Fact]
    public void HelloAndTheBasics()
    {
        using var w = TestWindow.Start();
        using var h = HelperProcess.Start(output);
        var hello = h.Call("hello", P(("token", h.Token)));
        Assert.Equal(h.Pid, (int)hello["pid"]!);
        Assert.Equal("win32", (string)hello["platform"]!);
        Assert.Empty(h.Call("ping"));
        var displays = h.Call("displays.list")["displays"]!.AsArray();
        Assert.NotEmpty(displays);
        Assert.Contains(displays, d => (bool)d!["main"]! && (double)d["scale"]! >= 1);
        var apps = h.Call("apps.list")["apps"]!.AsArray();
        Assert.Contains(apps, a => (int)a!["pid"]! == w.Pid && (string)a["bundleId"]! == "mopilotcutestwindow.exe");
        Assert.True(h.Call("input.idle")["seconds"] is not null);
        Assert.Equal("unsupported", h.Fails("speech.status").Reason);
        Win.GetWindowRect(w.Hwnd, out var r);
        var target = h.Call("target.info", P(("x", (r.Left + r.Right) / 2), ("y", (r.Top + r.Bottom) / 2)));
        Assert.Equal(w.Pid, (int)target["pid"]!);
        Assert.Equal("full", (string)target["tier"]!);
        var resolved = h.Call("apps.resolve", P(("queries", new JsonArray("mopilotcutestwindow.exe", "no-such-app-xyz"))))["apps"]!.AsArray();
        Assert.Equal(w.Pid, (int)resolved[0]!["app"]!["pid"]!);
        Assert.Null(resolved[1]!["app"]);
    }

    // The minimize-before-raise case (apps.open restoring a minimized window) is not tested here: minimizing the
    // test window hands the foreground to whatever else is on the runner's desktop (the console), and Windows can
    // then refuse the helper's raise, leaving that other window in front for tests that run after this one. The
    // decision itself (restore only when minimized) is Core.Tests' WindowRestoreOnlyWhenMinimized, which needs no
    // real desktop. The App Paths lookup and the caret-after-insert case are covered in Core.Tests too: their Helper-level
    // forms (registry writes, typing into the shared test window) made the click-based cases after them fail on the
    // runner (HelperTests.TheDenyFloorRefusesAndHidesAnApp, APersonsMouseTakesOver), where main passes.

    [Fact]
    public void TheTreeHasRolesFramesAndNoPasswords()
    {
        var (_, _, tree) = Setup();
        var button = NodeTitled(tree, "Press me");
        Assert.Equal("AXButton", (string)button["role"]!);
        Assert.True((double)button["frame"]!["w"]! > 50);
        var notes = NodeTitled(tree, "Notes");
        Assert.Equal("AXTextField", (string)notes["role"]!);
        Assert.Equal("initial notes", (string)notes["value"]!);
        var secret = NodeTitled(tree, "Secret");
        Assert.Equal("AXSecureTextField", (string)secret["subrole"]!);
        Assert.Null(secret["value"]);
        Assert.DoesNotContain("hunter2", tree.ToJsonString());
    }

    [Fact]
    public void AxPressAndFocusByIdWithTheChangedCheck()
    {
        var (h, w, tree) = Setup();
        h.Call("control.acquire");
        var button = NodeTitled(tree, "Press me");
        var id = (string)button["id"]!;
        var r = h.Call("ax.press", P(("pid", w.Pid), ("id", id), ("expectElement", P(("role", "AXButton"), ("title", "Press me")))));
        Assert.True((bool)r["ok"]!);
        Assert.True(w.WaitFor(l => l == "press"), string.Join("\n", w.Log));
        Assert.Equal("element_changed", h.Fails("ax.press", P(("pid", w.Pid), ("id", id), ("expectElement", P(("role", "AXButton"), ("title", "Other"))))).Reason);
        Assert.Equal("element_gone", h.Fails("ax.press", P(("pid", w.Pid), ("id", "0.0.99"))).Reason);
        var notes = NodeTitled(tree, "Notes");
        Assert.True((bool)h.Call("ax.focus", P(("pid", w.Pid), ("id", (string)notes["id"]!)))["ok"]!);
    }

    [Fact]
    public void ClickTypeKeysAndOwnInputDoesNotPause()
    {
        var (h, w, tree) = Setup();
        Assert.Equal("not_controlling", h.Fails("input.click", P(("x", 1), ("y", 1))).Reason);
        h.Call("control.acquire");
        var (bx, by) = Center(NodeTitled(tree, "Press me"));
        var click = h.Call("input.click", P(("x", bx), ("y", by), ("bundleIds", new JsonArray("mopilotcutestwindow.exe"))));
        Assert.Equal("mopilotcutestwindow.exe", (string)click["target"]!["bundleId"]!);
        Assert.True(w.WaitFor(l => l == "press"), string.Join("\n", w.Log));

        var (nx, ny) = Center(NodeTitled(tree, "Notes"));
        h.Call("input.click", P(("x", nx), ("y", ny)));
        AwaitKeyboard(h, w);
        h.Call("input.key", P(("key", "ctrl+a")));
        h.Call("input.key", P(("key", "backspace")));
        Assert.Equal(5, (int)h.Call("input.type", P(("text", "héllo")))["typed"]!);
        Assert.True(w.WaitFor(l => l == "notes:héllo"), string.Join("\n", w.Log));
        var focused = h.Call("text.focused");
        Assert.Equal("héllo", (string)focused["value"]!);
        Assert.Equal(w.Pid, (int)focused["pid"]!);
        // the helper's own clicks and keys never read as a person taking over
        Assert.True(h.Call("control.state")["paused"] is null);
        Assert.Contains("alt+tab", h.Fails("input.key", P(("key", "alt+tab"))).Message);
        h.Call("input.scroll", P(("x", nx), ("y", ny), ("dy", -2), ("units", "line")));
        h.Call("input.move", P(("x", bx), ("y", by)));
        h.Call("input.drag", P(("x1", bx), ("y1", by + 60), ("x2", bx + 40), ("y2", by + 60)));
        h.Call("input.release", P(("keys", new JsonArray("shift")), ("buttons", new JsonArray("left"))));
        Assert.True(h.Call("control.state")["paused"] is null);
        h.Call("control.release");
    }

    [Fact]
    public void NeverIntoAPasswordBox()
    {
        var (h, w, tree) = Setup();
        h.Call("control.acquire");
        var secret = NodeTitled(tree, "Secret");
        var (sx, sy) = Center(secret);
        h.Call("input.click", P(("x", sx), ("y", sy)));
        AwaitKeyboard(h, w);
        // focused by id too: on the runner a console can take the click before the window has the keyboard
        h.Call("ax.focus", P(("pid", w.Pid), ("id", (string)secret["id"]!)));
        Assert.Contains("a password field", h.Fails("input.type", P(("text", "x"))).Message);
        Assert.Contains("a password field", h.Fails("input.paste").Message);
        Assert.Contains("a password field", h.Fails("text.focused").Message);
        Assert.DoesNotContain("secret-changed", w.Log);
    }

    [Fact]
    public void PasteAndTheClipboardComesBack()
    {
        var (h, w, tree) = Setup();
        Win.Sta(() => { Clipboard.SetText("clip-original"); return 0; });
        Assert.True((int)h.Call("pasteboard.save")["items"]! >= 1);
        Win.Sta(() => { Clipboard.SetText("pasted-text"); return 0; });
        h.Call("control.acquire");
        var (nx, ny) = Center(NodeTitled(tree, "Notes"));
        h.Call("input.click", P(("x", nx), ("y", ny)));
        AwaitKeyboard(h, w);
        h.Call("input.key", P(("key", "ctrl+a")));
        h.Call("input.paste");
        Assert.True(w.WaitFor(l => l == "notes:pasted-text"), string.Join("\n", w.Log));
        Assert.True((bool)h.Call("pasteboard.restore")["restored"]!);
        Assert.Equal("clip-original", Win.Sta(Clipboard.GetText));
    }

    [Fact]
    public void ScreenshotsShowTheGrantedAppOnly()
    {
        var (h, w, tree) = Setup();
        var (bgx, bgy) = Background(tree);
        var display = h.Call("screenshot");
        Assert.Equal("image/png", (string)display["mimeType"]!);
        Assert.True(IsTestBlue(At(display, bgx, bgy)), $"display capture shows the window ({At(display, bgx, bgy)})");

        var app = h.Call("screenshot", P(("includeBundleIds", new JsonArray("mopilotcutestwindow.exe"))));
        Assert.Equal("mopilotcutestwindow.exe", (string)app["shown"]![0]!);
        Assert.True(IsTestBlue(At(app, bgx, bgy)));
        // everything outside the granted window is black
        var d = app["display"]!;
        Assert.True(IsBlack(At(app, (double)d["x"]! + (double)d["width"]! - 3, (double)d["y"]! + (double)d["height"]! - 3)));

        var byPid = h.Call("screenshot", P(("pid", w.Pid), ("maxSide", 400)));
        using var small = Decode(byPid);
        Assert.True(Math.Max(small.Width, small.Height) <= 400);
        var jpeg = h.Call("screenshot", P(("format", "jpeg"), ("quality", 0.5)));
        Assert.Equal("image/jpeg", (string)jpeg["mimeType"]!);
        Assert.False(string.IsNullOrEmpty((string?)jpeg["jpeg"]));
    }

    [Fact]
    public void TheDenyFloorRefusesAndHidesAnApp()
    {
        var (h, w, tree) = Setup();
        var (bgx, bgy) = Background(tree);
        // main's extra ids, given while the helper runs
        h.Call("deny.set", P(("bundleIds", new JsonArray("mopilotcutestwindow.exe"))));
        h.Call("control.acquire");
        Assert.Contains("blocked by MoPilot", h.Fails("input.click", P(("x", bgx), ("y", bgy))).Message);
        Assert.Equal("blocked by MoPilot", (string)h.Call("target.info", P(("x", bgx), ("y", bgy)))["refused"]!);
        Assert.Contains("blocked by MoPilot", h.Fails("ax.snapshot", P(("pid", w.Pid))).Message);
        Assert.True(IsBlack(At(h.Call("screenshot"), bgx, bgy)), "a denied app is blacked out of a display capture");
        var granted = h.Call("screenshot", P(("includeBundleIds", new JsonArray("mopilotcutestwindow.exe"))));
        Assert.Empty(granted["shown"]!.AsArray());
        Assert.True(IsBlack(At(granted, bgx, bgy)), "a denied app is never shown, even when asked for");
        // main can replace its own ids, never take the built-in rules away
        h.Call("deny.set", P(("bundleIds", new JsonArray())));
        Assert.Null(h.Call("target.info", P(("x", bgx), ("y", bgy)))["refused"]);
        Assert.DoesNotContain("press", w.Log);

        // and the ids main gives at launch
        using var denied = HelperProcess.Start(output, deny: ["mopilotcutestwindow.exe"]);
        Assert.Equal("blocked by MoPilot", (string)denied.Call("target.info", P(("x", bgx), ("y", bgy)))["refused"]!);
    }

    [Theory]
    [InlineData("keepass.exe", "password manager")]
    [InlineData("consent.exe", "User Account Control")]
    [InlineData("credentialuibroker.exe", "credential prompt")]
    public void TheBuiltInFloorKnowsWindowsAppsByExe(string exe, string reason)
    {
        using var w = TestWindow.Start(asExe: exe, title: exe);
        using var h = HelperProcess.Start(output);
        var tree = h.Fails("ax.snapshot", P(("pid", w.Pid)));
        Assert.Contains(reason, tree.Message);
        Win.GetWindowRect(w.Hwnd, out var r);
        // the window's frame is in physical pixels; the runner's display is at 100%
        var (x, y) = (r.Left + 200, r.Top + 100);
        Assert.Equal(reason, (string)h.Call("target.info", P(("x", x), ("y", y)))["refused"]!);
        h.Call("control.acquire");
        Assert.Contains(reason, h.Fails("input.click", P(("x", x), ("y", y))).Message);
        Assert.True(IsBlack(At(h.Call("screenshot"), x, y)), $"{exe} is blacked out of a display capture");
    }

    [Fact]
    public void MoPilotItselfIsNeverControlledOrShown()
    {
        // this test process plays main: a window of its own is MoPilot's
        var ready = new ManualResetEventSlim();
        Form? form = null;
        var ui = new Thread(() =>
        {
            form = new Form { Text = "MoPilot main (test)", StartPosition = FormStartPosition.Manual, Location = new Point(700, 60), Size = new Size(300, 300), BackColor = Color.FromArgb(30, 144, 255), TopMost = true };
            form.Shown += (_, _) => ready.Set();
            Application.Run(form);
        });
        ui.SetApartmentState(ApartmentState.STA);
        ui.Start();
        Assert.True(ready.Wait(10_000));
        Thread.Sleep(300);
        try
        {
            using var h = HelperProcess.Start(output);
            var (x, y) = (850, 210);
            Assert.Equal("MoPilot", (string)h.Call("target.info", P(("x", x), ("y", y)))["refused"]!);
            h.Call("control.acquire");
            Assert.Contains("MoPilot", h.Fails("input.click", P(("x", x), ("y", y))).Message);
            Assert.True(IsBlack(At(h.Call("screenshot"), x, y)), "MoPilot's own window is blacked out");
        }
        finally
        {
            form!.Invoke(form.Close);
            ui.Join(5000);
        }
    }

    [Fact]
    public void EscStopsTypingAndNeverReachesTheApp()
    {
        var (h, w, tree) = Setup();
        h.Call("control.acquire");
        var (nx, ny) = Center(NodeTitled(tree, "Notes"));
        h.Call("input.click", P(("x", nx), ("y", ny)));
        AwaitKeyboard(h, w);
        var typing = h.Send("input.type", P(("text", new string('a', 400))));
        Thread.Sleep(400);
        Person.Key(0x1B);
        var paused = h.WaitNotification("control.paused", 5000);
        Assert.NotNull(paused);
        Assert.Equal("escape", (string)paused!["params"]!["reason"]!);
        var typed = h.Await(typing, 10_000);
        Assert.True((string?)typed["error"]?["data"]?["reason"] == "aborted", typed.ToJsonString());
        // swallowed: the app never saw it
        Thread.Sleep(300);
        Assert.DoesNotContain("key:Escape", w.Log);
        // another program's Esc is not the agent's: main's Esc-to-stop stops for it
        Assert.Equal("unknown", (string)h.Call("input.escape")["sender"]!);
        Assert.Equal("paused", h.Fails("input.key", P(("key", "a"))).Reason);
        Assert.True(h.Call("control.resume")["paused"] is null);
        h.Call("input.key", P(("key", "b")));
    }

    [Fact]
    public void APersonsMouseTakesOver()
    {
        var (h, w, tree) = Setup();
        h.Call("control.acquire");
        var (bx, by) = Center(NodeTitled(tree, "Press me"));
        var (gx, gy) = Background(tree);
        h.Call("input.click", P(("x", gx), ("y", gy)));
        h.Call("input.move", P(("x", bx), ("y", by)));
        Thread.Sleep(200);
        Assert.True(h.Call("control.state")["paused"] is null);
        Person.MoveBy(90, 60);
        var paused = h.WaitNotification("control.paused", 5000);
        Assert.NotNull(paused);
        Assert.Equal("takeover", (string)paused!["params"]!["reason"]!);
        Assert.Equal("paused", h.Fails("input.click", P(("x", bx), ("y", by))).Reason);
        Assert.Equal("takeover", (string)h.Call("control.state")["paused"]!);
        // an Esc while not in control passes through to the app
        h.Call("control.release");
        Person.Key(0x1B);
        Assert.True(w.WaitFor(l => l == "key:Escape"), string.Join("\n", w.Log));
    }

    [Fact]
    public void APersonsKeyTakesOver()
    {
        var (h, _, _) = Setup();
        h.Call("control.acquire");
        Person.Key(0x41);
        var paused = h.WaitNotification("control.paused", 5000);
        Assert.NotNull(paused);
        Assert.Equal("takeover", (string)paused!["params"]!["reason"]!);
    }

    [Fact]
    public void NothingOnAnotherDesktop()
    {
        var (h, _, tree) = Setup();
        h.Call("control.acquire");
        var (bx, by) = Center(NodeTitled(tree, "Press me"));
        var other = Win.CreateDesktop("MoPilotCuSecureTest", IntPtr.Zero, IntPtr.Zero, 0, Win.GENERIC_ALL, IntPtr.Zero);
        Assert.NotEqual(IntPtr.Zero, other);
        var home = Win.OpenDesktop("Default", 0, false, Win.GENERIC_ALL);
        try
        {
            Assert.True(Win.SwitchDesktop(other), "switch to the test desktop");
            Thread.Sleep(300);
            Assert.Contains("secure desktop", h.Fails("screenshot").Message);
            Assert.Contains("secure desktop", h.Fails("input.click", P(("x", bx), ("y", by))).Message);
        }
        finally
        {
            Win.SwitchDesktop(home);
            Win.CloseDesktop(other);
            Win.CloseDesktop(home);
        }
        Thread.Sleep(300);
        h.Call("screenshot");
    }

    [Fact]
    public void OnlyMainMayConnect()
    {
        using var w = TestWindow.Start();
        // a helper told that main is another process refuses this one's connection
        using var h = HelperProcess.Start(output, mainPid: w.Pid, hello: false);
        Assert.ThrowsAny<Exception>(() => h.Call("hello", P(("token", h.Token)), timeoutMs: 5000));
        Assert.True(h.Closed);
        Assert.Contains("rejected connection", h.Log);
    }

    [Fact]
    public void AWrongTokenEndsTheConnection()
    {
        using var h = HelperProcess.Start(output, hello: false);
        var e = Assert.Throws<HelperError>(() => h.Call("hello", P(("token", new string('0', 64)))));
        Assert.Equal("unauthorized", e.Reason);
    }

    [Fact]
    public void OneControllerAtATime()
    {
        using var a = HelperProcess.Start(output);
        using var b = HelperProcess.Start(output);
        a.Call("control.acquire");
        Assert.Equal("lock_busy", b.Fails("control.acquire").Reason);
        a.Call("control.release");
        b.Call("control.acquire");
        b.Call("control.release");
    }

    [Fact]
    public void ARevokedTurnLetsGo()
    {
        using var h = HelperProcess.Start(output);
        var turn = new JsonObject { ["chat"] = "c1", ["turn"] = 3 };
        Assert.Null(h.Await(h.Send("control.acquire", turn: turn))["error"]);
        Assert.True((bool)h.Call("turn.revoke", P(("chat", "c1"), ("turn", 3)))["released"]!);
        var stale = h.Await(h.Send("input.key", P(("key", "a")), turn.DeepClone()));
        Assert.Equal("aborted", (string?)stale["error"]?["data"]?["reason"]);
    }

    [Fact]
    public void ItExitsWhenMainDisconnects()
    {
        var h = HelperProcess.Start(output);
        h.Call("shutdown");
        Assert.True(h.WaitExit(5000));
        h.Dispose();
    }
}
