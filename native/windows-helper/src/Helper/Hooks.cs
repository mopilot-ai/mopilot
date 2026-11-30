// The input guard: low-level keyboard and mouse hooks on the helper's UI thread that swallow Esc and pause control
// when a person (or another program) uses the keyboard or mouse, tell the helper's own input apart by its marker,
// and notice when Windows dropped a hook that was too slow.
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;
using MoPilot.ComputerUse.Core;

namespace MoPilot.ComputerUse;

sealed class Hooks : IGuard
{
    readonly UiThread ui;
    readonly Func<int, int, (double X, double Y)> toPoint;
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly GuardHealth health = new();
    readonly TakeoverFilter filter = new();
    readonly object gate = new();
    // the delegates must outlive the hooks: Windows calls them through these references
    readonly Native.HookProc keyboardProc;
    readonly Native.HookProc mouseProc;
    IntPtr keyboardHook, mouseHook;
    Func<bool> isActive = () => false;
    Action<PauseReason> onPause = _ => { };
    Func<GuardEvent, double, double, bool> landsOnMoPilot = (_, _, _) => false;
    Func<int, bool> isMoPilotPid = _ => false;
    InputOrigin? lastEscape;
    bool swallowingEscapeUp;
    // seconds on `clock`, NaN for never; written by the hook thread and the worker, read by the pipe thread
    double lastOwnAt = double.NaN, lastPersonAt = double.NaN, hookedAt;
    /// <summary>Pauses run here, one at a time, off the hook thread and never behind the thread pool's other work.</summary>
    readonly BlockingCollection<Action> pauses = new();

    /// <summary>`toPoint`: a physical pixel (what the hooks see) in the helper's point space.</summary>
    public Hooks(UiThread ui, Func<int, int, (double X, double Y)> toPoint)
    {
        this.ui = ui;
        this.toPoint = toPoint;
        keyboardProc = OnKeyboard;
        mouseProc = OnMouse;
        new Thread(() => { foreach (var a in pauses.GetConsumingEnumerable()) a(); }) { IsBackground = true, Name = "computer-use pauses" }.Start();
    }

    double Now => clock.Elapsed.TotalSeconds;

    public bool Installed
    {
        get { lock (gate) return keyboardHook != IntPtr.Zero && mouseHook != IntPtr.Zero && !health.Dropped(Now); }
    }

    public void Attach(Func<bool> isActive, Action<PauseReason> onPause, Func<GuardEvent, double, double, bool> landsOnMoPilot, Func<int, bool> isMoPilotPid)
    {
        this.isActive = isActive;
        this.onPause = onPause;
        this.landsOnMoPilot = landsOnMoPilot;
        this.isMoPilotPid = isMoPilotPid;
    }

    public bool Ensure()
    {
        lock (gate)
        {
            var dropped = health.Dropped(Now);
            if (keyboardHook != IntPtr.Zero && mouseHook != IntPtr.Zero && !dropped) return true;
            if (dropped) Program.Log("an input hook was dropped by Windows; installing it again");
        }
        return ui.Invoke(Install);
    }

    /// <summary>On the UI thread, whose message loop the hooks are called from.</summary>
    bool Install()
    {
        lock (gate)
        {
            Uninstall();
            var module = Native.GetModuleHandle(null);
            keyboardHook = Native.SetWindowsHookEx(Native.WH_KEYBOARD_LL, keyboardProc, module, 0);
            mouseHook = Native.SetWindowsHookEx(Native.WH_MOUSE_LL, mouseProc, module, 0);
            if (keyboardHook == IntPtr.Zero || mouseHook == IntPtr.Zero)
            {
                Program.Log($"cannot install the input hooks (error {Marshal.GetLastWin32Error()})");
                Uninstall();
                return false;
            }
            health.Reset();
            Volatile.Write(ref hookedAt, Now);
            return true;
        }
    }

    public void Uninstall()
    {
        lock (gate)
        {
            if (keyboardHook != IntPtr.Zero) Native.UnhookWindowsHookEx(keyboardHook);
            if (mouseHook != IntPtr.Zero) Native.UnhookWindowsHookEx(mouseHook);
            keyboardHook = mouseHook = IntPtr.Zero;
        }
    }

    /// <summary>Every event the helper sends goes through here first, so the hooks can be checked for seeing it.</summary>
    public void NoteSent(int count = 1)
    {
        var now = Now;
        Volatile.Write(ref lastOwnAt, now);
        for (var i = 0; i < count; i++) health.NoteSent(now);
    }

