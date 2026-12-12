// The JSON-RPC methods and the control state they share with the guard (a port of native/helper's Helper.swift): every
// input passes the guard, the secure-desktop check, the deny floor, main's per-call grant and the app's tier, in order.
using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json.Nodes;

namespace MoPilot.ComputerUse.Core;

public sealed class Service : IDisposable
{
    public const string AppIdSelf = "ai.mopilot.code.computer-use.windows";
    /// <summary>The longest a key may be held (input.key holdMs).</summary>
    public const int MaxHoldMs = 100_000;
    static readonly JsonObject Permissions = J.Obj(("accessibility", true), ("screenRecording", true), ("inputMonitoring", true));

    readonly LaunchConfig config;
    readonly IDesktop desktop;
    readonly IDesktopLock desktopLock;
    readonly string version;
    readonly object state = new();
    readonly object policyLock = new();
    TargetPolicy policy;
    bool controlling;
    PauseReason? paused;
    readonly BlockingCollection<Action>? work;
    readonly Thread? worker;
    readonly Action<int> sleepMs;

    public TurnGate Turns { get; } = new();
    /// <summary>Sends a notification to main (set by the server once a connection is up).</summary>
    public Action<string, JsonObject> Notify { get; set; } = (_, _) => { };
    /// <summary>Called on `shutdown`, after the reply went out.</summary>
    public Action<string> Quit { get; set; } = _ => { };

    /// <summary>`inline`: run work-queue methods on the calling thread (the core tests); otherwise on one worker thread,
    /// one at a time and in order, as the macOS helper's work queue.</summary>
    public Service(LaunchConfig config, IDesktop desktop, IDesktopLock desktopLock, string version = "dev", bool inline = false, Action<int>? sleepMs = null)
    {
        this.config = config;
        this.desktop = desktop;
        this.desktopLock = desktopLock;
        this.version = version;
        this.sleepMs = sleepMs ?? Thread.Sleep;
        policy = new TargetPolicy([config.MainPid, desktop.SelfPid], new DenyList(config.DenyBundleIds));
        desktop.Guard.Attach(() => IsActive, Pause, LandsOnMoPilot, pid => Policy.ProtectedPids.Contains(pid));
        if (!inline)
        {
            work = new BlockingCollection<Action>();
            worker = new Thread(() => { foreach (var a in work.GetConsumingEnumerable()) a(); }) { IsBackground = true, Name = "computer-use work" };
            worker.Start();
        }
    }

    public TargetPolicy Policy
    {
        get { lock (policyLock) return policy; }
    }

    public bool IsActive
    {
        get { lock (state) return controlling && paused is null; }
    }

    void Pause(PauseReason reason)
    {
        bool was;
        lock (state)
        {
            was = controlling && paused is null;
            if (was) paused = reason;
        }
        if (was) Notify("control.paused", J.Obj(("reason", reason.Wire())));
    }

    bool LandsOnMoPilot(GuardEvent e, double x, double y)
    {
        var targets = e == GuardEvent.Mouse ? desktop.TargetsAt(x, y) : desktop.KeyboardTargets();
        return targets.Count > 0 && Policy.IsMoPilot(targets[0]);
    }

    JsonObject ControlState()
    {
        lock (state)
            return J.Obj(("controlling", controlling), ("paused", paused?.Wire()), ("tapInstalled", desktop.Guard.Installed));
    }

    static readonly HashSet<string> Queued =
    [
        "screenshot", "ax.snapshot", "target.info", "input.click", "input.type", "input.key", "input.scroll", "apps.resolve",
        "apps.open", "ax.press", "ax.focus", "input.move", "input.drag", "input.button", "input.release", "text.focused",
        "text.insert", "input.paste", "screen.settle",
    ];

