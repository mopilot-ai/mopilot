// The UI Automation tree of an app as the tools read it: the app, its top-level windows (in a stable order, so an id
// still names the same window later) and their control-view descendants, with AX roles, frames in points and no
// password values; plus pressing, focusing and the focused text element.
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Windows.Automation;
using System.Windows.Automation.Text;
using MoPilot.ComputerUse.Core;

namespace MoPilot.ComputerUse;

sealed class Uia
{
    /// <summary>A tree walk stops here and says it was cut, so an app that answers slowly can't hold the work queue.</summary>
    const int WalkBudgetMs = 5000;
    readonly Apps apps;
    readonly Func<CoordinateSpace> space;

    public Uia(Apps apps, Func<CoordinateSpace> space)
    {
        this.apps = apps;
        this.space = space;
    }

    static readonly CacheRequest Props = MakeCache();

    static CacheRequest MakeCache()
    {
        var c = new CacheRequest { AutomationElementMode = AutomationElementMode.Full, TreeScope = TreeScope.Element };
        foreach (var p in new AutomationProperty[]
                 {
                     AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.IsPasswordProperty,
                     AutomationElement.BoundingRectangleProperty, AutomationElement.HasKeyboardFocusProperty, AutomationElement.IsEnabledProperty,
                     AutomationElement.HelpTextProperty, AutomationElement.AutomationIdProperty, AutomationElement.ProcessIdProperty,
                     ValuePattern.ValueProperty, ValuePattern.IsReadOnlyProperty,
                 })
            c.Add(p);
        return c;
    }

    /// <summary>The app's top-level windows, ordered by handle: z-order changes between a snapshot and a press, handles don't.</summary>
    List<IntPtr> WindowsOf(int pid) => Native.TopLevelWindows()
        .Where(h => Native.IsWindowVisible(h) && !Native.IsCloaked(h) && apps.OfWindow(h).Pid == pid)
        .OrderBy(h => h.ToInt64())
        .ToList();

    static object? Cached(AutomationElement e, AutomationProperty p)
    {
        try
        {
            var v = e.GetCachedPropertyValue(p, true);
            return v == AutomationElement.NotSupported ? null : v;
        }
        catch (InvalidOperationException) { return null; }
    }

    ElementInfo InfoOf(AutomationElement e)
    {
        var type = (Cached(e, AutomationElement.ControlTypeProperty) as ControlType)?.ProgrammaticName ?? "Custom";
        var password = Cached(e, AutomationElement.IsPasswordProperty) is true;
        var (role, subrole) = Roles.Of(type, password);
        var name = Cached(e, AutomationElement.NameProperty) as string;
        var help = Cached(e, AutomationElement.HelpTextProperty) as string;
        Rect? frame = null;
        if (Cached(e, AutomationElement.BoundingRectangleProperty) is System.Windows.Rect r && !r.IsEmpty && r.Width > 0)
            frame = space().ToPoints(new Rect(r.X, r.Y, r.Width, r.Height));
        return new ElementInfo(role, subrole, NullIfEmpty(name), NullIfEmpty(help), frame);
    }

    static string? NullIfEmpty(string? s) => string.IsNullOrEmpty(s) ? null : s;
    static string Clip(string s) => s.Length > 200 ? s[..200] : s;

    static AutomationElement? Refresh(AutomationElement e)
    {
        try { return e.GetUpdatedCache(Props); }
        catch (ElementNotAvailableException) { return null; }
    }

