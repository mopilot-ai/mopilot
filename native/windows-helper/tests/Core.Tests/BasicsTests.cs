// Keys, coordinates and DPI, wheel deltas, roles, the launch config, turn tokens and JSON reads.
using System.Text.Json.Nodes;

namespace MoPilot.ComputerUse.Core.Tests;

public class KeysTests
{
    [Theory]
    [InlineData("cmd+v", 0x56, Mods.Ctrl)]
    [InlineData("ctrl+shift+t", 0x54, Mods.Ctrl | Mods.Shift)]
    [InlineData("Return", 0x0D, Mods.None)]
    [InlineData("alt+f4", 0x73, Mods.Alt)]
    [InlineData("f12", 0x7B, Mods.None)]
    [InlineData("win+e", 0x45, Mods.Win)]
    [InlineData("option+left", 0x25, Mods.Alt)]
    [InlineData("ctrl++", 0xBB, Mods.Ctrl)]
    [InlineData("+", 0xBB, Mods.None)]
    [InlineData("7", 0x37, Mods.None)]
    public void Parses(string spec, int vk, Mods mods)
    {
        var c = Keys.Parse(spec)!.Value;
        Assert.Equal(vk, c.Vk);
        Assert.Equal(mods, c.Mods);
    }

    [Theory]
    [InlineData("hyper+a")]
    [InlineData("a+")]
    [InlineData("f25")]
    [InlineData("nope")]
    [InlineData("")]
    public void RefusesUnknownNames(string spec) => Assert.Null(Keys.Parse(spec));

    [Fact]
    public void NavigationKeysAreExtended()
    {
        Assert.True(Keys.Parse("left")!.Value.Extended);
        Assert.False(Keys.Parse("a")!.Value.Extended);
    }

    [Fact]
    public void ModifiersAlone()
    {
        Assert.Equal(Mods.Ctrl | Mods.Alt, Keys.ParseModifiers("ctrl + alt"));
        Assert.Equal(Mods.None, Keys.ParseModifiers(""));
        Assert.Null(Keys.ParseModifiers("fn"));
        Assert.Equal([Keys.VkCtrl, Keys.VkShift, Keys.VkAlt, Keys.VkLWin], Keys.ModifierVks(Mods.Ctrl | Mods.Shift | Mods.Alt | Mods.Win));
    }

    [Theory]
    [InlineData("win+l", "a Windows-key shortcut")]
    [InlineData("alt+tab", "an app switch (alt+tab)")]
    [InlineData("alt+esc", "an app switch (alt+tab)")]
    [InlineData("alt+f4", "closing an app (alt+f4)")]
    [InlineData("ctrl+alt+forwarddelete", "the secure attention sequence")]
    [InlineData("ctrl+shift+esc", "Task Manager")]
    [InlineData("ctrl+esc", "the Start menu")]
    public void SystemCombosAreNamed(string spec, string what) => Assert.Equal(what, Keys.SystemCombo(Keys.Parse(spec)!.Value));

    [Fact]
    public void TheWindowsKeyAloneAndOrdinaryCombos()
    {
        Assert.Equal("the Windows key", Keys.SystemCombo(new KeyCombo(Keys.VkLWin, Mods.None, false)));
        Assert.Null(Keys.SystemCombo(Keys.Parse("ctrl+c")!.Value));
        Assert.Null(Keys.SystemCombo(Keys.Parse("escape")!.Value));
    }
}

public class CoordinatesTests
{
    static readonly CoordinateSpace Space = new([
        new Monitor(1, new Rect(0, 0, 2880, 1800), 1.5, true, "A"),
        new Monitor(2, new Rect(-1920, -200, 1920, 1080), 1, false, "B"),
    ]);

    [Fact]
    public void PointsAreScaledPerMonitorWithNegativeOrigins()
    {
        Assert.Equal(new Rect(0, 0, 1920, 1200), CoordinateSpace.PointRect(Space.Monitors[0]));
        Assert.Equal((100, 200), Space.ToPoint(150, 300));
        Assert.Equal((-1000, -100), Space.ToPoint(-1000, -100));
        Assert.Equal((150, 300), Space.ToPhysical(100, 200));
        Assert.Equal((-1000, -100), Space.ToPhysical(-1000, -100));
    }

    [Fact]
    public void APointOffEveryMonitorUsesTheNearest()
    {
        Assert.Equal(1, Space.MonitorAtPoint(5000, 10).Id);
        Assert.Equal(2, Space.MonitorAtPhysical(-5000, 10).Id);
        Assert.Equal(1, new CoordinateSpace([]).Monitors[0].Id + 1);
    }

