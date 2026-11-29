// The JSON-RPC errors the helper returns, with the stable reasons main switches on (as native/helper's HelperError).
namespace MoPilot.ComputerUse.Core;

/// <summary>A request that failed: `Code` and `Reason` match the macOS helper's, so main reads both helpers alike.</summary>
public sealed class HelperError : Exception
{
    public int Code { get; }
    public string Reason { get; }

    public HelperError(int code, string reason, string message) : base(message)
    {
        Code = code;
        Reason = reason;
    }

    public static HelperError InvalidParams(string m) => new(-32602, "invalid_params", m);
    public static HelperError MethodNotFound(string m) => new(-32601, "method_not_found", $"unknown method {m}");
    public static HelperError Refused(string why) => new(2, "target_refused", $"refused: target is {why}");
    public static readonly HelperError NotControlling = new(3, "not_controlling", "acquire control first");
    public static HelperError Paused(PauseReason r) => new(4, "paused", $"paused by the user ({r.Wire()}); resume first");
    public static HelperError LockBusy(string holder) => new(5, "lock_busy", $"the desktop is in use by {holder}");
    public static HelperError Aborted(string message = "aborted by the user") => new(6, "aborted", message);
    public static readonly HelperError Unauthorized = new(7, "unauthorized", "unauthorized");
    public static readonly HelperError GuardUnavailable = new(8, "guard_unavailable", "cannot watch for Esc and take-over; input is disabled");
    public static HelperError ElementGone(string id) => new(14, "element_gone", $"element {id} is gone; take a new screenshot");
    public static HelperError ElementChanged(string id, string now) =>
        new(18, "element_changed", $"element {id} is now {now}, not the element in the screenshot; take a new screenshot");
    /// <summary>A method the macOS helper has that the Windows one does not (yet): told apart from an unknown method, which
    /// main reads as an outdated helper.</summary>
    public static HelperError Unsupported(string method) => new(15, "unsupported", $"{method} is not available on Windows");
    public static HelperError NoWindows(string app) => new(16, "no_windows", $"{app} has no window on screen");
    public static HelperError CaptureFailed(string why) => new(17, "capture_failed", why);
    public static readonly HelperError StaleTurn = new(6, "aborted", "Stopped: the turn this request belongs to ended or was stopped");
    public static HelperError Internal(string m) => new(-32603, "internal", m);
}