    public void Dispatch(string method, JsonObject p, JsonNode? turn, Reply reply)
    {
        var token = TurnToken.From(turn);
        if (!Turns.Admits(method, token))
        {
            reply(null, HelperError.StaleTurn);
            return;
        }
        if (method is "pasteboard.save" or "pasteboard.restore" && work is not null)
        {
            // on the clipboard's own thread: a slow clipboard owner never holds up the pipe (control.release, turn.revoke)
            ThreadPool.QueueUserWorkItem(_ => Answer(reply, () => RunDirect(method, p, token)));
            return;
        }
        if (Queued.Contains(method))
        {
            void Run()
            {
                // checked again when its turn on the queue comes: the turn may have been revoked meanwhile
                if (!Turns.Admits(method, token)) { reply(null, HelperError.StaleTurn); return; }
                Answer(reply, () => RunQueued(method, p));
            }
            if (work is null) Run(); else work.Add(Run);
            return;
        }
        Answer(reply, () => RunDirect(method, p, token));
        if (method == "shutdown") Quit("shutdown");
    }

    static void Answer(Reply reply, Func<JsonNode> body)
    {
        JsonNode result;
        try { result = body(); }
        catch (HelperError e) { reply(null, e); return; }
        catch (Exception e) when (e is not OutOfMemoryException) { reply(null, HelperError.Internal(e.Message)); return; }
        reply(result, null);
    }

    JsonNode RunDirect(string method, JsonObject p, TurnToken? token)
    {
        switch (method)
        {
            case "hello":
                return J.Obj(("pid", desktop.SelfPid), ("version", version), ("bundleId", AppIdSelf), ("sourceDigest", ""),
                    ("platform", "win32"), ("permissions", Permissions.DeepClone()));
            case "ping":
                return new JsonObject();
            case "deny.set":
                {
                    var ids = J.Strs(p["bundleIds"]) ?? throw HelperError.InvalidParams("bundleIds");
                    lock (policyLock)
                    {
                        policy = policy.WithDeny(new DenyList(ids));
                        return J.Obj(("rules", policy.Deny.Rules.Count));
                    }
                }
            case "permissions.status":
            case "permissions.request":
                // Windows has no per-app grant for UI Automation, SendInput or screen capture
                return Permissions.DeepClone();
            case "permissions.openSettings":
                return J.Obj(("opened", false));
            case "glow.start":
            case "glow.stop":
                // no glow around the window on Windows yet: main's own control indicator is what shows
                return J.Obj(("ok", true), ("shown", false));
            case "input.idle":
                return J.Obj(("seconds", desktop.Guard.UserIdleSeconds()));
            case "input.escape":
                return J.Obj(("sender", desktop.Guard.EscapeSender()));
            case "apps.list":
                return J.Obj(("apps", J.Arr(desktop.RunningApps().Select(a =>
                    (JsonNode)J.Obj(("pid", a.Pid), ("bundleId", a.AppId), ("name", a.Name), ("frontmost", a.Frontmost), ("hidden", a.Hidden))))));
            case "displays.list":
                return J.Obj(("displays", J.Arr(desktop.Space().Monitors.Select(m =>
                {
                    var r = CoordinateSpace.PointRect(m);
                    return (JsonNode)J.Obj(("id", m.Id), ("x", r.X), ("y", r.Y), ("width", r.W), ("height", r.H), ("scale", m.Scale),
                        ("main", m.Primary), ("name", m.Name));
                }))));
            case "input.cursor":
                {
                    var (x, y) = desktop.Cursor();
                    return J.Obj(("x", x), ("y", y));
                }
            case "control.state":
                return ControlState();
            case "control.acquire":
                {
                    if (desktopLock.TryAcquire(J.Str(p["holder"]) ?? "MoPilot") is { } busy) throw HelperError.LockBusy(busy);
                    Turns.Granted(token);
                    lock (state)
                    {
                        controlling = true;
                        paused = null;
                    }
                    return ControlState();
                }
            case "turn.revoke":
                {
                    if (J.Str(p["chat"]) is not { Length: > 0 } chat || TurnToken.Number(p["turn"]) is not { } n)
                        throw HelperError.InvalidParams("chat, turn");
                    var held = Turns.Revoke(chat, J.Str(p["thread"]), n);
                    if (held) Release();
                    return J.Obj(("released", held));
                }
            case "control.release":
                Release();
                return ControlState();
            case "control.resume":
                lock (state)
                {
                    if (!controlling) throw HelperError.NotControlling;
                    paused = null;
                }
                return ControlState();
            case "shutdown":
                return new JsonObject();
            case "apps.restore":
                // nothing is hidden on Windows (apps.hideOthers is not available), so nothing to show again
                return J.Obj(("ok", true));
            case "pasteboard.save":
                return J.Obj(("saved", true), ("items", desktop.SaveClipboard()));
            case "pasteboard.restore":
                return J.Obj(("restored", desktop.RestoreClipboard(J.Bool(p["apply"]) ?? true)));
            case "app.cancel":
                return J.Obj(("cancelled", true));
            default:
                // the macOS-only methods (speech, EventKit, recording, Computer History, OCR, hiding apps, scripts and
                // app-scoped background control) are refused as unsupported, never mistaken for an outdated helper
                throw HelperError.Unsupported(method);
        }
    }

