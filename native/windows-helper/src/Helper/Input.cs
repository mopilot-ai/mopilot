// SendInput for the helper's mouse and keyboard events, each stamped with the marker the hooks tell its own input
// apart by, timed as a person's (the pointer arrives before the button goes down, and the button is held a moment).
using System.Runtime.InteropServices;
using MoPilot.ComputerUse.Core;

namespace MoPilot.ComputerUse;

sealed class Input
{
    readonly Hooks hooks;
    readonly Func<CoordinateSpace> space;
    static readonly UIntPtr Marker = new(OwnInput.Marker);

    public Input(Hooks hooks, Func<CoordinateSpace> space)
    {
        this.hooks = hooks;
        this.space = space;
    }

    void Send(params Native.INPUT[] inputs)
    {
        hooks.NoteSent(inputs.Length);
        var sent = Native.SendInput((uint)inputs.Length, inputs, Marshal.SizeOf<Native.INPUT>());
        if (sent != inputs.Length) throw HelperError.Internal($"SendInput sent {sent} of {inputs.Length} events (error {Marshal.GetLastWin32Error()})");
    }

    static Native.INPUT Mouse(int dx, int dy, uint flags, uint data = 0) => new()
    {
        type = Native.INPUT_MOUSE,
        u = new Native.InputUnion { mi = new Native.MOUSEINPUT { dx = dx, dy = dy, dwFlags = flags, mouseData = data, dwExtraInfo = Marker } },
    };

    static Native.INPUT Key(ushort vk, bool down, bool extended = false) => new()
    {
        type = Native.INPUT_KEYBOARD,
        u = new Native.InputUnion
        {
            ki = new Native.KEYBDINPUT
            {
                wVk = vk,
                wScan = (ushort)Native.MapVirtualKey(vk, 0),
                dwFlags = (down ? 0 : Native.KEYEVENTF_KEYUP) | (extended ? Native.KEYEVENTF_EXTENDEDKEY : 0),
                dwExtraInfo = Marker,
            },
        },
    };

    static Native.INPUT Unicode(char c, bool down) => new()
    {
        type = Native.INPUT_KEYBOARD,
        u = new Native.InputUnion
        {
            ki = new Native.KEYBDINPUT { wScan = c, dwFlags = Native.KEYEVENTF_UNICODE | (down ? 0 : Native.KEYEVENTF_KEYUP), dwExtraInfo = Marker },
        },
    };

    Native.INPUT MoveTo(double x, double y)
    {
        var (px, py) = space().ToPhysical(x, y);
        var vd = new Rect(Native.GetSystemMetrics(Native.SM_XVIRTUALSCREEN), Native.GetSystemMetrics(Native.SM_YVIRTUALSCREEN),
            Native.GetSystemMetrics(Native.SM_CXVIRTUALSCREEN), Native.GetSystemMetrics(Native.SM_CYVIRTUALSCREEN));
        var (ax, ay) = CoordinateSpace.Absolute(px, py, vd);
        return Mouse(ax, ay, Native.MOUSEEVENTF_MOVE | Native.MOUSEEVENTF_ABSOLUTE | Native.MOUSEEVENTF_VIRTUALDESK);
    }

    public void Move(double x, double y) => Send(MoveTo(x, y));

    static (uint Down, uint Up) Flags(MouseButton b) => b switch
    {
        MouseButton.Right => (Native.MOUSEEVENTF_RIGHTDOWN, Native.MOUSEEVENTF_RIGHTUP),
        MouseButton.Middle => (Native.MOUSEEVENTF_MIDDLEDOWN, Native.MOUSEEVENTF_MIDDLEUP),
        _ => (Native.MOUSEEVENTF_LEFTDOWN, Native.MOUSEEVENTF_LEFTUP),
    };

    public void Button(MouseButton b, bool down, double x, double y)
    {
        var (d, u) = Flags(b);
        Send(MoveTo(x, y), Mouse(0, 0, down ? d : u));
        lock (heldKeys)
        {
            if (down) heldButtons.Add(b);
            else heldButtons.Remove(b);
        }
    }

