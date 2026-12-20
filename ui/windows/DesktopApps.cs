using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

// Resolve user-facing names against Windows, never as paths or command lines.
static partial class DesktopApps
{
    sealed class Candidate
    {
        public string Label, Detail;
        public int Rank;
        public IntPtr Window;
        public uint ProcessId;
        public Func<string> Run;
        public override string ToString() { return Label + "   ·   " + Detail; }
    }
    static string Key(string value)
    {
        var b = new StringBuilder();
        foreach (char ch in (value ?? "").Replace('ı','i').Replace('İ','I').Normalize(NormalizationForm.FormD))
            if (Char.IsLetterOrDigit(ch) || ch=='+' || ch=='#') b.Append(Char.ToLowerInvariant(ch));
        return b.ToString();
    }
    static string Alias(string name)
    {
        switch (Key(name))
        {
            case "notdefterini": case "notdefteri": case "notepad": case "windowsnotepad": return "notepad";
            case "hesapmakinesini": case "hesapmakinesi": case "calculatorapp": case "calculator": case "calc": return "calc";
            case "mspaint": case "paintapp": case "paint": return "paint";
            case "googlechrome": return "chrome";
            case "mozillafirefox": return "firefox";
            case "msedge": case "microsoftedge": return "edge";
            case "microsoftword": case "winword": return "word";
            case "microsoftexcel": return "excel";
            case "microsoftpowerpoint": case "powerpnt": return "powerpoint";
            case "spotifymusic": return "spotify";
            case "epicgameslauncher": case "epicgamesstore": case "epicgames": return "epic";
            case "windowsayarlar": case "settings": case "ayarlar": return "settings";
            case "visualstudiocode": case "vscode": return "code";
            case "dosyagezgini": case "fileexplorer": case "windowsexplorer": return "explorer";
            default: return Key(name);
        }
    }
    static int Rank(string query, string name)
    {
        string value=Alias(name);
        if (value==query) return 3;
        if (query.Length<2) return 0;
        if (value.StartsWith(query,StringComparison.Ordinal)) return 2;
        return value.Contains(query) ? 1 : 0;
    }
    static void AddExe(List<Candidate> list,string query,string title,string path)
    {
        if (String.IsNullOrEmpty(path) || !Path.IsPathRooted(path) || path.StartsWith(@"\\") ||
            !path.EndsWith(".exe",StringComparison.OrdinalIgnoreCase)) return;
        int rank=Math.Max(Rank(query,title),Rank(query,Path.GetFileNameWithoutExtension(path)));
        if (rank==0 || !File.Exists(path)) return;
        if (list.Any(c=>String.Equals(c.Detail,path,StringComparison.OrdinalIgnoreCase))) return;
        list.Add(new Candidate {Label=title,Detail=path,Rank=rank,Run=delegate {
            using (var child=Process.Start(new ProcessStartInfo(path) {
                WorkingDirectory=Path.GetDirectoryName(path),UseShellExecute=false
            })) return child==null ? "failed" : "started";
        }});
    }
    static List<Candidate> Installed(string query)
    {
        var list=new List<Candidate>();
        // Windows AppsFolder includes registered desktop shortcuts and packaged apps.
        try
        {
            dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application",true));
            dynamic folder=shell.NameSpace("shell:AppsFolder");
            foreach (dynamic item in folder.Items())
            {
                try
                {
                    string label=item.Name;
                    int rank=Rank(query,label);
                    if (rank==0) continue;
                    dynamic entry=item;
                    string detail=item.Path;
                    list.Add(new Candidate {Label=label,Detail=detail,Rank=rank,Run=delegate {
                        entry.InvokeVerb();
                        return "started";
                    }});
                } catch (COMException) { }
            }
        } catch (Exception) { }
        if (list.Any(c=>c.Rank==3)) return list;
        foreach (var hive in new[]{RegistryHive.CurrentUser,RegistryHive.LocalMachine})
        foreach (var view in new[]{RegistryView.Registry64,RegistryView.Registry32})
        try
        {
            using (var key=RegistryKey.OpenBaseKey(hive,view))
            using (var paths=key.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths"))
            {
                if (paths==null) continue;
                foreach (string name in paths.GetSubKeyNames())
                {
                    if (!name.EndsWith(".exe",StringComparison.OrdinalIgnoreCase)) continue;
                    using (var sub=paths.OpenSubKey(name))
                    {
                        string exe=sub==null ? null : sub.GetValue("") as string;
                        if (exe!=null) AddExe(list,query,Path.GetFileNameWithoutExtension(name),exe.Trim('"',' '));
                    }
                }
            }
        } catch (Exception) { }
        foreach (string name in new[]{"notepad","calc","mspaint"})
            AddExe(list,query,name,Path.Combine(Environment.SystemDirectory,name+".exe"));
        AddExe(list,query,"Explorer",Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe"));
        return list;
    }

    // Search local desktop shortcuts and conventional per-user install folders
    // when Windows has no registered match. Never execute text from the request.
    static void LocalPrograms(List<Candidate> list,string query)
    {
        var local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        foreach(var root in new[]{
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
            Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory),
            Path.Combine(local,"Programs"),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)})
        {
            if(String.IsNullOrEmpty(root)||root.StartsWith(@"\\")||!Directory.Exists(root)) continue;
            try
            {
                foreach(var path in Directory.EnumerateFiles(root,"*.exe"))
                    if(Alias(Path.GetFileNameWithoutExtension(path))==query)
                        AddExe(list,query,Path.GetFileNameWithoutExtension(path),path);
                if(root==Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory) ||
                   root==Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory))
                {
                    foreach(var path in Directory.EnumerateFiles(root,"*.lnk"))
                    {
                        var title=Path.GetFileNameWithoutExtension(path);
                        if(Alias(title)!=query)continue;
                        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell",true));
                        dynamic shortcut=shell.CreateShortcut(path);
                        if(String.IsNullOrWhiteSpace((string)shortcut.Arguments))
                            AddExe(list,query,title,(string)shortcut.TargetPath);
                    }
                    continue;
                }
                foreach(var dir in Directory.EnumerateDirectories(root))
                {
                    if(Alias(Path.GetFileName(dir))!=query || (File.GetAttributes(dir)&FileAttributes.ReparsePoint)!=0)continue;
                    foreach(var path in Directory.EnumerateFiles(dir,"*.exe"))
                        if(Alias(Path.GetFileNameWithoutExtension(path))==query)
                            AddExe(list,query,Path.GetFileNameWithoutExtension(path),path);
                }
            } catch(Exception) { }
        }
    }

    static string LaunchMatch(List<Candidate> items,string query,bool testing)
    {
        var exact=items.Where(c=>c.Rank==3).ToList();
        if(exact.Count==0)
        {
            if(query.Length<3)return "missing";
            // Only complete words count as partial matches. Avoid setup, repair
            // and uninstall entries when the user asked for the main app.
            exact=items.Where(c=>c.Label.Split(' ','-','(',')').Any(w=>Key(w)==query)
                && !new[]{"setup","install","remove","repair","update","kaldir","kurulum","unins"}.Any(x=>Key(c.Label).Contains(x))).ToList();
        }
        if(exact.Count==0)return "missing";
        var best=exact.Where(c=>c.Rank==exact.Max(m=>m.Rank)).ToList();
        if(best.Any(c=>Key(c.Label)==query))best=best.Where(c=>Key(c.Label)==query).ToList();
        if(best.Select(c=>c.Detail).Distinct(StringComparer.OrdinalIgnoreCase).Count()>1)return "ambiguous";
        return testing?"simulated":best[0].Run();
    }

    static IEnumerable<string> NameQueries(string name)
    {
        // First preserve the actual name. Only strip a Turkish case ending
        // after an unsuccessful lookup (for example, "Discordu aç").
        var raw=Key(name);
        var queries=new List<string>{Alias(name)};
        foreach(var suffix in new[]{"yi","yu","ni","nu","i","u"})
            if(raw.Length>=suffix.Length+3 && raw.EndsWith(suffix,StringComparison.Ordinal))
                queries.Add(Alias(raw.Substring(0,raw.Length-suffix.Length)));
        return queries.Where(q=>q.Length>0).Distinct();
    }

    static string Launch(string name,bool testing)
    {
        foreach(var query in NameQueries(name))
        {
            var items=Installed(query);
            if(!items.Any(c=>c.Rank==3))LocalPrograms(items,query);
            var result=LaunchMatch(items,query,testing);
            if(result!="missing")return result;
        }
        return "missing";
    }

    delegate bool EnumProc(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb,IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd,StringBuilder value,int count);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder value,int size);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Bounds rect);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    struct Bounds {public int Left,Top,Right,Bottom;}
    static bool UserWindow(IntPtr hwnd)
    {
        if(!IsWindowVisible(hwnd) || IsWindowVisible(GetWindow(hwnd,4)))return false;
        var kind=new StringBuilder(128);
        GetClassName(hwnd,kind,kind.Capacity);
        if(kind.ToString()=="Tao Thread Event Target" || kind.ToString()=="com.epicgames.eglv2-sic")return false;
        Bounds r;
        return IsIconic(hwnd) || (GetWindowRect(hwnd,out r) && r.Right-r.Left>32 && r.Bottom-r.Top>24);
    }

    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd,uint command);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr hwnd);
    [DllImport("user32.dll",SetLastError=true)] static extern bool PostMessage(IntPtr hwnd,int msg,IntPtr wp,IntPtr lp);
    // Full process name wins, then Turkish suffix variants. A title-only
    // match never gets permission to close an unrelated window automatically.
    static int AppRank(string[] queries, string value)
    {
        int best=0;
        for(int i=0;i<queries.Length;i++)
        {
            int rank=Rank(queries[i],value);
            if(rank==3)return 100-i;
            if(i==0)best=rank;
        }
        return best;
    }

    static List<Candidate> Windows(string[] queries, int onlyPid=0)
    {
        var list=new List<Candidate>();
        int self=Process.GetCurrentProcess().Id;
        EnumWindows(delegate(IntPtr hwnd,IntPtr data){
            try
            {
                if (!UserWindow(hwnd)) return true;
                uint pid;
                GetWindowThreadProcessId(hwnd,out pid);
                if (pid==self || (onlyPid!=0 && pid!=onlyPid)) return true;
                var title=new StringBuilder(512);
                GetWindowText(hwnd,title,title.Capacity);
                using (var p=Process.GetProcessById((int)pid))
                {
                    string label=p.ProcessName;
                    if(label.Equals("msedgewebview2",StringComparison.OrdinalIgnoreCase))return true;
                    int rank=AppRank(queries,label);
                    try {
                        var info=p.MainModule.FileVersionInfo;
                        rank=Math.Max(rank,Math.Max(AppRank(queries,info.FileDescription),AppRank(queries,info.ProductName)));
                    } catch (Exception) { }
                    // A window title alone can suggest a match, never silently select it.
                    if (rank==0 && AppRank(queries,title.ToString())>0) rank=1;
                    if (rank==0 || (title.Length==0 && rank<90)) return true;
                    list.Add(new Candidate { Label=label,Detail=title.ToString(),Rank=rank,Window=hwnd,ProcessId=pid });
                }
            } catch (Exception) { }
            return true;
        },IntPtr.Zero);
        return list;
    }
    static bool StillVisible(Candidate target)
    {
        uint pid;
        GetWindowThreadProcessId(target.Window,out pid);
        return pid==target.ProcessId && UserWindow(target.Window);
    }

    static bool IsRunning(string[] queries)
    {
        int session;
        using(var current=Process.GetCurrentProcess())session=current.SessionId;
        foreach (var process in Process.GetProcesses())
        using (process)
        {
            try {
                if (queries.Contains(Alias(process.ProcessName)) && process.SessionId==session) return true;
            } catch (Exception) { }
        }
        return false;
    }

    static async Task<string> CloseWindowAsync(Candidate target)
    {
        if(!StillVisible(target))return "missing";
        if(!IsWindowEnabled(target.Window))return "stillOpen";
        if(!PostMessage(target.Window,0x10,IntPtr.Zero,IntPtr.Zero))
            return Marshal.GetLastWin32Error()==5?"accessDenied":"failed";

        // WM_CLOSE can be declined by an app or open a Save dialog. Wait
        // without blocking WebView2 or dismissing any of the user's dialogs.
        for(int i=0;i<32;i++)
        {
            await Task.Delay(100);
            if(!StillVisible(target))
            {
                await Task.Delay(350);
                if(StillVisible(target))continue;
                try {
                    using(var p=Process.GetProcessById((int)target.ProcessId))
                        return p.HasExited?"closed":"background";
                } catch(ArgumentException) { return "closed"; }
                catch(InvalidOperationException) { return "closed"; }
            }
        }
        return "stillOpen";
    }

    // A tray-only Epic launcher may have only IPC/event targets. Never
    // post WM_CLOSE to those, to game clients, or to helper processes.
    static bool IsEpicLauncher(Process process)
    {
        if(!String.Equals(process.ProcessName,"EpicGamesLauncher",StringComparison.OrdinalIgnoreCase))return false;
        using(var current=Process.GetCurrentProcess())
            if(current.SessionId!=process.SessionId)return false;
        string path=process.MainModule.FileName;
        return new[]{@"\Epic Games\Launcher\EpicGamesLauncher.exe",
            @"\Epic Games\Launcher\Portal\Binaries\Win64\EpicGamesLauncher.exe",
            @"\Epic Games\Launcher\Portal\Binaries\Win32\EpicGamesLauncher.exe"}
            .Any(tail=>path.EndsWith(tail,StringComparison.OrdinalIgnoreCase));
    }

    static async Task<string> OfferEpicExit(Form owner,bool tr,Func<bool> active,string fallback)
    {
        var processes=Process.GetProcessesByName("EpicGamesLauncher");
        try
        {
            var candidates=processes.Where(IsEpicLauncher).ToList();
            if(candidates.Count!=1 || !active())return fallback;
            var p=candidates[0];
            // Bind the confirmation to this exact process, not a later PID.
            var handle=p.Handle;
            if(p.HasExited)return "closed";
            if(Windows(new[]{"epic"},p.Id).Count!=0)return fallback;
            var question=tr?
                "Epic Games Launcher arka planda çalışıyor. Zorla kapatırsan indirme veya güncellemeler kesilebilir ve kaydedilmemiş veriler kaybolabilir.\n\nYalnızca Epic Games Launcher zorla kapatılsın mı?":
                "Epic Games Launcher is running in the background. Force quitting can interrupt downloads or updates and lose unsaved data.\n\nForce quit only Epic Games Launcher?";
            if(MessageBox.Show(owner,question,"MERGEN · Epic Games Launcher",MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)return "declined";
            if(!active())return "canceled";
            if(p.HasExited)return "closed";
            if(!IsEpicLauncher(p)||Windows(new[]{"epic"},p.Id).Count!=0)return "stillOpen";
            p.Kill();
            return await Task.Run(()=>p.WaitForExit(3000))?"exited":"failed";
        }
        catch(System.ComponentModel.Win32Exception){return "accessDenied";}
        finally {foreach(var process in processes)process.Dispose();}
    }

    static Candidate Choose(Form owner,List<Candidate> items,bool tr)
    {
        using (var form=new Form {Text=tr?"MERGEN · Seçim":"MERGEN · Select",Width=640,Height=340,
            StartPosition=FormStartPosition.CenterParent,MinimizeBox=false,MaximizeBox=false,ShowInTaskbar=false})
        {
            var box=new ListBox {Dock=DockStyle.Fill,HorizontalScrollbar=true};
            foreach(var item in items.OrderByDescending(c=>c.Rank).ThenBy(c=>c.Label)) box.Items.Add(item);
            var row=new FlowLayoutPanel {Dock=DockStyle.Bottom,Height=44,FlowDirection=FlowDirection.RightToLeft};
            var ok=new Button {Text=tr?"Kapat":"Close",DialogResult=DialogResult.OK,Enabled=false};
            var cancel=new Button {Text=tr?"Vazgeç":"Cancel",DialogResult=DialogResult.Cancel};
            box.SelectedIndexChanged+=delegate {ok.Enabled=box.SelectedIndex>=0;};
            row.Controls.Add(ok);row.Controls.Add(cancel);
            form.Controls.Add(box);form.Controls.Add(row);form.CancelButton=cancel;
            return form.ShowDialog(owner)==DialogResult.OK ? (Candidate)box.SelectedItem : null;
        }
    }
    public static async Task<string> ExecuteAsync(Form owner,string op,string name,bool tr,bool testing,int onlyPid=0,Func<bool> active=null)
    {
        try
        {
            bool close=op=="closeApp";
            if (!close && op!="openApp") return "failed";
            var queries=NameQueries(name).ToArray();
            if (queries.Length==0) return "missing";
            if (!close) return Launch(name,testing);
            var items=Windows(queries,onlyPid);
            bool epic=queries.Contains("epic") && !testing && onlyPid==0 && active!=null;
            if (items.Count==0 || (epic && !items.Any(c=>c.Rank>=90)))
            {
                if(!IsRunning(queries))return "missing";
                return epic?await OfferEpicExit(owner,tr,active,"noWindow"):"noWindow";
            }
            if (testing) return "simulated";
            int rank=items.Max(c=>c.Rank);
            var best=items.Where(c=>c.Rank==rank).ToList();
            var chosen=rank>=90 && best.Count==1 ? best[0] : Choose(owner,best,tr);
            if(chosen==null || (active!=null&&!active()))return "canceled";
            string status=await CloseWindowAsync(chosen);
            if(epic && status=="background" && chosen.Label.Equals("EpicGamesLauncher",StringComparison.OrdinalIgnoreCase))
                return await OfferEpicExit(owner,tr,active,status);
            return status;
        } catch (Exception) { return "failed"; }
    }
}