    void Release()
    {
        lock (state)
        {
            controlling = false;
            paused = null;
        }
        Turns.Released();
        desktopLock.Release();
    }

    void RequireActive()
    {
        lock (state)
        {
            if (!controlling) throw HelperError.NotControlling;
            if (paused is { } r) throw HelperError.Paused(r);
        }
    }

    /// <summary>UAC's prompts and the sign-in screen run on their own desktop: nothing is read from or sent there.</summary>
    void RequireDefaultDesktop()
    {
        var name = desktop.InputDesktopName();
        if (!string.Equals(name, "Default", StringComparison.OrdinalIgnoreCase))
            throw HelperError.Refused("the secure desktop (a User Account Control or sign-in prompt)");
    }

    static void Throw(Verdict v)
    {
        if (v is Verdict.Refused r) throw HelperError.Refused(r.Why);
    }

    void CheckRead(IReadOnlyList<Target> targets, JsonObject p)
    {
        Throw(Policy.Check(targets));
        Throw(Grants.Restrict(targets, J.Strs(p["bundleIds"])));
    }

    void CheckInput(IReadOnlyList<Target> targets, JsonObject p, InputKind kind)
    {
        Throw(Policy.CheckInput(targets));
        Throw(Grants.Restrict(targets, J.Strs(p["bundleIds"])));
        Throw(Tiers.Check(targets, kind));
    }

    /// <summary>The app a read is about: `pid`, else the foreground one; refused by the floor and the per-call grant.</summary>
    Target ResolveApp(JsonObject p)
    {
        var pid = J.Int(p["pid"]) ?? desktop.FrontmostPid() ?? throw HelperError.Refused("unknown");
        var t = desktop.AppOf(pid) ?? new Target(pid, null);
        CheckRead([t], p);
        return t;
    }

    static (double X, double Y) Point(JsonObject p, string x = "x", string y = "y") =>
        (J.Num(p[x]) ?? throw HelperError.InvalidParams($"{x} and {y} are required"), J.Num(p[y]) ?? throw HelperError.InvalidParams($"{x} and {y} are required"));