    [Fact]
    public void RectsBothWays()
    {
        Assert.Equal(new Rect(10, 20, 100, 50), Space.ToPoints(new Rect(15, 30, 150, 75)));
        Assert.Equal(new Rect(15, 30, 150, 75), Space.ToPhysicalRect(new Rect(10, 20, 100, 50)));
        var r = new Rect(1, 2, 10, 20);
        Assert.Equal(6, r.CenterX);
        Assert.Equal(12, r.CenterY);
        Assert.True(r.Contains(1, 2));
        Assert.False(r.Contains(11, 2));
    }

    [Fact]
    public void AbsoluteInputCoordinatesSpanTheVirtualDesktop()
    {
        var vd = new Rect(-1920, -200, 4800, 2000);
        Assert.Equal((0, 0), CoordinateSpace.Absolute(-1920, -200, vd));
        Assert.Equal((65535, 65535), CoordinateSpace.Absolute(2879, 1799, vd));
        Assert.Equal((0, 65535), CoordinateSpace.Absolute(-9999, 99999, vd));
    }

    [Fact]
    public void CaptureSizes()
    {
        Assert.Equal((2000, 1250), CaptureSize.Fit(2880, 1800));
        Assert.Equal((800, 600), CaptureSize.Fit(800, 600));
        Assert.Equal((400, 250), CaptureSize.Fit(2880, 1800, 2000, 100_000));
        Assert.Equal(2000, CaptureSize.CappedSide(null, 2000));
        Assert.Equal(2576, CaptureSize.CappedSide(9999, 2000));
        Assert.Equal(64, CaptureSize.CappedSide(1, 2000));
    }

    [Fact]
    public void WheelDeltasFollowTheMacHelpersSigns()
    {
        Assert.Equal((0, 120), Wheel.Deltas(0, 3, lines: true));
        Assert.Equal((-40, -40), Wheel.Deltas(1, -1, lines: true));
        Assert.Equal((0, 120), Wheel.Deltas(0, Wheel.PixelsPerNotch, lines: false));
    }
}

public class RolesTests
{
    [Theory]
    [InlineData("ControlType.Button", false, "AXButton", null)]
    [InlineData("Edit", false, "AXTextField", null)]
    [InlineData("ControlType.Edit", true, "AXTextField", "AXSecureTextField")]
    [InlineData("ControlType.TabItem", false, "AXRadioButton", null)]
    [InlineData("ControlType.Whatever", false, "AXUnknown", null)]
    public void MapsControlTypes(string type, bool password, string role, string? subrole) =>
        Assert.Equal((role, subrole), Roles.Of(type, password));

    [Fact]
    public void ElementChanged()
    {
        Assert.Null(Roles.Mismatch("AXButton", "OK", null, "AXButton", "OK", ""));
        Assert.Equal("AXButton \"Cancel\"", Roles.Mismatch("AXButton", "OK", null, "AXButton", "Cancel", null));
        Assert.Equal("an element", Roles.Mismatch("AXButton", null, null, null, null, null));
        Assert.Equal("AXGroup \"desc\"", Roles.Mismatch("AXButton", null, null, "AXGroup", "", "desc"));
        Assert.Null(Roles.Mismatch(null, new string('a', 300), null, null, new string('a', 200) + "b", null));
        Assert.Equal(80 + "AXButton \"\"".Length, Roles.Mismatch("x", null, null, "AXButton", new string('a', 100), null)!.Length);
    }
}

public class LaunchConfigTests
{
    const string Token = "0123456789abcdef0123456789abcdef";

    static string Json(string socket = @"\\.\pipe\mpcu-1", string token = Token, int pid = 1234, string extra = "") =>
        new JsonObject { ["socket"] = socket, ["token"] = token, ["mainPid"] = pid }.ToJsonString().TrimEnd('}') + extra + "}";

    [Fact]
    public void ParsesAGoodConfig()
    {
        var c = LaunchConfig.Parse(Json(extra: ",\"denyBundleIds\":[\"a.exe\"]"));
        Assert.Equal("mpcu-1", c.PipeName);
        Assert.Equal(1234, c.MainPid);
        Assert.Equal(["a.exe"], c.DenyBundleIds);
        Assert.Empty(LaunchConfig.Parse(Json()).DenyBundleIds);
    }

