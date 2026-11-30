// The helper's one UI thread (STA, with a message loop): the input hooks are called on it and the clipboard is
// opened from it; other threads run work there through Invoke.
using System.Windows.Forms;

namespace MoPilot.ComputerUse;

sealed class UiThread
{
    readonly Control control;

    /// <summary>Created on the thread that then runs Application.Run.</summary>
    public UiThread()
    {
        control = new Control();
        control.CreateControl();
        _ = control.Handle;
    }

    /// <summary>A message-only owner for the clipboard (EmptyClipboard needs a window to own it).</summary>
    public IntPtr Handle => control.Handle;

    /// <summary>A UI thread of its own (STA, with a message loop), for work that may wait on another program, such as the
    /// clipboard, so it never holds up the input hooks on the main one.</summary>
    public static UiThread Start(string name)
    {
        UiThread? made = null;
        using var ready = new ManualResetEventSlim();
        var t = new Thread(() =>
        {
            made = new UiThread();
            ready.Set();
            Application.Run();
        }) { IsBackground = true, Name = name };
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        ready.Wait();
        return made!;
    }

    public T Invoke<T>(Func<T> f) => control.InvokeRequired ? (T)control.Invoke(f) : f();

    public void Invoke(Action a)
    {
        if (control.InvokeRequired) control.Invoke(a);
        else a();
    }
}
