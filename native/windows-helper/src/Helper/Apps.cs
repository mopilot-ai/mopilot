// Windows app identity: a window's or process's app id (packaged app user model id, else the exe), its name, whether it
// runs elevated, a UWP frame's hosted app and Control Panel windows; plus the running-app list, lookup and launch.
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Win32;
using MoPilot.ComputerUse.Core;

namespace MoPilot.ComputerUse;

sealed class Apps
{
    const string FrameHost = "applicationframehost.exe";
    const string ControlPanelId = "microsoft.windows.controlpanel";
    readonly int selfIntegrity = IntegrityOf(Native.GetCurrentProcess(), owned: false) ?? 0x2000;
    readonly ConcurrentDictionary<int, (Target Target, long At)> cache = new();

    static long Now => Environment.TickCount64;

    /// <summary>The app a top-level window belongs to: a UWP frame's hosted app, Control Panel for an Explorer window
    /// showing it, else its process's.</summary>
    public Target OfWindow(IntPtr hwnd)
    {
        var root = Native.GetAncestor(hwnd, Native.GA_ROOT);
        if (root == IntPtr.Zero) root = hwnd;
        var pid = (int)Native.PidOf(root);
        var t = OfProcess(pid);
        if (t.Exe == FrameHost && HostedPid(root) is { } hosted) return OfProcess(hosted);
        if (t.Exe == "explorer.exe" && Native.ClassOf(root) == "CabinetWClass" && ShowsControlPanel(root))
            return t with { AppId = ControlPanelId, Name = "Control Panel" };
        return t;
    }

    /// <summary>A process's app, cached for two seconds (the hooks' take-over check asks often).</summary>
    public Target OfProcess(int pid)
    {
        if (cache.TryGetValue(pid, out var c) && Now - c.At < 2000) return c.Target;
        var t = Lookup(pid);
        cache[pid] = (t, Now);
        return t;
    }

    Target Lookup(int pid)
    {
        var h = Native.OpenProcess(Native.PROCESS_QUERY_LIMITED_INFORMATION, false, (uint)pid);
        if (h == IntPtr.Zero)
            // a process the helper may not even query runs as another user or elevated: treated as elevated
            return new Target(pid, null, null, null, Elevated: true);
        try
        {
            var size = 1024;
            var sb = new StringBuilder(size);
            var path = Native.QueryFullProcessImageName(h, 0, sb, ref size) ? sb.ToString() : null;
            var exe = path is null ? null : Path.GetFileName(path).ToLowerInvariant();
            var aumid = PackagedAppId(h);
            var integrity = IntegrityOf(h, owned: true);
            var elevated = integrity is null || integrity > selfIntegrity;
            return new Target(pid, (aumid ?? exe)?.ToLowerInvariant(), exe, NameOf(path, exe), elevated);
        }
        finally { Native.CloseHandle(h); }
    }

    static string? PackagedAppId(IntPtr h)
    {
        var len = 0;
        // APPMODEL_ERROR_NO_APPLICATION (15703) for an unpackaged process; ERROR_INSUFFICIENT_BUFFER (122) with the length
        if (Native.GetApplicationUserModelId(h, ref len, null) != 122 || len <= 0) return null;
        var sb = new StringBuilder(len);
        return Native.GetApplicationUserModelId(h, ref len, sb) == 0 ? sb.ToString() : null;
    }

    static string? NameOf(string? path, string? exe)
    {
        if (path is null) return exe;
        try
        {
            var v = FileVersionInfo.GetVersionInfo(path);
            var name = string.IsNullOrWhiteSpace(v.FileDescription) ? v.ProductName : v.FileDescription;
            if (!string.IsNullOrWhiteSpace(name)) return name.Trim();
        }
        catch (FileNotFoundException) { }
        return Path.GetFileNameWithoutExtension(path);
    }

    /// <summary>The process token's mandatory integrity level (0x2000 medium, 0x3000 high); null when unreadable.</summary>
    static int? IntegrityOf(IntPtr process, bool owned)
    {
        _ = owned;
        if (!Native.OpenProcessToken(process, Native.TOKEN_QUERY, out var token)) return null;
        try
        {
            Native.GetTokenInformation(token, Native.TokenIntegrityLevel, IntPtr.Zero, 0, out var needed);
            if (needed <= 0) return null;
            var buf = Marshal.AllocHGlobal(needed);
            try
            {
                if (!Native.GetTokenInformation(token, Native.TokenIntegrityLevel, buf, needed, out _)) return null;
                var sid = Marshal.ReadIntPtr(buf);
                var count = Marshal.ReadByte(Native.GetSidSubAuthorityCount(sid));
                return Marshal.ReadInt32(Native.GetSidSubAuthority(sid, (uint)(count - 1)));
            }
            finally { Marshal.FreeHGlobal(buf); }
        }
        finally { Native.CloseHandle(token); }
    }

