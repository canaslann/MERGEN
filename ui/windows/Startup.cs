using System;
using System.Windows.Forms;
using Microsoft.Win32;

// "Start with Windows" is an entry of the current user. It needs no administrator.
static class Startup
{
    // Tests use a key that Windows does not read.
    static readonly string Base = Program.Testing ? @"Software\MERGEN-test" : @"Software\Microsoft\Windows\CurrentVersion";
    static readonly string Run = Base + @"\Run", Approved = Base + @"\Explorer\StartupApproved\Run";
    const string Name = "MERGEN";
    static string Command { get { return "\"" + Application.ExecutablePath + "\" --tray"; } }

    internal static bool Enabled()
    {
        using (var run = Registry.CurrentUser.OpenSubKey(Run))
        using (var approved = Registry.CurrentUser.OpenSubKey(Approved))
        {
            if (run == null || !String.Equals(run.GetValue(Name) as string, Command, StringComparison.OrdinalIgnoreCase)) return false;
            // Task Manager can switch the entry off without removing it.
            var state = approved == null ? null : approved.GetValue(Name) as byte[];
            return state == null || state.Length == 0 || (state[0] & 1) == 0;
        }
    }

    internal static bool Set(bool enable)
    {
        try
        {
            using (var run = Registry.CurrentUser.CreateSubKey(Run))
            {
                if (enable) run.SetValue(Name, Command);
                else run.DeleteValue(Name, false);
            }
            using (var approved = Registry.CurrentUser.OpenSubKey(Approved, true))
                if (approved != null) approved.DeleteValue(Name, false);
        }
        catch (Exception error)
        {
            if (!(error is UnauthorizedAccessException || error is System.Security.SecurityException || error is System.IO.IOException)) throw;
        }
        return Enabled();
    }

    internal static void ForgetTest()
    {
        if (Program.Testing) Registry.CurrentUser.DeleteSubKeyTree(Base, false);
    }
}
