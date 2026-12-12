// A scripted desktop for the dispatcher's tests: apps under points, the foreground app, the input desktop and focus,
// with every input call recorded.
using System.Text.Json.Nodes;

namespace MoPilot.ComputerUse.Core.Tests;

sealed class FakeGuard : IGuard
{
    public bool CanInstall = true;
    public bool Installed { get; private set; }
    public double Idle = 12.5;
    public string Escape = "person";
    public Func<bool> IsActive = () => false;
    public Action<PauseReason> OnPause = _ => { };
    public Func<GuardEvent, double, double, bool> LandsOnMoPilot = (_, _, _) => false;
    public Func<int, bool> IsMoPilotPid = _ => false;

    public bool Ensure() => Installed = CanInstall;
    public double UserIdleSeconds() => Idle;
    public string EscapeSender() => Escape;

    public void Attach(Func<bool> isActive, Action<PauseReason> onPause, Func<GuardEvent, double, double, bool> landsOnMoPilot, Func<int, bool> isMoPilotPid)
    {
        IsActive = isActive;
        OnPause = onPause;
        LandsOnMoPilot = landsOnMoPilot;
        IsMoPilotPid = isMoPilotPid;
    }
}

sealed class FakeElement(ElementInfo info, bool result = true) : IElement
{
    public ElementInfo Info { get; } = info;
    public int Presses, Focuses;
    public bool Press() { Presses++; return result; }
    public bool Focus() { Focuses++; return result; }
}

sealed class FakeLock : IDesktopLock
{
    public string? Busy;
    public bool Held;
    public string? TryAcquire(string holder)
    {
        if (Busy is not null) return Busy;
        Held = true;
        return null;
    }
    public void Release() => Held = false;
}

sealed class FakeDesktop : IDesktop
{
    public static readonly Target Notepad = new(100, "notepad.exe", "notepad.exe", "Notepad");
    public List<string> Calls = [];
    public Func<double, double, IReadOnlyList<Target>> At = (_, _) => [Notepad];
    public IReadOnlyList<Target> Keyboard = [Notepad];
    public string? Desktop = "Default";
    public bool Password;
    public FocusedText? FocusedValue = new(Notepad, new ElementInfo("AXTextField", null, "Notes", null, new Rect(0, 0, 10, 10)), "hello", 1, 2, true);
    public TextInsert InsertResult = TextInsert.Written;
    public Dictionary<string, FakeElement> Elements = [];
    public Shot NextShot = new([1, 2, 3], 200, 100, 1, new Rect(0, 0, 100, 50), null, null);
    public CaptureRequest? LastCapture;
    public Action<string>? OnType;
    public int Clip = 3;
    public bool Restored;
    public FakeGuard FakeGuard { get; } = new();
    public IGuard Guard => FakeGuard;
    public int SelfPid => 42;

    public CoordinateSpace Space() => new([new Monitor(1, new Rect(0, 0, 1920, 1080), 1.5, true, "DISPLAY1"), new Monitor(2, new Rect(-1280, 0, 1280, 1024), 1, false, "DISPLAY2")]);
    public (double X, double Y) Cursor() => (5, 6);
    public IReadOnlyList<Target> TargetsAt(double x, double y) => At(x, y);
    public IReadOnlyList<Target> KeyboardTargets() => Keyboard;
    public Target? AppOf(int pid) => pid == Notepad.Pid ? Notepad : pid == 7 ? new Target(7, "keepass.exe", "keepass.exe", "KeePass") : null;
    public int? FrontmostPid() => Keyboard.FirstOrDefault()?.Pid;
    public string? InputDesktopName() => Desktop;
    public bool FocusIsPassword() => Password;
    public IReadOnlyList<AppEntry> RunningApps() => [new AppEntry(100, "notepad.exe", "notepad.exe", "Notepad", true, false)];

    public InstalledApp? FindApp(string query) => query switch
    {
        "notepad" => new InstalledApp("notepad.exe", "notepad", "Notepad", @"C:\Windows\notepad.exe", true, 100),
        "keepass" => new InstalledApp("keepass.exe", "KeePass", "KeePass", @"C:\KeePass\KeePass.exe", false, null),
        // names that lead to another exe, as App Paths can
        "winpass" => new InstalledApp("keepass.exe", "KeePass", "KeePass", @"C:\KeePass\KeePass.exe", false, null),
        "winself" => new InstalledApp("electron.exe", "electron", "Electron", @"C:\e\electron.exe", true, 9),
        "self" => new InstalledApp("electron.exe", "electron", "Electron", @"C:\e\electron.exe", true, 9),
        _ => null,
    };

    public JsonObject OpenApp(string appId)
    {
        Calls.Add($"open {appId}");
        return J.Obj(("pid", 100), ("bundleId", appId));
    }

    public JsonObject Snapshot(int pid, int maxDepth, int maxNodes)
    {
        Calls.Add($"snapshot {pid} {maxDepth} {maxNodes}");
        return J.Obj(("root", J.Obj(("id", "0"))), ("nodes", 1), ("truncated", false));
    }

    public IElement? Element(int pid, string path) => Elements.TryGetValue($"{pid}:{path}", out var e) ? e : null;
    public FocusedText? Focused() => FocusedValue;

    public TextInsert InsertText(string text)
    {
        Calls.Add($"insert {text}");
        return InsertResult;
    }

    public Shot Capture(CaptureRequest request)
    {
        LastCapture = request;
        return NextShot;
    }

    public void Move(double x, double y) => Calls.Add($"move {x},{y}");
    public void Button(MouseButton button, bool down, double x, double y) => Calls.Add($"button {button} {(down ? "down" : "up")} {x},{y}");
    public void Click(double x, double y, MouseButton button, int count, Mods mods) => Calls.Add($"click {x},{y} {button} {count} {mods}");
    public void Scroll(double x, double y, int dx, int dy, bool lines) => Calls.Add($"scroll {x},{y} {dx} {dy} {lines}");
    public void KeyEdge(KeyCombo combo, bool down) => Calls.Add($"key {combo.Vk:x} {combo.Mods} {(down ? "down" : "up")}");
    public void Key(KeyCombo combo) => Calls.Add($"key {combo.Vk:x} {combo.Mods}");

    public void Type(string textElement)
    {
        Calls.Add($"type {textElement}");
        OnType?.Invoke(textElement);
    }

    public int SaveClipboard() => Clip;

    public bool RestoreClipboard(bool apply)
    {
        Restored = apply;
        return apply;
    }
}
