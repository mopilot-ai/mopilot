// Typed reads of JSON-RPC params, as lenient as the macOS helper's (a number where an int is wanted, never a boolean).
using System.Text.Json;
using System.Text.Json.Nodes;

namespace MoPilot.ComputerUse.Core;

public static class J
{
    static JsonValue? Value(JsonNode? n) => n as JsonValue;

    public static double? Num(JsonNode? n)
    {
        var v = Value(n);
        if (v is null || v.GetValueKind() != JsonValueKind.Number) return null;
        // parsed JSON reads as any number type; a value built in memory only as the type it was made from
        if (v.TryGetValue<double>(out var d)) return d;
        if (v.TryGetValue<long>(out var l)) return l;
        if (v.TryGetValue<int>(out var i)) return i;
        if (v.TryGetValue<decimal>(out var m)) return (double)m;
        return v.TryGetValue<float>(out var f) ? f : null;
    }

    /// <summary>A JSON number as an int (truncated toward zero), clamped to int's range; null for anything else.</summary>
    public static int? Int(JsonNode? n)
    {
        var d = Num(n);
        if (d is null || double.IsNaN(d.Value)) return null;
        return (int)Math.Clamp(Math.Truncate(d.Value), int.MinValue, int.MaxValue);
    }

    public static string? Str(JsonNode? n)
    {
        var v = Value(n);
        return v is not null && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : null;
    }

    public static bool? Bool(JsonNode? n)
    {
        var v = Value(n);
        if (v is null) return null;
        return v.GetValueKind() switch { JsonValueKind.True => true, JsonValueKind.False => false, _ => null };
    }

    /// <summary>The strings of a JSON array (other items skipped); null when `n` is not an array.</summary>
    public static List<string>? Strs(JsonNode? n) =>
        n is JsonArray a ? a.Select(Str).Where(s => s is not null).Select(s => s!).ToList() : null;

    public static JsonObject Obj(params (string Key, JsonNode? Value)[] items)
    {
        var o = new JsonObject();
        foreach (var (k, v) in items) o[k] = v;
        return o;
    }

    public static JsonArray Arr(IEnumerable<JsonNode?> items)
    {
        var a = new JsonArray();
        foreach (var i in items) a.Add(i);
        return a;
    }
}
