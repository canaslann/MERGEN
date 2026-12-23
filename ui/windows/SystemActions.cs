// Fixed computer actions. The worker has already checked the permission and
// rebuilt the request, and every value is checked again here.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

static partial class DesktopApps
{
    #pragma warning disable 0649 // Fields populated by JavaScriptSerializer.
    public sealed class ActRequest
    {
        public string act, command, app, text, path;
        public int? value;
        public bool tr;
        public long ticket;
    }
    #pragma warning restore 0649
    public sealed class ActResult
    {
        public string status, name, location, playing;
        public int? value, before;
        public bool? muted, wasMuted, charging, matched;
        public string[] near;
        public long ticket;
    }

    static readonly Dictionary<string,string> Pages=new Dictionary<string,string>{
        {"home","ms-settings:"},{"wifi","ms-settings:network-wifi"},{"network","ms-settings:network"},
        {"bluetooth","ms-settings:bluetooth"},{"airplane","ms-settings:network-airplanemode"},
        {"hotspot","ms-settings:network-mobilehotspot"},{"vpn","ms-settings:network-vpn"},
        {"nightlight","ms-settings:nightlight"},{"background","ms-settings:personalization-background"},
        {"colors","ms-settings:colors"},{"personalization","ms-settings:personalization"},
        {"display","ms-settings:display"},{"microphone","ms-settings:privacy-microphone"},
        {"camera","ms-settings:privacy-webcam"},{"sound","ms-settings:sound"},
        {"notifications","ms-settings:notifications"},{"battery","ms-settings:batterysaver"},
        {"power","ms-settings:powersleep"},{"storage","ms-settings:storagesense"},
        {"startup","ms-settings:startupapps"},{"defaults","ms-settings:defaultapps"},
        {"apps","ms-settings:appsfeatures"},{"update","ms-settings:windowsupdate"},
        {"language","ms-settings:regionlanguage"},{"keyboard","ms-settings:typing"},
        {"mouse","ms-settings:mousetouchpad"},{"datetime","ms-settings:dateandtime"},
        {"privacy","ms-settings:privacy"},{"accounts","ms-settings:yourinfo"},{"about","ms-settings:about"}};

    // Text typed into a console could run as a command.
    static readonly string[] Consoles={"cmd","powershell","pwsh","powershell_ise","windowsterminal","openconsole","conhost",
        "wsl","bash","mintty","putty","kitty","alacritty","wezterm-gui","hyper","regedit","mmc","consent"};
    // The types the worker allows. None of them can run code by itself.
    static readonly string[] Documents={".txt",".md",".csv",".json",".xml",".yaml",".yml",".toml",".log",".html",".css",".srt",
        ".pdf",".docx",".xlsx",".pptx",".doc",".xls",".ppt",".rtf",".odt",".epub",".png",".jpg",".jpeg",".webp",".bmp",".gif",
        ".mp3",".wav",".m4a",".flac",".ogg",".mp4",".mkv",".avi",".mov",".webm",".zip",".rar",".7z"};

