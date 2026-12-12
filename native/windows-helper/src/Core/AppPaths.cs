// The registry's App Paths lookup (how Windows' Run box finds winword or chrome), apart from the registry itself.
// Ported from Orca's Windows provider (Resolve-OrcaLaunchExecutable), MIT, Lovecast Inc.: see Orca.NOTICE.
namespace MoPilot.ComputerUse.Core;

public static class AppPaths
{
    public const string Key = @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths";

    /// <summary>The exe registered for `query` ("winword" or "winword.exe"), or null. `values` gives the default values
    /// of that subkey of Key, the user's hive first. Only a bare name is looked up, and only a full path to an exe that
    /// `exists` is taken.</summary>
    public static string? Resolve(string query, Func<string, IEnumerable<string?>> values, Func<string, bool> exists)
    {
        var name = query.Trim();
        if (name.Length == 0 || name.IndexOfAny(['\\', '/', ':']) >= 0) return null;
        if (!name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) name += ".exe";
        // a registry key's name holds 255 characters; asking for a longer one throws
        if (name.Length > 255) return null;
        foreach (var value in values(name))
        {
            var path = Environment.ExpandEnvironmentVariables((value ?? "").Trim().Trim('"'));
            var full = path.StartsWith(@"\\", StringComparison.Ordinal) || (path.Length > 2 && path[1] == ':');
            if (full && path.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && exists(path)) return path;
        }
        return null;
    }
}
