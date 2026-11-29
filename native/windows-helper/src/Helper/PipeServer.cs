// The named-pipe server: one instance, current user only, accepting a connection only from main's pid (asked of the
// kernel with GetNamedPipeClientProcessId), then serving JSON-RPC on it until main goes away.
using System.IO.Pipes;
using MoPilot.ComputerUse.Core;

namespace MoPilot.ComputerUse;

sealed class PipeServer(LaunchConfig config, Service service)
{
    public event Action? Authenticated;
    public event Action? Disconnected;

    /// <summary>Creates the pipe now (so main's first connect finds it) and serves on a background thread.</summary>
    public void Start()
    {
        // one instance only: a pipe of this name someone else already made fails here, and the helper exits. Overlapped
        // (Asynchronous): Windows serializes synchronous I/O on one handle, so a reply written while the read waits for
        // main's next request would wait with it
        var pipe = new NamedPipeServerStream(config.PipeName, PipeDirection.InOut, 1, PipeTransmissionMode.Byte,
            PipeOptions.CurrentUserOnly | PipeOptions.Asynchronous);
        new Thread(() => Loop(pipe)) { IsBackground = true, Name = "computer-use pipe" }.Start();
    }

    void Loop(NamedPipeServerStream pipe)
    {
        while (true)
        {
            try { pipe.WaitForConnection(); }
            catch (IOException e)
            {
                Program.Log($"pipe failed: {e.Message}");
                Disconnected?.Invoke();
                return;
            }
            uint? pid = Native.GetNamedPipeClientProcessId(pipe.SafePipeHandle.DangerousGetHandle(), out var p) ? p : null;
            if (Peer.Reject((int?)pid, config.MainPid, busy: false) is { } why)
            {
                Program.Log($"rejected connection: {why}");
                pipe.Disconnect();
                continue;
            }
            var conn = new RpcConnection(pipe, pipe, config.Token, service.Dispatch);
            conn.OnAuthenticated += () => Authenticated?.Invoke();
            service.Notify = conn.Notify;
            var authed = conn.Serve();
            service.Notify = (_, _) => { };
            if (authed)
            {
                Disconnected?.Invoke();
                return;
            }
            // an unauthenticated connection (a bad hello) ends; the next one may still come from main
            try { pipe.Disconnect(); } catch (InvalidOperationException) { }
        }
    }
}
