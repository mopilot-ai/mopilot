// Screenshots in physical pixels of one monitor, with only the granted apps' visible windows kept (or, for a display
// capture, MoPilot's and the denied apps' windows blacked out), scaled to main's size and encoded.
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using MoPilot.ComputerUse.Core;

namespace MoPilot.ComputerUse;

sealed class Capture
{
    readonly Apps apps;
    readonly Func<CoordinateSpace> space;

    public Capture(Apps apps, Func<CoordinateSpace> space)
    {
        this.apps = apps;
        this.space = space;
    }

    sealed record Win(IntPtr Hwnd, Rectangle Frame, Target Target, bool ClickThrough);

    /// <summary>Windows on screen front to back: visible, not cloaked or minimized, with a frame.</summary>
    List<Win> OnScreen() => Native.TopLevelWindows()
        .Where(h => Native.IsWindowVisible(h) && !Native.IsIconic(h) && !Native.IsCloaked(h))
        .Select(h =>
        {
            var r = Native.FrameOf(h);
            var clickThrough = (Native.GetWindowLongPtr(h, Native.GWL_EXSTYLE).ToInt64() & Native.WS_EX_TRANSPARENT) != 0;
            return new Win(h, Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom), apps.OfWindow(h), clickThrough);
        })
        .Where(w => w.Frame.Width > 0 && w.Frame.Height > 0)
        .ToList();

    static bool Included(Target t, IReadOnlyList<string> ids) =>
        t.Ids().Any(id => ids.Any(g => string.Equals(g, id, StringComparison.OrdinalIgnoreCase)));

    public Shot Take(CaptureRequest req)
    {
        var sp = space();
        Func<Win, bool>? keep = req.IncludeIds is { } ids ? w => Included(w.Target, ids) && !req.Hide(w.Target)
            : req.Pid is { } pid ? w => w.Target.Pid == pid && !req.Hide(w.Target)
            : null;
        // where to capture needs a window list; which windows to keep or black out is read again after the capture, so a
        // denied window that opened or moved in between is still blacked out
        var monitor = PickMonitor(sp, req, OnScreen(), keep);
        var mon = monitor.Physical;
        var bounds = new Rectangle((int)mon.X, (int)mon.Y, (int)mon.W, (int)mon.H);
        if (req.Region is { } region)
        {
            var r = sp.ToPhysicalRect(region);
            bounds = Rectangle.Intersect(bounds, Rectangle.Round(new RectangleF((float)r.X, (float)r.Y, (float)r.W, (float)r.H)));
            if (bounds.Width <= 0 || bounds.Height <= 0) throw HelperError.InvalidParams("region is outside the display");
        }

        using var full = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(full))
        {
            // BitBlt with CAPTUREBLT (layered windows too): Graphics.CopyFromScreen refuses that flag combination
            var screen = Native.GetDC(IntPtr.Zero);
            var dest = g.GetHdc();
            bool copied;
            try { copied = Native.BitBlt(dest, 0, 0, bounds.Width, bounds.Height, screen, bounds.X, bounds.Y, Native.SRCCOPY | Native.CAPTUREBLT); }
            finally
            {
                g.ReleaseHdc(dest);
                Native.ReleaseDC(IntPtr.Zero, screen);
            }
            if (!copied) throw HelperError.CaptureFailed($"the screen could not be read (error {System.Runtime.InteropServices.Marshal.GetLastWin32Error()})");
            var windows = OnScreen();
            using var covered = new Region(Rectangle.Empty);
            using var shown = new Region(Rectangle.Empty);
            using var hidden = new Region(Rectangle.Empty);
            var shownApps = new List<string>();
            foreach (var w in windows)
            {
                using var visible = new Region(w.Frame);
                visible.Exclude(covered);
                if (keep is not null)
                {
                    if (keep(w) && !visible.IsEmpty(g))
                    {
                        shown.Union(visible);
                        if (w.Target.AppId is { } id && !shownApps.Contains(id)) shownApps.Add(id);
                    }
                }
                // a hidden window is blacked out whole, whatever is above it: a click-through overlay over it shows it
                else if (req.Hide(w.Target)) hidden.Union(w.Frame);
                // a click-through overlay (WS_EX_TRANSPARENT) covers nothing for a granted app's window below it
                if (!w.ClickThrough) covered.Union(w.Frame);
            }
            // regions are in screen pixels; the bitmap starts at the capture's corner
            using var black = new SolidBrush(Color.Black);
            if (keep is not null)
            {
                if (req.Pid is not null && shownApps.Count == 0) throw HelperError.NoWindows($"app {req.Pid}");
                using var rest = new Region(bounds);
                rest.Exclude(shown);
                rest.Translate(-bounds.X, -bounds.Y);
                g.FillRegion(black, rest);
            }
            else
            {
                hidden.Translate(-bounds.X, -bounds.Y);
                g.FillRegion(black, hidden);
            }
            var frame = sp.ToPoints(new Rect(bounds.X, bounds.Y, bounds.Width, bounds.Height));
            var (w2, h2) = CaptureSize.Fit(bounds.Width, bounds.Height, req.MaxSide, req.MaxPixels);
            var bytes = Encode(full, w2, h2, req.Jpeg, req.Quality);
            return new Shot(bytes, w2, h2, monitor.Id, frame, req.IncludeIds, keep is not null && req.IncludeIds is not null ? shownApps : null);
        }
    }

    /// <summary>The asked display; else the one holding most of the kept apps' frontmost window; else the primary.</summary>
    static Monitor PickMonitor(CoordinateSpace sp, CaptureRequest req, List<Win> windows, Func<Win, bool>? keep)
    {
        if (req.DisplayId is { } id)
            return sp.Monitors.FirstOrDefault(m => m.Id == id) ?? throw HelperError.InvalidParams($"no display {id}");
        if (req.Region is { } region) return sp.MonitorAtPoint(region.X, region.Y);
        if (keep is not null && windows.FirstOrDefault(keep) is { } w)
            return sp.MonitorAtPhysical(w.Frame.X + w.Frame.Width / 2.0, w.Frame.Y + w.Frame.Height / 2.0);
        return sp.Monitors.FirstOrDefault(m => m.Primary) ?? sp.Monitors[0];
    }

    static byte[] Encode(Bitmap full, int w, int h, bool jpeg, double quality)
    {
        using var scaled = w == full.Width && h == full.Height ? null : new Bitmap(w, h, PixelFormat.Format24bppRgb);
        if (scaled is not null)
        {
            using var g = Graphics.FromImage(scaled);
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.DrawImage(full, new Rectangle(0, 0, w, h));
        }
        var image = scaled ?? full;
        using var ms = new MemoryStream();
        if (jpeg)
        {
            var codec = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
            using var ps = new EncoderParameters(1);
            ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Clamp(quality * 100, 1, 100));
            image.Save(ms, codec, ps);
        }
        else image.Save(ms, ImageFormat.Png);
        return ms.ToArray();
    }
}
