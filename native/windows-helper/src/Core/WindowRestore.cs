// The pure decision behind apps.open's restore-before-raise (src/Helper/Apps.cs): tested here since Core.Tests runs
// without Win32, where the Helper-level case needs a real desktop and a cooperating foreground window.
namespace MoPilot.ComputerUse.Core;

public static class WindowRestore
{
    /// <summary>Whether a running app's window should be restored before it is raised: only when it is minimized
    /// (iconic). A normal or maximized window is left exactly as it is — restoring it would un-maximize it.</summary>
    public static bool ShouldRestore(bool isIconic) => isIconic;
}