    [Theory]
    [InlineData("/tmp/h.sock")]
    [InlineData(@"\\.\pipe\")]
    [InlineData(@"\\.\pipe\a\b")]
    [InlineData(@"\\.\pipe\a/b")]
    public void RefusesAnythingButALocalPipe(string socket) => Assert.Throws<FormatException>(() => LaunchConfig.Parse(Json(socket)));

    [Fact]
    public void RefusesBadFields()
    {
        Assert.Throws<FormatException>(() => LaunchConfig.Parse(Json(token: "short")));
        Assert.Throws<FormatException>(() => LaunchConfig.Parse(Json(pid: 4)));
        Assert.Throws<FormatException>(() => LaunchConfig.Parse(Json(socket: @"\\.\pipe\" + new string('a', 201))));
        Assert.Throws<FormatException>(() => LaunchConfig.Parse("[]"));
        Assert.Throws<FormatException>(() => LaunchConfig.Parse("{"));
        Assert.Throws<FormatException>(() => LaunchConfig.Parse("{\"token\":\"" + Token + "\",\"mainPid\":9}"));
        Assert.Throws<FormatException>(() => LaunchConfig.Parse("{\"socket\":\"\\\\\\\\.\\\\pipe\\\\a\",\"mainPid\":9}"));
        Assert.Throws<FormatException>(() => LaunchConfig.Parse("{\"socket\":\"\\\\\\\\.\\\\pipe\\\\a\",\"token\":\"" + Token + "\"}"));
    }

    [Fact]
    public void LoadDeletesTheFile()
    {
        var path = Path.GetTempFileName();
        File.WriteAllText(path, Json());
        Assert.Equal(1234, LaunchConfig.Load(path).MainPid);
        Assert.False(File.Exists(path));
    }
}

public class TurnGateTests
{
    static JsonNode Tok(string chat, long turn, string? thread = null) =>
        new JsonObject { ["chat"] = chat, ["turn"] = turn, ["thread"] = thread };

    [Fact]
    public void ParsesTokens()
    {
        Assert.Equal(new TurnToken("c", null, 3), TurnToken.From(Tok("c", 3)));
        Assert.Equal(new TurnToken("c", "t", 3), TurnToken.From(Tok("c", 3, "t")));
        Assert.Equal(new TurnToken("c", null, 3), TurnToken.From(Tok("c", 3, "")));
        Assert.Null(TurnToken.From(null));
        Assert.Null(TurnToken.From(new JsonObject { ["chat"] = "", ["turn"] = 1 }));
        Assert.Null(TurnToken.From(new JsonObject { ["chat"] = "c", ["turn"] = true }));
        Assert.Null(TurnToken.From(new JsonObject { ["chat"] = "c", ["turn"] = 1.5 }));
        Assert.Null(TurnToken.Number(JsonValue.Create("1")));
    }

    [Fact]
    public void RevokedTurnsAreRefusedExceptWhatGivesTheDesktopBack()
    {
        var g = new TurnGate();
        var t2 = new TurnToken("c", null, 2);
        Assert.True(g.Admits("input.click", t2));
        g.Granted(t2);
        Assert.Equal(t2, g.LockHolder);
        Assert.True(g.Revoke("c", null, 2));
        Assert.Null(g.LockHolder);
        Assert.False(g.Admits("input.click", t2));
        Assert.True(g.Admits("control.release", t2));
        Assert.True(g.Admits("input.click", null));
        Assert.True(g.Admits("input.click", new TurnToken("c", null, 3)));
        Assert.True(g.Admits("input.click", new TurnToken("other", null, 1)));
        // a lower revoke never lowers what was revoked
        Assert.False(g.Revoke("c", null, 1));
        Assert.False(g.Admits("input.click", t2));
    }

    [Fact]
    public void ThreadRevokesAreTheirsOnly()
    {
        var g = new TurnGate();
        g.Granted(new TurnToken("c", "a", 5));
        Assert.False(g.Revoke("c", "b", 9));
        Assert.True(g.Admits("x", new TurnToken("c", "a", 5)));
        Assert.False(g.Admits("x", new TurnToken("c", "b", 9)));
        Assert.True(g.Admits("x", new TurnToken("c", "b", 10)));
        Assert.True(g.Revoke("c", "a", 5));
        // a chat-wide revoke covers the threads' up to it
        g.Revoke("c", null, 20);
        Assert.False(g.Admits("x", new TurnToken("c", "b", 15)));
        Assert.True(g.Admits("x", new TurnToken("c", "b", 21)));
        g.Released();
        Assert.Null(g.LockHolder);
    }
}

public class JsonTests
{
    [Fact]
    public void ReadsLeniently()
    {
        Assert.Equal(3, J.Int(JsonValue.Create(3.9)));
        Assert.Equal(int.MaxValue, J.Int(JsonValue.Create(1e12)));
        Assert.Null(J.Int(JsonValue.Create("3")));
        Assert.Null(J.Int(JsonValue.Create(true)));
        Assert.Null(J.Num(null));
        Assert.Null(J.Str(JsonValue.Create(1)));
        Assert.True(J.Bool(JsonValue.Create(true)));
        Assert.False(J.Bool(JsonValue.Create(false)));
        Assert.Null(J.Bool(JsonValue.Create(1)));
        Assert.Null(J.Bool(null));
        Assert.Equal(["a", "b"], J.Strs(new JsonArray("a", 1, "b")));
        Assert.Null(J.Strs(JsonValue.Create("a")));
    }
}