    JsonNode RunQueued(string method, JsonObject p)
    {
        switch (method)
        {
            case "screenshot":
                return Screenshot(p);
            case "ax.snapshot":
                {
                    RequireDefaultDesktop();
                    var t = ResolveApp(p);
                    var tree = desktop.Snapshot(t.Pid!.Value, Math.Min(J.Int(p["maxDepth"]) ?? 25, 60), Math.Min(J.Int(p["maxNodes"]) ?? 1500, 5000));
                    tree["app"] = J.Obj(("pid", t.Pid), ("bundleId", t.AppId ?? ""), ("name", t.Label));
                    return tree;
                }
            case "target.info":
                {
                    var found = J.Num(p["x"]) is not null && J.Num(p["y"]) is not null
                        ? desktop.TargetsAt(J.Num(p["x"])!.Value, J.Num(p["y"])!.Value)
                        : desktop.KeyboardTargets();
                    if (found.Count == 0 || found[0].Pid is null) throw HelperError.Refused("target unknown");
                    var t = found[0];
                    var o = J.Obj(("pid", t.Pid), ("bundleId", t.AppId ?? ""), ("name", t.Label));
                    if (Policy.CheckInput(found) is Verdict.Refused r) o["refused"] = r.Why;
                    o["tier"] = Tiers.Of(t).ToString().ToLowerInvariant();
                    return o;
                }
            case "apps.resolve":
                {
                    var queries = J.Strs(p["queries"]) ?? throw HelperError.InvalidParams("queries");
                    var pol = Policy;
                    return J.Obj(("apps", J.Arr(queries.Take(50).Select(q =>
                    {
                        var app = desktop.FindApp(q);
                        if (app is null) return (JsonNode)J.Obj(("query", q), ("app", null));
                        var info = J.Obj(("bundleId", app.AppId), ("name", app.Name), ("displayName", app.DisplayName), ("path", app.Path), ("running", app.Running));
                        if (app.Pid is { } pid) info["pid"] = pid;
                        var o = J.Obj(("query", q), ("app", info));
                        if (RefusalOf(app, pol) is { } why) o["refused"] = why;
                        return o;
                    }))));
                }
            case "apps.open":
                {
                    var id = J.Str(p["bundleId"]);
                    if (string.IsNullOrEmpty(id)) throw HelperError.InvalidParams("bundleId");
                    RequireDefaultDesktop();
                    if (Policy.Deny.RuleFor(id) is { } rule) throw HelperError.Refused(rule.Reason);
                    Throw(Grants.Restrict([new Target(null, id)], J.Strs(p["bundleIds"])));
                    // the id may be a name that leads to another exe (App Paths, a Start menu shortcut): the floor holds
                    // for what would really open
                    if (desktop.FindApp(id) is { } found && RefusalOf(found, Policy) is { } refused) throw HelperError.Refused(refused);
                    return desktop.OpenApp(id);
                }
            case "text.focused":
                {
                    RequireDefaultDesktop();
                    var f = desktop.Focused() ?? throw HelperError.Refused("target unknown");
                    CheckRead([f.Target], p);
                    if (f.Info.IsPassword) throw HelperError.Refused("a password field");
                    var o = J.Obj(("pid", f.Target.Pid), ("bundleId", f.Target.AppId ?? ""), ("role", f.Info.Role ?? ""), ("settable", f.Settable));
                    if (f.Value is { } v)
                    {
                        if (v.Length > 20_000) { o["truncated"] = true; o["value"] = v[..1000]; }
                        else o["value"] = v;
                    }
                    if (f.SelectionStart is { } s) o["selection"] = J.Obj(("location", s), ("length", f.SelectionLength ?? 0));
                    return o;
                }
            case "input.release":
                // lets go of keys and buttons a timed-out call may have left down; always safe, so no control check
                foreach (var spec in J.Strs(p["keys"]) ?? [])
                    if (Keys.Parse(spec) is { } combo) desktop.KeyEdge(combo, false);
                foreach (var b in J.Strs(p["buttons"]) ?? [])
                    if (ParseButton(b) is { } button)
                    {
                        var (cx, cy) = desktop.Cursor();
                        desktop.Button(button, false, cx, cy);
                    }
                return J.Obj(("ok", true));
            case "screen.settle":
                {
                    // no window-change signal to wait on yet: a short fixed wait, reported as not known to be stable
                    var waited = Math.Clamp(J.Int(p["minMs"]) ?? 80, 0, Math.Clamp(J.Int(p["capMs"]) ?? 400, 0, 3000));
                    sleepMs(waited);
                    return J.Obj(("settleMs", waited), ("stable", false), ("samples", 0));
                }
            default:
                return RunInput(method, p);
        }
    }

