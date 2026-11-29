// Starts the built helper as main would (a launch config with a pipe, a token and this process as main) and the test
// window, and talks JSON-RPC to the helper; plus the Win32 calls a test makes as "a person" (SendInput without the
// helper's marker), the clipboard and desktops.
using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Xunit.Abstractions;

[assembly: CollectionBehavior(DisableTestParallelization = true)]

namespace MoPilot.ComputerUse.Helper.Tests;

static class Paths
{
    static string Root => Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../.."));

    static string Find(string env, string relative)
    {
        var p = Environment.GetEnvironmentVariable(env);
        if (!string.IsNullOrEmpty(p)) return p;
        p = Path.Combine(Root, relative);
        if (!File.Exists(p)) throw new FileNotFoundException($"build it first (dotnet build -c Release), or set {env}", p);
        return p;
    }

    public static string Helper => Find("MOPILOT_CU_HELPER", "src/Helper/bin/Release/net8.0-windows/MoPilotComputerUse.exe");
    public static string TestWindow => Find("MOPILOT_CU_TESTWINDOW", "tests/TestWindow/bin/Release/net8.0-windows/MoPilotCuTestWindow.exe");
}

public sealed class HelperError(string reason, string message) : Exception(message)
{
    public string Reason { get; } = reason;
}

/// <summary>One helper process and its pipe.</summary>
public sealed class HelperProcess : IDisposable
{
    readonly Process process;
    readonly NamedPipeClientStream pipe;
    readonly ConcurrentDictionary<int, TaskCompletionSource<JsonObject>> pending = new();
    public readonly BlockingCollection<JsonObject> Notifications = new();
    readonly StringBuilder stderr = new();
    readonly ITestOutputHelper? output;
    readonly object writeLock = new();
    int nextId;
    public string Token { get; }
    public int Pid => process.Id;

    HelperProcess(Process process, NamedPipeClientStream pipe, string token, ITestOutputHelper? output)
    {
        this.process = process;
        this.pipe = pipe;
        Token = token;
        this.output = output;
    }

    /// <summary>Starts a helper with this process as main (or `mainPid`), connects, and says hello unless told not to.</summary>
    public static HelperProcess Start(ITestOutputHelper? output, string[]? deny = null, int? mainPid = null, bool hello = true, string? token = null)
    {
        var dir = Directory.CreateTempSubdirectory("mpcu-");
        var pipeName = "mopilot-cu-test-" + Convert.ToHexString(RandomNumberGenerator.GetBytes(8));
        var realToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var config = Path.Combine(dir.FullName, "launch.json");
        File.WriteAllText(config, new JsonObject
        {
            ["socket"] = @"\\.\pipe\" + pipeName,
            ["token"] = realToken,
            ["mainPid"] = mainPid ?? Environment.ProcessId,
            ["denyBundleIds"] = new JsonArray((deny ?? []).Select(d => (JsonNode)d).ToArray()),
        }.ToJsonString());
        var psi = new ProcessStartInfo(Paths.Helper, ["--launch", config]) { UseShellExecute = false, RedirectStandardError = true, CreateNoWindow = true };
        psi.Environment["MOPILOT_CU_DEBUG"] = "1";
        var proc = Process.Start(psi)!;
        var pipe = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
        pipe.Connect(15_000);
        var h = new HelperProcess(proc, pipe, realToken, output);
        proc.ErrorDataReceived += (_, e) => { if (e.Data is not null) lock (h.stderr) h.stderr.AppendLine(e.Data); };
        proc.BeginErrorReadLine();
        new Thread(h.ReadLoop) { IsBackground = true }.Start();
        Assert.False(File.Exists(config), "the helper deletes its launch config once read");
        if (hello) h.Call("hello", new JsonObject { ["token"] = token ?? realToken });
        return h;
    }

    public bool Closed { get; private set; }

    void ReadLoop()
    {
        var reader = new StreamReader(pipe, Encoding.UTF8);
        try
        {
            while (reader.ReadLine() is { } line)
            {
                var msg = (JsonObject)JsonNode.Parse(line)!;
                if (msg["id"] is JsonValue id && id.TryGetValue<int>(out var n) && pending.TryRemove(n, out var tcs)) tcs.SetResult(msg);
                else if (msg["method"] is not null) Notifications.Add(msg);
            }
        }
        catch (IOException) { }
        Closed = true;
        foreach (var t in pending.Values) t.TrySetException(new IOException("the helper closed the pipe"));
    }

    public Task<JsonObject> Send(string method, JsonObject? p = null, JsonNode? turn = null)
    {
        var id = Interlocked.Increment(ref nextId);
        var tcs = new TaskCompletionSource<JsonObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        pending[id] = tcs;
        var msg = new JsonObject { ["jsonrpc"] = "2.0", ["id"] = id, ["method"] = method, ["params"] = p ?? new JsonObject() };
        if (turn is not null) msg["turn"] = turn;
        var bytes = Encoding.UTF8.GetBytes(msg.ToJsonString() + "\n");
        lock (writeLock)
        {
            pipe.Write(bytes);
            pipe.Flush();
        }
        return tcs.Task;
    }

    /// <summary>The result, or a HelperError with the helper's reason.</summary>
    public JsonObject Call(string method, JsonObject? p = null, int timeoutMs = 20_000)
    {
        var t = Send(method, p);
        if (!t.Wait(timeoutMs)) throw new TimeoutException($"{method} did not answer in {timeoutMs} ms\n{Log}");
        var msg = t.Result;
        if (msg["error"] is JsonObject e) throw new HelperError((string?)e["data"]?["reason"] ?? "", (string)e["message"]!);
        return (JsonObject)msg["result"]!;
    }