    public JsonObject Snapshot(int pid, int maxDepth, int maxNodes)
    {
        var count = 0;
        var truncated = false;
        var watch = Stopwatch.StartNew();
        var walker = TreeWalker.ControlViewWalker;

        JsonObject? Walk(AutomationElement e, string path, int depth)
        {
            if (count >= maxNodes || watch.ElapsedMilliseconds > WalkBudgetMs) { truncated = true; return null; }
            count++;
            var info = InfoOf(e);
            var node = J.Obj(("id", path), ("role", info.Role));
            if (info.Subrole is { } sr) node["subrole"] = sr;
            if (info.Title is { } t) node["title"] = Clip(t);
            if (info.Description is { } d) node["help"] = Clip(d);
            if (Cached(e, AutomationElement.AutomationIdProperty) is string { Length: > 0 } aid) node["automationId"] = Clip(aid);
            // a password box never carries its value
            if (!info.IsPassword && Cached(e, ValuePattern.ValueProperty) is string { Length: > 0 } v) node["value"] = Clip(v);
            if (info.Frame is { } f) node["frame"] = J.Obj(("x", f.X), ("y", f.Y), ("w", f.W), ("h", f.H));
            if (Cached(e, AutomationElement.HasKeyboardFocusProperty) is true) node["focused"] = true;
            if (Cached(e, AutomationElement.IsEnabledProperty) is false) node["enabled"] = false;
            if (depth >= maxDepth) { truncated = true; return node; }
            var kids = new JsonArray();
            var i = 0;
            AutomationElement? child;
            try { child = walker.GetFirstChild(e, Props); }
            catch (ElementNotAvailableException) { child = null; }
            while (child is not null)
            {
                var c = Walk(child, $"{path}.{i}", depth + 1);
                if (c is null) break;
                kids.Add(c);
                i++;
                try { child = walker.GetNextSibling(child, Props); }
                catch (ElementNotAvailableException) { child = null; }
            }
            if (kids.Count > 0) node["children"] = kids;
            return node;
        }

        count++;
        var app = apps.OfProcess(pid);
        var root = J.Obj(("id", "0"), ("role", "AXApplication"), ("title", app.Label));
        var windows = new JsonArray();
        var wi = 0;
        foreach (var h in WindowsOf(pid))
        {
            AutomationElement? w;
            try { w = AutomationElement.FromHandle(h).GetUpdatedCache(Props); }
            catch (Exception e) when (e is ElementNotAvailableException or ArgumentException) { w = null; }
            if (w is null) { wi++; continue; }
            if (Walk(w, $"0.{wi}", 1) is not { } n) break;
            windows.Add(n);
            wi++;
        }
        if (windows.Count > 0) root["children"] = windows;
        return J.Obj(("root", root), ("nodes", count), ("truncated", truncated));
    }

    sealed class Element(AutomationElement e, ElementInfo info) : IElement
    {
        public ElementInfo Info { get; } = info;

