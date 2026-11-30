// The hard floor on Windows: which apps the helper never touches or shows (the deny list), which ones are MoPilot, and
// the tier each app gets (browsers view only, terminals and IDEs click only), keyed on Windows app ids.
using System.Reflection;
using System.Text.Json.Nodes;

namespace MoPilot.ComputerUse.Core;

/// <summary>A process an event would reach. `AppId` is a packaged app's user model id, else the lowercase exe name;
/// `Exe` is the lowercase exe file name either way. `Elevated`: it runs at a higher integrity level than the helper,
/// so Windows drops the helper's input to it (UIPI) without saying so.</summary>
public sealed record Target(int? Pid, string? AppId, string? Exe = null, string? Name = null, bool Elevated = false)
{
    public IEnumerable<string> Ids()
    {
        if (!string.IsNullOrEmpty(AppId)) yield return AppId;
        if (!string.IsNullOrEmpty(Exe) && !string.Equals(Exe, AppId, StringComparison.OrdinalIgnoreCase)) yield return Exe;
    }

    public string Label => Name ?? AppId ?? Exe ?? "unknown";
}

/// <summary>An app id pattern: exact, or a prefix when it ends in `*` (main's macOS-style `com.example.*` too).</summary>
public static class AppIds
{
    public static bool Matches(string pattern, string? id)
    {
        if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(pattern)) return false;
        if (pattern.EndsWith('*')) return id.StartsWith(pattern[..^1], StringComparison.OrdinalIgnoreCase);
        return string.Equals(id, pattern, StringComparison.OrdinalIgnoreCase);
    }

    public static bool AnyMatch(IEnumerable<string> patterns, Target t) => patterns.Any(p => t.Ids().Any(id => Matches(p, id)));
}

public sealed record DenyRule(string Pattern, string Reason, bool HideFromCapture = true);

/// <summary>The shared Windows app table (shared/computerWindowsApps.json), embedded at build so main and the helper
/// read the same ids.</summary>
public static class WindowsApps
{
    static readonly Lazy<JsonObject> Table = new(() =>
    {
        using var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("computerWindowsApps.json")
            ?? throw new InvalidOperationException("computerWindowsApps.json is not embedded");
        using var r = new StreamReader(s);
        return (JsonObject)JsonNode.Parse(r.ReadToEnd())!;
    });

    public static IReadOnlyList<DenyRule> Deny { get; } =
        ((JsonArray)Table.Value["deny"]!).Select(n => new DenyRule(J.Str(n!["pattern"])!, J.Str(n["reason"])!)).ToList();

    public static IReadOnlyList<string> Read { get; } = J.Strs(Table.Value["read"])!;
    public static IReadOnlyList<string> Click { get; } = J.Strs(Table.Value["click"])!;
}

public sealed class DenyList
{
    public IReadOnlyList<DenyRule> Rules { get; }

    /// <summary>The built-in floor plus main's `extra` ids (it can add rules, never remove the built-in ones).</summary>
    public DenyList(IEnumerable<string>? extra = null)
    {
        var rules = new List<DenyRule>(WindowsApps.Deny);
        foreach (var id in extra ?? [])
        {
            if (string.IsNullOrWhiteSpace(id) || rules.Any(r => string.Equals(r.Pattern, id, StringComparison.OrdinalIgnoreCase))) continue;
            rules.Add(new DenyRule(id, "blocked by MoPilot"));
        }
        Rules = rules;
    }

    public DenyRule? RuleFor(Target t) => Rules.FirstOrDefault(r => t.Ids().Any(id => AppIds.Matches(r.Pattern, id)));
    public DenyRule? RuleFor(string? id) => RuleFor(new Target(null, id));
}

public abstract record Verdict
{
    public sealed record Allowed : Verdict;
    public sealed record Refused(string Why) : Verdict;
    public static readonly Verdict Ok = new Allowed();
}

public sealed class TargetPolicy
{
    /// <summary>MoPilot's main process and the helper itself, whatever their exe (a development build runs as electron.exe).</summary>
    public IReadOnlySet<int> ProtectedPids { get; }
    public DenyList Deny { get; }

