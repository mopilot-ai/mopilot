// When text.insert may write a field's value, and what the write and the caret after it are. Ported from Orca's Windows
// provider (Invoke-OrcaElementTextInsertion, Invoke-OrcaValueTextInsertion, Set-OrcaTextCaret), MIT, Lovecast Inc.:
// see Orca.NOTICE.
using System.Globalization;

namespace MoPilot.ComputerUse.Core;

public static class TextWrite
{
    /// <summary>Only text fields take a value write: list and tree items answer the Value pattern too, where a write
    /// renames them. Never Chromium's (browsers, Electron): it applies a write as replaced inner text, which editors with
    /// a model of their own miss or revert. A refused field is typed into instead.</summary>
    public static bool Takes(string? controlType, string? frameworkId) =>
        controlType is "ControlType.Edit" or "ControlType.Document"
        && !string.Equals(frameworkId, "Chrome", StringComparison.OrdinalIgnoreCase);

    /// <summary>Whether `value` really holds `before` and then `selected` at its start: a provider whose text and value
    /// count differently (line breaks, embedded objects) would have the insert replace other characters.</summary>
    public static bool SelectionMatches(string value, string before, string selected) =>
        value.StartsWith(before + selected, StringComparison.Ordinal);

    /// <summary>How many caret positions reach the end of `leading`, where `prefixAt` reads the provider's text up to a
    /// position. The expected count first, then a search, since providers count a CRLF or a surrogate pair differently.
    /// Null when no position reads as `leading`.</summary>
    public static int? FindCaret(string leading, Func<int, string> prefixAt)
    {
        var guess = CaretPositions(leading);
        if (prefixAt(guess) == leading) return guess;
        int low = 0, high = leading.Length;
        while (low <= high)
        {
            var mid = (low + high) / 2;
            var read = prefixAt(mid);
            if (read == leading) return mid;
            if (read.Length == leading.Length) return null;
            if (read.Length < leading.Length) low = mid + 1;
            else high = mid - 1;
        }
        return null;
    }

    /// <summary>`current` with the selection replaced by `text`, and the part of it that ends where the insert does.</summary>
    public static (string Value, string Leading) Splice(string current, int start, int length, string text)
    {
        var s = Math.Clamp(start, 0, current.Length);
        var l = Math.Clamp(length, 0, current.Length - s);
        var leading = current[..s] + text;
        return (leading + current[(s + l)..], leading);
    }

    /// <summary>The caret positions in `leading`: UI Automation moves by them, and a surrogate pair, a combining
    /// sequence or a CRLF is one.</summary>
    public static int CaretPositions(string leading) => new StringInfo(leading).LengthInTextElements;
}