    /// <summary>The app a UWP frame (ApplicationFrameHost) shows: its CoreWindow child's process.</summary>
    static int? HostedPid(IntPtr frame)
    {
        var framePid = Native.PidOf(frame);
        int? found = null;
        Native.EnumChildWindows(frame, (h, _) =>
        {
            var pid = Native.PidOf(h);
            if (pid != framePid && Native.ClassOf(h) == "Windows.UI.Core.CoreWindow") { found = (int)pid; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    /// <summary>Whether an Explorer window shows the Control Panel (Credential Manager among it), read from the shell's
    /// list of open folders. Not answered (the shell busy, COM refused) counts as Control Panel: the floor fails closed.</summary>
    static bool ShowsControlPanel(IntPtr hwnd)
    {
        try
        {
            var type = Type.GetTypeFromProgID("Shell.Application");
            if (type is null) return true;
            dynamic shell = Activator.CreateInstance(type)!;
            try
            {
                foreach (var w in shell.Windows())
                {
                    if ((long)w.HWND != hwnd.ToInt64()) continue;
                    string path = w.Document.Folder.Self.Path;
                    // the Control Panel namespace, in category or icon view
                    return path.Contains("{26EE0668-A00A-44D7-9371-BEB064C98683}", StringComparison.OrdinalIgnoreCase)
                        || path.Contains("{21EC2020-3AEA-1069-A2DD-08002B30309D}", StringComparison.OrdinalIgnoreCase);
                }
                return false;
            }
            finally { Marshal.FinalReleaseComObject(shell); }
        }
        catch (Exception e) when (e is COMException or InvalidCastException or Microsoft.CSharp.RuntimeBinder.RuntimeBinderException)
        {
            return true;
        }
    }

    /// <summary>Top-level windows a person would switch between (visible, not owned, not tool windows, not cloaked), front to back.</summary>
    public static IEnumerable<IntPtr> AppWindows() => Native.TopLevelWindows().Where(h =>
        Native.IsWindowVisible(h) && Native.GetWindow(h, Native.GW_OWNER) == IntPtr.Zero
        && (Native.GetWindowLongPtr(h, Native.GWL_EXSTYLE).ToInt64() & Native.WS_EX_TOOLWINDOW) == 0
        && !Native.IsCloaked(h) && Native.GetWindowTextLength(h) > 0);

    public int? ForegroundPid()
    {
        var fg = Native.GetForegroundWindow();
        return fg == IntPtr.Zero ? null : OfWindow(fg).Pid;
    }

    public IReadOnlyList<AppEntry> Running()
    {
        var front = ForegroundPid();
        var byPid = new Dictionary<int, (Target T, bool AllMinimized)>();
        foreach (var h in AppWindows())
        {
            var t = OfWindow(h);
            if (t.Pid is not { } pid) continue;
            var min = Native.IsIconic(h);
            byPid[pid] = byPid.TryGetValue(pid, out var e) ? (e.T, e.AllMinimized && min) : (t, min);
        }
        return byPid.Values.Select(v => new AppEntry(v.T.Pid!.Value, v.T.AppId ?? "", v.T.Exe ?? "", v.T.Label, v.T.Pid == front, v.AllMinimized)).ToList();
    }

    static IEnumerable<string> StartMenuShortcuts()
    {
        foreach (var root in new[]
                 {
                     Environment.GetFolderPath(Environment.SpecialFolder.CommonStartMenu),
                     Environment.GetFolderPath(Environment.SpecialFolder.StartMenu),
                 })
        {
            if (string.IsNullOrEmpty(root) || !Directory.Exists(root)) continue;
            IEnumerable<string> files;
            try { files = Directory.EnumerateFiles(root, "*.lnk", SearchOption.AllDirectories).ToList(); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { continue; }
            foreach (var f in files) yield return f;
        }
    }

    static string? ShortcutTarget(string lnk)
    {
        try
        {
            var type = Type.GetTypeFromProgID("WScript.Shell");
            if (type is null) return null;
            dynamic shell = Activator.CreateInstance(type)!;
            try
            {
                string target = shell.CreateShortcut(lnk).TargetPath;
                return target.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && File.Exists(target) ? target : null;
            }
            finally { Marshal.FinalReleaseComObject(shell); }
        }
        catch (Exception e) when (e is COMException or Microsoft.CSharp.RuntimeBinder.RuntimeBinderException) { return null; }
    }

    InstalledApp FromPath(string path, string displayName)
    {
        var exe = Path.GetFileName(path).ToLowerInvariant();
        var running = Running().FirstOrDefault(a => a.Exe == exe);
        return new InstalledApp(exe, Path.GetFileNameWithoutExtension(path), displayName, path, running is not null, running?.Pid);
    }

    /// <summary>An app by id or name: running apps first, then the Start menu's shortcuts (an exact name before a unique
    /// partial one), then an exe on the system path or one the registry's App Paths names. Packaged apps are found only
    /// while they run.</summary>
    public InstalledApp? Find(string query)
    {
        var q = query.Trim();
        if (q.Length == 0) return null;
        var lower = q.ToLowerInvariant();
        var bare = lower.EndsWith(".exe") ? lower[..^4] : lower;
        foreach (var a in Running())
        {
            if (a.AppId == lower || a.Exe == lower || a.Exe == bare + ".exe" || a.Name.Equals(q, StringComparison.OrdinalIgnoreCase))
            {
                var path = PathOf(a.Pid) ?? a.Exe;
                return new InstalledApp(a.AppId, Path.GetFileNameWithoutExtension(a.Exe), a.Name, path, true, a.Pid);
            }
        }
        var links = StartMenuShortcuts().Select(l => (Link: l, Stem: Path.GetFileNameWithoutExtension(l))).ToList();
        foreach (var (link, stem) in links.Where(x => x.Stem.Equals(q, StringComparison.OrdinalIgnoreCase)))
            if (ShortcutTarget(link) is { } t) return FromPath(t, stem);
        var partial = links.Where(x => x.Stem.Contains(q, StringComparison.OrdinalIgnoreCase)).ToList();
        if (partial.Count == 1 && ShortcutTarget(partial[0].Link) is { } pt) return FromPath(pt, partial[0].Stem);
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            string candidate;
            try { candidate = Path.Combine(dir.Trim(), bare + ".exe"); }
            catch (ArgumentException) { continue; }
            if (File.Exists(candidate)) return FromPath(candidate, NameOf(candidate, bare) ?? bare);
        }
        if (AppPaths.Resolve(bare + ".exe", RegisteredPaths, File.Exists) is { } registered)
            return FromPath(registered, NameOf(registered, bare) ?? bare);
        return null;
    }

    static IEnumerable<string?> RegisteredPaths(string exe)
    {
        foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
        {
            string? value = null;
            try
            {
                using var key = hive.OpenSubKey($@"{AppPaths.Key}\{exe}");
                value = key?.GetValue(null) as string;
            }
            catch (Exception e) when (e is ArgumentException or SecurityException or IOException or UnauthorizedAccessException) { }
            yield return value;
        }
    }

    static string? PathOf(int pid)
    {
        var h = Native.OpenProcess(Native.PROCESS_QUERY_LIMITED_INFORMATION, false, (uint)pid);
        if (h == IntPtr.Zero) return null;
        try
        {
            var size = 1024;
            var sb = new StringBuilder(size);
            return Native.QueryFullProcessImageName(h, 0, sb, ref size) ? sb.ToString() : null;
        }
        finally { Native.CloseHandle(h); }
    }

    [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IApplicationActivationManager
    {
        int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string appUserModelId, [MarshalAs(UnmanagedType.LPWStr)] string? arguments, int options, out uint processId);
    }

    [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")]
    class ApplicationActivationManager { }

    /// <summary>Launches (or brings forward) the app and waits up to about three seconds for it to be in front.</summary>
    public JsonObject Open(string appId)
    {
        int pid;
        if (appId.Contains('!'))
        {
            var mgr = (IApplicationActivationManager)new ApplicationActivationManager();
            var hr = mgr.ActivateApplication(appId, null, 0, out var p);
            if (hr != 0) throw HelperError.Internal($"could not open {appId} (0x{hr:x8})");
            pid = (int)p;
        }
        else
        {
            var running = Running().FirstOrDefault(a => a.AppId == appId.ToLowerInvariant() || a.Exe == appId.ToLowerInvariant());
            if (running is not null)
            {
                pid = running.Pid;
                var win = AppWindows().FirstOrDefault(h => OfWindow(h).Pid == pid);
                if (win != IntPtr.Zero)
                {
                    // a minimized window stays minimized through SetForegroundWindow alone (WindowRestore.ShouldRestore
                    // is the decision, tested without Win32); ShowWindowAsync so a hung app is never waited on
                    if (WindowRestore.ShouldRestore(Native.IsIconic(win))) Native.ShowWindowAsync(win, Native.SW_RESTORE);
                    Native.SetForegroundWindow(win);
                }
            }
            else
            {
                var app = Find(appId) ?? throw HelperError.InvalidParams($"no app with id {appId}");
                using var proc = Process.Start(new ProcessStartInfo(app.Path) { UseShellExecute = true })
                    ?? throw HelperError.Internal($"could not open {appId}");
                pid = proc.Id;
            }
        }
        for (var i = 0; i < 30 && ForegroundPid() != pid; i++)
        {
            Thread.Sleep(100);
            // a launcher (a stub exe, a single-instance app) may hand off to another process: follow the window's
            var win = AppWindows().FirstOrDefault(h => string.Equals(OfWindow(h).AppId, appId, StringComparison.OrdinalIgnoreCase));
            if (win != IntPtr.Zero && OfWindow(win).Pid is { } wp) pid = wp;
        }
        var t = OfProcess(pid);
        return J.Obj(("pid", pid), ("bundleId", t.AppId ?? appId), ("name", t.Label), ("frontmost", ForegroundPid() == pid));
    }
}