    /// <summary>Between characters: keystrokes still reach an app the checks allow.</summary>
    void CheckTypingTarget(JsonObject p, int typed)
    {
        try { CheckInput(desktop.KeyboardTargets(), p, InputKind.Type); }
        catch (HelperError e) when (e.Reason == "target_refused")
        {
            throw new HelperError(e.Code, e.Reason, $"{e.Message} (after {typed} characters: the app in front changed while typing)");
        }
    }

    static bool SameApp(IReadOnlyList<Target> before, IReadOnlyList<Target> now) =>
        before.Count == now.Count && before.Zip(now).All(t => t.First.Pid == t.Second.Pid);

    static MouseButton? ParseButton(string? s) => s switch
    {
        null or "left" => MouseButton.Left,
        "right" => MouseButton.Right,
        "middle" => MouseButton.Middle,
        _ => null,
    };

    JsonNode Screenshot(JsonObject p)
    {
        RequireDefaultDesktop();
        var maxSide = CaptureSize.CappedSide(J.Int(p["maxSide"]), 2000);
        var jpeg = J.Str(p["format"]) == "jpeg";
        var quality = J.Num(p["quality"]) ?? 0.8;
        var pol = Policy;
        Rect? region = p["region"] is JsonObject r && J.Num(r["x"]) is { } rx && J.Num(r["y"]) is { } ry && J.Num(r["width"]) is { } rw && J.Num(r["height"]) is { } rh
            ? new Rect(rx, ry, rw, rh)
            : null;
        long? display = J.Num(p["display"]) is { } d ? (long)d : null;
        CaptureRequest req;
        if (J.Strs(p["includeBundleIds"]) is { } ids)
            req = new CaptureRequest(display, region, maxSide, J.Int(p["maxPixels"]), jpeg, quality, ids, null, pol.HiddenFromCapture);
        else if (p["pid"] is not null)
        {
            var t = ResolveApp(p);
            req = new CaptureRequest(null, null, maxSide, J.Int(p["maxPixels"]), jpeg, quality, null, t.Pid, pol.HiddenFromCapture);
        }
        else
            req = new CaptureRequest(display, null, maxSide, J.Int(p["maxPixels"]), jpeg, quality, null, null, pol.HiddenFromCapture);
        var shot = desktop.Capture(req);
        var key = jpeg ? "jpeg" : "png";
        var o = J.Obj(
            (key, Convert.ToBase64String(shot.Image)),
            ("width", shot.Width),
            ("height", shot.Height),
            ("display", J.Obj(("id", shot.DisplayId), ("x", shot.Frame.X), ("y", shot.Frame.Y), ("width", shot.Frame.W), ("height", shot.Frame.H))),
            // global point = display origin + pixel / pixelsPerPoint
            ("pixelsPerPoint", shot.Width / Math.Max(shot.Frame.W, 1)),
            ("mimeType", jpeg ? "image/jpeg" : "image/png"));
        if (shot.Included is { } inc) o["included"] = J.Arr(inc.Select(s => (JsonNode?)s));
        if (shot.Shown is { } shown) o["shown"] = J.Arr(shown.Select(s => (JsonNode?)s));
        return o;
    }

