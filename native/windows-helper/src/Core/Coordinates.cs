// One point space across monitors with per-monitor DPI and negative origins: what displays.list, screenshots, input,
// element frames and window bounds all use, converted to and from Windows' physical pixels in one place.
namespace MoPilot.ComputerUse.Core;

public readonly record struct Rect(double X, double Y, double W, double H)
{
    public double Right => X + W;
    public double Bottom => Y + H;
    public bool Contains(double px, double py) => px >= X && py >= Y && px < Right && py < Bottom;
    public double CenterX => X + W / 2;
    public double CenterY => Y + H / 2;
}

/// <summary>A monitor as Windows reports it to a per-monitor-DPI-aware process: its rectangle in physical pixels and
/// its scale (DPI / 96).</summary>
public sealed record Monitor(long Id, Rect Physical, double Scale, bool Primary, string Name);

/// <summary>Points are physical pixels divided by the monitor's scale, each monitor's point origin its physical origin
/// over its scale (as Chromium's, so main's Electron windows and the helper's frames agree on a layout of one scale).
/// A point no monitor holds maps through the nearest one.</summary>
public sealed class CoordinateSpace
{
    public IReadOnlyList<Monitor> Monitors { get; }

    public CoordinateSpace(IReadOnlyList<Monitor> monitors)
    {
        Monitors = monitors.Count > 0 ? monitors : [new Monitor(0, new Rect(0, 0, 1, 1), 1, true, "")];
    }

    public static Rect PointRect(Monitor m) =>
        new(m.Physical.X / m.Scale, m.Physical.Y / m.Scale, m.Physical.W / m.Scale, m.Physical.H / m.Scale);

    public Monitor MonitorAtPhysical(double x, double y) =>
        Monitors.FirstOrDefault(m => m.Physical.Contains(x, y)) ?? Nearest(Monitors, m => m.Physical, x, y);

    public Monitor MonitorAtPoint(double x, double y) =>
        Monitors.FirstOrDefault(m => PointRect(m).Contains(x, y)) ?? Nearest(Monitors, PointRect, x, y);

    public (double X, double Y) ToPoint(double px, double py)
    {
        var m = MonitorAtPhysical(px, py);
        return (px / m.Scale, py / m.Scale);
    }

    public (int X, int Y) ToPhysical(double x, double y)
    {
        var m = MonitorAtPoint(x, y);
        return ((int)Math.Round(x * m.Scale), (int)Math.Round(y * m.Scale));
    }

    /// <summary>A physical rectangle in points, scaled by the monitor that holds its top-left corner.</summary>
    public Rect ToPoints(Rect physical)
    {
        var m = MonitorAtPhysical(physical.X, physical.Y);
        return new Rect(physical.X / m.Scale, physical.Y / m.Scale, physical.W / m.Scale, physical.H / m.Scale);
    }

    public Rect ToPhysicalRect(Rect points)
    {
        var m = MonitorAtPoint(points.X, points.Y);
        return new Rect(points.X * m.Scale, points.Y * m.Scale, points.W * m.Scale, points.H * m.Scale);
    }

    static Monitor Nearest(IReadOnlyList<Monitor> ms, Func<Monitor, Rect> rect, double x, double y) =>
        ms.OrderBy(m =>
        {
            var r = rect(m);
            var dx = Math.Max(Math.Max(r.X - x, 0), x - r.Right);
            var dy = Math.Max(Math.Max(r.Y - y, 0), y - r.Bottom);
            return dx * dx + dy * dy;
        }).First();

    /// <summary>Normalized SendInput coordinates (0..65535 across the virtual desktop) for a physical pixel.</summary>
    public static (int X, int Y) Absolute(int px, int py, Rect virtualDesktop)
    {
        static int Axis(double v, double origin, double size) =>
            (int)Math.Round((v - origin) * 65535.0 / Math.Max(size - 1, 1));
        return (Math.Clamp(Axis(px, virtualDesktop.X, virtualDesktop.W), 0, 65535), Math.Clamp(Axis(py, virtualDesktop.Y, virtualDesktop.H), 0, 65535));
    }
}

public static class CaptureSize
{
    /// <summary>The image size for a capture `w`×`h` pixels with the longest side at most `maxSide` and at most
    /// `maxPixels` pixels (never upscaled).</summary>
    public static (int W, int H) Fit(int w, int h, int maxSide = 2000, int? maxPixels = null)
    {
        double pw = Math.Max(1, w), ph = Math.Max(1, h);
        var k = Math.Min(1, Math.Max(maxSide, 1) / Math.Max(pw, ph));
        if (maxPixels is > 0) k = Math.Min(k, Math.Sqrt(maxPixels.Value / (pw * ph)));
        return (Math.Max(1, (int)Math.Round(pw * k)), Math.Max(1, (int)Math.Round(ph * k)));
    }

    /// <summary>The longest side main may ask for (up to 2576 for high-resolution models).</summary>
    public static int CappedSide(int? asked, int fallback) => Math.Clamp(asked ?? fallback, 64, 2576);
}

public static class Wheel
{
    /// <summary>Pixels per wheel notch: Windows scrolls three lines a notch, about 40 pixels.</summary>
    public const int PixelsPerNotch = 40;

    /// <summary>The macOS helper's scroll (dy above zero scrolls up, dx above zero scrolls left; in lines or pixels) as
    /// Windows wheel deltas (WHEEL_DELTA 120 a notch; vertical above zero is up, horizontal above zero is right).</summary>
    public static (int H, int V) Deltas(int dx, int dy, bool lines)
    {
        static int Of(int v, bool lines) => (int)Math.Clamp(lines ? (long)v * 120 / 3 : (long)v * 120 / PixelsPerNotch, int.MinValue, int.MaxValue);
        return (-Of(dx, lines), Of(dy, lines));
    }
}
