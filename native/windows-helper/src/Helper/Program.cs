// The Windows computer-use helper's entry: started by MoPilot's main with `--launch <config>`, it reads the config
// once, listens on its named pipe, and lives as long as main does (and no longer than 30 seconds without main).
using System.Diagnostics;
using System.Reflection;
using System.Windows.Forms;
using MoPilot.ComputerUse.Core;

namespace MoPilot.ComputerUse;

static class Program
{
    static readonly object LogLock = new();

    public static void Log(string s)
    {
        lock (LogLock)
        {
            try { Console.Error.WriteLine($"[computer-use] {s}"); } catch (IOException) { }
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        // physical pixels everywhere (monitors, window frames, hooks, SendInput): the point space is computed from them
        Native.SetProcessDpiAwarenessContext(Native.DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        var i = Array.IndexOf(args, "--launch");
        if (i < 0 || i + 1 >= args.Length)
        {
            Log("usage: --launch <config.json> (started by MoPilot)");
            return 64;
        }
        LaunchConfig config;
        try { config = LaunchConfig.Load(args[i + 1]); }
        catch (Exception e) when (e is FormatException or IOException or UnauthorizedAccessException)
        {
            Log($"bad launch config: {e.Message}");
            return 65;
        }
        Process main;
        try { main = Process.GetProcessById(config.MainPid); }
        catch (ArgumentException)
        {
            Log($"main process {config.MainPid} is not running");
            return 0;
        }

        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        var ui = new UiThread();
        var desktop = new WinDesktop(ui);
        var version = Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "dev";
        var service = new Service(config, desktop, new FileLock(Path.Combine(Path.GetTempPath(), "ai.mopilot.code.computer-use.lock")), version);
        var server = new PipeServer(config, service);
        var authenticated = false;

        void Quit(string why)
        {
            Log($"exiting: {why}");
            try { desktop.ReleaseHeld(); } catch (HelperError e) { Log($"letting go of held input: {e.Message}"); }
            try { ui.Invoke(desktop.Hooks.Uninstall); } catch (Exception e) when (e is InvalidOperationException or ObjectDisposedException) { }
            Environment.Exit(0);
        }

        service.Quit = why => ThreadPool.QueueUserWorkItem(_ =>
        {
            Thread.Sleep(100);
            Quit(why);
        });
        server.Authenticated += () => authenticated = true;
        server.Disconnected += () => Quit("main disconnected");
        try { server.Start(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            Log($"cannot listen on {config.Socket}: {e.Message}");
            return 71;
        }
        // the hooks from the start: input.idle and input.escape answer before the first input
        if (!desktop.Guard.Ensure()) Log("input hooks unavailable; input stays disabled until they install");
        main.EnableRaisingEvents = true;
        main.Exited += (_, _) => Quit("main process exited");
        if (main.HasExited) Quit("main process exited");
        var timer = new System.Windows.Forms.Timer { Interval = 30_000 };
        timer.Tick += (_, _) =>
        {
            timer.Stop();
            if (!authenticated) Quit("main never connected");
        };
        timer.Start();
        Application.Run();
        return 0;
    }
}
