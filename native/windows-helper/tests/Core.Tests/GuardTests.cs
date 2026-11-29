// Esc and take-over decisions, the helper's own input told apart, pointer take-over filtering, hook health and idle time.
namespace MoPilot.ComputerUse.Core.Tests;

public class GuardTests
{
    [Fact]
    public void OwnInputIsKnownByItsMarker()
    {
        Assert.Equal(InputOrigin.Own, OwnInput.Classify(OwnInput.Marker, injected: true));
        Assert.Equal(InputOrigin.Injected, OwnInput.Classify(0, injected: true));
        Assert.Equal(InputOrigin.Physical, OwnInput.Classify(0, injected: false));
        Assert.Equal(InputOrigin.Physical, OwnInput.Classify(1234, injected: false));
        // a mouse hook sees only the low 32 bits of what SendInput carried
        Assert.Equal(InputOrigin.Own, OwnInput.Classify(0xFFFF_FFFF_0000_0000UL | OwnInput.Marker, injected: true));
    }

    [Fact]
    public void AnInjectedUnassignedKeyIsNoTakeover()
    {
        Assert.True(OwnInput.IgnoredKey(0xB9, InputOrigin.Injected));
        Assert.True(OwnInput.IgnoredKey(0x88, InputOrigin.Injected));
        Assert.False(OwnInput.IgnoredKey(0xB9, InputOrigin.Physical));
        Assert.False(OwnInput.IgnoredKey(0x41, InputOrigin.Injected));
        Assert.False(OwnInput.IgnoredKey(0x1B, InputOrigin.Injected));
        foreach (var vk in new uint[] { 0x07, 0x0A, 0x0E, 0x3A, 0x40, 0x5E, 0x8F, 0x97, 0x9F, 0xB8, 0xC1, 0xDA, 0xE0, 0xE8, 0xFF })
            Assert.True(OwnInput.Unassigned(vk), $"0x{vk:x}");
        foreach (var vk in new uint[] { 0x08, 0x10, 0x30, 0x41, 0x5B, 0x70, 0x90, 0xA0, 0xBA, 0xDB, 0xE2 })
            Assert.False(OwnInput.Unassigned(vk), $"0x{vk:x}");
    }

    [Fact]
    public void EscStopsAndIsSwallowedOnlyWhileControlling()
    {
        Assert.Equal(new GuardDecision(PauseReason.Escape, true), GuardRules.Decide(GuardEvent.Escape, InputOrigin.Physical, true));
        // another program's Esc stops too: erring that way only ever stops control
        Assert.Equal(new GuardDecision(PauseReason.Escape, true), GuardRules.Decide(GuardEvent.Escape, InputOrigin.Injected, true));
        Assert.Equal(GuardDecision.None, GuardRules.Decide(GuardEvent.Escape, InputOrigin.Own, true));
        Assert.Equal(GuardDecision.None, GuardRules.Decide(GuardEvent.Escape, InputOrigin.Physical, false));
    }

    [Fact]
    public void APersonsKeysAndMouseTakeOver()
    {
        Assert.Equal(new GuardDecision(PauseReason.Takeover, false), GuardRules.Decide(GuardEvent.Key, InputOrigin.Physical, true));
        Assert.Equal(new GuardDecision(PauseReason.Takeover, false), GuardRules.Decide(GuardEvent.Mouse, InputOrigin.Injected, true));
        Assert.Equal(GuardDecision.None, GuardRules.Decide(GuardEvent.Mouse, InputOrigin.Own, true));
    }

    [Fact]
    public void InputToMoPilotDoesNotTakeOver()
    {
        var takeover = new GuardDecision(PauseReason.Takeover, false);
        Assert.Null(GuardRules.SparingMoPilot(takeover, () => true).Pause);
        Assert.Equal(PauseReason.Takeover, GuardRules.SparingMoPilot(takeover, () => false).Pause);
        var esc = new GuardDecision(PauseReason.Escape, true);
        Assert.Equal(esc, GuardRules.SparingMoPilot(esc, () => throw new InvalidOperationException("not asked")));
    }

