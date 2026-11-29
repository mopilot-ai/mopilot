// Newline-delimited JSON-RPC: the hello handshake, replies by id, errors with reasons, notifications and the peer check.
using System.Text;
using System.Text.Json.Nodes;

namespace MoPilot.ComputerUse.Core.Tests;

public class ProtocolTests
{
    const string Token = "0123456789abcdef0123456789abcdef";

    static List<JsonObject> Serve(string input, Handler handler, out bool authed, Action<RpcConnection>? configure = null)
    {
        var output = new MemoryStream();
        var conn = new RpcConnection(new MemoryStream(Encoding.UTF8.GetBytes(input)), output, Token, handler);
        configure?.Invoke(conn);
        authed = conn.Serve();
        return Encoding.UTF8.GetString(output.ToArray()).Split('\n', StringSplitOptions.RemoveEmptyEntries)
            .Select(l => (JsonObject)JsonNode.Parse(l)!).ToList();
    }

    static readonly Handler Echo = (method, p, turn, reply) =>
    {
        if (method == "fail") reply(null, HelperError.Refused("nope"));
        else reply(J.Obj(("method", method), ("turn", turn?.DeepClone()), ("p", p.DeepClone())), null);
    };

    [Fact]
    public void HelloThenRequestsWithIds()
    {
        var fired = 0;
        var lines = Serve(
            "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"hello\",\"params\":{\"token\":\"" + Token + "\"}}\n\n" +
            "{\"id\":\"b\",\"method\":\"ping\",\"turn\":{\"chat\":\"c\",\"turn\":1}}\n" +
            "{\"id\":3,\"method\":\"fail\"}\n" +
            "not json\n{\"id\":4}\n" +
            "{\"id\":5,\"method\":\"tail\"}",
            Echo, out var authed, c => c.OnAuthenticated += () => fired++);
        Assert.True(authed);
        Assert.Equal(1, fired);
        Assert.Equal(5, lines.Count);
        Assert.Equal(1, (int)lines[0]["id"]!);
        Assert.Equal("hello", (string)lines[0]["result"]!["method"]!);
        Assert.Equal("b", (string)lines[1]["id"]!);
        Assert.Equal("c", (string)lines[1]["result"]!["turn"]!["chat"]!);
        Assert.Equal("target_refused", (string)lines[2]["error"]!["data"]!["reason"]!);
        Assert.Equal(2, (int)lines[2]["error"]!["code"]!);
        Assert.Equal(-32700, (int)lines[3]["error"]!["code"]!);
        Assert.Null(lines[3]["id"]);
        Assert.Equal(-32700, (int)lines[4]["error"]!["code"]!);
    }

    [Theory]
    [InlineData("{\"id\":1,\"method\":\"ping\"}\n")]
    [InlineData("{\"id\":1,\"method\":\"hello\",\"params\":{\"token\":\"wrong\"}}\n")]
    [InlineData("{\"id\":1,\"method\":\"hello\"}\n")]
    public void AnythingButAGoodHelloEndsTheConnection(string first)
    {
        var lines = Serve(first + "{\"id\":2,\"method\":\"ping\"}\n", Echo, out var authed);
        Assert.False(authed);
        Assert.Single(lines);
        Assert.Equal("unauthorized", (string)lines[0]["error"]!["data"]!["reason"]!);
    }

    [Fact]
    public void ARequestSplitAcrossReadsIsOneLine()
    {
        var hello = "{\"id\":1,\"method\":\"hello\",\"params\":{\"token\":\"" + Token + "\"}}\n";
        var big = "{\"id\":2,\"method\":\"x\",\"params\":{\"s\":\"" + new string('a', 200_000) + "\"}}\n";
        var lines = Serve(hello + big, Echo, out _);
        Assert.Equal(200_000, ((string)lines[1]["result"]!["p"]!["s"]!).Length);
    }

    [Fact]
    public void Notifications()
    {
        var output = new MemoryStream();
        var conn = new RpcConnection(new MemoryStream(), output, Token, Echo);
        conn.Notify("control.paused", J.Obj(("reason", "escape")));
        var msg = JsonNode.Parse(Encoding.UTF8.GetString(output.ToArray()).Trim())!;
        Assert.Equal("control.paused", (string)msg["method"]!);
        Assert.Null(msg["id"]);
        Assert.Equal("escape", (string)msg["params"]!["reason"]!);
    }

    [Fact]
    public void AClosedStreamEndsQuietly()
    {
        var input = new MemoryStream();
        input.Dispose();
        var output = new MemoryStream();
        output.Dispose();
        var conn = new RpcConnection(input, output, Token, Echo);
        Assert.False(conn.Serve());
        conn.Notify("x", new JsonObject());
    }

    [Fact]
    public void PeerAndToken()
    {
        Assert.Null(Peer.Reject(5, 5, false));
        Assert.Equal("no client pid", Peer.Reject(null, 5, false));
        Assert.Contains("not the registered", Peer.Reject(6, 5, false));
        Assert.Equal("another connection is active", Peer.Reject(5, 5, true));
        Assert.True(Peer.TokensEqual(Token, Token));
        Assert.False(Peer.TokensEqual(Token, Token + "x"));
        Assert.False(Peer.TokensEqual("", ""));
        Assert.False(Peer.TokensEqual(Token[..^1] + "X", Token));
    }
}
