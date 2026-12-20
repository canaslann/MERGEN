using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System;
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
    readonly WebView2 view = new WebView2();
    readonly Timer idle = new Timer { Interval = 180000 };
    Process worker;
    StringBuilder incoming;
    bool busy;
    readonly NotifyIcon tray = new NotifyIcon();
    bool shortcut;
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
        tray.Visible = enable;
        return !enable || shortcut;
    }

    void RestoreWindow()
    {
        Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
        view.Focus();
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == 0x0312 && message.WParam.ToInt32() == 1)
        {
            RestoreWindow();
            CompactMode(true);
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

    public MainWindow()
    {
        Text = "MERGEN";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        tray.Icon = Icon;
        tray.Text = "MERGEN";
        tray.MouseClick += delegate { RestoreWindow(); };
        Resize += delegate {
            if (tray.Visible && WindowState == FormWindowState.Minimized) Hide();
        };
        BackColor = Color.FromArgb(16, 17, 20);
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(420, 540);
        var screen = Screen.PrimaryScreen.WorkingArea;
        Size = new Size(Math.Min(screen.Width, 1320), Math.Min(screen.Height, 860));
        view.Dock = DockStyle.Fill;
        view.DefaultBackgroundColor = BackColor;
        view.AllowExternalDrop = true;
        Controls.Add(view);
        idle.Tick += delegate { StopWorker(); };
        FormClosing += delegate { QuickAccess(false); tray.Dispose(); StopWorker(); idle.Dispose(); };
        if (Program.Testing) { Opacity = 0; ShowInTaskbar = false; }
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        try
        {
            CoreWebView2Environment.SetLoaderDllFolderPath(Program.Bundle);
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
                if (!args.Cancel) StopWorker();
            };
            core.WebMessageReceived += Receive;
            if (Program.Testing) core.NavigationCompleted += SmokeTest;
            core.Navigate(Page);
        }
        catch (Exception error)
        {
            if (!IsDisposed) { Program.Error(error); Close(); }
        }
    }

    public sealed class ExternalResponse {
        public ExternalResult result { get; set; }
    }
    public sealed class ExternalResult {
        public string external { get; set; }
        public long ticket { get; set; }
    }

    static Process StartWorker()
    {
        var info = new ProcessStartInfo(Path.Combine(Program.Bundle, "desktop_worker.exe")) {
            WorkingDirectory = Program.Root, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8
        };
        info.EnvironmentVariables["MERGEN_GPU_BACKEND"] = "vulkan";
        info.EnvironmentVariables["OLLAMA_VULKAN"] = "true";
        info.EnvironmentVariables["CUDA_VISIBLE_DEVICES"] = "-1";
        if (Program.Testing || String.IsNullOrEmpty(info.EnvironmentVariables["MERGEN_CHAT_HOME"]))
            info.EnvironmentVariables["MERGEN_CHAT_HOME"] = Path.Combine(Program.Root,
                Program.Testing ? "target\\desktop-test-history" : "data\\sohbetler");
        return Process.Start(info);
    }

    void StopWorker()
    {
        incoming = null;
        idle.Stop();
        var process = worker;
        worker = null;
        busy = false;
        if (process == null) return;
        try { if (!process.HasExited) process.Kill(); }
        catch (InvalidOperationException) { }
        finally { process.Dispose(); }
    }

    async void Receive(object sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (args.Source != Page || IsDisposed) return;
        string request = args.WebMessageAsJson;
        if (request == "null") { StopWorker(); return; }
        var core = view.CoreWebView2;
        if (busy) { core.PostWebMessageAsJson("{\"error\":\"busy\"}"); return; }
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
        }
        else if (request.Length > 64 * 1024 * 1024) { core.PostWebMessageAsJson("{\"error\":\"length\"}"); return; }
        idle.Stop();
        busy = true;
        Process current = worker;
        try
        {
            if (current == null) current = worker = StartWorker();
            byte[] bytes = Encoding.UTF8.GetBytes(request + "\n");
            var pipe = current.StandardInput.BaseStream;
            await pipe.WriteAsync(bytes, 0, bytes.Length);
            await pipe.FlushAsync();
            while (worker == current)
            {
                string line = await current.StandardOutput.ReadLineAsync();
                if (worker != current) return;
                if (line == null) throw new EndOfStreamException();
                if (line.StartsWith("{\"done\":true,\"result\":{\"clipboardRead\":true,", StringComparison.Ordinal))
                {
                    var json = new System.Web.Script.Serialization.JavaScriptSerializer();
                    var response = json.Deserialize<ExternalResponse>(line).result;
                    string text = null;
                    try { text = Clipboard.GetText(); }
                    catch (ExternalException) { }
                    line = json.Serialize(new {done=true, result=new {text, ticket=response.ticket}});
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
                core.PostWebMessageAsJson(line);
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
            StopWorker();
            core.PostWebMessageAsJson("{\"error\":\"engine\"}");
        }
    }

    // Exercise the packaged UI and engine in a separate WebView2 profile.
    async void SmokeTest(object sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        var core = view.CoreWebView2;
        try
        {
            if (!args.IsSuccess) throw new Exception(args.WebErrorStatus.ToString());
            await core.ExecuteScriptAsync("document.querySelector('header [lang=tr]').click()");
            await Task.Delay(250);
            var greeting = await core.ExecuteScriptAsync("document.querySelector('h1').innerText");
            if (!greeting.Contains("Merhaba")) throw new Exception("TR: " + greeting);
            await core.ExecuteScriptAsync("document.querySelector('header [lang=en]').click()");
            await Task.Delay(250);
            var hello = await core.ExecuteScriptAsync("document.querySelector('h1').innerText");
            if (!hello.Contains("Hello")) throw new Exception("EN: " + hello);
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
                    greeting + " " + hello + " " + status);
                return;
            }
            throw new TimeoutException("No model reply");
        }
        catch (Exception error) { Program.Error(error); }
        finally { Close(); }
    }
}
