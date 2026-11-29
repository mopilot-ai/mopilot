// Newline-delimited JSON-RPC 2.0 over one stream: the first message must be `hello` with the launch token, replies
// carry the request's id, and errors carry `data.reason`, exactly as the macOS helper's Server.swift speaks it.
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace MoPilot.ComputerUse.Core;

public delegate void Reply(JsonNode? result, HelperError? error);

/// <summary>Handles one request: `turn` is the request's token field as sent. It calls `reply` once, now or later.</summary>
public delegate void Handler(string method, JsonObject @params, JsonNode? turn, Reply reply);

public static class Peer
{
    /// <summary>A connection is accepted only from main's pid, and one at a time.</summary>
    public static string? Reject(int? clientPid, int expectedPid, bool busy)
    {
        if (clientPid is null) return "no client pid";
        if (clientPid != expectedPid) return $"pid {clientPid} is not the registered main pid";
        return busy ? "another connection is active" : null;
    }

    /// <summary>Constant-time comparison of the launch token; an empty one never matches.</summary>
    public static bool TokensEqual(string a, string b)
    {
        var x = Encoding.UTF8.GetBytes(a);
        var y = Encoding.UTF8.GetBytes(b);
        // the token's length is not secret; its bytes are compared in constant time
        return x.Length > 0 && x.Length == y.Length && CryptographicOperations.FixedTimeEquals(x, y);
    }
}

/// <summary>One connection: reads lines from `input`, writes replies and notifications to `output`.</summary>
public sealed class RpcConnection
{
    readonly Stream input;
    readonly Stream output;
    readonly string token;
    readonly Handler handler;
    readonly object writeLock = new();
    public bool Authenticated { get; private set; }
    public event Action? OnAuthenticated;

    public RpcConnection(Stream input, Stream output, string token, Handler handler)
    {
        this.input = input;
        this.output = output;
        this.token = token;
        this.handler = handler;
    }

    /// <summary>Serves until the stream ends or the first message is not a good hello; returns whether it authenticated.</summary>
    public bool Serve()
    {
        var buffer = new List<byte>();
        var chunk = new byte[65536];
        while (true)
        {
            int n;
            try { n = input.Read(chunk, 0, chunk.Length); }
            catch (IOException) { break; }
            catch (ObjectDisposedException) { break; }
            if (n <= 0) break;
            var start = 0;
            for (var i = 0; i < n; i++)
            {
                if (chunk[i] != (byte)'\n') continue;
                buffer.AddRange(new ArraySegment<byte>(chunk, start, i - start));
                start = i + 1;
                var line = buffer.ToArray();
                buffer.Clear();
                if (line.Length == 0) continue;
                if (!Handle(line)) return Authenticated;
            }
            buffer.AddRange(new ArraySegment<byte>(chunk, start, n - start));
        }
        return Authenticated;
    }

    /// <summary>False when the connection must end (a first message that is not a good hello).</summary>
    bool Handle(byte[] line)
    {
        JsonObject? msg = null;
        try { msg = JsonNode.Parse(line) as JsonObject; } catch (System.Text.Json.JsonException) { }
        var method = msg is null ? null : J.Str(msg["method"]);
        if (msg is null || method is null)
        {
            Send(J.Obj(("jsonrpc", "2.0"), ("id", null), ("error", J.Obj(("code", -32700), ("message", "parse error")))));
            return true;
        }
        var id = msg["id"]?.DeepClone();
        var p = msg["params"] as JsonObject ?? new JsonObject();
        if (!Authenticated)
        {
            if (method != "hello" || J.Str(p["token"]) is not { } t || !Peer.TokensEqual(t, token))
            {
                Respond(id, null, HelperError.Unauthorized);
                return false;
            }
            Authenticated = true;
            OnAuthenticated?.Invoke();
        }
        var turn = msg["turn"]?.DeepClone();
        handler(method, (JsonObject)p.DeepClone(), turn, (result, error) => Respond(id, result, error));
        return true;
    }

    void Respond(JsonNode? id, JsonNode? result, HelperError? error)
    {
        var reply = new JsonObject { ["jsonrpc"] = "2.0", ["id"] = id?.DeepClone() };
        if (error is not null)
            reply["error"] = J.Obj(("code", error.Code), ("message", error.Message), ("data", J.Obj(("reason", error.Reason))));
        else
            reply["result"] = result?.DeepClone() ?? new JsonObject();
        Send(reply);
    }

    public void Notify(string method, JsonObject @params) =>
        Send(J.Obj(("jsonrpc", "2.0"), ("method", method), ("params", @params.DeepClone())));

    void Send(JsonObject obj)
    {
        var bytes = Encoding.UTF8.GetBytes(obj.ToJsonString() + "\n");
        lock (writeLock)
        {
            try
            {
                output.Write(bytes, 0, bytes.Length);
                output.Flush();
            }
            catch (IOException) { }
            catch (ObjectDisposedException) { }
        }
    }
}
