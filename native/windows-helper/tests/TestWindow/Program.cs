// A window for the helper's tests on a real Windows desktop: `--log <file>` gets one line per press, key and click
// that reaches it, so a test can tell what the helper's input did (and what the guard kept from it).
using System.Drawing;
using System.Windows.Forms;

namespace MoPilot.ComputerUse.TestWindow;

static class Program
{
    public static readonly Color Background = Color.FromArgb(30, 144, 255);

    [STAThread]
    static void Main(string[] args)
    {
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        var i = Array.IndexOf(args, "--log");
        var log = i >= 0 && i + 1 < args.Length ? args[i + 1] : Path.Combine(Path.GetTempPath(), "mopilot-cu-testwindow.log");
        var title = Array.IndexOf(args, "--title") is var t && t >= 0 && t + 1 < args.Length ? args[t + 1] : "MoPilot CU Test Window";
        var x = Array.IndexOf(args, "--x") is var xi && xi >= 0 ? int.Parse(args[xi + 1]) : 60;
        using var writer = new StreamWriter(new FileStream(log, FileMode.Create, FileAccess.Write, FileShare.ReadWrite)) { AutoFlush = true };
        void Log(string s)
        {
            lock (writer) writer.WriteLine(s);
        }

        var form = new Form
        {
            Text = title,
            StartPosition = FormStartPosition.Manual,
            Location = new Point(x, 60),
            ClientSize = new Size(520, 300),
            BackColor = Background,
            KeyPreview = true,
            TopMost = true,
        };
        var presses = 0;
        var label = new Label { Text = "Presses: 0", Location = new Point(20, 20), AutoSize = true, ForeColor = Color.White };
        var button = new Button { Text = "Press me", Name = "pressButton", Location = new Point(20, 50), Size = new Size(140, 40), BackColor = Color.White };
        var notes = new TextBox { Name = "notes", AccessibleName = "Notes", Text = "initial notes", Location = new Point(20, 110), Size = new Size(300, 30) };
        var secret = new TextBox { Name = "secret", AccessibleName = "Secret", Text = "hunter2", UseSystemPasswordChar = true, Location = new Point(20, 160), Size = new Size(300, 30) };
        button.Click += (_, _) =>
        {
            presses++;
            label.Text = $"Presses: {presses}";
            Log("press");
        };
        form.KeyDown += (_, e) => Log($"key:{e.KeyCode}");
        notes.TextChanged += (_, _) => Log($"notes:{notes.Text}");
        secret.TextChanged += (_, _) => Log("secret-changed");
        form.MouseDown += (_, e) => Log($"mouse:{e.Button}");
        form.Activated += (_, _) => Log("activated");
        form.Deactivate += (_, _) => Log("deactivated");
        notes.MouseDown += (_, _) => Log("mouse:notes");
        secret.MouseDown += (_, _) => Log("mouse:secret");
        form.Controls.AddRange([label, button, notes, secret]);
        form.Shown += (_, _) =>
        {
            form.Activate();
            Log($"ready {form.Handle}");
        };
        Application.Run(form);
    }
}