    /// <summary>The raw reply to a request sent with Send (its result or error).</summary>
    public JsonObject Await(Task<JsonObject> t, int timeoutMs = 20_000)
    {
        if (!t.Wait(timeoutMs)) throw new TimeoutException($"no reply in {timeoutMs} ms\n{Log}");
        return t.Result;
    }

    public HelperError Fails(string method, JsonObject? p = null) => Assert.Throws<HelperError>(() => Call(method, p));

    public JsonObject? WaitNotification(string method, int timeoutMs)
    {
        var deadline = Environment.TickCount64 + timeoutMs;
        while (Environment.TickCount64 < deadline)
            if (Notifications.TryTake(out var n, 100) && (string?)n["method"] == method) return n;
        return null;
    }

    public string Log
    {
        get { lock (stderr) return stderr.ToString(); }
    }

    public bool WaitExit(int ms) => process.WaitForExit(ms);

    public void Dispose()
    {
        try
        {
            if (!process.HasExited && !Closed) Send("shutdown");
        }
        catch (IOException) { }
        if (!process.WaitForExit(3000)) process.Kill();
        output?.WriteLine(Log);
        pipe.Dispose();
        process.Dispose();
    }
}

/// <summary>The test window, a process of its own; its log says what reached it.</summary>
public sealed class TestWindow : IDisposable
{
    readonly Process process;
    readonly string log;
    public IntPtr Hwnd { get; }
    public int Pid => process.Id;
    public string Exe { get; }

    TestWindow(Process p, string log, IntPtr hwnd, string exe)
    {
        process = p;
        this.log = log;
        Hwnd = hwnd;
        Exe = exe;
    }

    /// <summary>`asExe`: run a copy named so (the deny floor's tests: a copy named keepass.exe is a password manager).</summary>
    public static TestWindow Start(string? asExe = null, int x = 60, string title = "MoPilot CU Test Window")
    {
        var exe = Paths.TestWindow;
        if (asExe is not null)
        {
            var copy = Path.Combine(Path.GetDirectoryName(exe)!, asExe);
            File.Copy(exe, copy, overwrite: true);
            exe = copy;
        }
        var log = Path.Combine(Path.GetTempPath(), $"mpcu-window-{Guid.NewGuid():N}.log");
        var p = Process.Start(new ProcessStartInfo(exe, ["--log", log, "--x", x.ToString(), "--title", title]) { UseShellExecute = false })!;
        var deadline = Environment.TickCount64 + 20_000;
        while (Environment.TickCount64 < deadline)
        {
            var ready = Lines(log).FirstOrDefault(l => l.StartsWith("ready "));
            if (ready is not null)
            {
                Thread.Sleep(300);
                return new TestWindow(p, log, new IntPtr(long.Parse(ready[6..])), Path.GetFileName(exe).ToLowerInvariant());
            }
            Thread.Sleep(100);
        }
        p.Kill();
        throw new TimeoutException("the test window did not open");
    }

    static string[] Lines(string path)
    {
        try
        {
            using var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            return new StreamReader(f).ReadToEnd().Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        }
        catch (FileNotFoundException) { return []; }
        catch (IOException) { return []; }
    }

    public string[] Log => Lines(log);

    /// <summary>Waits for a log line matching `pred`.</summary>
    public bool WaitFor(Func<string, bool> pred, int ms = 5000)
    {
        var deadline = Environment.TickCount64 + ms;
        while (Environment.TickCount64 < deadline)
        {
            if (Log.Any(pred)) return true;
            Thread.Sleep(50);
        }
        return false;
    }

    public void Dispose()
    {
        if (!process.HasExited) process.Kill();
        process.WaitForExit(3000);
        process.Dispose();
    }
}

/// <summary>What a person (or another program) does: SendInput without the helper's marker.</summary>
static class Person
{
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public UIntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public UIntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Explicit)] struct U { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public U u; }
    [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] i, int size);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }

    static void Send(params INPUT[] i) => Assert.Equal((uint)i.Length, SendInput((uint)i.Length, i, Marshal.SizeOf<INPUT>()));

    public static void Key(ushort vk)
    {
        Send(new INPUT { type = 1, u = new U { ki = new KEYBDINPUT { wVk = vk } } });
        Thread.Sleep(20);
        Send(new INPUT { type = 1, u = new U { ki = new KEYBDINPUT { wVk = vk, dwFlags = 2 } } });
    }

    /// <summary>Moves the pointer by (dx, dy) pixels, in a few steps as a hand would.</summary>
    public static void MoveBy(int dx, int dy)
    {
        for (var i = 0; i < 6; i++)
        {
            Send(new INPUT { type = 0, u = new U { mi = new MOUSEINPUT { dx = dx / 6, dy = dy / 6, dwFlags = 1 } } });
            Thread.Sleep(15);
        }
    }
}

static class Win
{
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr devmode, uint flags, uint access, IntPtr sa);
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr OpenDesktop(string name, uint flags, bool inherit, uint access);
    [DllImport("user32.dll", SetLastError = true)] public static extern bool SwitchDesktop(IntPtr desk);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr desk);
    public const uint GENERIC_ALL = 0x10000000;

    /// <summary>Runs `f` on an STA thread (the clipboard and WinForms need one).</summary>
    public static T Sta<T>(Func<T> f)
    {
        T result = default!;
        Exception? error = null;
        var t = new Thread(() =>
        {
            try { result = f(); }
            catch (Exception e) { error = e; }
        });
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        t.Join();
        if (error is not null) throw new AggregateException(error);
        return result;
    }
}