    void Mods(Mods mods, bool down)
    {
        var vks = Keys.ModifierVks(mods);
        foreach (var vk in down ? vks : vks.Reverse()) Send(Key(vk, down));
    }

    /// <summary>MOPILOT_CU_DEBUG=1: each click says where the pointer went and what is under it (the Windows lane's tests).</summary>
    static readonly bool Debug = Environment.GetEnvironmentVariable("MOPILOT_CU_DEBUG") == "1";

    public void Click(double x, double y, MouseButton b, int count, Mods mods)
    {
        var (d, u) = Flags(b);
        Send(MoveTo(x, y));
        Thread.Sleep(30);
        if (Debug)
        {
            Native.GetCursorPos(out var at);
            var under = Native.WindowFromPoint(at);
            Program.Log($"click at {x},{y}: pointer {at.X},{at.Y}, under {under} ({Native.ClassOf(under)}, pid {Native.PidOf(under)}), " +
                $"foreground {Native.GetForegroundWindow()} (pid {Native.PidOf(Native.GetForegroundWindow())})");
        }
        Mods(mods, true);
        try
        {
            for (var i = 0; i < count; i++)
            {
                if (i > 0) Thread.Sleep(60);
                Send(Mouse(0, 0, d));
                Thread.Sleep(40);
                Send(Mouse(0, 0, u));
            }
        }
        finally { Mods(mods, false); }
    }

    public void Scroll(double x, double y, int dx, int dy, bool lines)
    {
        Send(MoveTo(x, y));
        Thread.Sleep(30);
        var (h, v) = Wheel.Deltas(dx, dy, lines);
        if (v != 0) Send(Mouse(0, 0, Native.MOUSEEVENTF_WHEEL, unchecked((uint)v)));
        if (h != 0) Send(Mouse(0, 0, Native.MOUSEEVENTF_HWHEEL, unchecked((uint)h)));
    }

    public void KeyEdge(KeyCombo c, bool down)
    {
        lock (heldKeys)
        {
            if (down) heldKeys.Add(c);
            else heldKeys.Remove(c);
        }
        if (down)
        {
            Mods(c.Mods, true);
            Send(Key(c.Vk, true, c.Extended));
        }
        else
        {
            Send(Key(c.Vk, false, c.Extended));
            Mods(c.Mods, false);
        }
    }

    public void Press(KeyCombo c)
    {
        KeyEdge(c, true);
        Thread.Sleep(10);
        KeyEdge(c, false);
    }

    /// <summary>Keys and buttons the helper put down and has not let go of (input.key holdMs, input.button).</summary>
    readonly HashSet<KeyCombo> heldKeys = [];
    readonly HashSet<MouseButton> heldButtons = [];

    /// <summary>Lets go of what the helper is still holding, before it exits (a held key whose call never reached its
    /// `finally`). A key or button a person holds is left alone.</summary>
    public void ReleaseHeld()
    {
        KeyCombo[] keys;
        MouseButton[] buttons;
        lock (heldKeys)
        {
            keys = [.. heldKeys];
            buttons = [.. heldButtons];
        }
        foreach (var k in keys) KeyEdge(k, false);
        foreach (var b in buttons) Send(Mouse(0, 0, Flags(b).Up));
    }

    /// <summary>One character as typed text (a newline as Return, a tab as Tab), whatever the keyboard layout.</summary>
    public void Type(string element)
    {
        if (element is "\n" or "\r\n" or "\r") { Press(new KeyCombo(0x0D, Core.Mods.None, false)); return; }
        if (element == "\t") { Press(new KeyCombo(0x09, Core.Mods.None, false)); return; }
        var inputs = new List<Native.INPUT>();
        foreach (var c in element) inputs.Add(Unicode(c, true));
        foreach (var c in element) inputs.Add(Unicode(c, false));
        Send([.. inputs]);
    }
}
