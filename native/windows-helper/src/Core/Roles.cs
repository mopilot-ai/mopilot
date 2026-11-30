// UI Automation control types mapped onto the macOS accessibility roles the tools read (AXButton, AXTextField, the
// secure-field subrole for password boxes), and the element_changed check that compares an id's element with the
// one in the screenshot.
namespace MoPilot.ComputerUse.Core;

public static class Roles
{
    static readonly Dictionary<string, string> ByControlType = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Button"] = "AXButton", ["SplitButton"] = "AXMenuButton", ["Calendar"] = "AXGroup", ["CheckBox"] = "AXCheckBox",
        ["ComboBox"] = "AXComboBox", ["Custom"] = "AXGroup", ["DataGrid"] = "AXTable", ["DataItem"] = "AXRow",
        ["Document"] = "AXTextArea", ["Edit"] = "AXTextField", ["Group"] = "AXGroup", ["Header"] = "AXGroup",
        ["HeaderItem"] = "AXButton", ["Hyperlink"] = "AXLink", ["Image"] = "AXImage", ["List"] = "AXList",
        ["ListItem"] = "AXRow", ["Menu"] = "AXMenu", ["MenuBar"] = "AXMenuBar", ["MenuItem"] = "AXMenuItem",
        ["Pane"] = "AXGroup", ["ProgressBar"] = "AXProgressIndicator", ["RadioButton"] = "AXRadioButton",
        ["ScrollBar"] = "AXScrollBar", ["Separator"] = "AXSplitter", ["Slider"] = "AXSlider", ["Spinner"] = "AXIncrementor",
        ["StatusBar"] = "AXGroup", ["Tab"] = "AXTabGroup", ["TabItem"] = "AXRadioButton", ["Table"] = "AXTable",
        ["Text"] = "AXStaticText", ["Thumb"] = "AXValueIndicator", ["TitleBar"] = "AXGroup", ["ToolBar"] = "AXToolbar",
        ["ToolTip"] = "AXHelpTag", ["Tree"] = "AXOutline", ["TreeItem"] = "AXRow", ["Window"] = "AXWindow",
        ["AppBar"] = "AXToolbar", ["SemanticZoom"] = "AXGroup",
    };

    /// <summary>The AX role and subrole for a UIA control type's programmatic name ("ControlType.Button" or "Button").</summary>
    public static (string Role, string? Subrole) Of(string controlType, bool isPassword)
    {
        var name = controlType.StartsWith("ControlType.", StringComparison.Ordinal) ? controlType["ControlType.".Length..] : controlType;
        var role = ByControlType.TryGetValue(name, out var r) ? r : "AXUnknown";
        return isPassword ? ("AXTextField", "AXSecureTextField") : (role, null);
    }

    /// <summary>What the element an id names is now, when it is not the one main saw (role, title and description must
    /// all match); null when it is the same.</summary>
    public static string? Mismatch(string? expRole, string? expTitle, string? expDescription, string? role, string? title, string? description)
    {
        static string Clip(string? s) => s is null ? "" : s.Length > 200 ? s[..200] : s;
        if ((expRole ?? "") == (role ?? "") && Clip(expTitle) == Clip(title) && Clip(expDescription) == Clip(description)) return null;
        var name = new[] { title, description }.FirstOrDefault(s => !string.IsNullOrEmpty(s));
        return (role ?? "an element") + (name is null ? "" : $" \"{(name.Length > 80 ? name[..80] : name)}\"");
    }
}
