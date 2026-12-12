// Key names to Windows virtual-key codes and modifiers, for input.key: `cmd` means Ctrl on Windows (main's cmd+v
// pastes), `win` the Windows key, and the combinations that reach the system rather than an app are named.
namespace MoPilot.ComputerUse.Core;

[Flags]
public enum Mods { None = 0, Ctrl = 1, Shift = 2, Alt = 4, Win = 8 }

public readonly record struct KeyCombo(ushort Vk, Mods Mods, bool Extended);

public static class Keys
{
    public const ushort VkEscape = 0x1B;
    public const ushort VkShift = 0x10, VkCtrl = 0x11, VkAlt = 0x12, VkLWin = 0x5B;

    static readonly Dictionary<string, ushort> Named = new(StringComparer.OrdinalIgnoreCase)
    {
        ["return"] = 0x0D, ["enter"] = 0x0D, ["tab"] = 0x09, ["space"] = 0x20, ["backspace"] = 0x08, ["delete"] = 0x08,
        ["escape"] = VkEscape, ["esc"] = VkEscape, ["forwarddelete"] = 0x2E, ["del"] = 0x2E, ["insert"] = 0x2D,
        ["shift"] = VkShift, ["ctrl"] = VkCtrl, ["control"] = VkCtrl, ["cmd"] = VkCtrl, ["alt"] = VkAlt, ["option"] = VkAlt,
        ["win"] = VkLWin,
        ["home"] = 0x24, ["end"] = 0x23, ["pageup"] = 0x21, ["pagedown"] = 0x22,
        ["left"] = 0x25, ["up"] = 0x26, ["right"] = 0x27, ["down"] = 0x28,
        // computer_key sends the model's spelling as it is
        ["page_up"] = 0x21, ["page_down"] = 0x22, ["forward_delete"] = 0x2E,
        ["arrowleft"] = 0x25, ["arrowup"] = 0x26, ["arrowright"] = 0x27, ["arrowdown"] = 0x28,
        ["=" ] = 0xBB, ["-"] = 0xBD, [","] = 0xBC, ["."] = 0xBE, ["/"] = 0xBF, ["`"] = 0xC0, [";"] = 0xBA,
        ["["] = 0xDB, ["\\"] = 0xDC, ["]"] = 0xDD, ["'"] = 0xDE,
    };

    /// <summary>The characters a US layout types with Shift, as the key under them (the OEM codes above are US too).
    /// None of these keys is one SystemCombo refuses, with or without the added Shift; keep it so.</summary>
    static readonly Dictionary<char, ushort> Shifted = new()
    {
        ['!'] = '1', ['@'] = '2', ['#'] = '3', ['$'] = '4', ['%'] = '5', ['^'] = '6', ['&'] = '7', ['*'] = '8',
        ['('] = '9', [')'] = '0', ['_'] = 0xBD, ['{'] = 0xDB, ['}'] = 0xDD, ['|'] = 0xDC, [':'] = 0xBA,
        ['"'] = 0xDE, ['<'] = 0xBC, ['>'] = 0xBE, ['?'] = 0xBF, ['~'] = 0xC0,
    };

    /// <summary>Keys sent with KEYEVENTF_EXTENDEDKEY (the navigation block), so they are not read as the numeric pad's.</summary>
    static readonly HashSet<ushort> ExtendedVks = [0x2D, 0x2E, 0x24, 0x23, 0x21, 0x22, 0x25, 0x26, 0x27, 0x28];

    static readonly Dictionary<string, Mods> Modifier = new(StringComparer.OrdinalIgnoreCase)
    {
        ["cmd"] = Mods.Ctrl, ["command"] = Mods.Ctrl, ["ctrl"] = Mods.Ctrl, ["control"] = Mods.Ctrl,
        ["shift"] = Mods.Shift, ["alt"] = Mods.Alt, ["option"] = Mods.Alt, ["opt"] = Mods.Alt,
        ["win"] = Mods.Win, ["super"] = Mods.Win, ["meta"] = Mods.Win,
    };

    static ushort? VkOf(string key)
    {
        if (Named.TryGetValue(key, out var vk)) return vk;
        if (key.Length == 1)
        {
            var c = char.ToUpperInvariant(key[0]);
            if (c is >= 'A' and <= 'Z' or >= '0' and <= '9') return c;
        }
        if (key.Length is 2 or 3 && (key[0] is 'f' or 'F') && int.TryParse(key[1..], out var f) && f is >= 1 and <= 24)
            return (ushort)(0x70 + f - 1);
        return null;
    }

    /// <summary>"cmd+shift+t", "Return", "ctrl+a": the key last; an unknown name gives null.</summary>
    public static KeyCombo? Parse(string spec)
    {
        var parts = spec.Split('+');
        var key = parts[^1].Trim();
        if (key.Length == 0)
        {
            // "ctrl++" or "+": the last key is the plus sign itself
            if (parts.Length >= 2 && parts[^2].Length == 0 && spec.EndsWith('+')) key = "=";
            else return null;
            parts = parts[..^1];
        }
        var mods = Mods.None;
        ushort vk;
        if (key.Length == 1 && Shifted.TryGetValue(key[0], out var under)) (vk, mods) = (under, Mods.Shift);
        else if (VkOf(key) is { } named) vk = named;
        else return null;
        foreach (var m in parts[..^1])
        {
            if (!Modifier.TryGetValue(m.Trim(), out var f)) return null;
            mods |= f;
        }
        return new KeyCombo(vk, mods, ExtendedVks.Contains(vk));
    }

    /// <summary>Modifier names only ("ctrl+shift"), for a click with keys held; null when a name is unknown.</summary>
    public static Mods? ParseModifiers(string spec)
    {
        var mods = Mods.None;
        foreach (var m in spec.Split('+', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (!Modifier.TryGetValue(m, out var f)) return null;
            mods |= f;
        }
        return mods;
    }

    /// <summary>The modifier keys of `mods`, in the order they go down (and come up in reverse).</summary>
    public static IReadOnlyList<ushort> ModifierVks(Mods mods)
    {
        var out_ = new List<ushort>();
        if (mods.HasFlag(Mods.Ctrl)) out_.Add(VkCtrl);
        if (mods.HasFlag(Mods.Shift)) out_.Add(VkShift);
        if (mods.HasFlag(Mods.Alt)) out_.Add(VkAlt);
        if (mods.HasFlag(Mods.Win)) out_.Add(VkLWin);
        return out_;
    }

    /// <summary>Combinations Windows itself takes (switching, closing or locking, the Start menu, the secure attention
    /// sequence): refused by the helper whatever main sends, since their effect is outside any granted app.</summary>
    public static string? SystemCombo(KeyCombo c)
    {
        if (c.Mods.HasFlag(Mods.Win)) return "a Windows-key shortcut";
        if (c.Vk == VkLWin || c.Vk == 0x5C) return "the Windows key";
        if (c.Mods.HasFlag(Mods.Alt) && c.Vk is 0x09 or 0x1B) return "an app switch (alt+tab)";
        if (c.Mods.HasFlag(Mods.Alt) && c.Vk == 0x73) return "closing an app (alt+f4)";
        if (c.Mods.HasFlag(Mods.Ctrl) && c.Mods.HasFlag(Mods.Alt) && c.Vk == 0x2E) return "the secure attention sequence";
        if (c.Mods.HasFlag(Mods.Ctrl) && c.Mods.HasFlag(Mods.Shift) && c.Vk == VkEscape) return "Task Manager";
        if (c.Mods.HasFlag(Mods.Ctrl) && c.Vk == VkEscape) return "the Start menu";
        return null;
    }
}
