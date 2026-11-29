// What the low-level keyboard and mouse hooks decide: whose input an event is (the helper's own, a person's, another
// program's), when it stops (Esc) or pauses (take-over) control, and whether the hooks are still being called.
namespace MoPilot.ComputerUse.Core;

public enum PauseReason { Escape, Takeover }

public static class PauseReasonWire
{
    public static string Wire(this PauseReason r) => r == PauseReason.Escape ? "escape" : "takeover";
}

public enum InputOrigin
{
    /// <summary>Sent by this helper (SendInput with OwnInput.Marker in dwExtraInfo).</summary>
    Own,
    /// <summary>From a device: a person at the keyboard or mouse (or a remote session's).</summary>
    Physical,
    /// <summary>Injected by another program. Windows does not say which, so an assistive tool, a remote-control app and
    /// a script look alike: it counts as a person for Esc and take-over (erring that way only ever stops control).</summary>
    Injected,
}

public static class OwnInput
{
    /// <summary>Stamped into dwExtraInfo of every event the helper sends ("MPil"). 32 bits: a low-level mouse hook is
    /// handed only the low half of a 64-bit value (seen on the Windows runner), so only those bits are compared.</summary>
    public const uint Marker = 0x4D50_696C;

    public static InputOrigin Classify(ulong extraInfo, bool injected) =>
        (uint)(extraInfo & 0xFFFF_FFFF) == Marker ? InputOrigin.Own : injected ? InputOrigin.Injected : InputOrigin.Physical;

    /// <summary>Virtual keys Windows leaves unassigned or reserved: no keyboard sends them and no app reads them as text,
    /// so another program injecting one (a keep-awake tool, as the CI runner has) is not a person taking over.</summary>
    public static bool Unassigned(uint vk) =>
        vk is 0x07 or 0x0A or 0x0B or 0x0E or 0x0F or (>= 0x3A and <= 0x40) or 0x5E or (>= 0x88 and <= 0x8F)
            or (>= 0x97 and <= 0x9F) or 0xB8 or 0xB9 or (>= 0xC1 and <= 0xDA) or 0xE0 or 0xE8 or 0xFF;

    /// <summary>A key event the guard leaves alone: an injected unassigned key. A physical one still takes over.</summary>
    public static bool IgnoredKey(uint vk, InputOrigin origin) => origin == InputOrigin.Injected && Unassigned(vk);
}

public enum GuardEvent { Escape, Key, Mouse }

public readonly record struct GuardDecision(PauseReason? Pause, bool Swallow)
{
    public static readonly GuardDecision None = new(null, false);
}

public static class GuardRules
{
    /// <summary>`active`: a controller holds the desktop and isn't paused. Only Esc is swallowed, so it never reaches
    /// the app the agent is in; anything else a person does goes through and hands the desktop back.</summary>
    public static GuardDecision Decide(GuardEvent e, InputOrigin origin, bool active)
    {
        if (!active || origin == InputOrigin.Own) return GuardDecision.None;
        return e == GuardEvent.Escape ? new(PauseReason.Escape, true) : new(PauseReason.Takeover, false);
    }

    /// <summary>Input another program injects onto MoPilot's own windows while the agent is in control is dropped, so
    /// only a person answers MoPilot's cards (the agent's shell could otherwise click Approve). A person's own input and
    /// any input while no agent is in control pass; an injected Esc is never dropped (it stops control).</summary>
    public static bool DropsForeign(InputOrigin origin, bool active, Func<bool> landsOnMoPilot) =>
        origin == InputOrigin.Injected && active && landsOnMoPilot();

    /// <summary>A take-over pause for input a person gives MoPilot itself (answering the chat in control) is dropped.</summary>
    public static GuardDecision SparingMoPilot(GuardDecision d, Func<bool> landsOnMoPilot) =>
        d.Pause == PauseReason.Takeover && landsOnMoPilot() ? d with { Pause = null } : d;
}

public enum PointerKind { Move, Button, Wheel }

public readonly record struct PointerSample(PointerKind Kind, double X, double Y, double Time);

/// <summary>Whether a pointer event is a person taking over: a button or the wheel always is; a move only once it has
/// gone more than a few points from where its burst started, and never when it is the echo of the helper's own move.</summary>
public sealed class TakeoverFilter
{
    public const double MoveThreshold = 8;
    public const double EchoTolerance = 2;
    public const double EchoWindowSeconds = 1.5;
    public const double BurstGapSeconds = 0.5;

    (double X, double Y, double T)? lastOwn;
    (double X, double Y, double Last)? burst;
    (double X, double Y)? lastSeen;

    public void NoteOwn(double x, double y, double time)
    {
        lastOwn = (x, y, time);
        burst = null;
        lastSeen = (x, y);
    }

    public bool IsTakeover(PointerSample s)
    {
        var prev = lastSeen;
        lastSeen = (s.X, s.Y);
        if (s.Kind != PointerKind.Move) return true;
        if (prev is { } p && p.X == s.X && p.Y == s.Y) return false;
        if (lastOwn is { } own && s.Time - own.T <= EchoWindowSeconds && Dist(own.X, own.Y, s.X, s.Y) <= EchoTolerance) return false;
        (double X, double Y) start = burst is { } b && s.Time - b.Last <= BurstGapSeconds ? (b.X, b.Y) : prev ?? (s.X, s.Y);
        burst = (start.X, start.Y, s.Time);
        return Dist(start.X, start.Y, s.X, s.Y) > MoveThreshold;
    }

    static double Dist(double ax, double ay, double bx, double by) => Math.Sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
}

/// <summary>Who sent the latest Esc, for `input.escape`: MoPilot's Esc-to-stop stops a turn for anything but "agent".</summary>
public static class EscapeSender
{
    public static string Of(InputOrigin? origin) => origin switch
    {
        InputOrigin.Own => "agent",
        InputOrigin.Physical => "person",
        _ => "unknown",
    };
}

/// <summary>Windows removes a low-level hook that is too slow, without telling it. The helper's own input always passes
/// through its hooks, so an own event the hooks never saw means they are gone: input stops until they are back.</summary>
public sealed class GuardHealth
{
    public const double SeenWithinSeconds = 1.0;
    readonly object gate = new();
    long sent;
    long seen;
    double oldestUnseenAt = double.NaN;

    public void NoteSent(double now)
    {
        lock (gate)
        {
            if (sent == seen) oldestUnseenAt = now;
            sent++;
        }
    }

    public void NoteSeen()
    {
        lock (gate)
        {
            if (seen < sent) seen++;
            if (seen == sent) oldestUnseenAt = double.NaN;
        }
    }

    /// <summary>An own event has gone unseen for longer than the hooks take: they were dropped.</summary>
    public bool Dropped(double now)
    {
        lock (gate) return sent > seen && now - oldestUnseenAt > SeenWithinSeconds;
    }

    /// <summary>The hooks were installed again: start counting afresh.</summary>
    public void Reset()
    {
        lock (gate)
        {
            sent = seen = 0;
            oldestUnseenAt = double.NaN;
        }
    }
}

public static class Idle
{
    /// <summary>Seconds since a person last used the keyboard or mouse: Windows' last-input clock, unless the helper's
    /// own input is what reset it, then the hooks' record of the person's last event (or since they were installed).</summary>
    public static double UserIdle(double systemIdle, double? sinceOwnInput, double? sincePersonInput, double sinceHooked)
    {
        if (sinceOwnInput is not { } own || systemIdle > own + 0.05) return systemIdle;
        return Math.Max(systemIdle, sincePersonInput ?? sinceHooked);
    }
}
