// The helper's desktop on Windows: monitors and DPI, who a point or a keystroke reaches, the input desktop, and the
// pieces (apps, capture, UI Automation, input, clipboard, hooks) the dispatcher drives through IDesktop.
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;
using MoPilot.ComputerUse.Core;

namespace MoPilot.ComputerUse;

sealed class WinDesktop : IDesktop
{
    readonly Apps apps = new();
    readonly Capture capture;
    readonly Uia uia;
    readonly Input input;
    readonly Clipboard clipboard;
    readonly Hooks hooks;

    public WinDesktop(UiThread ui)
    {
        hooks = new Hooks(ui, (x, y) => Space().ToPoint(x, y));
        capture = new Capture(apps, Space);
        uia = new Uia(apps, Space);
        input = new Input(hooks, Space);
        // its own thread: GetClipboardData can wait on a slow or hung clipboard owner, which must never block the hooks
        clipboard = new Clipboard(UiThread.Start("computer-use clipboard"));
    }

    public int SelfPid => Environment.ProcessId;
    public IGuard Guard => hooks;
    public Hooks Hooks => hooks;

    public CoordinateSpace Space()
    {
        var list = new List<Monitor>();
        Native.EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (IntPtr h, IntPtr _, ref Native.RECT _, IntPtr _) =>
        {
            var info = new Native.MONITORINFOEX { cbSize = Marshal.SizeOf<Native.MONITORINFOEX>(), szDevice = "" };
            if (!Native.GetMonitorInfo(h, ref info)) return true;
            var scale = Native.GetDpiForMonitor(h, 0, out var dpi, out _) == 0 && dpi > 0 ? dpi / 96.0 : 1.0;
            var r = info.rcMonitor;
            list.Add(new Monitor(DisplayId(info.szDevice, list.Count), new Rect(r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top), scale,
                (info.dwFlags & Native.MONITORINFOF_PRIMARY) != 0, info.szDevice.TrimStart('\\', '.')));
            return true;
        }, IntPtr.Zero);
        return new CoordinateSpace(list);
    }

    /// <summary>A display's id: the number in its device name (\\.\DISPLAY2 is 2), stable while it stays connected.</summary>
    static long DisplayId(string device, int index)
    {
        var digits = new string(device.Reverse().TakeWhile(char.IsDigit).Reverse().ToArray());
        return long.TryParse(digits, out var n) ? n : index + 1;
    }

    public (double X, double Y) Cursor()
    {
        Native.GetCursorPos(out var p);
        return Space().ToPoint(p.X, p.Y);
    }

    public IReadOnlyList<Target> TargetsAt(double x, double y)
    {
        var (px, py) = Space().ToPhysical(x, y);
        var h = Native.WindowFromPoint(new Native.POINT { X = px, Y = py });
        return h == IntPtr.Zero ? [] : [apps.OfWindow(h)];
    }

    /// <summary>The foreground window's app. Right after a click activates a window there is a moment with no foreground
    /// window at all: that is waited out (a fifth of a second at most) rather than read as no target.</summary>
    public IReadOnlyList<Target> KeyboardTargets()
    {
        var fg = Native.GetForegroundWindow();
        for (var i = 0; i < 10 && fg == IntPtr.Zero; i++)
        {
            Thread.Sleep(20);
            fg = Native.GetForegroundWindow();
        }
        return fg == IntPtr.Zero ? [] : [apps.OfWindow(fg)];
    }

    public Target? AppOf(int pid) => pid > 0 ? apps.OfProcess(pid) : null;
    public int? FrontmostPid() => apps.ForegroundPid();

    public string? InputDesktopName()
    {
        var desk = Native.OpenInputDesktop(0, false, Native.DESKTOP_READOBJECTS);
        if (desk == IntPtr.Zero) return null;
        try
        {
            var sb = new StringBuilder(256);
            return Native.GetUserObjectInformation(desk, Native.UOI_NAME, sb, sb.Capacity * 2, out _) ? sb.ToString() : null;
        }
        finally { Native.CloseDesktop(desk); }
    }

    /// <summary>A password box by UI Automation, or a classic Edit control with the password style.</summary>
    public bool FocusIsPassword()
    {
        if (uia.FocusIsPassword()) return true;
        var fg = Native.GetForegroundWindow();
        if (fg == IntPtr.Zero) return false;
        var info = new Native.GUITHREADINFO { cbSize = Marshal.SizeOf<Native.GUITHREADINFO>() };
        if (!Native.GetGUIThreadInfo(Native.GetWindowThreadProcessId(fg, out _), ref info) || info.hwndFocus == IntPtr.Zero) return false;
        return (Native.GetWindowLongPtr(info.hwndFocus, Native.GWL_STYLE).ToInt64() & Native.ES_PASSWORD) != 0
            && Native.ClassOf(info.hwndFocus).Contains("Edit", StringComparison.OrdinalIgnoreCase);
    }

    public IReadOnlyList<AppEntry> RunningApps() => apps.Running();
    public InstalledApp? FindApp(string query) => apps.Find(query);
    public JsonObject OpenApp(string appId) => apps.Open(appId);
    public JsonObject Snapshot(int pid, int maxDepth, int maxNodes) => uia.Snapshot(pid, maxDepth, maxNodes);
    public IElement? Element(int pid, string path) => uia.Find(pid, path);
    public FocusedText? Focused() => uia.Focused();
    public TextInsert InsertText(string text) => uia.Insert(text);
    public Shot Capture(CaptureRequest request) => capture.Take(request);
    public void Move(double x, double y) => input.Move(x, y);
    public void Button(MouseButton button, bool down, double x, double y) => input.Button(button, down, x, y);
    public void Click(double x, double y, MouseButton button, int count, Mods mods) => input.Click(x, y, button, count, mods);
    public void Scroll(double x, double y, int dx, int dy, bool lines) => input.Scroll(x, y, dx, dy, lines);
    public void KeyEdge(KeyCombo combo, bool down) => input.KeyEdge(combo, down);
    public void Key(KeyCombo combo) => input.Press(combo);
    public void Type(string textElement) => input.Type(textElement);
    /// <summary>Lets go of modifier keys and mouse buttons still down, before the helper exits.</summary>
    public void ReleaseHeld() => input.ReleaseHeld();
    public int SaveClipboard() => clipboard.Save();
    public bool RestoreClipboard(bool apply) => clipboard.Restore(apply);
}

/// <summary>The per-user desktop lock: a file in the user's temp folder held open without write sharing, released when
/// the holder lets go or exits (also on a crash, since Windows closes the handle).</summary>
sealed class FileLock(string path) : IDesktopLock
{
    FileStream? held;

    public string? TryAcquire(string holder)
    {
        if (held is not null) return null;
        try
        {
            var f = new FileStream(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.Read);
            f.SetLength(0);
            var text = Encoding.UTF8.GetBytes($"{holder} (pid {Environment.ProcessId})");
            f.Write(text);
            f.Flush();
            held = f;
            return null;
        }
        catch (IOException)
        {
            try
            {
                using var r = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                using var sr = new StreamReader(r);
                var who = sr.ReadToEnd();
                return string.IsNullOrWhiteSpace(who) ? "another MoPilot window" : who;
            }
            catch (IOException) { return "another MoPilot window"; }
        }
        catch (UnauthorizedAccessException e) { return $"unavailable ({e.Message})"; }
    }

    public void Release()
    {
        if (held is null) return;
        try { held.SetLength(0); } catch (IOException) { }
        held.Dispose();
        held = null;
    }
}
