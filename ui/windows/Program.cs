using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Windows.Forms;

static class Program
{
    internal static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    internal static readonly string Home = Environment.GetCommandLineArgs().Contains("--smoke-test")
        ? Path.Combine(Root, "target", "smoke-profile")
        : Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MERGEN");
    internal static readonly string Bundle = Path.Combine(Home, "app",
        typeof(Program).Module.ModuleVersionId.ToString("N"));
    internal static bool Testing;

    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();
    [DllImport("shell32.dll")]
    static extern void SHChangeNotify(int change, uint flags, IntPtr first, IntPtr second);

    // Load the packaged SDK before the JIT resolves the window's WebView2 types.
    [MethodImpl(MethodImplOptions.NoInlining)]
    static void Run()
    {
        Application.Run(new MainWindow());
    }

    static void Unpack()
    {
        var assembly = typeof(Program).Assembly;
        bool updated = !Directory.Exists(Bundle);
        Directory.CreateDirectory(Path.Combine(Bundle, "web"));
        foreach (string resource in assembly.GetManifestResourceNames())
        {
            string file = Path.Combine(Bundle, resource.Replace('/', '\\'));
            using (var input = assembly.GetManifestResourceStream(resource))
            using (var bytes = new MemoryStream())
            {
                input.CopyTo(bytes);
                byte[] content = bytes.ToArray();
                if (!File.Exists(file) || !File.ReadAllBytes(file).SequenceEqual(content))
                    File.WriteAllBytes(file, content);
            }
        }
        // Explorer keeps showing the icon of a replaced program until its cache is told.
        if (updated && !Testing) SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
        AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs args)
        {
            var name = new AssemblyName(args.Name).Name;
            if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms")
                return null;
            return Assembly.LoadFrom(Path.Combine(Bundle, name + ".dll"));
        };
    }

    internal static void Error(Exception error)
    {
        Environment.ExitCode = 1;
        if (Testing) File.WriteAllText(Path.Combine(Root, "target", "desktop-test.txt"), error.ToString());
        else MessageBox.Show("MERGEN başlatılamadı. / MERGEN could not start.\n\n" + error.Message,
            "MERGEN", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }

    [STAThread]
    static void Main(string[] args)
    {
        Testing = args.Contains("--smoke-test");
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        try
        {
            Unpack();
            Run();
        }
        catch (Exception error) { Error(error); }
    }
}
