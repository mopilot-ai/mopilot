// The user's whole clipboard (every format that is a block of memory) saved while the desktop tools use it for a
// paste, and put back afterwards, opened from the UI thread's window.
using System.Runtime.InteropServices;

namespace MoPilot.ComputerUse;

sealed class Clipboard
{
    // formats whose data is a GDI handle or a pointer, not a movable memory block: their memory-block twins (CF_DIB,
    // CF_UNICODETEXT) carry the same content and Windows makes these from them again
    static readonly HashSet<uint> NotMemory = [2 /* BITMAP */, 3 /* METAFILEPICT */, 9 /* PALETTE */, 14 /* ENHMETAFILE */, 0x80 /* OWNERDISPLAY */,
        0x82 /* DSPBITMAP */, 0x83 /* DSPMETAFILEPICT */, 0x8E /* DSPENHMETAFILE */];
    readonly UiThread ui;
    List<(uint Format, byte[] Data)>? saved;

    public Clipboard(UiThread ui) => this.ui = ui;

    bool Open()
    {
        for (var i = 0; i < 10; i++)
        {
            if (Native.OpenClipboard(ui.Handle)) return true;
            // another program has it open for a moment
            Thread.Sleep(20);
        }
        return false;
    }

    public int Save() => ui.Invoke(() =>
    {
        var items = new List<(uint, byte[])>();
        if (!Open()) throw Core.HelperError.Internal("the clipboard is in use by another program");
        try
        {
            for (var f = Native.EnumClipboardFormats(0); f != 0; f = Native.EnumClipboardFormats(f))
            {
                if (NotMemory.Contains(f)) continue;
                var h = Native.GetClipboardData(f);
                if (h == IntPtr.Zero) continue;
                var size = (int)Native.GlobalSize(h).ToUInt64();
                var p = Native.GlobalLock(h);
                if (p == IntPtr.Zero) continue;
                try
                {
                    var bytes = new byte[size];
                    Marshal.Copy(p, bytes, 0, size);
                    items.Add((f, bytes));
                }
                finally { Native.GlobalUnlock(h); }
            }
        }
        finally { Native.CloseClipboard(); }
        saved = items;
        return items.Count;
    });

    /// <summary>`apply`: write the saved clipboard back; otherwise (the user copied something since) only forget it.</summary>
    public bool Restore(bool apply) => ui.Invoke(() =>
    {
        var items = saved;
        saved = null;
        if (!apply || items is null) return false;
        if (!Open()) return false;
        try
        {
            Native.EmptyClipboard();
            foreach (var (format, data) in items)
            {
                var h = Native.GlobalAlloc(Native.GMEM_MOVEABLE, (UIntPtr)Math.Max(data.Length, 1));
                if (h == IntPtr.Zero) continue;
                var p = Native.GlobalLock(h);
                Marshal.Copy(data, 0, p, data.Length);
                Native.GlobalUnlock(h);
                // the clipboard owns the memory once it takes it
                if (Native.SetClipboardData(format, h) == IntPtr.Zero) Native.GlobalFree(h);
            }
            return true;
        }
        finally { Native.CloseClipboard(); }
    });
}
