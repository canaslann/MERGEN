using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

sealed class MainWindow : Form
{
    const string Page = "https://mergen.local/index.html";
    WebView2 view = new WebView2();
    readonly Timer idle = new Timer { Interval = 900000 };
    readonly Timer speechIdle = new Timer { Interval = 300000 };
    readonly System.Threading.SemaphoreSlim writing = new System.Threading.SemaphoreSlim(1, 1);
    Process speech;
    bool dropped;
    long serial;
    Process worker;
    StringBuilder incoming;
    bool busy;
    readonly NotifyIcon tray = new NotifyIcon();
    readonly ToolStripMenuItem openItem = new ToolStripMenuItem(), exitItem = new ToolStripMenuItem();
    bool shortcut, trayWanted;
    // Closing the window keeps MERGEN in the tray, so reminders still arrive.
    bool stay = true, leaving, turkish;
    int reminded;
    // Minutes of the day without notifications. Kept in a file, because the first
    // reminder can come before the page is loaded.
    int quietFrom, quietTo;
    readonly List<string> held = new List<string>();
    readonly Timer quietEnd = new Timer { Interval = 20000 };
    Process tasks;
    readonly System.Threading.SemaphoreSlim taskWriting = new System.Threading.SemaphoreSlim(1, 1);
    bool compact, wasMaximized;
    Rectangle fullBounds;

    void CompactMode(bool enable)
    {
        if (enable == compact) return;
        compact = enable;
        if (enable)
        {
            wasMaximized = WindowState == FormWindowState.Maximized;
            fullBounds = wasMaximized ? RestoreBounds : Bounds;
            WindowState = FormWindowState.Normal;
            var area = Screen.FromPoint(Cursor.Position).WorkingArea;
            MinimumSize = new Size(412, 280);
            Bounds = new Rectangle(area.Left + (area.Width-680)/2, area.Top + (area.Height-400)/3, 680, 400);
        }
        else
        {
            MinimumSize = new Size(420, 540);
            WindowState = FormWindowState.Normal;
            Bounds = fullBounds;
            if (wasMaximized) WindowState = FormWindowState.Maximized;
        }
        view.Focus();
    }

    static string ReadGpu()
    {
        string path = Path.Combine(Environment.SystemDirectory, "nvidia-smi.exe");
        if (!File.Exists(path)) return "";
        var info = new ProcessStartInfo(path,
            "--query-gpu=name,utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits")
            { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true };
        try
        {
            using (var process = Process.Start(info))
            {
                if (!process.WaitForExit(2500)) { process.Kill(); return ""; }
                return process.ExitCode == 0 ? process.StandardOutput.ReadLine() : "";
            }
        }
        catch (System.ComponentModel.Win32Exception) { return ""; }
    }

