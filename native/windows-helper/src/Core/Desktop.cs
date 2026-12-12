// What the dispatcher needs from Windows (windows, UI Automation, capture, SendInput, the clipboard, the hooks), as
// interfaces: the helper implements them with Win32, and the core tests with fakes.
using System.Text.Json.Nodes;

namespace MoPilot.ComputerUse.Core;

public enum MouseButton { Left, Right, Middle }

public sealed record AppEntry(int Pid, string AppId, string Exe, string Name, bool Frontmost, bool Hidden);

public sealed record InstalledApp(string AppId, string Name, string DisplayName, string Path, bool Running, int? Pid);

/// <summary>An element as the tools see it: AX role, title, description, and its frame in points.</summary>
public sealed record ElementInfo(string? Role, string? Subrole, string? Title, string? Description, Rect? Frame)
{
    public bool IsPassword => Subrole == "AXSecureTextField";
}

public interface IElement
{
    ElementInfo Info { get; }
    bool Press();
    bool Focus();
}

public sealed record FocusedText(Target Target, ElementInfo Info, string? Value, int? SelectionStart, int? SelectionLength, bool Settable);

/// <summary>What InsertText did: nothing written, written with the caret after it, or written with the caret elsewhere.</summary>
public enum TextInsert { Rejected, Written, CaretUnplaced }

public sealed record CaptureRequest(
    long? DisplayId,
    Rect? Region,
    int MaxSide,
    int? MaxPixels,
    bool Jpeg,
    double Quality,
    IReadOnlyList<string>? IncludeIds,
    int? Pid,
    Func<Target, bool> Hide);

/// <summary>A capture: the encoded image, its pixel size, the display it covers (`Frame` in points) and, for a capture
/// of granted apps, which of them were asked for and which had a window in it.</summary>
public sealed record Shot(byte[] Image, int Width, int Height, long DisplayId, Rect Frame, IReadOnlyList<string>? Included, IReadOnlyList<string>? Shown);

public interface IGuard
{
    /// <summary>Whether the hooks are installed and still called.</summary>
    bool Installed { get; }
    /// <summary>Installs the hooks, or installs them again when Windows dropped them; false when they cannot be.</summary>
    bool Ensure();
    double UserIdleSeconds();
    string EscapeSender();
    /// <summary>Set by the dispatcher: whether control is active, what to do on a pause, whether an event lands on MoPilot,
    /// and whether a process is MoPilot's (asked from inside the hooks, so it must be cheap).</summary>
    void Attach(Func<bool> isActive, Action<PauseReason> onPause, Func<GuardEvent, double, double, bool> landsOnMoPilot, Func<int, bool> isMoPilotPid);
}

public interface IDesktop
{
    int SelfPid { get; }
    CoordinateSpace Space();
    (double X, double Y) Cursor();
    /// <summary>The app whose window is under a point (and, for a UWP frame, the app it hosts).</summary>
    IReadOnlyList<Target> TargetsAt(double x, double y);
    /// <summary>The app keystrokes would reach: the foreground window's.</summary>
    IReadOnlyList<Target> KeyboardTargets();
    Target? AppOf(int pid);
    int? FrontmostPid();
    /// <summary>The input desktop's name: "Default" normally, "Winlogon" for UAC's secure desktop and the sign-in
    /// screen; null when the helper may not even open it (which only a secure desktop does).</summary>
    string? InputDesktopName();
    bool FocusIsPassword();
    IReadOnlyList<AppEntry> RunningApps();
    InstalledApp? FindApp(string query);
    JsonObject OpenApp(string appId);
    JsonObject Snapshot(int pid, int maxDepth, int maxNodes);
    IElement? Element(int pid, string path);
    FocusedText? Focused();
    TextInsert InsertText(string text);
    Shot Capture(CaptureRequest request);
    void Move(double x, double y);
    void Button(MouseButton button, bool down, double x, double y);
    void Click(double x, double y, MouseButton button, int count, Mods mods);
    void Scroll(double x, double y, int dx, int dy, bool lines);
    void KeyEdge(KeyCombo combo, bool down);
    void Key(KeyCombo combo);
    void Type(string textElement);
    int SaveClipboard();
    bool RestoreClipboard(bool apply);
    IGuard Guard { get; }
}

/// <summary>One controller per user at a time, across every helper (each MoPilot profile launches its own).</summary>
public interface IDesktopLock
{
    /// <summary>Null on success, or who holds it.</summary>
    string? TryAcquire(string holder);
    void Release();
}
