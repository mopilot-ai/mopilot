// The deny floor, MoPilot's own processes, main's per-call grant and the tiers, keyed on Windows app ids.
namespace MoPilot.ComputerUse.Core.Tests;

public class PolicyTests
{
    static readonly TargetPolicy Policy = new([10, 11], new DenyList(["contoso.exe", "fabrikam*"]));

    static string? Why(Verdict v) => v is Verdict.Refused r ? r.Why : null;

    [Theory]
    [InlineData("consent.exe", "User Account Control")]
    [InlineData("credentialuibroker.exe", "credential prompt")]
    [InlineData("logonui.exe", "sign-in screen")]
    [InlineData("lockapp.exe", "lock screen")]
    [InlineData("microsoft.windows.controlpanel", "Control Panel")]
    [InlineData("windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel", "Windows Settings")]
    [InlineData("microsoft.windows.sechealthui_cw5n1h2txyewy!sechealthui", "Windows Security")]
    [InlineData("KeePass.exe", "password manager")]
    [InlineData("agilebits.1password_abc!app", "password manager")]
    [InlineData("mopilot.exe", "MoPilot")]
    [InlineData("ai.mopilot.code.dev", "MoPilot")]
    [InlineData("contoso.exe", "blocked by MoPilot")]
    [InlineData("fabrikam.tool.exe", "blocked by MoPilot")]
    public void TheFloorRefusesBuiltInAndExtraIds(string id, string reason)
    {
        Assert.Equal(reason, Why(Policy.Check([new Target(500, id)])));
    }

    [Fact]
    public void AnAppIsRefusedByItsExeEvenWhenItsAppIdDiffers()
    {
        Assert.Equal("password manager", Why(Policy.Check([new Target(500, "some.packaged!app", "bitwarden.exe")])));
    }

    [Fact]
    public void MoPilotsProcessesAndUnknownTargetsAreRefused()
    {
        Assert.Equal("MoPilot", Why(Policy.Check([new Target(10, "electron.exe")])));
        Assert.Equal("target unknown", Why(Policy.Check([])));
        Assert.Equal("target unknown", Why(Policy.Check([new Target(null, "notepad.exe")])));
        Assert.Equal("target unknown", Why(Policy.Check([new Target(0, "notepad.exe")])));
        Assert.Null(Why(Policy.Check([new Target(500, "notepad.exe")])));
    }

    [Fact]
    public void InputToAnElevatedAppIsRefusedButReadingItIsNot()
    {
        var admin = new Target(500, "regedit2.exe", Elevated: true);
        Assert.Null(Why(Policy.Check([admin])));
        Assert.Contains("administrator", Why(Policy.CheckInput([admin])));
        Assert.Equal("MoPilot", Why(Policy.CheckInput([new Target(10, null, Elevated: true)])));
        Assert.Null(Why(Policy.CheckInput([new Target(500, "notepad.exe")])));
    }

    [Fact]
    public void MainCannotRemoveTheFloorAndDuplicatesAreSkipped()
    {
        var deny = new DenyList(["", " ", "CONSENT.EXE", "x.exe", "x.exe"]);
        Assert.Equal(WindowsApps.Deny.Count + 1, deny.Rules.Count);
        Assert.Equal("User Account Control", deny.RuleFor("consent.exe")!.Reason);
        Assert.Null(deny.RuleFor((string?)null));
        Assert.Null(deny.RuleFor(""));
        Assert.Equal(WindowsApps.Deny.Count, new DenyList().Rules.Count);
    }

    [Fact]
    public void MoPilotAndDeniedAppsAreHiddenFromCaptures()
    {
        Assert.True(Policy.HiddenFromCapture(new Target(10, "electron.exe")));
        Assert.True(Policy.HiddenFromCapture(new Target(500, "keepass.exe")));
        Assert.False(Policy.HiddenFromCapture(new Target(500, "notepad.exe")));
        // a process the helper could not name: no rule can be checked, so it is hidden
        Assert.True(Policy.HiddenFromCapture(new Target(500, null, Elevated: true)));
        Assert.True(Policy.IsMoPilot(new Target(null, "mopilot.exe")));
        Assert.False(Policy.IsMoPilot(new Target(500, "notepad.exe")));
        Assert.False(Policy.IsMoPilot(new Target(null, null)));
    }

    [Fact]
    public void TheGrantNamesEveryTarget()
    {
        Assert.IsType<Verdict.Allowed>(Grants.Restrict([new Target(1, "a.exe")], null));
        Assert.IsType<Verdict.Allowed>(Grants.Restrict([new Target(1, "pkg!app", "A.EXE")], ["a.exe"]));
        Assert.Equal("not approved (B)", Why(Grants.Restrict([new Target(1, "a.exe"), new Target(2, "b.exe", Name: "B")], ["a.exe"])));
        Assert.Equal("not approved (unknown)", Why(Grants.Restrict([new Target(1, null)], ["a.exe"])));
        Assert.Equal("target unknown", Why(Grants.Restrict([], ["a.exe"])));
    }

    [Fact]
    public void TargetIdsAndLabels()
    {
        Assert.Equal(["a!b", "a.exe"], new Target(1, "a!b", "a.exe").Ids());
        Assert.Equal(["a.exe"], new Target(1, "a.exe", "A.exe").Ids());
        Assert.Empty(new Target(1, null).Ids());
        Assert.Equal("exe.exe", new Target(1, null, "exe.exe").Label);
        Assert.Equal("unknown", new Target(1, null).Label);
        Assert.False(AppIds.Matches("", "x"));
        Assert.False(AppIds.Matches("x", null));
    }

    [Theory]
    [InlineData("chrome.exe", Tier.Read)]
    [InlineData("msedge.exe", Tier.Read)]
    [InlineData("thebrowsercompany.arc_ttt!arc", Tier.Read)]
    [InlineData("windowsterminal.exe", Tier.Click)]
    [InlineData("microsoft.windowsterminal_8wekyb3d8bbwe!app", Tier.Click)]
    [InlineData("code.exe", Tier.Click)]
    [InlineData("pwsh.exe", Tier.Click)]
    [InlineData("notepad.exe", Tier.Full)]
    public void EachAppHasItsTier(string id, Tier tier) => Assert.Equal(tier, Tiers.Of(new Target(1, id)));

    [Fact]
    public void TiersAllowWhatTheyName()
    {
        foreach (var k in Enum.GetValues<InputKind>())
        {
            Assert.True(Tiers.Allows(Tier.Full, k));
            Assert.False(Tiers.Allows(Tier.Read, k));
        }
        Assert.True(Tiers.Allows(Tier.Click, InputKind.LeftClick));
        Assert.True(Tiers.Allows(Tier.Click, InputKind.Scroll));
        Assert.False(Tiers.Allows(Tier.Click, InputKind.Type));
        Assert.False(Tiers.Allows(Tier.Click, InputKind.OtherClick));
        Assert.Contains("view only", Why(Tiers.Check([new Target(1, "chrome.exe")], InputKind.LeftClick)));
        Assert.Contains("clicks and scrolling only", Why(Tiers.Check([new Target(1, "cmd.exe")], InputKind.Key)));
        Assert.IsType<Verdict.Allowed>(Tiers.Check([new Target(1, "cmd.exe")], InputKind.LeftClick));
    }
}