    [Fact]
    public void AnotherProgramsInputOntoMoPilotIsDroppedWhileTheAgentIsInControl()
    {
        Assert.True(GuardRules.DropsForeign(InputOrigin.Injected, active: true, () => true));
        Assert.False(GuardRules.DropsForeign(InputOrigin.Injected, active: true, () => false));
        Assert.False(GuardRules.DropsForeign(InputOrigin.Injected, active: false, () => throw new InvalidOperationException("not asked")));
        Assert.False(GuardRules.DropsForeign(InputOrigin.Physical, active: true, () => throw new InvalidOperationException("not asked")));
        Assert.False(GuardRules.DropsForeign(InputOrigin.Own, active: true, () => throw new InvalidOperationException("not asked")));
    }

    [Fact]
    public void PauseReasonsOnTheWire()
    {
        Assert.Equal("escape", PauseReason.Escape.Wire());
        Assert.Equal("takeover", PauseReason.Takeover.Wire());
    }

    [Fact]
    public void ButtonsAndTheWheelAlwaysTakeOver()
    {
        var f = new TakeoverFilter();
        Assert.True(f.IsTakeover(new PointerSample(PointerKind.Button, 0, 0, 0)));
        Assert.True(f.IsTakeover(new PointerSample(PointerKind.Wheel, 0, 0, 0)));
    }

    [Fact]
    public void AMoveTakesOverOnceItLeavesItsStart()
    {
        var f = new TakeoverFilter();
        Assert.False(f.IsTakeover(new PointerSample(PointerKind.Move, 100, 100, 0)));
        Assert.False(f.IsTakeover(new PointerSample(PointerKind.Move, 103, 100, 0.1)));
        Assert.False(f.IsTakeover(new PointerSample(PointerKind.Move, 103, 100, 0.15)));
        Assert.True(f.IsTakeover(new PointerSample(PointerKind.Move, 110, 100, 0.2)));
        // a pause longer than the burst gap starts a new burst from the last point seen
        Assert.False(f.IsTakeover(new PointerSample(PointerKind.Move, 112, 100, 2)));
    }

    [Fact]
    public void TheEchoOfTheHelpersOwnMoveIsNotATakeover()
    {
        var f = new TakeoverFilter();
        f.NoteOwn(50, 50, 10);
        Assert.False(f.IsTakeover(new PointerSample(PointerKind.Move, 51, 50, 10.5)));
        Assert.True(f.IsTakeover(new PointerSample(PointerKind.Move, 80, 50, 10.6)));
    }

    [Fact]
    public void EscapeSenders()
    {
        Assert.Equal("agent", EscapeSender.Of(InputOrigin.Own));
        Assert.Equal("person", EscapeSender.Of(InputOrigin.Physical));
        Assert.Equal("unknown", EscapeSender.Of(InputOrigin.Injected));
        Assert.Equal("unknown", EscapeSender.Of(null));
    }

    [Fact]
    public void HooksThatStopSeeingOwnInputWereDropped()
    {
        var h = new GuardHealth();
        Assert.False(h.Dropped(0));
        h.NoteSent(1);
        h.NoteSent(1.2);
        Assert.False(h.Dropped(1.5));
        h.NoteSeen();
        Assert.True(h.Dropped(2.1));
        h.NoteSeen();
        Assert.False(h.Dropped(5));
        h.NoteSeen();
        h.NoteSent(6);
        Assert.True(h.Dropped(7.5));
        h.Reset();
        Assert.False(h.Dropped(9));
    }

    [Fact]
    public void IdleIsAPersonsNotTheHelpers()
    {
        Assert.Equal(30, Idle.UserIdle(30, null, null, 100));
        // the last input was a person's, after the helper's
        Assert.Equal(30, Idle.UserIdle(30, 10, 30, 100));
        // the helper's own input reset the system clock: the person's last event counts
        Assert.Equal(40, Idle.UserIdle(2, 2, 40, 100));
        // no person's event since the hooks went in
        Assert.Equal(100, Idle.UserIdle(2, 2, null, 100));
    }
}
