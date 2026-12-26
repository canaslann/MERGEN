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
    // Serialized for the page. "near" holds similar installed names.
    public sealed class AppResult
    {
        public string status, name;
        public string[] near;
    }
    static AppResult Reply(string status,string name=null,IEnumerable<string> near=null)
    {
        return new AppResult {status=status,name=name,near=near==null?null:near.ToArray()};
    }
    sealed class Candidate
    {
        public string Label, Detail;
        public int Rank;
        // 0 Start menu, 1 registered path, 2 desktop shortcut, 3 program folder.
        public int Source;
        public bool ByTitle;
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
            case "spotifymusic": case "sipotify": case "spotifay": return "spotify";
            case "whatsappdesktop": case "vatsap": case "vatsapp": case "watsap": case "whatsap": return "whatsapp";
            case "diskort": case "diskord": return "discord";
            case "istim": case "stim": case "steamclient": return "steam";
            case "msteams": case "microsoftteams": case "microsoftteamsworkorschool": return "teams";
            case "terminal": case "windowsterminal": return "windowsterminal";
            case "taskmgr": case "taskmanager": case "gorevyoneticisi": return "taskmanager";
            case "epicgameslauncher": case "epicgamesstore": case "epicgames": return "epic";
            case "windowsayarlar": case "windowsayarlari": case "ayarlari": case "windowssettings": case "systemsettings": case "settings": case "ayarlar": return "settings";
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
    // Everything the user could start from the Start menu, unfiltered.
    static List<Candidate> Catalog()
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
                    dynamic entry=item;
                    list.Add(new Candidate {Label=item.Name,Detail=item.Path,Run=delegate {
                        entry.InvokeVerb();
                        return "started";
                    }});
                } catch (COMException) { }
            }
        } catch (Exception) { }
        foreach (var root in new[]{Environment.SpecialFolder.Programs,Environment.SpecialFolder.CommonPrograms})
            Shortcuts(list,Environment.GetFolderPath(root),0,4);
        foreach (var root in new[]{Environment.SpecialFolder.DesktopDirectory,Environment.SpecialFolder.CommonDesktopDirectory})
            Shortcuts(list,Environment.GetFolderPath(root),2,0);
        return list;
    }

    // Shortcuts the user already has. The name selects one, nothing is passed to it.
    static void Shortcuts(List<Candidate> list,string folder,int source,int depth)
    {
        if (String.IsNullOrEmpty(folder) || folder.StartsWith(@"\\") || !Directory.Exists(folder)) return;
        try
        {
            foreach (var path in Directory.GetFiles(folder))
            {
                string type=Path.GetExtension(path).ToLowerInvariant();
                if (type!=".lnk" && !(type==".url" && GameLink(path))) continue;
                if (type==".lnk" && source==2 && !ProgramLink(path)) continue;
                string label=Path.GetFileNameWithoutExtension(path), file=path;
                if (list.Any(c=>Key(c.Label)==Key(label))) continue;
                list.Add(new Candidate {Label=label,Detail=path,Source=source,Run=delegate {
                    using (Process.Start(new ProcessStartInfo(file) {UseShellExecute=true})) return "started";
                }});
            }
            if (depth==0) return;
            foreach (var next in Directory.GetDirectories(folder))
                if ((File.GetAttributes(next)&FileAttributes.ReparsePoint)==0) Shortcuts(list,next,source,depth-1);
        } catch (Exception) { }
    }
    static bool ProgramLink(string path)
    {
        try
        {
            dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell",true));
            string target=(string)shell.CreateShortcut(path).TargetPath;
            return target!=null && target.EndsWith(".exe",StringComparison.OrdinalIgnoreCase) && !target.StartsWith(@"\\");
        } catch (Exception) { return false; }
    }
    // Steam and Epic register games as links to their own launcher.
    static bool GameLink(string path)
    {
        try
        {
            return File.ReadLines(path).Take(40).Any(l=>l.StartsWith("URL=steam://rungameid/",StringComparison.OrdinalIgnoreCase) ||
                l.StartsWith("URL=com.epicgames.launcher://apps/",StringComparison.OrdinalIgnoreCase));
        } catch (Exception) { return false; }
    }

    // Programs without a Start menu entry.
    static List<Candidate> Registered(string query)
    {
        var list=new List<Candidate>();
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
        // calc.exe is only a link to the Calculator app. When that app is not in
        // the Start menu, it is not installed and calc.exe opens nothing.
        foreach (string name in new[]{"notepad","mspaint"})
            AddExe(list,query,name,Path.Combine(Environment.SystemDirectory,name+".exe"));
        AddExe(list,query,"Explorer",Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe"));
        foreach(var item in list)item.Source=1;
        return list;
    }

    // Search conventional install folders when Windows has no registered
    // match. Never execute text from the request.
    static void LocalPrograms(List<Candidate> list,string query)
    {
        var local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        foreach(var root in new[]{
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
                foreach(var dir in Directory.EnumerateDirectories(root))
                {
                    if(Alias(Path.GetFileName(dir))!=query || (File.GetAttributes(dir)&FileAttributes.ReparsePoint)!=0)continue;
                    foreach(var path in Directory.EnumerateFiles(dir,"*.exe"))
                        if(Alias(Path.GetFileNameWithoutExtension(path))==query)
                            AddExe(list,query,Path.GetFileNameWithoutExtension(path),path);
                }
            } catch(Exception) { }
        }
        foreach(var item in list)if(item.Source==0)item.Source=3;
    }

    static string[] Words(string label)
    {
        return (label??"").Split(' ','-','(',')','_','.',',','&').Select(Key).Where(w=>w.Length>0).ToArray();
    }
    // Entries that change or explain an app instead of starting it.
    static bool Junk(string label,string name)
    {
        string all=Key(label), asked=Key(name);
        foreach(var part in new[]{"uninstall","unins0","kaldir","kurulum","readme","benioku","releasenotes","website","websitesi"})
            if(all.Contains(part) && !asked.Contains(part))return true;
        return Words(label).Intersect(new[]{"setup","install","installer","remove","repair","onar","help","yardim","documentation","license","lisans","manual"})
            .Any(w=>!asked.Contains(w));
    }
    // The same request must always open the same app.
    static Candidate First(IEnumerable<Candidate> items,string name)
    {
        string asked=Key(name);
        return items.OrderBy(c=>Key(c.Label)==asked?0:1).ThenBy(c=>c.Source).ThenBy(c=>c.Label.Length)
            .ThenBy(c=>c.Label,StringComparer.Ordinal).ThenBy(c=>c.Detail,StringComparer.Ordinal).FirstOrDefault();
    }
    // Edits between two names. Swapped neighbors count once.
    static int Distance(string a,string b)
    {
        var d=new int[a.Length+1,b.Length+1];
        for(int i=0;i<=a.Length;i++)d[i,0]=i;
        for(int j=0;j<=b.Length;j++)d[0,j]=j;
        for(int i=1;i<=a.Length;i++)
        for(int j=1;j<=b.Length;j++)
        {
            d[i,j]=Math.Min(Math.Min(d[i-1,j]+1,d[i,j-1]+1),d[i-1,j-1]+(a[i-1]==b[j-1]?0:1));
            if(i>1 && j>1 && a[i-1]==b[j-2] && a[i-2]==b[j-1])d[i,j]=Math.Min(d[i,j],d[i-2,j-2]+1);
        }
        return d[a.Length,b.Length];
    }
    static Candidate Pick(List<Candidate> all,string name,bool exact)
    {
        var items=all.Where(c=>!String.IsNullOrEmpty(c.Label) && !Junk(c.Label,name)).ToList();
        var queries=NameQueries(name).ToList();
        foreach(var query in queries)
        {
            var same=First(items.Where(c=>Alias(c.Label)==query),name);
            if(same!=null)return same;
        }
        if(exact)return null;
        foreach(var query in queries.Where(q=>q.Length>2))
        {
            // Whole words only: "photoshop" finds "Adobe Photoshop 2026".
            var part=First(items.Where(c=>{
                var words=Words(c.Label);
                for(int i=0;i<words.Length;i++)
                for(int n=1;i+n<=words.Length;n++)
                    if(String.Concat(words.Skip(i).Take(n))==query)return true;
                return false;
            }),name);
            if(part!=null)return part;
        }
        var asked=Words(name);
        if(asked.Length>1)
        {
            var all_words=First(items.Where(c=>!asked.Except(Words(c.Label)).Any()),name);
            if(all_words!=null)return all_words;
        }
        // A misspelling counts only when a single name is that close.
        foreach(var query in queries.Where(q=>q.Length>4))
        {
            var close=items.Select(c=>new{item=c,cost=Distance(query,Alias(c.Label))}).Where(c=>c.cost<=(query.Length<7?1:2)).ToList();
            if(close.Count==0)continue;
            int best=close.Min(c=>c.cost);
            var names=close.Where(c=>c.cost==best).ToList();
            if(names.Select(c=>Alias(c.item.Label)).Distinct().Count()==1)return First(names.Select(c=>c.item),name);
        }
        return null;
    }
    static readonly Dictionary<string,string[]> Kinds=new Dictionary<string,string[]>{
        {"film",new[]{"movies","filmler","medyaoynat","mediaplayer","netflix","primevideo","disney","vlc"}},
        {"dizi",new[]{"netflix","primevideo","disney","movies","filmler","vlc"}},
        {"video",new[]{"medyaoynat","mediaplayer","vlc","movies","filmler"}},
        {"muzik",new[]{"spotify","applemusic","youtubemusic","mediaplayer","medyaoynat"}},
        {"oyun",new[]{"steam","epicgames","xbox","riotclient"}},
        {"mail",new[]{"outlook","thunderbird","posta"}},{"eposta",new[]{"outlook","thunderbird","posta"}},
        {"not",new[]{"notdefteri","notepad","onenote","yapiskannot","stickynotes"}}};
    static string[] Near(List<Candidate> all,string name)
    {
        string query=NameQueries(name).FirstOrDefault()??"";
        if(query.Length<2)return new string[0];
        string[] kind;
        if(!Kinds.TryGetValue(query,out kind))kind=new string[0];
        return all.Where(c=>!String.IsNullOrEmpty(c.Label)&&!Junk(c.Label,name)).Select(c=>{
            string label=Key(c.Label);
            int score=label.StartsWith(query,StringComparison.Ordinal)?0:kind.Any(k=>label.Contains(k))?1:
                query.Length>2&&label.Contains(query)?2:label.Length>3&&query.Contains(label)?3:
                query.Length>3&&Distance(query,label)*5<=Math.Max(query.Length,label.Length)*2?4:9;
            return new{c.Label,score};
        }).Where(c=>c.score<9).OrderBy(c=>c.score).ThenBy(c=>c.Label.Length).ThenBy(c=>c.Label,StringComparer.Ordinal)
            .Select(c=>c.Label).Distinct().Take(3).ToArray();
    }

    static IEnumerable<string> NameQueries(string name)
    {
        // First preserve the actual name. Only strip a Turkish case ending
        // after an unsuccessful lookup (for example, "Discordu aç").
        var raw=Key(name);
        var queries=new List<string>{Alias(name)};
        foreach(var suffix in new[]{"uygulamasi","uygulamasini","programi","programini","app","yi","yu","ni","nu","i","u"})
            if(raw.Length>=suffix.Length+3 && raw.EndsWith(suffix,StringComparison.Ordinal))
                queries.Add(Alias(raw.Substring(0,raw.Length-suffix.Length)));
        return queries.Where(q=>q.Length>0).Distinct();
    }

    static Candidate Find(List<Candidate> catalog,string name,bool exact)
    {
        var found=Pick(catalog,name,exact);
        if(found!=null)return found;
        foreach(var query in NameQueries(name))
        {
            var items=Registered(query);
            if(!exact)LocalPrograms(items,query);
            found=First(items.Where(c=>c.Rank==3 && !Junk(c.Label,name)),name);
            if(found!=null)return found;
        }
        return null;
    }
    // Names under which the chosen app may appear as a process or window.
    static string[] Aliases(string name,Candidate app)
    {
        var all=NameQueries(name).ToList();
        if(app!=null)
        {
            all.Add(Alias(app.Label));
            if(app.Detail!=null && app.Detail.EndsWith(".exe",StringComparison.OrdinalIgnoreCase))
                all.Add(Alias(Path.GetFileNameWithoutExtension(app.Detail)));
        }
        return all.Where(q=>q.Length>0).Distinct().ToArray();
    }
    static async Task<AppResult> OpenAsync(string name,bool exact,bool testing,Func<bool> active)
    {
        var catalog=Catalog();
        var app=Find(catalog,name,exact);
        var queries=Aliases(name,app);
        if(app==null && (exact || Windows(queries).All(c=>c.Rank<90||c.ByTitle)))return Reply("missing",null,Near(catalog,name));
        string label=app!=null && app.Source!=1 && app.Source!=3 ? app.Label : null;
        if(testing)return Reply("simulated",label);
        var open=Windows(queries).Where(c=>c.Rank>=90 && !c.ByTitle).ToList();
        if(open.Count>0)return Reply(await FocusAsync(open[0].Window)?"focused":"running",label);
        if(active!=null && !active())return Reply("canceled");
        string status=app.Run();
        if(status!="started")return Reply(status,label);
        // Say that it opened only after Windows shows it.
        for(int i=0;i<30;i++)
        {
            await Task.Delay(100);
            if(Windows(queries).Any(c=>c.Rank>=90) || i>12 && IsRunning(queries))return Reply("started",label);
        }
        return Reply("requested",label);
    }

    delegate bool EnumProc(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb,IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd,StringBuilder value,int count);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder value,int size);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Bounds rect);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h,int command);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h,int attribute,out int value,int size);
    struct Bounds {public int Left,Top,Right,Bottom;}
    static async Task<bool> FocusAsync(IntPtr window)
    {
        if(IsIconic(window))ShowWindowAsync(window,9);
        for(int i=0;i<12;i++)
        {
            // An open dialog of the same app also counts.
            var front=GetForegroundWindow();
            if(front==window || front!=IntPtr.Zero && GetAncestor(front,3)==window)return true;
            SetForegroundWindow(window);
            await Task.Delay(60);
        }
        return false;
    }
    // The taskbar and the desktop are windows of Explorer, not of an app.
    static bool ShellWindow(string kind)
    {
        return new[]{"Progman","WorkerW","Shell_TrayWnd","Shell_SecondaryTrayWnd","NotifyIconOverflowWindow",
            "Windows.UI.Core.CoreWindow","XamlExplorerHostIslandWindow","TopLevelWindowForOverflowXamlIsland"}.Contains(kind);
    }
    static string Kind(IntPtr window)
    {
        var kind=new StringBuilder(128);
        GetClassName(window,kind,kind.Capacity);
        return kind.ToString();
    }
    static bool UserWindow(IntPtr hwnd)
    {
        if(!IsWindowVisible(hwnd) || IsWindowVisible(GetWindow(hwnd,4)))return false;
        string kind=Kind(hwnd);
        if(kind=="Tao Thread Event Target" || kind=="com.epicgames.eglv2-sic" || ShellWindow(kind))return false;
        // Explorer keeps a hidden full-screen window without a title. It never
        // closes. A window on another virtual desktop is hidden too, but titled.
        int cloak;
        if(GetWindowTextLength(hwnd)==0 && DwmGetWindowAttribute(hwnd,14,out cloak,4)==0 && cloak!=0)return false;
        Bounds r;
        return IsIconic(hwnd) || (GetWindowRect(hwnd,out r) && r.Right-r.Left>32 && r.Bottom-r.Top>24);
    }
    [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr hwnd);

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
                    // Packaged apps share one host. Their title is the app name.
                    bool hosted=label.Equals("ApplicationFrameHost",StringComparison.OrdinalIgnoreCase);
                    int cloak;
                    if(hosted && DwmGetWindowAttribute(hwnd,14,out cloak,4)==0 && cloak!=0)return true;
                    if(hosted)rank=AppRank(queries,title.ToString());
                    else
                    try {
                        var info=p.MainModule.FileVersionInfo;
                        rank=Math.Max(rank,Math.Max(AppRank(queries,info.FileDescription),AppRank(queries,info.ProductName)));
                    } catch (Exception) { }
                    // A window title alone can suggest a match, never silently select it.
                    bool byTitle=rank==0 && AppRank(queries,title.ToString())>0;
                    if (byTitle) rank=1;
                    if (rank==0 || (title.Length==0 && rank<90)) return true;
                    list.Add(new Candidate { ByTitle=byTitle,Label=label,Detail=title.ToString(),Rank=rank,Window=hwnd,ProcessId=pid });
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
    static readonly string[] Browsers={"chrome","msedge","firefox","brave","opera","vivaldi"};
    // Windows itself and shared hosts. Their windows may be closed, they never end.
    static readonly string[] Kept={"explorer","applicationframehost","svchost","dwm","csrss","winlogon","wininit","lsass","services",
        "sihost","taskhostw","runtimebroker","shellexperiencehost","startmenuexperiencehost","searchhost","textinputhost","ctfmon"};
    static string PathOf(Process process)
    {
        try { return process.MainModule.FileName; } catch (Exception) { return null; }
    }
    // Processes of one app in this session, never Windows or MERGEN's own.
    static List<Process> Processes(Func<Process,bool> match)
    {
        var result=new List<Process>();
        int session,self;
        using(var current=Process.GetCurrentProcess()){session=current.SessionId;self=current.Id;}
        foreach(var process in Process.GetProcesses())
        {
            bool keep=false;
            try
            {
                string path=PathOf(process);
                keep=process.Id!=self && process.SessionId==session && !Kept.Contains(process.ProcessName.ToLowerInvariant()) &&
                    (path==null || !Own(path)) && match(process);
            } catch (Exception) { }
            if(keep)result.Add(process);else process.Dispose();
        }
        return result;
    }
    static bool Own(string path)
    {
        string root=AppDomain.CurrentDomain.BaseDirectory;
        string home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"MERGEN");
        // The test fixture runs from this folder on purpose.
        return Environment.GetEnvironmentVariable("MERGEN_APP_FIXTURE")==null &&
            (path.StartsWith(root,StringComparison.OrdinalIgnoreCase)||path.StartsWith(home,StringComparison.OrdinalIgnoreCase));
    }
    static bool AnyWindow(HashSet<uint> owners)
    {
        bool found=false;
        EnumWindows(delegate(IntPtr hwnd,IntPtr data){
            uint pid;
            GetWindowThreadProcessId(hwnd,out pid);
            Bounds r;
            int cloak;
            if(owners.Contains(pid) && IsWindowVisible(hwnd) && !ShellWindow(Kind(hwnd)) &&
                !(DwmGetWindowAttribute(hwnd,14,out cloak,4)==0 && cloak!=0) &&
                (IsIconic(hwnd) || GetWindowRect(hwnd,out r) && r.Right-r.Left>32 && r.Bottom-r.Top>24))found=true;
            return !found;
        },IntPtr.Zero);
        return found;
    }

    // Close every window of the app the way its own X button does. If it only
    // moved to the tray, end the rest. A visible window or an open Save dialog
    // always stops this, it is never dismissed or forced.
    static async Task<string> CloseAppAsync(List<Candidate> windows,string[] queries,Func<bool> active,int onlyPid)
    {
        var owners=new HashSet<uint>(windows.Select(w=>w.ProcessId));
        foreach(var window in windows)
        {
            if(!StillVisible(window) || !IsWindowEnabled(window.Window))continue;
            if(!PostMessage(window.Window,0x10,IntPtr.Zero,IntPtr.Zero) && Marshal.GetLastWin32Error()==5)return "accessDenied";
        }
        for(int i=0;i<60 && windows.Any(StillVisible);i++)
        {
            if(active!=null && !active())return "canceled";
            await Task.Delay(100);
        }
        if(windows.Any(StillVisible))return "stillOpen";
        await Task.Delay(350);
        if(windows.Any(StillVisible))return "stillOpen";

        Func<List<Process>> rest=()=>Processes(p=>onlyPid!=0 ? p.Id==onlyPid :
            queries.Contains(Alias(p.ProcessName)) || owners.Contains((uint)p.Id));
        bool ended=false;
        // Two seconds to leave on its own after its windows closed.
        int limit=windows.Count==0?0:20;
        for(int i=0;i<110;i++)
        {
            var left=rest();
            try
            {
                if(left.Count==0)return ended?"exited":windows.Count==0?"noWindow":"closed";
                if(AnyWindow(new HashSet<uint>(left.Select(p=>(uint)p.Id))))return "stillOpen";
                if(active!=null && !active())return "canceled";
                if(i==limit)
                {
                    ended=true;
                    var steam=left.FirstOrDefault(p=>Alias(p.ProcessName)=="steam");
                    string path=steam==null?null:PathOf(steam);
                    // Steam has its own way to quit without breaking a download.
                    if(path!=null)using(Process.Start(new ProcessStartInfo(path,"-shutdown") {UseShellExecute=false})){}
                    else foreach(var p in left)End(p);
                }
                if(i==limit+65)foreach(var p in left)End(p);
            }
            finally{foreach(var p in left)p.Dispose();}
            await Task.Delay(100);
        }
        return "background";
    }
    static void End(Process process)
    {
        try { if(!process.HasExited)process.Kill(); }
        catch(InvalidOperationException) { }
        catch(System.ComponentModel.Win32Exception) { }
    }

    // "YouTube'u kapat" for a page: close only that tab, with the browser's own key.
    static async Task<string> CloseTabAsync(Candidate browser,string[] queries)
    {
        if(!await FocusAsync(browser.Window))return "tab";
        var title=new StringBuilder(512);
        GetWindowText(browser.Window,title,title.Capacity);
        if(GetForegroundWindow()!=browser.Window || title.ToString()!=browser.Detail || AppRank(queries,title.ToString())==0)return "tab";
        if(!Press(0x11,0x57))return "accessDenied";
        for(int i=0;i<15;i++)
        {
            await Task.Delay(100);
            GetWindowText(browser.Window,title,title.Capacity);
            if(!StillVisible(browser) || title.ToString()!=browser.Detail)return "closedTab";
        }
        return "stillOpen";
    }
    [StructLayout(LayoutKind.Explicit,Size=40)]
    struct Input
    {
        [FieldOffset(0)] public int Type;
        [FieldOffset(8)] public ushort Key;
        [FieldOffset(10)] public ushort Scan;
        [FieldOffset(12)] public uint Flags;
        [FieldOffset(16)] public uint Time;
        [FieldOffset(24)] public IntPtr Extra;
    }
    [DllImport("user32.dll",SetLastError=true)] static extern uint SendInput(uint count,Input[] input,int size);
    static bool Press(params ushort[] keys)
    {
        var input=keys.Select(k=>new Input {Type=1,Key=k}).Concat(keys.Reverse().Select(k=>new Input {Type=1,Key=k,Flags=2})).ToArray();
        return SendInput((uint)input.Length,input,Marshal.SizeOf(typeof(Input)))==input.Length;
    }

    static async Task<AppResult> CloseDirectAsync(string name,bool testing,int onlyPid,Func<bool> active)
    {
        var queries=NameQueries(name).ToArray();
        var items=Windows(queries,onlyPid);
        string label=null;
        List<Candidate> catalog=null;
        if(onlyPid==0 && !items.Any(c=>c.Rank>=90) && !IsRunning(queries))
        {
            // Misspelled, or running under another name than its shortcut.
            catalog=Catalog();
            var app=Pick(catalog,name,false);
            if(app!=null)
            {
                queries=Aliases(name,app);
                items=Windows(queries);
                label=app.Label;
            }
        }
        var windows=items.Where(c=>!c.ByTitle && c.Rank>=90).ToList();
        if(windows.Count==0)
        {
            // Part of a name is enough when it can mean only one program.
            windows=items.Where(c=>!c.ByTitle && queries[0].Length>3).ToList();
            var programs=windows.Select(c=>c.Label).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            if(programs.Count>1)return Reply("ambiguous",label,programs.Take(3));
        }
        if(testing)return Reply(items.Count>0||IsRunning(queries)?"simulated":"missing",label);
        if(windows.Count==0 && !IsRunning(queries))
        {
            var tab=items.FirstOrDefault(c=>c.ByTitle && Browsers.Contains(c.Label.ToLowerInvariant()));
            return tab==null?Reply("missing",label):Reply(await CloseTabAsync(tab,queries),label);
        }
        return Reply(await CloseAppAsync(windows,queries,active,onlyPid),label);
    }

    public static async Task<AppResult> ExecuteAsync(Form owner,string op,string name,bool tr,bool testing,int onlyPid=0,Func<bool> active=null,bool direct=true,bool exact=false)
    {
        try
        {
            if (op=="openApp") return NameQueries(name).Any() ? await OpenAsync(name,exact,testing,active) : Reply("missing");
            if (op!="closeApp") return Reply("failed");
            if (!NameQueries(name).Any()) return Reply("missing");
            if (direct) return await CloseDirectAsync(name,testing,onlyPid,active);
            return Reply(await CloseAskingAsync(owner,name,tr,testing,onlyPid,active));
        } catch (Exception) { return Reply("failed"); }
    }

    // With confirmations on: one window at a time, and nothing is ended without a question.
    static async Task<string> CloseAskingAsync(Form owner,string name,bool tr,bool testing,int onlyPid,Func<bool> active)
    {
        var queries=NameQueries(name).ToArray();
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
    }
}