    [DllImport("user32.dll",SetLastError=true)] static extern bool LockWorkStation();
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr h,uint affinity);

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class DeviceEnumerator { }
    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDevices
    {
        void EnumAudioEndpoints();
        void GetDefaultAudioEndpoint(int flow,int role,out IDevice device);
    }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDevice
    {
        void Activate(ref Guid id,int context,IntPtr options,[MarshalAs(UnmanagedType.IUnknown)] out object result);
    }
    // The order follows endpointvolume.h. Unused slots are placeholders.
    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IVolume
    {
        void RegisterControlChangeNotify(); void UnregisterControlChangeNotify(); void GetChannelCount();
        void SetMasterVolumeLevel();
        void SetMasterVolumeLevelScalar(float level,ref Guid context);
        void GetMasterVolumeLevel();
        void GetMasterVolumeLevelScalar(out float level);
        void SetChannelVolumeLevel(); void SetChannelVolumeLevelScalar(); void GetChannelVolumeLevel(); void GetChannelVolumeLevelScalar();
        void SetMute([MarshalAs(UnmanagedType.Bool)] bool mute,ref Guid context);
        void GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    static ActResult Done(string status) { return new ActResult {status=status}; }

    static ActResult Volume(string command,int? value)
    {
        IDevice device;
        ((IDevices)new DeviceEnumerator()).GetDefaultAudioEndpoint(0,1,out device);
        var id=typeof(IVolume).GUID;
        object item;
        device.Activate(ref id,23,IntPtr.Zero,out item);
        var sound=(IVolume)item;
        float level;
        bool mute;
        sound.GetMasterVolumeLevelScalar(out level);
        sound.GetMute(out mute);
        int before=(int)Math.Round(level*100), next=before;
        bool silent=mute;
        int step=Math.Max(1,Math.Min(100,value ?? 10));
        if(command=="set"){next=Math.Max(0,Math.Min(100,value ?? before));silent=next==0 && mute;}
        else if(command=="up")
        {
            // "Sesi aç" on a muted computer means that it should be heard again.
            if(!mute || value.HasValue)next=Math.Min(100,before+step);
            silent=false;
        }
        else if(command=="down")next=Math.Max(0,before-step);
        else if(command=="mute")silent=true;
        else if(command=="unmute")silent=false;
        else return Done("failed");
        var context=Guid.Empty;
        if(next!=before)sound.SetMasterVolumeLevelScalar(next/100f,ref context);
        if(silent!=mute)sound.SetMute(silent,ref context);
        sound.GetMasterVolumeLevelScalar(out level);
        bool now;
        sound.GetMute(out now);
        return new ActResult {status="done",value=(int)Math.Round(level*100),before=before,muted=now,wasMuted=mute};
    }

    static async Task<ActResult> WindowAsync(string command,string app)
    {
        if(command=="desktop")
        {
            dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application",true));
            shell.MinimizeAll();
            return Done("done");
        }
        var queries=NameQueries(app).ToArray();
        var windows=queries.Length==0?new List<Candidate>():Windows(queries);
        var found=windows.Where(c=>c.Rank>=90 && !c.ByTitle).ToList();
        string label=null;
        if(found.Count==0 && queries.Length>0)
        {
            var known=Pick(Catalog(),app,false);
            if(known!=null)
            {
                label=known.Label;
                found=Windows(Aliases(app,known)).Where(c=>c.Rank>=90 && !c.ByTitle).ToList();
            }
        }
        if(found.Count==0)
        {
            var part=windows.Where(c=>!c.ByTitle && queries[0].Length>3).ToList();
            if(part.Select(c=>c.Label).Distinct(StringComparer.OrdinalIgnoreCase).Count()==1)found=part;
        }
        if(found.Count==0)return new ActResult {status="missing",name=label};
        var first=found[0].Window;
        if(command=="focus")return new ActResult {status=await FocusAsync(first)?"done":"focus",name=label};
        if(command!="minimize" && command!="maximize")return Done("failed");
        foreach(var window in command=="minimize"?found:found.Take(1))ShowWindowAsync(window.Window,command=="minimize"?6:3);
        for(int i=0;i<15;i++)
        {
            await Task.Delay(60);
            if(command=="minimize"?found.All(w=>IsIconic(w.Window)||!StillVisible(w)):IsZoomed(first))
                return new ActResult {status="done",name=label};
        }
        return new ActResult {status="failed",name=label};
    }

    static async Task<ActResult> TypeAsync(string app,string text,Func<bool> active)
    {
        if(String.IsNullOrEmpty(text) || text.Length>4000 || text.Any(Char.IsControl))return Done("failed");
        var opened=await OpenAsync(app,false,false,active);
        if(opened.status=="missing" || opened.status=="canceled" || opened.status=="failed")
            return new ActResult {status=opened.status,name=opened.name,near=opened.near};
        var queries=Aliases(app,opened.status=="focused"?null:Pick(Catalog(),app,false));
        Candidate window=null;
        for(int i=0;i<60 && window==null;i++)
        {
            window=Windows(queries).FirstOrDefault(c=>c.Rank>=90 && !c.ByTitle);
            if(window==null)await Task.Delay(100);
        }
        if(window==null)return new ActResult {status="noWindow",name=opened.name};
        if(Consoles.Contains(window.Label.ToLowerInvariant()))return new ActResult {status="blocked",name=opened.name};
        if(!await FocusAsync(window.Window))return new ActResult {status="focus",name=opened.name};
        // A new window needs a moment before its text area accepts keys.
        await Task.Delay(opened.status=="focused"?150:700);
        for(int at=0;at<text.Length;at+=40)
        {
            if(active!=null && !active())return Done("canceled");
            // Never continue in a window the user switched to.
            if(GetForegroundWindow()!=window.Window && GetAncestor(GetForegroundWindow(),3)!=window.Window)
                return new ActResult {status=at==0?"focus":"partial",name=opened.name};
            var input=text.Skip(at).Take(40).SelectMany(ch=>new[]{
                new Input {Type=1,Scan=ch,Flags=4},new Input {Type=1,Scan=ch,Flags=6}}).ToArray();
            if(SendInput((uint)input.Length,input,Marshal.SizeOf(typeof(Input)))!=input.Length)
                return new ActResult {status=at==0?"accessDenied":"partial",name=opened.name};
            await Task.Delay(15);
        }
        return new ActResult {status="done",name=opened.name};
    }

    static async Task<ActResult> ScreenshotAsync(Form owner,string folder,bool tr)
    {
        if(!Directory.Exists(folder))return Done("folder");
        // Leave MERGEN itself out of the picture where Windows supports it.
        bool hidden=owner!=null && SetWindowDisplayAffinity(owner.Handle,0x11);
        try
        {
            if(hidden)await Task.Delay(180);
            var area=SystemInformation.VirtualScreen;
            using(var image=new Bitmap(area.Width,area.Height,PixelFormat.Format24bppRgb))
            {
                using(var g=Graphics.FromImage(image))g.CopyFromScreen(area.Location,Point.Empty,area.Size);
                string name=(tr?"Ekran görüntüsü ":"Screenshot ")+DateTime.Now.ToString("yyyy-MM-dd HH.mm.ss");
                for(int n=1;n<20;n++)
                {
                    string path=Path.Combine(folder,name+(n==1?"":" ("+n+")")+".png");
                    if(File.Exists(path))continue;
                    using(var file=new FileStream(path,FileMode.CreateNew,FileAccess.Write))image.Save(file,ImageFormat.Png);
                    return new ActResult {status="done",name=Path.GetFileName(path),location=path};
                }
            }
            return Done("failed");
        }
        finally{if(hidden)SetWindowDisplayAffinity(owner.Handle,0);}
    }

    static ActResult Battery()
    {
        var power=SystemInformation.PowerStatus;
        if((power.BatteryChargeStatus&BatteryChargeStatus.NoSystemBattery)!=0 || power.BatteryLifePercent>1 || power.BatteryLifePercent<0)
            return Done("missing");
        return new ActResult {status="done",value=(int)Math.Round(power.BatteryLifePercent*100),charging=power.PowerLineStatus==PowerLineStatus.Online};
    }

    static object Call(object target,string name,System.Reflection.BindingFlags kind,params object[] args)
    {
        return target.GetType().InvokeMember(name,kind,null,target,args,System.Globalization.CultureInfo.InvariantCulture);
    }
    static IEnumerable<object> Monitors(object service,string table)
    {
        var rows=(System.Collections.IEnumerable)Call(service,"ExecQuery",System.Reflection.BindingFlags.InvokeMethod,
            "SELECT * FROM "+table+" WHERE Active=TRUE");
        foreach(object row in rows)yield return row;
    }
    // Only built-in screens report a brightness. Others are left to their buttons.
    static ActResult Brightness(string command,int? value)
    {
        try
        {
            object service=Marshal.BindToMoniker(@"winmgmts:\\.\root\WMI");
            var get=System.Reflection.BindingFlags.GetProperty;
            var screen=Monitors(service,"WmiMonitorBrightness").FirstOrDefault();
            if(screen==null)return Done("unsupported");
            int before=Convert.ToInt32(Call(screen,"CurrentBrightness",get));
            int step=Math.Max(1,Math.Min(100,value ?? 15));
            int next=command=="set"?value ?? before:command=="up"?before+step:before-step;
            next=Math.Max(0,Math.Min(100,next));
            foreach(object monitor in Monitors(service,"WmiMonitorBrightnessMethods"))
                Call(monitor,"WmiSetBrightness",System.Reflection.BindingFlags.InvokeMethod,1,next);
            return new ActResult {status="done",value=next,before=before};
        }
        catch(COMException) { return Done("unsupported"); }
        catch(System.Reflection.TargetInvocationException) { return Done("unsupported"); }
    }

    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    static extern IntPtr SendMessageTimeout(IntPtr h,int message,IntPtr w,string text,int flags,int wait,out IntPtr result);
    static ActResult DarkMode(bool on)
    {
        const string key=@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
        object old=Microsoft.Win32.Registry.GetValue(key,"AppsUseLightTheme",1);
        int before=old is int && (int)old==0?1:0;
        foreach(string name in new[]{"AppsUseLightTheme","SystemUsesLightTheme"})
            Microsoft.Win32.Registry.SetValue(key,name,on?0:1,Microsoft.Win32.RegistryValueKind.DWord);
        IntPtr ignored;
        SendMessageTimeout(new IntPtr(0xffff),0x1A,IntPtr.Zero,"ImmersiveColorSet",2,1000,out ignored);
        return new ActResult {status="done",value=on?1:0,before=before};
    }

    // Windows gets the request after a pause in which "vazgeç" still works.
    // Without /f, an app with unsaved work can stop it and ask.
    static int powerTurn;
    static async void PowerLater(string command,int turn)
    {
        await Task.Delay(command=="sleep"?4000:20000);
        if(turn!=powerTurn)return;
        powerWaiting=false;
        try
        {
            if(command=="sleep"){Application.SetSuspendState(PowerState.Suspend,false,false);return;}
            string exe=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),"shutdown.exe");
            using(Process.Start(new ProcessStartInfo(exe,command=="restart"?"/r /t 0":"/s /t 0") {UseShellExecute=false,CreateNoWindow=true})){}
        }
        catch(System.ComponentModel.Win32Exception) { }
    }
    static bool powerWaiting;
    static ActResult Power(string command)
    {
        bool waiting=powerWaiting;
        int turn=++powerTurn;
        powerWaiting=command!="cancel";
        if(command=="cancel")return Done(waiting?"done":"nothing");
        PowerLater(command,turn);
        return new ActResult {status="done",value=command=="sleep"?4:20};
    }

    [StructLayout(LayoutKind.Sequential)] struct BinInfo { public int Size; public long Bytes, Items; }
    [DllImport("shell32.dll",CharSet=CharSet.Unicode)] static extern int SHQueryRecycleBin(string root,ref BinInfo info);
    [DllImport("shell32.dll",CharSet=CharSet.Unicode)] static extern int SHEmptyRecycleBin(IntPtr owner,string root,uint flags);
    static ActResult EmptyBin()
    {
        var info=new BinInfo {Size=Marshal.SizeOf(typeof(BinInfo))};
        if(SHQueryRecycleBin(null,ref info)!=0)return Done("failed");
        int count=(int)Math.Min(info.Items,Int32.MaxValue);
        if(count>0 && SHEmptyRecycleBin(IntPtr.Zero,null,7)!=0)return Done("failed");
        return new ActResult {status="done",value=count};
    }

    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int index);
    // Every window of the taskbar gets the same request as its close button.
    // An app with unsaved work asks the user and stays open.
    static async Task<ActResult> CloseAllAsync(Func<bool> active)
    {
        var list=new List<Candidate>();
        int self=Process.GetCurrentProcess().Id;
        EnumWindows(delegate(IntPtr hwnd,IntPtr data){
            uint pid;
            int cloak;
            GetWindowThreadProcessId(hwnd,out pid);
            if(pid==self || !UserWindow(hwnd) || (GetWindowLong(hwnd,-20)&0x80)!=0 ||
                DwmGetWindowAttribute(hwnd,14,out cloak,4)==0 && cloak!=0)return true;
            var title=new StringBuilder(256);
            GetWindowText(hwnd,title,title.Capacity);
            if(title.Length>0)list.Add(new Candidate {Label=title.ToString(),Window=hwnd,ProcessId=pid});
            return true;
        },IntPtr.Zero);
        foreach(var window in list)
        {
            if(active!=null && !active())return Done("canceled");
            PostMessage(window.Window,0x10,IntPtr.Zero,IntPtr.Zero);
        }
        for(int i=0;i<60 && list.Any(StillVisible);i++)await Task.Delay(100);
        var left=list.Where(StillVisible).ToList();
        return new ActResult {status="done",value=list.Count-left.Count,near=left.Select(w=>w.Label).Distinct().Take(6).ToArray()};
    }

    // Spotify draws its own content, so no other program can list its songs or
    // buttons. Its search address opens the results without the keyboard. The
    // round green play button of the top result is found by its look, and the
    // window title, which names the song only while it plays, tells the truth.
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h,IntPtr dc,uint flags);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags,int x,int y,uint data,IntPtr extra);

    static string PlayingTitle(string[] queries)
    {
        foreach(var window in Windows(queries).Where(c=>c.Rank>=90 && !c.ByTitle))
        {
            var title=new StringBuilder(400);
            GetWindowText(window.Window,title,title.Capacity);
            if(title.ToString().Contains(" - "))return title.ToString();
        }
        return null;
    }
    static bool Says(string title,string text)
    {
        if(title==null)return false;
        string line=Key(title);
        return text.Split(' ').Select(Key).Where(w=>w.Length>1).All(line.Contains);
    }
    static Bitmap Capture(IntPtr window,out Bounds area)
    {
        if(!GetWindowRect(window,out area))return null;
        int width=area.Right-area.Left,height=area.Bottom-area.Top;
        if(width<300 || height<300 || width>8000 || height>8000)return null;
        var image=new Bitmap(width,height,PixelFormat.Format32bppRgb);
        bool drawn;
        using(var g=Graphics.FromImage(image))
        {
            var dc=g.GetHdc();
            try{drawn=PrintWindow(window,dc,2);}finally{g.ReleaseHdc(dc);}
        }
        if(drawn)return image;
        image.Dispose();
        return null;
    }
    // What the first results look like, to notice when a new page is there.
    static int ResultLook(Bitmap image)
    {
        int hash=17;
        for(int y=image.Height/10;y<image.Height*45/100;y+=6)
            for(int x=image.Width/10;x<image.Width*60/100;x+=6)hash=unchecked(hash*31+(image.GetPixel(x,y).ToArgb()&0xF0F0F0));
        return hash;
    }
    // Center of the topmost play button in the upper half, or an empty point.
    // A pause button has a green center and small check marks are ignored.
    public static Point PlayButton(Bitmap image)
    {
        int w=image.Width,h=image.Height/2;
        var data=image.LockBits(new Rectangle(0,0,w,h),ImageLockMode.ReadOnly,PixelFormat.Format32bppRgb);
        var pixels=new int[w*h];
        try{for(int y=0;y<h;y++)Marshal.Copy(IntPtr.Add(data.Scan0,y*data.Stride),pixels,y*w,w);}
        finally{image.UnlockBits(data);}
        Func<int,bool> green=c=>((c>>8)&255)>170 && ((c>>16)&255)<100 && (c&255)<150;
        var seen=new bool[w*h];
        var queue=new Queue<int>();
        for(int start=0;start<pixels.Length;start++)
        {
            if(seen[start] || !green(pixels[start]))continue;
            int left=w,right=0,top=h,bottom=0,count=0;
            seen[start]=true;queue.Enqueue(start);
            while(queue.Count>0)
            {
                int at=queue.Dequeue(),x=at%w,y=at/w;
                count++;
                left=Math.Min(left,x);right=Math.Max(right,x);top=Math.Min(top,y);bottom=Math.Max(bottom,y);
                foreach(int next in new[]{x>0?at-1:-1,x<w-1?at+1:-1,at-w,at+w})
                    if(next>=0 && next<pixels.Length && !seen[next] && green(pixels[next])){seen[next]=true;queue.Enqueue(next);}
            }
            int wide=right-left+1,tall=bottom-top+1;
            double filled=count/(double)(wide*tall);
            int middle=pixels[(top+tall/2)*w+left+wide/2];
            bool dark=(middle&255)<70 && ((middle>>8)&255)<70 && ((middle>>16)&255)<70;
            if(wide>=28 && wide<=140 && Math.Abs(wide-tall)<=Math.Max(3,wide/10) && filled>0.55 && filled<0.8 && dark)
                return new Point(left+wide/2,top+tall/2);
        }
        return Point.Empty;
    }

    static async Task<ActResult> MusicAsync(string text,bool play,Func<bool> active)
    {
        if(String.IsNullOrWhiteSpace(text) || text.Length>400 || text.Any(Char.IsControl))return Done("failed");
        // Without the app, Windows would show its own "choose an app" window.
        var app=Pick(Catalog(),"Spotify",true);
        if(app==null)return new ActResult {status="missing",name="Spotify"};
        var queries=Aliases("Spotify",app);
        string before=PlayingTitle(queries);
        // A click on the button of the current song would pause it.
        if(play && Says(before,text))return new ActResult {status="done",name="Spotify",playing=before,matched=true};
        var open=Windows(queries).FirstOrDefault(c=>c.Rank>=90 && !c.ByTitle);
        bool cold=open==null;
        int? old=null;
        Bounds area;
        if(play && !cold && !IsIconic(open.Window))using(var image=Capture(open.Window,out area))if(image!=null)old=ResultLook(image);
        using(Process.Start(new ProcessStartInfo("spotify:search:"+Uri.EscapeDataString(text)) {UseShellExecute=true})){}
        Candidate window=null;
        for(int i=0;i<(cold?150:80) && window==null;i++)
        {
            if(active!=null && !active())return Done("canceled");
            await Task.Delay(100);
            window=Windows(queries).FirstOrDefault(c=>c.Rank>=90 && !c.ByTitle);
        }
        if(!play)return new ActResult {status=window==null?"requested":"done",name="Spotify"};
        var silent=new ActResult {status="notPlaying",name="Spotify"};
        if(window==null || !await FocusAsync(window.Window))return silent;
        await Task.Delay(cold?3000:700);
        var clock=Stopwatch.StartNew();
        var cursor=Cursor.Position;
        for(int click=0;click<2;click++)
        {
            Point last=Point.Empty,spot=Point.Empty;
            while(spot.IsEmpty && clock.ElapsedMilliseconds<14000)
            {
                if(active!=null && !active())return Done("canceled");
                Point found=Point.Empty;
                using(var image=Capture(window.Window,out area))
                {
                    // The same song asked twice gives the same page. Then time decides.
                    if(image!=null && (clock.ElapsedMilliseconds>3500 || ResultLook(image)!=old))found=PlayButton(image);
                }
                if(!found.IsEmpty && Math.Abs(found.X-last.X)<4 && Math.Abs(found.Y-last.Y)<4)
                    spot=new Point(area.Left+found.X,area.Top+found.Y);
                else {last=found;await Task.Delay(300);}
            }
            // Only a visible Spotify window in front gets the click.
            if(spot.IsEmpty || GetForegroundWindow()!=window.Window || GetAncestor(WindowFromPoint(spot),2)!=window.Window)return silent;
            SetCursorPos(spot.X,spot.Y);
            await Task.Delay(80);
            mouse_event(2,0,0,0,IntPtr.Zero);
            mouse_event(4,0,0,0,IntPtr.Zero);
            await Task.Delay(120);
            SetCursorPos(cursor.X,cursor.Y);
            for(int wait=0;wait<35;wait++)
            {
                await Task.Delay(100);
                string now=PlayingTitle(queries);
                if(now!=null && now!=before)return new ActResult {status="done",name="Spotify",playing=now,matched=Says(now,text)};
            }
        }
        return silent;
    }

    static bool Media(string command)
    {
        ushort key;
        switch(command)
        {
            case "next": key=0xB0; break;
            case "previous": key=0xB1; break;
            case "play": case "pause": key=0xB3; break;
            default: return false;
        }
        return Press(key);
    }

    public static async Task<ActResult> ActAsync(Form owner,ActRequest request,bool testing,Func<bool> active)
    {
        ActResult result;
        try
        {
            result=testing?Done("simulated"):await PerformAsync(owner,request,active);
        }
        catch(COMException) { result=Done("failed"); }
        catch(System.ComponentModel.Win32Exception) { result=Done("failed"); }
        catch(IOException) { result=Done("failed"); }
        catch(UnauthorizedAccessException) { result=Done("accessDenied"); }
        catch(Exception) { result=Done("failed"); }
        result.ticket=request.ticket;
        return result;
    }
    static async Task<ActResult> PerformAsync(Form owner,ActRequest request,Func<bool> active)
    {
        string page;
        switch(request.act)
        {
            case "openSettings":
                if(request.command==null || !Pages.TryGetValue(request.command,out page))return Done("failed");
                using(Process.Start(new ProcessStartInfo(page) {UseShellExecute=true})){}
                return Done("done");
            case "volume": return Volume(request.command,request.value);
            case "media": return Done(Media(request.command)?"sent":"failed");
            case "brightness": return Brightness(request.command,request.value);
            case "darkMode": return DarkMode(request.command=="on");
            case "power": return Power(request.command);
            case "emptyBin": return EmptyBin();
            case "openBin":
                using(Process.Start(new ProcessStartInfo("explorer.exe","shell:RecycleBinFolder") {UseShellExecute=true})){}
                return Done("done");
            case "musicSearch": return await MusicAsync(request.text,request.command=="play",active);
            case "windowAction": return request.command=="closeAll"?await CloseAllAsync(active):await WindowAsync(request.command,request.app);
            case "lockScreen": return Done(LockWorkStation()?"done":"failed");
            case "screenshot": return await ScreenshotAsync(owner,request.path,request.tr);
            case "systemInfo": return Battery();
            case "typeText": return await TypeAsync(request.app,request.text,active);
            case "openFolder":
                if(String.IsNullOrEmpty(request.path) || !Path.IsPathRooted(request.path) || !Directory.Exists(request.path))return Done("folder");
                using(Process.Start(new ProcessStartInfo(request.path) {UseShellExecute=true})){}
                return new ActResult {status="done",location=request.path};
            case "openDocument":
                if(String.IsNullOrEmpty(request.path) || !Path.IsPathRooted(request.path) || !File.Exists(request.path) ||
                    !Documents.Contains(Path.GetExtension(request.path).ToLowerInvariant()))return Done("folder");
                using(Process.Start(new ProcessStartInfo(request.path) {UseShellExecute=true})){}
                return new ActResult {status="done",location=request.path};
            default: return Done("failed");
        }
    }
}