    JsonNode RunInput(string method, JsonObject p)
    {
        if (!Queued.Contains(method)) throw HelperError.Unsupported(method);
        // no input without the Esc / take-over watcher
        if (!desktop.Guard.Ensure()) throw HelperError.GuardUnavailable;
        RequireDefaultDesktop();
        RequireActive();
        switch (method)
        {
            case "input.click":
            case "input.scroll":
                {
                    var (x, y) = Point(p);
                    var at = desktop.TargetsAt(x, y);
                    if (method == "input.click")
                    {
                        var button = ParseButton(J.Str(p["button"])) ?? throw HelperError.InvalidParams("unknown button");
                        var mods = Keys.ParseModifiers(J.Str(p["modifiers"]) ?? "") ?? throw HelperError.InvalidParams("unknown modifier");
                        var count = Math.Clamp(J.Int(p["count"]) ?? 1, 1, 3);
                        CheckInput(at, p, button == MouseButton.Left && mods == Mods.None ? InputKind.LeftClick : InputKind.OtherClick);
                        if (!IsActive) throw HelperError.Aborted("aborted by the user before the click");
                        // the pointer arrives first; a window that came in front since the check would take the click
                        desktop.Move(x, y);
                        if (!SameApp(at, desktop.TargetsAt(x, y)))
                            throw HelperError.Refused("a window that came in front at the last moment; take a new screenshot");
                        desktop.Click(x, y, button, count, mods);
                    }
                    else
                    {
                        CheckInput(at, p, InputKind.Scroll);
                        desktop.Scroll(x, y, J.Int(p["dx"]) ?? 0, J.Int(p["dy"]) ?? 0, J.Str(p["units"]) == "line");
                    }
                    var owner = at.Count > 0 ? at[^1] : null;
                    return J.Obj(("ok", true), ("route", "global"), ("target", J.Obj(("bundleId", owner?.AppId ?? ""), ("name", owner?.Label ?? ""))));
                }
            case "input.move":
                {
                    var (x, y) = Point(p);
                    CheckInput(desktop.TargetsAt(x, y), p, InputKind.Move);
                    desktop.Move(x, y);
                    return J.Obj(("ok", true), ("route", "global"));
                }
            case "input.drag":
                {
                    var (x1, y1) = Point(p, "x1", "y1");
                    var (x2, y2) = Point(p, "x2", "y2");
                    CheckInput(desktop.TargetsAt(x1, y1), p, InputKind.Drag);
                    CheckInput(desktop.TargetsAt(x2, y2), p, InputKind.Drag);
                    desktop.Move(x1, y1);
                    desktop.Button(MouseButton.Left, true, x1, y1);
                    double lx = x1, ly = y1;
                    try
                    {
                        const int steps = 12;
                        for (var i = 1; i <= steps; i++)
                        {
                            if (!IsActive) throw HelperError.Aborted("aborted by the user during the drag");
                            var t = (double)i / steps;
                            (lx, ly) = (x1 + (x2 - x1) * t, y1 + (y2 - y1) * t);
                            desktop.Move(lx, ly);
                            sleepMs(12);
                        }
                    }
                    finally
                    {
                        // the button always comes up, whatever happened on the way
                        desktop.Button(MouseButton.Left, false, lx, ly);
                    }
                    return J.Obj(("ok", true), ("route", "global"));
                }
            case "input.button":
                {
                    var button = ParseButton(J.Str(p["button"])) ?? throw HelperError.InvalidParams("unknown button");
                    var (x, y) = J.Num(p["x"]) is not null && J.Num(p["y"]) is not null ? Point(p) : desktop.Cursor();
                    var down = J.Bool(p["down"]) ?? true;
                    if (down) CheckInput(desktop.TargetsAt(x, y), p, InputKind.Button);
                    desktop.Button(button, down, x, y);
                    return J.Obj(("ok", true), ("route", "global"));
                }
            case "ax.press":
            case "ax.focus":
                {
                    if (J.Int(p["pid"]) is not { } pid || J.Str(p["id"]) is not { } path) throw HelperError.InvalidParams("pid and id are required");
                    var t = desktop.AppOf(pid) ?? new Target(pid, null);
                    CheckInput([t], p, method == "ax.press" ? InputKind.Press : InputKind.Focus);
                    var el = desktop.Element(pid, path);
                    if (el?.Info.Frame is not { W: > 0, H: > 0 } frame) throw HelperError.ElementGone(path);
                    // ids are child-index paths: after the UI changed, the same path can name another control
                    if (p["expectElement"] is JsonObject exp && Roles.Mismatch(J.Str(exp["role"]), J.Str(exp["title"]), J.Str(exp["description"]),
                            el.Info.Role, el.Info.Title, el.Info.Description) is { } now)
                        throw HelperError.ElementChanged(path, now);
                    var ok = method == "ax.press" ? el.Press() : el.Focus();
                    return J.Obj(("ok", ok), ("route", "ax"), ("center", J.Obj(("x", frame.CenterX), ("y", frame.CenterY))));
                }
            case "input.key":
                {
                    var combo = Keys.Parse(J.Str(p["key"]) ?? "") ?? throw HelperError.InvalidParams("unknown key");
                    if (Keys.SystemCombo(combo) is { } sys) throw HelperError.Refused(sys);
                    CheckInput(desktop.KeyboardTargets(), p, InputKind.Key);
                    if (J.Int(p["holdMs"]) is int hold && hold > 0)
                    {
                        // held for up to 100 s; it always comes up, and Esc or a take-over lets go early
                        desktop.KeyEdge(combo, true);
                        try
                        {
                            var left = Math.Min(hold, MaxHoldMs);
                            while (left > 0 && IsActive)
                            {
                                sleepMs(Math.Min(left, 50));
                                left -= 50;
                            }
                        }
                        finally { desktop.KeyEdge(combo, false); }
                        return J.Obj(("ok", true), ("route", "global"));
                    }
                    desktop.Key(combo);
                    return J.Obj(("ok", true), ("route", "global"));
                }
            case "input.type":
                {
                    var text = J.Str(p["text"]) ?? throw HelperError.InvalidParams("text is required");
                    CheckInput(desktop.KeyboardTargets(), p, InputKind.Type);
                    if (desktop.FocusIsPassword()) throw HelperError.Refused("a password field");
                    var typed = 0;
                    var e = StringInfo.GetTextElementEnumerator(text);
                    while (e.MoveNext())
                    {
                        // Esc or a take-over stops typing between characters
                        if (!IsActive) throw HelperError.Aborted($"aborted by the user after {typed} characters");
                        // and so does another app coming in front: the rest of the text never lands in it
                        if (typed > 0) CheckTypingTarget(p, typed);
                        desktop.Type(e.GetTextElement());
                        typed++;
                        sleepMs(6);
                    }
                    return J.Obj(("ok", true), ("typed", typed));
                }
            case "text.insert":
                {
                    var text = J.Str(p["text"]) ?? throw HelperError.InvalidParams("text is required");
                    var f = desktop.Focused() ?? throw HelperError.Refused("target unknown");
                    CheckInput([f.Target], p, InputKind.Insert);
                    if (f.Info.IsPassword) throw HelperError.Refused("a password field");
                    if (!f.Settable) return J.Obj(("ok", false), ("reason", "not_settable"));
                    var done = desktop.InsertText(text);
                    if (done == TextInsert.Rejected) return J.Obj(("ok", false), ("reason", "rejected"));
                    var result = J.Obj(("ok", true), ("route", "ax"));
                    // written, so never typed again; main must not report it as done
                    if (done == TextInsert.CaretUnplaced) result["caret"] = false;
                    return result;
                }
            case "input.paste":
                {
                    // ctrl+v into the focused element of an allowed app (main put the text on the clipboard first)
                    CheckInput(desktop.KeyboardTargets(), p, InputKind.Paste);
                    if (desktop.FocusIsPassword()) throw HelperError.Refused("a password field");
                    desktop.Key(Keys.Parse("ctrl+v")!.Value);
                    return J.Obj(("ok", true), ("route", "global"));
                }
            default:
                throw HelperError.Unsupported(method);
        }
    }

    /// <summary>Why an app FindApp named may not be used: MoPilot's own process, or the deny floor on its id or exe.</summary>
    static string? RefusalOf(InstalledApp app, TargetPolicy pol)
    {
        if (app.Pid is { } pid && pol.ProtectedPids.Contains(pid)) return "MoPilot";
        return pol.Deny.RuleFor(new Target(app.Pid, app.AppId, Path.GetFileName(app.Path).ToLowerInvariant()))?.Reason;
    }

    public void Dispose()
    {
        work?.CompleteAdding();
    }
}
