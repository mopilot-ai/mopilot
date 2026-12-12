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

    [Theory]
    [InlineData(true, true)]
    [InlineData(false, false)]
    public void WindowRestoreOnlyWhenMinimized(bool isIconic, bool restore) => Assert.Equal(restore, WindowRestore.ShouldRestore(isIconic));

    [Fact]
    public void AppPathsTakesTheFirstRegisteredExeThatExists()
    {
        var asked = new List<string>();
        IEnumerable<string?> Values(string exe)
        {
            asked.Add(exe);
            return [null, @"C:\gone\winword.exe", "\"C:\\Office\\WINWORD.EXE\""];
        }
        Assert.Equal(@"C:\Office\WINWORD.EXE", AppPaths.Resolve(" winword ", Values, p => !p.Contains("gone")));
        Assert.Equal(@"C:\Office\WINWORD.EXE", AppPaths.Resolve("winword.exe", Values, p => !p.Contains("gone")));
        Assert.Equal(["winword.exe", "winword.exe"], asked);
    }

    [Theory]
    [InlineData("winword.exe")]
    [InlineData(@"relative\app.exe")]
    [InlineData(@"C:\docs\readme.txt")]
    [InlineData("")]
    public void AppPathsTakesOnlyAFullPathToAnExe(string value) => Assert.Null(AppPaths.Resolve("x", _ => [value], _ => true));

    [Theory]
    [InlineData("")]
    [InlineData(@"..\x")]
    [InlineData("a/b")]
    [InlineData("C:x")]
    public void AppPathsLooksUpBareNamesOnly(string query) => Assert.Null(AppPaths.Resolve(query, _ => [@"C:\a.exe"], _ => true));

    [Fact]
    public void AppPathsNeverAsksForAnOverLongName() =>
        Assert.Null(AppPaths.Resolve(new string('a', 252), _ => throw new ArgumentException("too long"), _ => true));

    [Fact]
    public void AnInsertNeedsTheValueToAgreeWithTheSelection()
    {
        Assert.True(TextWrite.SelectionMatches("hello", "he", "ll"));
        Assert.False(TextWrite.SelectionMatches("hello", "he", "xx"));
        Assert.False(TextWrite.SelectionMatches("a\r\nbc", "a\nb", ""));
        Assert.False(TextWrite.SelectionMatches("ab", "ab", "c"));
    }

    [Theory]
    [InlineData("plain")]
    [InlineData("a\r\nb\r\nc")]
    [InlineData("x\U0001F600e\u0301")]
    public void TheCaretIsFoundHoweverTheProviderCounts(string leading)
    {
        var document = leading + "tail";
        // a provider with one position per UTF-16 unit, and one with a position per text element
        Assert.Equal(leading.Length, TextWrite.FindCaret(leading, n => document[..Math.Min(n, document.Length)]));
        var starts = System.Globalization.StringInfo.ParseCombiningCharacters(document);
        Assert.Equal(TextWrite.CaretPositions(leading), TextWrite.FindCaret(leading, n => n < starts.Length ? document[..starts[n]] : document));
    }

    [Fact]
    public void NoCaretWhereTheTextNeverReadsAsWritten()
    {
        Assert.Null(TextWrite.FindCaret("a\nb", n => "a\rbc"[..Math.Min(n, 4)]));
        Assert.Null(TextWrite.FindCaret("abc", _ => ""));
    }

    [Theory]
    [InlineData("ControlType.Edit", "WinForm", true)]
    [InlineData("ControlType.Document", "WPF", true)]
    [InlineData("ControlType.Edit", null, true)]
    [InlineData("ControlType.Edit", "Chrome", false)]
    [InlineData("ControlType.Document", "Chrome", false)]
    [InlineData("ControlType.ListItem", "Win32", false)]
    [InlineData("ControlType.TreeItem", "Win32", false)]
    [InlineData("ControlType.ComboBox", "WinForm", false)]
    [InlineData(null, "Win32", false)]
    public void OnlyTextFieldsOutsideChromiumTakeAValueWrite(string? type, string? framework, bool takes) =>
        Assert.Equal(takes, TextWrite.Takes(type, framework));

    [Fact]
    public void AnInsertReplacesTheSelectionAndSaysWhereItEnds()
    {
        Assert.Equal(("heyo", "hey"), TextWrite.Splice("hello", 1, 3, "ey"));
        Assert.Equal(("ab!", "ab!"), TextWrite.Splice("ab", 99, 5, "!"));
        // a surrogate pair, a combining sequence and a CRLF are one caret position each
        Assert.Equal(4, TextWrite.CaretPositions("a\U0001F600e\u0301\r\n"));
    }

    [Theory]
    [InlineData("page_up", 0x21, Mods.None)]
    [InlineData("Page_Down", 0x22, Mods.None)]
    [InlineData("ArrowLeft", 0x25, Mods.None)]
    [InlineData("ctrl+arrowup", 0x26, Mods.Ctrl)]
    [InlineData("arrowright", 0x27, Mods.None)]
    [InlineData("shift+arrowdown", 0x28, Mods.Shift)]
    [InlineData("forward_delete", 0x2E, Mods.None)]
    [InlineData("delete", 0x08, Mods.None)]
    [InlineData("?", 0xBF, Mods.Shift)]
    [InlineData("!", 0x31, Mods.Shift)]
    [InlineData("ctrl+?", 0xBF, Mods.Ctrl | Mods.Shift)]
    [InlineData("shift+!", 0x31, Mods.Shift)]
    [InlineData("~", 0xC0, Mods.Shift)]
    public void ParsesOtherSpellingsAndShiftedPunctuation(string spec, int vk, Mods mods)
    {
        var c = Keys.Parse(spec)!.Value;
        Assert.Equal((vk, mods), ((int)c.Vk, c.Mods));
    }

    [Theory]
    [InlineData("ctrl+alt+forward_delete", "the secure attention sequence")]
    [InlineData("win+arrowleft", "a Windows-key shortcut")]
    [InlineData("meta+page_up", "a Windows-key shortcut")]
    [InlineData("super+?", "a Windows-key shortcut")]
    [InlineData("win+!", "a Windows-key shortcut")]
    public void NewSpellingsDoNotSlipPastTheSystemCombos(string spec, string what) =>
        Assert.Equal(what, Keys.SystemCombo(Keys.Parse(spec)!.Value));

    [Fact]
    public void NoPunctuationCharacterIsAKeyTheSystemCombosRefuse()
    {
        // Tab, Escape, F4, Delete and the Windows keys
        ushort[] reserved = [0x09, 0x1B, 0x73, 0x2E, 0x5B, 0x5C];
        for (var ch = '!'; ch <= '~'; ch++)
        {
            // '+' separates the parts of a spec
            if (char.IsLetterOrDigit(ch) || ch == '+') continue;
            var bare = Keys.Parse(ch.ToString())!.Value;
            Assert.DoesNotContain(bare.Vk, reserved);
            Assert.Null(Keys.SystemCombo(bare));
            Assert.Equal("a Windows-key shortcut", Keys.SystemCombo(Keys.Parse("win+" + ch)!.Value));
        }
    }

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
