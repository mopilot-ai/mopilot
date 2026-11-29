// The launch config main writes for the helper (pipe, token, main's pid, extra deny ids): read once, then deleted.
using System.Text.Json;
using System.Text.Json.Nodes;

namespace MoPilot.ComputerUse.Core;

public sealed record LaunchConfig(string Socket, string Token, int MainPid, IReadOnlyList<string> DenyBundleIds)
{
    public const string PipePrefix = @"\\.\pipe\";

    /// <summary>The pipe's name without the `\\.\pipe\` prefix, as NamedPipeServerStream takes it.</summary>
    public string PipeName => Socket[PipePrefix.Length..];

    /// <summary>Parses and checks a config: a local named pipe, a token of at least 32 characters, a plausible pid.</summary>
    public static LaunchConfig Parse(string json)
    {
        JsonObject o;
        try
        {
            o = JsonNode.Parse(json) as JsonObject ?? throw new FormatException("launch config is not an object");
        }
        catch (JsonException e)
        {
            throw new FormatException($"launch config is not JSON: {e.Message}");
        }
        var socket = J.Str(o["socket"]) ?? throw new FormatException("socket is required");
        var token = J.Str(o["token"]) ?? throw new FormatException("token is required");
        var pid = J.Int(o["mainPid"]) ?? throw new FormatException("mainPid is required");
        if (!socket.StartsWith(PipePrefix, StringComparison.Ordinal) || socket.Length <= PipePrefix.Length)
            throw new FormatException(@"socket must be a local named pipe (\\.\pipe\<name>)");
        var name = socket[PipePrefix.Length..];
        if (name.Length > 200 || name.Contains('\\') || name.Contains('/')) throw new FormatException("bad pipe name");
        if (token.Length < 32) throw new FormatException("token too short");
        if (pid <= 4) throw new FormatException("bad main pid");
        return new LaunchConfig(socket, token, pid, J.Strs(o["denyBundleIds"]) ?? []);
    }

    /// <summary>Reads the config at `path` and deletes it, so the token is never left on disk or put in argv.</summary>
    public static LaunchConfig Load(string path)
    {
        var text = File.ReadAllText(path);
        try { File.Delete(path); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        return Parse(text);
    }
}