    public double UserIdleSeconds()
    {
        var info = new Native.LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf<Native.LASTINPUTINFO>() };
        var system = Native.GetLastInputInfo(ref info) ? (uint)Environment.TickCount - info.dwTime : 0u;
        var now = Now;
        static double? Since(double now, double at) => double.IsNaN(at) ? null : now - at;
        return Idle.UserIdle(system / 1000.0, Since(now, Volatile.Read(ref lastOwnAt)), Since(now, Volatile.Read(ref lastPersonAt)),
            now - Volatile.Read(ref hookedAt));
    }

    public string EscapeSender() => Core.EscapeSender.Of(lastEscape);

    // The callbacks decide only what must be decided at once (whether to swallow Esc); asking which app an event
    // lands on and pausing go to the thread pool, so a hook never runs long enough for Windows to drop it.
    IntPtr OnKeyboard(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode < 0) return Native.CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
        var k = Marshal.PtrToStructure<Native.KBDLLHOOKSTRUCT>(lParam);
        var origin = OwnInput.Classify(k.dwExtraInfo.ToUInt64(), (k.flags & Native.LLKHF_INJECTED) != 0);
        var msg = wParam.ToInt32();
        var down = msg is Native.WM_KEYDOWN or Native.WM_SYSKEYDOWN;
        if (origin == InputOrigin.Own) health.NoteSeen();
        else if (OwnInput.IgnoredKey(k.vkCode, origin)) return Native.CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
        else Volatile.Write(ref lastPersonAt, Now);
        var escape = k.vkCode == Keys.VkEscape;
        if (escape && swallowingEscapeUp)
        {
            // the held Esc's repeats and its release never reach the app either
            if (!down) swallowingEscapeUp = false;
            return 1;
        }
        // another program's keys never land on MoPilot while the agent is in control: only a person answers its cards
        if (!escape && GuardRules.DropsForeign(origin, isActive(), () => isMoPilotPid(ForegroundPid())))
            return 1;
        if (!down) return Native.CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
        if (escape) lastEscape = origin;
        var d = GuardRules.Decide(escape ? GuardEvent.Escape : GuardEvent.Key, origin, isActive());
        if (d.Pause is { } reason)
        {
            Program.Log($"{reason.Wire()}: key vk=0x{k.vkCode:x} flags=0x{k.flags:x} extra=0x{k.dwExtraInfo.ToUInt64():x} ({origin})");
            Later(reason, GuardEvent.Key, 0, 0);
        }
        if (d.Swallow)
        {
            swallowingEscapeUp = true;
            return 1;
        }
        return Native.CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
    }

    IntPtr OnMouse(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode < 0) return Native.CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
        var m = Marshal.PtrToStructure<Native.MSLLHOOKSTRUCT>(lParam);
        var origin = OwnInput.Classify(m.dwExtraInfo.ToUInt64(), (m.flags & Native.LLMHF_INJECTED) != 0);
        var msg = wParam.ToInt32();
        if (origin == InputOrigin.Own)
        {
            health.NoteSeen();
            if (msg == Native.WM_MOUSEMOVE) filter.NoteOwn(m.pt.X, m.pt.Y, Now);
            return Native.CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
        }
        PointerKind? kind = msg switch
        {
            Native.WM_MOUSEMOVE => PointerKind.Move,
            Native.WM_LBUTTONDOWN or Native.WM_RBUTTONDOWN or Native.WM_MBUTTONDOWN or Native.WM_XBUTTONDOWN => PointerKind.Button,
            Native.WM_MOUSEWHEEL or Native.WM_MOUSEHWHEEL => PointerKind.Wheel,
            _ => null,
        };
        var press = msg is not Native.WM_MOUSEMOVE;
        if (press && GuardRules.DropsForeign(origin, isActive(), () => isMoPilotPid(PidAt(m.pt))))
            return 1;
        if (kind is { } kd)
        {
            var takeover = filter.IsTakeover(new PointerSample(kd, m.pt.X, m.pt.Y, Now));
            if (takeover) Volatile.Write(ref lastPersonAt, Now);
            if (takeover && GuardRules.Decide(GuardEvent.Mouse, origin, isActive()).Pause is { } reason)
            {
                Program.Log($"{reason.Wire()}: mouse msg=0x{msg:x} at {m.pt.X},{m.pt.Y} flags=0x{m.flags:x} extra=0x{m.dwExtraInfo.ToUInt64():x} ({origin})");
                Later(reason, GuardEvent.Mouse, m.pt.X, m.pt.Y);
            }
        }
        return Native.CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
    }

    /// <summary>Pauses off the hook thread; a take-over that lands on MoPilot (a person answering the chat in control)
    /// does not pause. `x`, `y` are physical pixels.</summary>
    static int ForegroundPid() => (int)Native.PidOf(Native.GetForegroundWindow());

    /// <summary>The process of the top-level window under a physical point: cheap enough for a hook (no process is opened).</summary>
    static int PidAt(Native.POINT p)
    {
        var h = Native.WindowFromPoint(p);
        if (h == IntPtr.Zero) return 0;
        var root = Native.GetAncestor(h, Native.GA_ROOT);
        return (int)Native.PidOf(root == IntPtr.Zero ? h : root);
    }

    void Later(PauseReason reason, GuardEvent e, int x, int y) => pauses.Add(() =>
    {
        try
        {
            var (px, py) = toPoint(x, y);
            var d = GuardRules.SparingMoPilot(new GuardDecision(reason, false), () => landsOnMoPilot(e, px, py));
            if (d.Pause is { } r) onPause(r);
        }
        catch (Exception ex) when (ex is not OutOfMemoryException)
        {
            // an unanswerable question about where the event landed still pauses: erring that way only stops control
            Program.Log($"take-over check failed: {ex.Message}");
            onPause(reason);
        }
    });
}