        public bool Press()
        {
            // Invoke on a control that opens a modal dialog blocks until it closes: done on its own thread, and taken
            // as done once it has not failed within two seconds
            var task = Task.Run(() =>
            {
                if (e.TryGetCurrentPattern(InvokePattern.Pattern, out var inv)) { ((InvokePattern)inv).Invoke(); return true; }
                if (e.TryGetCurrentPattern(TogglePattern.Pattern, out var tog)) { ((TogglePattern)tog).Toggle(); return true; }
                if (e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out var sel)) { ((SelectionItemPattern)sel).Select(); return true; }
                if (e.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out var ec))
                {
                    var p = (ExpandCollapsePattern)ec;
                    if (p.Current.ExpandCollapseState == ExpandCollapseState.Collapsed) p.Expand(); else p.Collapse();
                    return true;
                }
                return false;
            });
            try { return task.Wait(2000) ? task.Result : true; }
            catch (AggregateException) { return false; }
        }

        public bool Focus()
        {
            try { e.SetFocus(); return true; }
            catch (Exception ex) when (ex is InvalidOperationException or ElementNotAvailableException) { return false; }
        }
    }

    /// <summary>The element an ax.snapshot id ("0.1.3": the app, its window, then child indexes) names now.</summary>
    public IElement? Find(int pid, string path)
    {
        var parts = path.Split('.');
        if (parts.Length < 2 || parts[0] != "0" || !parts.Skip(1).All(p => int.TryParse(p, out _))) return null;
        var idx = parts.Skip(1).Select(int.Parse).ToList();
        var windows = WindowsOf(pid);
        if (idx[0] < 0 || idx[0] >= windows.Count) return null;
        AutomationElement? e;
        try { e = AutomationElement.FromHandle(windows[idx[0]]); }
        catch (Exception ex) when (ex is ElementNotAvailableException or ArgumentException) { return null; }
        var walker = TreeWalker.ControlViewWalker;
        foreach (var i in idx.Skip(1))
        {
            try
            {
                var c = walker.GetFirstChild(e);
                for (var k = 0; k < i && c is not null; k++) c = walker.GetNextSibling(c);
                e = c;
            }
            catch (ElementNotAvailableException) { return null; }
            if (e is null) return null;
        }
        var cached = Refresh(e);
        return cached is null ? null : new Element(cached, InfoOf(cached));
    }

    static AutomationElement? FocusedElement()
    {
        try { return AutomationElement.FocusedElement?.GetUpdatedCache(Props); }
        catch (Exception e) when (e is ElementNotAvailableException or InvalidOperationException) { return null; }
    }

    public bool FocusIsPassword() => FocusedElement() is { } e && Cached(e, AutomationElement.IsPasswordProperty) is true;

    public FocusedText? Focused()
    {
        if (FocusedElement() is not { } e || Cached(e, AutomationElement.ProcessIdProperty) is not int pid) return null;
        var info = InfoOf(e);
        var value = info.IsPassword ? null : Cached(e, ValuePattern.ValueProperty) as string;
        var settable = Cached(e, ValuePattern.IsReadOnlyProperty) is false;
        var (start, length) = Selection(e);
        return new FocusedText(apps.OfProcess(pid), info, value, start, length, settable);
    }

    /// <summary>The selection's offset and length in the element's text, through the Text pattern; null when it has none.</summary>
    static (int?, int?) Selection(AutomationElement e) =>
        SelectionText(e) is { } s ? (s.Before.Length, s.Selected.Length) : (null, null);

    /// <summary>The element's text before the selection, and the selected text.</summary>
    static (string Before, string Selected)? SelectionText(AutomationElement e)
    {
        try
        {
            if (!e.TryGetCurrentPattern(TextPattern.Pattern, out var tp)) return null;
            var text = (TextPattern)tp;
            var sel = text.GetSelection();
            if (sel.Length == 0) return null;
            var before = text.DocumentRange.Clone();
            before.MoveEndpointByRange(TextPatternRangeEndpoint.End, sel[0], TextPatternRangeEndpoint.Start);
            return (before.GetText(-1), sel[0].GetText(-1));
        }
        catch (Exception ex) when (ex is InvalidOperationException or ElementNotAvailableException) { return null; }
    }

    /// <summary>Replaces the focused text field's selection: its value with the selection swapped for `text` (UI
    /// Automation has no "replace the selection"), the caret left after it. Rejected, with nothing written, for what
    /// TextWrite does not take and where the Value pattern or the selection (Text pattern) does not answer or agree.</summary>
    public TextInsert Insert(string text)
    {
        if (FocusedElement() is not { } e) return TextInsert.Rejected;
        try
        {
            if (!TextWrite.Takes(e.Current.ControlType.ProgrammaticName, e.Current.FrameworkId)) return TextInsert.Rejected;
            if (!e.TryGetCurrentPattern(ValuePattern.Pattern, out var vp)) return TextInsert.Rejected;
            var value = (ValuePattern)vp;
            if (value.Current.IsReadOnly) return TextInsert.Rejected;
            var current = value.Current.Value ?? "";
            // without a selection that agrees with the value the caret is unknown, and keystrokes still find it
            if (SelectionText(e) is not { } sel || !TextWrite.SelectionMatches(current, sel.Before, sel.Selected)) return TextInsert.Rejected;
            var (next, leading) = TextWrite.Splice(current, sel.Before.Length, sel.Selected.Length, text);
            value.SetValue(next);
            return PlaceCaret(e, leading) ? TextInsert.Written : TextInsert.CaretUnplaced;
        }
        catch (Exception ex) when (ex is InvalidOperationException or ElementNotAvailableException or ElementNotEnabledException) { return TextInsert.Rejected; }
    }

    /// <summary>Puts the caret after `leading`: a value write can reset it to the start, where the next insert or
    /// keystroke would land. False when it could not; never throws, since the text is already written.</summary>
    static bool PlaceCaret(AutomationElement e, string leading)
    {
        try
        {
            if (!e.TryGetCurrentPattern(TextPattern.Pattern, out var tp)) return false;
            var document = ((TextPattern)tp).DocumentRange;
            TextPatternRange Prefix(int positions)
            {
                var range = document.Clone();
                range.MoveEndpointByRange(TextPatternRangeEndpoint.End, range, TextPatternRangeEndpoint.Start);
                range.MoveEndpointByUnit(TextPatternRangeEndpoint.End, TextUnit.Character, positions);
                return range;
            }
            // only a position whose preceding text reads as `leading` is selected
            if (TextWrite.FindCaret(leading, n => Prefix(n).GetText(-1)) is not { } at) return false;
            var caret = Prefix(at);
            caret.MoveEndpointByRange(TextPatternRangeEndpoint.Start, caret, TextPatternRangeEndpoint.End);
            caret.Select();
            return true;
        }
        catch (Exception ex) when (ex is InvalidOperationException or ElementNotAvailableException or ElementNotEnabledException or ArgumentException or COMException or NotSupportedException) { return false; }
    }
}