    [DllImport("user32.dll")]
    static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint key);
    [DllImport("user32.dll")]
    static extern bool UnregisterHotKey(IntPtr window, int id);

    bool QuickAccess(bool enable)
    {
        if (shortcut) UnregisterHotKey(Handle, 1);
        shortcut = enable && RegisterHotKey(Handle, 1, 0x4003, (uint)Keys.M);
        tray.Visible = trayWanted = enable;
        return !enable || shortcut;
    }

    // Two modifiers and a letter, digit or function key. 0 gives the keys back
    // to other programs while the user chooses new ones.
    bool StopKey(string value)
    {
        UnregisterHotKey(Handle, 2);
        var parts = value.Split(':');
        int modifiers, key;
        if (parts.Length != 2 || !Int32.TryParse(parts[0], out modifiers) || !Int32.TryParse(parts[1], out key)) return false;
        if (modifiers == 0) return true;
        if (modifiers != 3 && modifiers != 5 && modifiers != 6 && modifiers != 7) return false;
        if (!(key >= 48 && key <= 57 || key >= 65 && key <= 90 || key >= 112 && key <= 135)) return false;
        return RegisterHotKey(Handle, 2, 0x4000 | (uint)modifiers, (uint)key);
    }

    void Quit()
    {
        leaving = true;
        Close();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (e.CloseReason == CloseReason.UserClosing && stay && !leaving)
        {
            e.Cancel = true;
            StepBack();
            return;
        }
        base.OnFormClosing(e);
    }

    // The reminder process keeps running. The microphone closes and the model
    // leaves the graphics card after a minute without work.
    void StepBack()
    {
        tray.Visible = true;
        Hide();
        Tell("mergen-hide");
        StopSpeech();
        idle.Interval = 60000;
        string note = Path.Combine(Program.Home, "tray-note.txt");
        try
        {
            if (Program.Testing || File.Exists(note)) return;
            File.WriteAllText(note, "1");
        }
        catch (Exception) { return; }
        tray.ShowBalloonTip(10000, "MERGEN", turkish
            ? "Arka planda çalışıyorum, hatırlatmaların gelecek. Kapatmak için simgeye sağ tıklayıp Çık’ı seç."
            : "I keep running so your reminders arrive. Right-click the icon and choose Exit to quit.", ToolTipIcon.Info);
    }

    void Tell(string name)
    {
        try { if (view.CoreWebView2 != null) { var ignored = view.CoreWebView2.ExecuteScriptAsync("window.dispatchEvent(new Event('" + name + "'))"); } }
        catch (Exception) { }
    }

    void Speak(bool tr)
    {
        turkish = tr;
        openItem.Text = tr ? "MERGEN’i aç" : "Open MERGEN";
        exitItem.Text = tr ? "Çık" : "Exit";
    }

    // Started by Windows. The page and its browser are loaded when they are first needed.
    protected override void SetVisibleCore(bool value)
    {
        if (value && Program.Background)
        {
            Program.Background = false;
            if (!IsHandleCreated) CreateHandle();
            base.SetVisibleCore(false);
            tray.Visible = true;
            idle.Interval = 60000;
            WatchTasks();
            if (Program.Testing) AddTestReminder("first");
            return;
        }
        base.SetVisibleCore(value);
    }

    void RestoreWindow()
    {
        bool hidden = !Visible;
        idle.Interval = 900000;
        Show();
        if (hidden) Tell("mergen-show");
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
        view.Focus();
    }

    protected override void WndProc(ref Message message)
    {
        // MERGEN was started again while this window was open.
        if (message.Msg == Program.ShowMessage && !Program.Testing) RestoreWindow();
        if (message.Msg == 0x0312 && message.WParam.ToInt32() == 1)
        {
            RestoreWindow();
            CompactMode(true);
        }
        if (message.Msg == 0x0312 && message.WParam.ToInt32() == 2 && view.CoreWebView2!=null)
        {
            StopWorker();
            StopSpeech();
            Tell("mergen-emergency");
        }
        base.WndProc(ref message);
    }

    const int ImmersiveDarkMode = 20, BorderColor = 34, CaptionColor = 35, TextColor = 36;

    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        // Keep native resizing, snapping and caption buttons. Older Windows
        // versions ignore unsupported color attributes.
        int dark = 1;
        int surface = ColorTranslator.ToWin32(BackColor);
        int foreground = ColorTranslator.ToWin32(Color.FromArgb(238, 239, 243));
        DwmSetWindowAttribute(Handle, ImmersiveDarkMode, ref dark, sizeof(int));
        DwmSetWindowAttribute(Handle, BorderColor, ref surface, sizeof(int));
        DwmSetWindowAttribute(Handle, CaptionColor, ref surface, sizeof(int));
        DwmSetWindowAttribute(Handle, TextColor, ref foreground, sizeof(int));
    }

    // The native frame takes the page's background, so window and page read as one.
    void ApplyTheme(string value)
    {
        Color color;
        try { color = ColorTranslator.FromHtml(value); }
        catch (Exception) { return; }
        BackColor = color;
        view.DefaultBackgroundColor = color;
        bool light = color.GetBrightness() > 0.5f;
        int dark = light ? 0 : 1;
        int surface = ColorTranslator.ToWin32(color);
        int text = ColorTranslator.ToWin32(light ? Color.FromArgb(15, 24, 24) : Color.FromArgb(242, 245, 245));
        DwmSetWindowAttribute(Handle, ImmersiveDarkMode, ref dark, sizeof(int));
        DwmSetWindowAttribute(Handle, BorderColor, ref surface, sizeof(int));
        DwmSetWindowAttribute(Handle, CaptionColor, ref surface, sizeof(int));
        DwmSetWindowAttribute(Handle, TextColor, ref text, sizeof(int));
    }

    public MainWindow()
    {
        Text = "MERGEN";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        tray.Icon = Icon;
        tray.Text = "MERGEN";
        Speak(System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "tr");
        openItem.Click += delegate { RestoreWindow(); };
        exitItem.Click += delegate { Quit(); };
        tray.ContextMenuStrip = new ContextMenuStrip();
        tray.ContextMenuStrip.Items.AddRange(new ToolStripItem[] { openItem, exitItem });
        tray.MouseClick += (s, args) => { if (args.Button == MouseButtons.Left) RestoreWindow(); };
        Resize += delegate {
            if (trayWanted && WindowState == FormWindowState.Minimized) Hide();
        };
        // The icon may only be there for a reminder, see Remind.
        tray.BalloonTipClicked += delegate { RestoreWindow(); };
        Activated += delegate { tray.Visible = trayWanted; held.Clear(); };
        quietEnd.Tick += delegate { EndQuiet(); };
        try { Quiet(File.ReadAllText(QuietFile), false); }
        catch (Exception) { }
        BackColor = Color.Black;
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(420, 540);
        var screen = Screen.PrimaryScreen.WorkingArea;
        Size = new Size(Math.Min(screen.Width, 1320), Math.Min(screen.Height, 860));
        PlaceView();
        idle.Tick += delegate { StopWorker(); };
        speechIdle.Tick += delegate { StopSpeech(); };
        FormClosing += delegate { UnregisterHotKey(Handle,2); QuickAccess(false); tray.Dispose(); StopWorker(); StopSpeech(); StopTasks(); idle.Dispose(); speechIdle.Dispose(); quietEnd.Dispose(); };
        if (Program.Testing) { Opacity = 0; ShowInTaskbar = false; }
    }

    void PlaceView()
    {
        view.Dock = DockStyle.Fill;
        view.DefaultBackgroundColor = BackColor;
        view.AllowExternalDrop = true;
        Controls.Add(view);
    }

    // The page runs in processes of its own. When one ends, bring the page back
    // instead of leaving an empty window. Saved chats and reminders are not in it.
    readonly System.Collections.Generic.Queue<DateTime> crashes = new System.Collections.Generic.Queue<DateTime>();
    void Recover(CoreWebView2ProcessFailedKind kind)
    {
        bool browser = kind == CoreWebView2ProcessFailedKind.BrowserProcessExited;
        // Windows restarts the other processes by itself.
        if (IsDisposed || closing || !browser && kind != CoreWebView2ProcessFailedKind.RenderProcessExited) return;
        StopWorker();
        StopSpeech();
        while (crashes.Count > 0 && DateTime.UtcNow - crashes.Peek() > TimeSpan.FromMinutes(5)) crashes.Dequeue();
        crashes.Enqueue(DateTime.UtcNow);
        if (crashes.Count > 3)
        {
            Program.Error(new Exception("WebView2 tekrar tekrar kapandı. / WebView2 keeps closing."));
            Quit();
            return;
        }
        if (!browser)
        {
            try { view.CoreWebView2.Reload(); return; }
            catch (Exception) { }
        }
        var old = view;
        Controls.Remove(old);
        try { old.Dispose(); } catch (Exception) { }
        view = new WebView2();
        PlaceView();
        StartView();
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        if (!viewStarted) StartView();
    }

    bool loaderSet, viewStarted;
    async void StartView()
    {
        viewStarted = true;
        try
        {
            // Allowed only once, before anything else in WebView2.
            if (!loaderSet) { CoreWebView2Environment.SetLoaderDllFolderPath(Program.Bundle); loaderSet = true; }
            string profile = Program.Testing
                ? Path.Combine(Program.Root, "target", "webview-test")
                : Path.Combine(Program.Home, "profile");
            var env = await CoreWebView2Environment.CreateAsync(null, profile);
            if (IsDisposed) return;
            await view.EnsureCoreWebView2Async(env);
            if (IsDisposed) return;
            var core = view.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.SetVirtualHostNameToFolderMapping("mergen.local", Path.Combine(Program.Bundle, "web"),
                CoreWebView2HostResourceAccessKind.Deny);
            core.NewWindowRequested += (s, args) => { args.Handled = true; };
            core.NavigationStarting += (s, args) => {
                args.Cancel = args.Uri != Page;
                if (!args.Cancel) { StopWorker(); StopSpeech(); }
            };
            core.WebMessageReceived += Receive;
            // Not inside the event itself, WebView2 is still cleaning up there.
            core.ProcessFailed += (s, args) => {
                var kind = args.ProcessFailedKind;
                if (!IsDisposed && IsHandleCreated) BeginInvoke(new Action(() => Recover(kind)));
            };
            core.NavigationCompleted += delegate { if (!watching) WatchTasks(); };
            if (Program.Testing && Array.IndexOf(Environment.GetCommandLineArgs(), "--recovery") > 0)
                core.NavigationCompleted += RecoveryTest;
            else if (Program.Testing && Array.IndexOf(Environment.GetCommandLineArgs(), "--tray") > 0)
                core.NavigationCompleted += TrayTest;
            else if (Program.Testing) core.NavigationCompleted += SmokeTest;
            core.Navigate(Page);
        }
        catch (Exception error)
        {
            if (!IsDisposed) { Program.Error(error); Quit(); }
        }
    }

    public sealed class ExternalResponse {
        public ExternalResult result { get; set; }
    }
    public sealed class ExternalResult {
        public string external { get; set; }
        public bool tr { get; set; }
        public string appAction { get; set; }
        public string name { get; set; }
        public long ticket { get; set; }
        public bool direct { get; set; }
        public bool exact { get; set; }
    }
    public sealed class ActResponse {
        public DesktopApps.ActRequest result { get; set; }
    }

    static readonly string TestDesktop=Path.Combine(Program.Root,"target","desktop-test-history","files-"+Guid.NewGuid().ToString("N"));
    [DllImport("shell32.dll")]
    static extern int SHGetKnownFolderPath(ref Guid id, uint flags, IntPtr token, out IntPtr path);

    // Windows has no SpecialFolder entry for Downloads.
    static string Downloads()
    {
        var id = new Guid("374DE290-123F-4565-9164-39C4925E467B");
        IntPtr text;
        int result = SHGetKnownFolderPath(ref id, 0, IntPtr.Zero, out text);
        try { return result == 0 ? Marshal.PtrToStringUni(text) : ""; }
        finally { Marshal.FreeCoTaskMem(text); }
    }

    // The folders a request may name. The worker accepts no other full path.
    static void ShareFolders(ProcessStartInfo info)
    {
        var folders = new[] {
            new[] { "MERGEN_DOCUMENTS", Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "Belgeler" },
            new[] { "MERGEN_DOWNLOADS", Downloads(), "İndirilenler" },
            new[] { "MERGEN_PICTURES", Environment.GetFolderPath(Environment.SpecialFolder.MyPictures), "Resimler" },
            new[] { "MERGEN_MUSIC", Environment.GetFolderPath(Environment.SpecialFolder.MyMusic), "Müzik" },
            new[] { "MERGEN_VIDEOS", Environment.GetFolderPath(Environment.SpecialFolder.MyVideos), "Videolar" } };
        foreach (var folder in folders)
        {
            string path = folder[1];
            if (Program.Testing)
            {
                path = Path.Combine(TestDesktop, folder[2]);
                Directory.CreateDirectory(path);
            }
            if (!String.IsNullOrEmpty(path)) info.EnvironmentVariables[folder[0]] = path;
        }
    }

    static Process StartWorker(bool forSpeech = false, string arguments = "")
    {
        var info = new ProcessStartInfo(Path.Combine(Program.Bundle, "desktop_worker.exe"), arguments) {
            WorkingDirectory = Program.Root, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8
        };
        if(Program.Testing)Directory.CreateDirectory(TestDesktop);
        info.EnvironmentVariables["MERGEN_DESKTOP"] = Program.Testing
            ? TestDesktop
            : Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        ShareFolders(info);
        info.EnvironmentVariables["MERGEN_PRELOAD"] = forSpeech ? "0" : "1";
        info.EnvironmentVariables["MERGEN_GPU_BACKEND"] = "vulkan";
        info.EnvironmentVariables["OLLAMA_VULKAN"] = "true";
        info.EnvironmentVariables["CUDA_VISIBLE_DEVICES"] = "-1";
        if (Program.Testing || String.IsNullOrEmpty(info.EnvironmentVariables["MERGEN_CHAT_HOME"]))
            info.EnvironmentVariables["MERGEN_CHAT_HOME"] = Path.Combine(Program.Root,
                Program.Testing ? "target\\desktop-test-history" : "data\\sohbetler");
        return Process.Start(info);
    }

    // Ask the worker to end its answer. The loaded model stays ready. If it does
    // not react in time, fall back to ending the process.
    async void CancelRequest(bool keep)
    {
        var current = worker;
        // The answer was complete already. The model stays ready.
        if (!busy || current == null) { if (!keep) incoming = null; return; }
        if (!keep) dropped = true;
        long request = serial;
        try
        {
            byte[] line = Encoding.UTF8.GetBytes("{\"op\":\"" + (keep ? "cut" : "cancel") + "\"" +
                (number == "" ? "" : ",\"rid\":" + number) + "}\n");
            await writing.WaitAsync();
            try
            {
                if (worker != current || serial != request || !busy) return;
                await current.StandardInput.BaseStream.WriteAsync(line, 0, line.Length);
                await current.StandardInput.BaseStream.FlushAsync();
            }
            finally { writing.Release(); }
        }
        catch (Exception) { }
        if (keep) return;
        await Task.Delay(5000);
        if (busy && dropped && serial == request && worker == current) StopWorker();
    }

    // Listening and talking use a second worker, so MERGEN can speak while the
    // model writes and hear an interruption at any time.
    async void ReceiveSpeech(string request)
    {
        var core = view.CoreWebView2;
        speechIdle.Stop();
        Process current = speech;
        bool answered = false;
        try
        {
            if (current == null) current = speech = StartWorker(true);
            byte[] bytes = Encoding.UTF8.GetBytes(request + "\n");
            await current.StandardInput.BaseStream.WriteAsync(bytes, 0, bytes.Length);
            await current.StandardInput.BaseStream.FlushAsync();
            while (true)
            {
                string line = await current.StandardOutput.ReadLineAsync();
                if (line == null || speech != current) break;
                if (IsDisposed) return;
                bool last = line.StartsWith("{\"done\":") || line.StartsWith("{\"error\":");
                answered = last;
                core.PostWebMessageAsJson("{\"lane\":\"speech\"," + line.Substring(1));
                if (last) { speechIdle.Start(); return; }
            }
        }
        catch (Exception) { }
        if (speech == current) StopSpeech();
        if (!IsDisposed && !answered) core.PostWebMessageAsJson("{\"lane\":\"speech\",\"error\":\"voiceMissing\"}");
    }

    void StopSpeech()
    {
        speechIdle.Stop();
        var process = speech;
        speech = null;
        if (process == null) return;
        try { if (!process.HasExited) process.Kill(); }
        catch (InvalidOperationException) { }
    }

    // Reminders have a third, small worker without a model. It stays for as long
    // as the window, so neither Stop nor an idle chat can silence a reminder.
    bool watching, closing;
    async void WatchTasks()
    {
        watching = true;
        for (int failures = 0; failures < 5 && !closing; )
        {
            var clock = Stopwatch.StartNew();
            Process current = null;
            try
            {
                current = StartWorker(true, "--tasks");
                tasks = current;
                while (true)
                {
                    string line = await current.StandardOutput.ReadLineAsync();
                    if (line == null || closing) break;
                    PostTasks(line);
                    if (!line.StartsWith("{\"event\":\"due\"")) continue;
                    Remind(line);
                    if (!viewStarted) StartView();
                }
            }
            catch (Exception) { }
            if (closing) return;
            tasks = null;
            if (current != null)
            {
                try { if (!current.HasExited) current.Kill(); }
                catch (InvalidOperationException) { }
                current.Dispose();
            }
            LostTasks();
            failures = clock.Elapsed.TotalMinutes > 10 ? 1 : failures + 1;
            await Task.Delay(1000 * failures);
        }
        watching = false;
    }

    // A page that is gone or reloading must not stop the clock.
    void PostTasks(string line)
    {
        try { if (!closing && view.CoreWebView2 != null) view.CoreWebView2.PostWebMessageAsJson("{\"lane\":\"tasks\"," + line.Substring(1)); }
        catch (Exception) { }
    }

    // Requests that were waiting for the reminder worker fail right away.
    void LostTasks() { PostTasks("{\"error\":\"tasks\"}"); }

    async void SendTasks(string request)
    {
        if (tasks == null && !watching) WatchTasks();
        var current = tasks;
        try
        {
            if (current == null) throw new InvalidOperationException();
            byte[] bytes = Encoding.UTF8.GetBytes(request + "\n");
            await taskWriting.WaitAsync();
            try
            {
                await current.StandardInput.BaseStream.WriteAsync(bytes, 0, bytes.Length);
                await current.StandardInput.BaseStream.FlushAsync();
            }
            finally { taskWriting.Release(); }
        }
        catch (Exception) { LostTasks(); }
    }

    void StopTasks()
    {
        closing = true;
        var process = tasks;
        tasks = null;
        if (process == null) return;
        try { if (!process.HasExited) process.Kill(); }
        catch (InvalidOperationException) { }
    }

    public sealed class DueEvent { public string[] fresh { get; set; } }

    void Remind(string line)
    {
        var fresh = new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<DueEvent>(line).fresh;
        if (fresh != null && fresh.Length > 0) Announce(String.Join("\n", fresh), true);
    }

    static string QuietFile { get { return Path.Combine(Program.Home, "quiet-hours.txt"); } }

    bool Quiet(string value, bool save)
    {
        var parts = value.Split(':');
        int from, to;
        if (parts.Length != 2 || !Int32.TryParse(parts[0], out from) || !Int32.TryParse(parts[1], out to)) return false;
        if (from < 0 || from >= 1440 || to < 0 || to >= 1440) return false;
        quietFrom = from;
        quietTo = to;
        if (save)
        {
            try { File.WriteAllText(QuietFile, value); }
            catch (Exception) { return false; }
        }
        EndQuiet();
        return true;
    }

    bool IsQuiet()
    {
        int now = (int)DateTime.Now.TimeOfDay.TotalMinutes;
        if (quietFrom == quietTo) return false;
        return quietFrom < quietTo ? now >= quietFrom && now < quietTo : now >= quietFrom || now < quietTo;
    }

    void EndQuiet()
    {
        if (IsQuiet()) return;
        quietEnd.Stop();
        if (held.Count == 0) return;
        string text = String.Join("\n", held);
        held.Clear();
        Announce(text, true);
    }

    // The page shows everything itself. Windows helps when nobody is looking at it.
    void Announce(string text, bool keep)
    {
        if (Visible && WindowState != FormWindowState.Minimized && ActiveForm != null) return;
        if (IsQuiet())
        {
            if (keep && !held.Contains(text)) held.Add(text);
            quietEnd.Start();
            return;
        }
        reminded++;
        if (Program.Testing) return;
        if (text.Length > 240) text = text.Substring(0, 239) + "…";
        // Windows drops the notification together with its icon, so the icon
        // stays until the window is used again.
        tray.Visible = true;
        tray.ShowBalloonTip(20000, "MERGEN", text, ToolTipIcon.Info);
    }

    void StopWorker()
    {
        incoming = null;
        dropped = false;
        idle.Stop();
        var process = worker;
        worker = null;
        busy = false;
        if (process == null) return;
        try { if (!process.HasExited) process.Kill(); }
        catch (InvalidOperationException) { }
        finally { process.Dispose(); }
    }

    // The number of the request being answered. The page puts it first, the
    // worker repeats it at the end of every line.
    string number = "";
    static string NumberOf(string request)
    {
        var match = System.Text.RegularExpressions.Regex.Match(
            request.Length > 40 ? request.Substring(0, 40) : request, "^\\{\"rid\":([0-9]{1,15}),");
        return match.Success ? match.Groups[1].Value : "";
    }
    static string Numbered(string line, string rid)
    {
        string end = ",\"rid\":" + rid + "}";
        return rid == "" || line.EndsWith(end, StringComparison.Ordinal) ? line : line.Substring(0, line.Length - 1) + end;
    }

    async void Receive(object sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (args.Source != Page || IsDisposed) return;
        string request = args.WebMessageAsJson;
        if (request == "null") { CancelRequest(false); return; }
        if (request == "\"cut\"") { CancelRequest(true); return; }
        if (request.StartsWith("\"speech:")) { ReceiveSpeech(args.TryGetWebMessageAsString().Substring(7)); return; }
        if (request.StartsWith("\"tasks:")) { SendTasks(args.TryGetWebMessageAsString().Substring(6)); return; }
        if (request.StartsWith("\"notice:")) { Announce(args.TryGetWebMessageAsString().Substring(7), true); return; }
        if (request.StartsWith("\"question:")) { Announce(args.TryGetWebMessageAsString().Substring(9), false); return; }
        // Changed permissions must reach a microphone that is already open.
        string rid = NumberOf(request);
        if (request.Substring(rid == "" ? 1 : rid.Length + 8).StartsWith("\"op\":\"setPermission\"")) StopSpeech();
        var core = view.CoreWebView2;
        // The previous answer was cancelled and is about to end.
        while (busy && dropped) { await Task.Delay(20); if (IsDisposed) return; }
        if (busy) { core.PostWebMessageAsJson(Numbered("{\"error\":\"busy\"}", rid)); return; }
        if (request.StartsWith("\"theme:#"))
        {
            ApplyTheme(args.TryGetWebMessageAsString().Substring(6));
            core.PostWebMessageAsJson("{\"done\":true,\"result\":true}");
            return;
        }
        if (request == "\"compact\"")
        {
            CompactMode(!compact);
            core.PostWebMessageAsJson("{\"done\":true,\"result\":true}");
            return;
        }
        if (request == "\"gpu\"")
        {
            var result = await Task.Run(() => ReadGpu());
            if (!IsDisposed) core.PostWebMessageAsJson(
                new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(new { done=true, result }));
            return;
        }
        if (request == "\"trayOn\"" || request == "\"trayOff\"")
        {
            bool ok = QuickAccess(request == "\"trayOn\"");
            core.PostWebMessageAsJson(ok ? "{\"done\":true,\"result\":true}" : "{\"done\":true,\"result\":false}");
            return;
        }
        if (request.StartsWith("\"stopKey:") || request.StartsWith("\"stay:") || request.StartsWith("\"quiet:") || request.StartsWith("\"boot"))
        {
            string text = args.TryGetWebMessageAsString();
            bool ok = true;
            if (text.StartsWith("stopKey:")) ok = StopKey(text.Substring(8));
            else if (text.StartsWith("quiet:")) ok = Quiet(text.Substring(6), true);
            else if (text.StartsWith("stay:")) { stay = !text.Contains(":off:"); Speak(text.EndsWith(":tr")); }
            else ok = text == "boot" ? Startup.Enabled() : Startup.Set(text == "bootOn");
            core.PostWebMessageAsJson(ok ? "{\"done\":true,\"result\":true}" : "{\"done\":true,\"result\":false}");
            return;
        }
        if (request == "\"folder\"")
        {
            using (var picker = new FolderBrowserDialog { ShowNewFolderButton = false })
            {
                string path = picker.ShowDialog(this) == DialogResult.OK ? picker.SelectedPath : "";
                var json = new System.Web.Script.Serialization.JavaScriptSerializer();
                core.PostWebMessageAsJson(json.Serialize(new { done = true, result = path }));
            }
            return;
        }
        if (request == "\"document\"" || request == "\"model\"")
        {
            using (var dialog = new OpenFileDialog())
            {
                dialog.Filter = request == "\"document\""
                    ? "Belgeler / Documents|*.txt;*.md;*.csv;*.docx;*.pdf;*.png;*.jpg;*.jpeg;*.webp;*.bmp"
                    : "Model|*.gguf;sha256-*|Tümü / All|*.*";
                string path = dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileName : "";
                var json = new System.Web.Script.Serialization.JavaScriptSerializer();
                core.PostWebMessageAsJson(json.Serialize(new { done = true, result = path }));
            }
            return;
        }
        if (request.StartsWith("\"part:") || request.StartsWith("\"end:"))
        {
            bool last = request.StartsWith("\"end:");
            string piece = args.TryGetWebMessageAsString();
            if (incoming == null) incoming = new StringBuilder();
            if (incoming.Length + piece.Length > 256 * 1024 * 1024)
            {
                incoming = null;
                core.PostWebMessageAsJson("{\"error\":\"length\"}");
                return;
            }
            int prefix = last ? 4 : 5;
            incoming.Append(piece, prefix, piece.Length - prefix);
            if (!last) { core.PostWebMessageAsJson("{\"more\":true}"); return; }
            request = incoming.ToString();
            incoming = null;
            rid = NumberOf(request);
        }
        else if (request.Length > 64 * 1024 * 1024) { core.PostWebMessageAsJson(Numbered("{\"error\":\"length\"}", rid)); return; }
        idle.Stop();
        busy = true;
        dropped = false;
        number = rid;
        serial++;
        Process current = worker;
        try
        {
            if (current == null) current = worker = StartWorker();
            byte[] bytes = Encoding.UTF8.GetBytes(request + "\n");
            var pipe = current.StandardInput.BaseStream;
            await writing.WaitAsync();
            try
            {
                await pipe.WriteAsync(bytes, 0, bytes.Length);
                await pipe.FlushAsync();
            }
            finally { writing.Release(); }
            while (worker == current)
            {
                string line = await current.StandardOutput.ReadLineAsync();
                if (worker != current) return;
                if (line == null) throw new EndOfStreamException();
                if (rid != "" && !line.EndsWith(",\"rid\":" + rid + "}", StringComparison.Ordinal)) continue;
                if (dropped)
                {
                    if (!line.StartsWith("{\"done\":") && !line.StartsWith("{\"error\":")) continue;
                    dropped = false;
                    busy = false;
                    idle.Start();
                    return;
                }
                if (line.StartsWith("{\"done\":true,\"result\":{\"clipboardRead\":true,", StringComparison.Ordinal))
                {
                    var json = new System.Web.Script.Serialization.JavaScriptSerializer();
                    var response = json.Deserialize<ExternalResponse>(line).result;
                    string text = null;
                    try { text = Clipboard.GetText(); }
                    catch (ExternalException) { }
                    line = json.Serialize(new {done=true, result=new {text, ticket=response.ticket}});
                }
                if (line.StartsWith("{\"done\":true,\"result\":{\"appAction\":", StringComparison.Ordinal))
                {
                    var json = new System.Web.Script.Serialization.JavaScriptSerializer();
                    var action = json.Deserialize<ExternalResponse>(line).result;
                    var app = await DesktopApps.ExecuteAsync(this, action.appAction, action.name, action.tr, Program.Testing,
                        active:()=>worker==current && !IsDisposed && !dropped, direct:action.direct, exact:action.exact);
                    if (worker != current || IsDisposed) return;
                    line = json.Serialize(new {done=true, result=new {app.status, app.name, app.near, ticket=action.ticket}});
                }
                if (line.StartsWith("{\"done\":true,\"result\":{\"act\":", StringComparison.Ordinal))
                {
                    var json = new System.Web.Script.Serialization.JavaScriptSerializer();
                    var act = await DesktopApps.ActAsync(this, json.Deserialize<ActResponse>(line).result, Program.Testing,
                        ()=>worker==current && !IsDisposed && !dropped);
                    if (worker != current || IsDisposed) return;
                    line = json.Serialize(new {done=true, result=act});
                }
                // Only a permission-checked worker response may open an external source.
                if (line.StartsWith("{\"done\":true,\"result\":{\"external\":", StringComparison.Ordinal))
                {
                    var json = new System.Web.Script.Serialization.JavaScriptSerializer();
                    var response = json.Deserialize<ExternalResponse>(line).result;
                    Uri link;
                    bool opened = false;
                    if (Uri.TryCreate(response.external, UriKind.Absolute, out link) &&
                        link.Scheme == Uri.UriSchemeHttps && link.HostNameType == UriHostNameType.Dns &&
                        link.IsDefaultPort && String.IsNullOrEmpty(link.UserInfo))
                    {
                        try { Process.Start(new ProcessStartInfo(link.AbsoluteUri) { UseShellExecute = true }); opened = true; }
                        catch (System.ComponentModel.Win32Exception) { }
                    }
                    line = json.Serialize(new {done=true, result=new {opened, ticket=response.ticket}});
                }
                // Stopped while an app was opening or closing. The page has moved on.
                if (dropped && (line.StartsWith("{\"done\":") || line.StartsWith("{\"error\":")))
                {
                    dropped = false;
                    busy = false;
                    idle.Start();
                    return;
                }
                core.PostWebMessageAsJson(Numbered(line, rid));
                if (line.StartsWith("{\"done\":") || line.StartsWith("{\"error\":"))
                {
                    busy = false;
                    idle.Start();
                    return;
                }
            }
        }
        catch (Exception)
        {
            if (worker != current || IsDisposed) return;
            bool silent = dropped;
            StopWorker();
            if (!silent) core.PostWebMessageAsJson(Numbered("{\"error\":\"engine\"}", rid));
        }
    }

    async Task PickLanguage(string language)
    {
        var core = view.CoreWebView2;
        await core.ExecuteScriptAsync("document.querySelector('.profile').click()");
        await Task.Delay(200);
        await core.ExecuteScriptAsync("document.querySelector('.switch [lang=" + language + "]').click()");
        await core.ExecuteScriptAsync("document.querySelector('.settings>.primary').click()");
    }

    // End the page's process, then the browser's. The page must come back each time.
    int loads;
    async void RecoveryTest(object sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        try
        {
            if (!args.IsSuccess) throw new Exception(args.WebErrorStatus.ToString());
            var core = view.CoreWebView2;
            string heading = null;
            for (int i = 0; i < 50 && heading == null; i++)
            {
                await Task.Delay(100);
                string found = await core.ExecuteScriptAsync("document.querySelector('h1')?.innerText||null");
                if (found != "null") heading = found;
            }
            if (heading == null) throw new Exception("Empty page after load " + (loads + 1));
            loads++;
            if (loads == 1) { var ignored = core.CallDevToolsProtocolMethodAsync("Page.crash", "{}"); return; }
            if (loads == 2) { Process.GetProcessById((int)core.BrowserProcessId).Kill(); return; }
            File.WriteAllText(Path.Combine(Program.Root, "target", "desktop-test.txt"), "Recovered twice " + heading);
        }
        catch (Exception error) { Program.Error(error); }
        Quit();
    }

    async void AddTestReminder(string id)
    {
        for (int i = 0; i < 100 && tasks == null; i++) await Task.Delay(50);
        SendTasks("{\"op\":\"remove\",\"id\":\"tray-" + id + "\"}");
        long due = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds + 700;
        SendTasks("{\"op\":\"add\",\"task\":{\"id\":\"tray-" + id + "\",\"title\":\"Tray " + id + "\",\"prompt\":\"x\",\"due\":" + due + "}}");
    }

    async Task Until(string what, Func<Task<bool>> check)
    {
        for (int i = 0; i < 100; i++) { if (await check()) return; await Task.Delay(100); }
        throw new Exception(what);
    }

    // Started hidden like after a sign-in. The first reminder loads the page, a
    // closed window keeps working and only Exit ends it.
    async void TrayTest(object sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        try
        {
            if (!args.IsSuccess) throw new Exception(args.WebErrorStatus.ToString());
            var core = view.CoreWebView2;
            Func<string, Func<Task<bool>>> page = script => async () => await core.ExecuteScriptAsync(script) == "true";
            if (Visible || reminded != 1) throw new Exception("Not hidden or not reminded: " + reminded);
            await Until("First reminder is missing", page("!!document.querySelector('.taskDue')?.innerText.includes('Tray first')"));
            RestoreWindow();
            if (!Visible) throw new Exception("Window did not open");
            Close();
            if (IsDisposed || Visible || !tray.Visible || tasks == null) throw new Exception("Close did not keep the tray");
            AddTestReminder("second");
            await Until("Second reminder is missing", page("!!document.querySelector('.taskDue')?.innerText.includes('+1')"));
            if (reminded != 2) throw new Exception("Second reminder was not announced");
            // A finished analysis is announced. Quiet hours hold it until they end and drop questions.
            Func<string, Task> say = text => core.ExecuteScriptAsync("chrome.webview.postMessage('" + text + "')");
            await say("notice:Ready");
            await Until("Notice is missing", () => Task.FromResult(reminded == 3));
            int minute = (int)DateTime.Now.TimeOfDay.TotalMinutes;
            if (!Quiet((minute + 1435) % 1440 + ":" + (minute + 60) % 1440, true) || !File.Exists(QuietFile)) throw new Exception("Quiet hours");
            await say("question:Allow?");
            await say("notice:Later");
            await Until("Notice was not held", () => Task.FromResult(held.Count == 1 && held[0] == "Later"));
            if (reminded != 3 || Quiet("5", true) || Quiet("0:1440", true)) throw new Exception("Not quiet: " + reminded);
            if (!Quiet("0:0", true) || reminded != 4 || held.Count != 0) throw new Exception("Held notice is missing");
            // F24 with Ctrl, Alt and Shift: nothing else uses it.
            if (!StopKey("7:135") || StopKey("2:67") || StopKey("6:27") || !StopKey("0:0")) throw new Exception("Stop key");
            if (Startup.Enabled() || !Startup.Set(true) || Startup.Set(false)) throw new Exception("Start with Windows");
            foreach (var id in new[] { "first", "second" }) SendTasks("{\"op\":\"remove\",\"id\":\"tray-" + id + "\"}");
            await Task.Delay(300);
            File.WriteAllText(Path.Combine(Program.Root, "target", "desktop-test.txt"), "Tray OK, reminded " + reminded);
        }
        catch (Exception error) { Program.Error(error); }
        Startup.ForgetTest();
        Quit();
    }

    // Exercise the packaged UI and engine in a separate WebView2 profile.
    async void SmokeTest(object sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        var core = view.CoreWebView2;
        try
        {
            if (!args.IsSuccess) throw new Exception(args.WebErrorStatus.ToString());
            if ((await DesktopApps.ExecuteAsync(this,"openApp","Not Defteri",true,true)).status!="simulated")
                throw new Exception("App resolution failed");
            await PickLanguage("tr");
            await Task.Delay(250);
            var greeting = await core.ExecuteScriptAsync("document.querySelector('h1').innerText");
            if (!greeting.Contains("İyi") && !greeting.Contains("Günaydın")) throw new Exception("TR: " + greeting);
            if (!File.Exists(Path.Combine(Program.Bundle,"mergen_assistant.exe")))
                throw new Exception("Assistant helper was not unpacked");
            var assistantReady=await core.ExecuteScriptAsync("document.querySelectorAll('header .assistBar button,.speakNow').length");
            if (assistantReady!="3") throw new Exception("Assistant controls unavailable");
            await core.ExecuteScriptAsync(@"(()=>{
                const box=document.querySelector('textarea');
                Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(box,'masaüstüne boş dosya aç');
                box.dispatchEvent(new Event('input',{bubbles:true}));
            })()");
            await Task.Delay(200);
            await core.ExecuteScriptAsync("document.querySelector('.send').click()");
            for(int i=0;i<120;i++){
                await Task.Delay(100);
                var created=await core.ExecuteScriptAsync(@"(()=>{
                    const dialog=document.querySelector('dialog.panel[open]');
                    if(dialog?.innerText.includes('Yeni Dosya.txt')) dialog.querySelector('.buttons button:last-child').click();
                    return document.querySelector('.winResult')?.innerText.includes('Yeni Dosya.txt')||false;
                })()");
                if(created=="true")break;
                if(i==119)throw new Exception("Empty desktop file did not complete");
            }
            var createdFile=new FileInfo(Path.Combine(TestDesktop,"Yeni Dosya.txt"));
            if(!createdFile.Exists || createdFile.Length!=0)throw new Exception("Wrong desktop file");
            await core.ExecuteScriptAsync("document.querySelector('nav button.new').click()");
            await Task.Delay(250);
            await PickLanguage("en");
            await Task.Delay(250);
            var hello = await core.ExecuteScriptAsync("document.querySelector('h1').innerText");
            if (!hello.Contains("Good")) throw new Exception("EN: " + hello);
            // Real WebView, protocol and OS catalog. Test mode never launches the resolved user app.
            await core.ExecuteScriptAsync(@"(()=>{
                const box=document.querySelector('textarea');
                Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(box,'Open Notepad');
                box.dispatchEvent(new Event('input',{bubbles:true}));
            })()");
            await Task.Delay(200);
            await core.ExecuteScriptAsync("document.querySelector('.send').click()");
            for(int i=0;i<100;i++){
                await Task.Delay(100);
                var state=await core.ExecuteScriptAsync(@"(()=>{
                    if(document.querySelector('dialog.panel[open]'))return false;
                    return document.querySelector('.winResult')?.innerText.includes('TEST')||false;
                })()");
                if(state=="true")break;
                if(i==99)throw new Exception("App action routing failed");
            }
            await core.ExecuteScriptAsync("document.querySelector('nav button.new').click()");
            await Task.Delay(250);
            CompactMode(true);
            if (Width > 760) throw new Exception("Compact window");
            CompactMode(false);
            await Task.Delay(250);
            await core.ExecuteScriptAsync(@"(()=>{
                const dataTransfer = new DataTransfer();
                const note = 'Toplantı yeri Ankara, salon numarası 736.';
                const prefix = 'Arşiv kaydı. '.repeat(70000);
                const pad = 40*1024*1024-new TextEncoder().encode(prefix+note).length;
                dataTransfer.items.add(new File([prefix,' '.repeat(pad),note],'Toplantı.md'));
                window.dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}));
                const box=document.querySelector('textarea');
                Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(box,
                    'Dosyaya göre toplantı hangi şehirde? Tek kelimeyle yanıtla.');
                box.dispatchEvent(new Event('input',{bubbles:true}));
            })()");
            for(int i=0;i<600;i++) {
                await Task.Delay(150);
                if (await core.ExecuteScriptAsync("!!document.querySelector('.fileCard') && !document.querySelector('.send').disabled")=="true") break;
                if(i==599) throw new Exception("Attachment import failed");
            }
            await core.ExecuteScriptAsync("document.querySelector('.fileHint button[aria-pressed]').click()");
            await Task.Delay(150);
            await core.ExecuteScriptAsync("document.querySelector('.send').click()");
            await Task.Delay(100);
            if (await core.ExecuteScriptAsync("!!document.querySelector('.analysisProgress')") != "true")
                throw new Exception("Missing analysis progress");
            await core.ExecuteScriptAsync("document.querySelector('.send').click()");
            await Task.Delay(450);
            if (await core.ExecuteScriptAsync("!!document.querySelector('textarea').value && !document.querySelector('.send').disabled && !!document.querySelector('.compose .fileCard')") != "true")
                throw new Exception("Cancel did not restore the draft and attachment");
            await core.ExecuteScriptAsync("document.querySelector('.send').click()");
            for (int i=0; i<480; i++)
            {
                await Task.Delay(500);
                var status = await core.ExecuteScriptAsync(@"document.querySelector('[role=alert]')?.innerText ||
                    (document.querySelector('article .analysisResult') && document.querySelector('.answer').innerText)");
                if (status == "null") continue;
                if (!status.Contains("Ankara")) throw new Exception(status);
                File.WriteAllText(Path.Combine(Program.Root,"target","desktop-test.txt"),
                    greeting + " " + hello + " " + status + " | Yeni Dosya.txt 0 bytes | app direct");
                return;
            }
            throw new TimeoutException("No model reply");
        }
        catch (Exception error) { Program.Error(error); }
        finally { Quit(); }
    }
}
