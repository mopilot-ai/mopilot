// The (chat, turn) token on each request: a revoked turn's requests are refused except those that give the desktop
// back, and the desktop lock is granted per token (a port of native/helper's TurnTokens.swift).
using System.Text.Json.Nodes;

namespace MoPilot.ComputerUse.Core;

public sealed record TurnToken(string Chat, string? Thread, long Turn)
{
    /// <summary>The token in a request's `turn` field; null when there is none or it is malformed.</summary>
    public static TurnToken? From(JsonNode? value)
    {
        if (value is not JsonObject o || J.Str(o["chat"]) is not { Length: > 0 } chat || Number(o["turn"]) is not { } n) return null;
        var thread = J.Str(o["thread"]);
        return new TurnToken(chat, string.IsNullOrEmpty(thread) ? null : thread, n);
    }

    /// <summary>A JSON integer, never a boolean or a fraction.</summary>
    public static long? Number(JsonNode? v)
    {
        if (J.Num(v) is not { } d) return null;
        return d == Math.Floor(d) && Math.Abs(d) < 9e15 ? (long)d : null;
    }
}

public sealed class TurnGate
{
    /// <summary>Requests that give the desktop back or only talk to the helper: they run for a revoked turn too. Keep in
    /// step with GIVES_BACK in electron/capabilities/computerContract.cjs.</summary>
    public static readonly IReadOnlySet<string> GivesBack = new HashSet<string>
    {
        "control.release", "input.release", "glow.stop", "pasteboard.restore", "app.cancel", "turn.revoke", "apps.restore",
        "hello", "ping", "shutdown",
    };

    readonly object gate = new();
    readonly Dictionary<string, long> revoked = new();
    readonly Dictionary<(string Chat, string Thread), long> revokedThreads = new();
    TurnToken? holder;

    public bool Admits(string method, TurnToken? token)
    {
        if (token is null || GivesBack.Contains(method)) return true;
        lock (gate) return IsCurrent(token);
    }

    public void Granted(TurnToken? token)
    {
        lock (gate) holder = token;
    }

    public void Released()
    {
        lock (gate) holder = null;
    }

    public TurnToken? LockHolder
    {
        get { lock (gate) return holder; }
    }

    /// <summary>Revokes the chat's turns up to `turn` (with `thread`, only that thread's). True when the desktop lock was
    /// held for one of them: the caller lets go of it.</summary>
    public bool Revoke(string chat, string? thread, long turn)
    {
        lock (gate)
        {
            if (thread is not null)
            {
                var key = (chat, thread);
                revokedThreads[key] = Math.Max(revokedThreads.TryGetValue(key, out var t) ? t : long.MinValue, turn);
            }
            else
            {
                revoked[chat] = Math.Max(revoked.TryGetValue(chat, out var t) ? t : long.MinValue, turn);
                foreach (var k in revokedThreads.Where(kv => kv.Key.Chat == chat && kv.Value <= turn).Select(kv => kv.Key).ToList())
                    revokedThreads.Remove(k);
            }
            if (holder is null || IsCurrent(holder)) return false;
            holder = null;
            return true;
        }
    }

    bool IsCurrent(TurnToken t)
    {
        if (revoked.TryGetValue(t.Chat, out var through) && t.Turn <= through) return false;
        if (t.Thread is null || !revokedThreads.TryGetValue((t.Chat, t.Thread), out var thr)) return true;
        return t.Turn > thr;
    }
}