    public TargetPolicy(IEnumerable<int> protectedPids, DenyList deny)
    {
        ProtectedPids = new HashSet<int>(protectedPids);
        Deny = deny;
    }

    public TargetPolicy WithDeny(DenyList deny) => new(ProtectedPids, deny);

    /// <summary>Every candidate must pass; none at all is refused (an event whose target can't be named isn't sent).</summary>
    public Verdict Check(IReadOnlyList<Target> targets)
    {
        if (targets.Count == 0) return new Verdict.Refused("target unknown");
        foreach (var t in targets)
        {
            if (t.Pid is not > 0) return new Verdict.Refused("target unknown");
            if (ProtectedPids.Contains(t.Pid.Value)) return new Verdict.Refused("MoPilot");
            if (Deny.RuleFor(t) is { } rule) return new Verdict.Refused(rule.Reason);
        }
        return Verdict.Ok;
    }

    /// <summary>Check, and for input also an elevated target: Windows would drop the input silently, so it is refused
    /// and said, never sent and retried.</summary>
    public Verdict CheckInput(IReadOnlyList<Target> targets)
    {
        var v = Check(targets);
        if (v is Verdict.Refused) return v;
        return targets.Any(t => t.Elevated)
            ? new Verdict.Refused("an app running as administrator (MoPilot's input cannot reach it)")
            : Verdict.Ok;
    }

    public bool IsMoPilot(Target t) => (t.Pid is { } p && ProtectedPids.Contains(p)) || Deny.RuleFor(t)?.Reason == "MoPilot";

    /// <summary>Kept out of screenshots: MoPilot, every deny rule, and a process the helper could not even name (another
    /// user's, a protected one), since no rule can be checked for it.</summary>
    public bool HiddenFromCapture(Target t) => IsMoPilot(t) || !t.Ids().Any() || (Deny.RuleFor(t)?.HideFromCapture ?? false);
}

public static class Grants
{
    /// <summary>Main's per-call app grant: when `ids` is given, every target must be one of those apps.</summary>
    public static Verdict Restrict(IReadOnlyList<Target> targets, IReadOnlyList<string>? ids)
    {
        if (ids is null) return Verdict.Ok;
        if (targets.Count == 0) return new Verdict.Refused("target unknown");
        foreach (var t in targets)
            if (!t.Ids().Any(id => ids.Any(g => string.Equals(g, id, StringComparison.OrdinalIgnoreCase))))
                return new Verdict.Refused($"not approved ({t.Label})");
        return Verdict.Ok;
    }
}

public enum Tier { Read, Click, Full }

/// <summary>What an input call does, for the tier check.</summary>
public enum InputKind { LeftClick, Scroll, Move, Press, Focus, OtherClick, Drag, Button, Key, Type, Paste, Insert }

public static class Tiers
{
    /// <summary>The tier an app gets whatever the user grants (main holds the same table, desktopPolicy.cjs tierOf).</summary>
    public static Tier Of(Target t) =>
        AppIds.AnyMatch(WindowsApps.Read, t) ? Tier.Read : AppIds.AnyMatch(WindowsApps.Click, t) ? Tier.Click : Tier.Full;

    public static bool Allows(Tier tier, InputKind kind) => tier switch
    {
        Tier.Full => true,
        Tier.Click => kind is InputKind.LeftClick or InputKind.Scroll or InputKind.Move or InputKind.Press or InputKind.Focus,
        _ => false,
    };

    /// <summary>The first target whose tier does not allow `kind`, as a refusal; Ok when all do.</summary>
    public static Verdict Check(IReadOnlyList<Target> targets, InputKind kind)
    {
        foreach (var t in targets)
        {
            var tier = Of(t);
            if (!Allows(tier, kind))
                return new Verdict.Refused(tier == Tier.Read
                    ? $"{t.Label}, which is view only (a browser: use the browser tools)"
                    : $"{t.Label}, which allows clicks and scrolling only (typing there can run code)");
        }
        return Verdict.Ok;
    }
}
