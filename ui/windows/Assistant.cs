// Isolated Windows bridge. One request per process, invoked only by the Rust gate.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Web.Script.Serialization;
using Windows.Media.SpeechSynthesis;
using Windows.Storage.Streams;

static class Assistant {
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int L,T,R,B; }
    delegate bool Visitor(IntPtr w,IntPtr unused);
    [DllImport("user32")] static extern bool EnumWindows(Visitor callback,IntPtr unused);
    [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr w,StringBuilder name,int size);
    [DllImport("user32")] static extern bool IsWindowVisible(IntPtr w);
    [DllImport("user32")] static extern bool IsIconic(IntPtr w);
    [DllImport("user32")] static extern bool ShowWindowAsync(IntPtr w,int command);
    [DllImport("user32")] static extern uint SendInput(uint count,Key[] keys,int size);
    [StructLayout(LayoutKind.Explicit,Size=40)] struct Key {
        [FieldOffset(0)] public int Type;
        [FieldOffset(8)] public ushort Code;
        [FieldOffset(12)] public uint Flags;
    }
    [DllImport("user32")] static extern bool GetWindowRect(IntPtr w,out Rect r);
    [DllImport("user32")] static extern bool PrintWindow(IntPtr w,IntPtr dc,uint flags);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr w,out int id);
    [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr w,StringBuilder s,int n);
    [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr w);
    [DllImport("user32")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32")] static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr w,uint f);
    [DllImport("user32")] static extern bool SetCursorPos(int x,int y);
    [DllImport("user32")] static extern bool ScreenToClient(IntPtr w,ref Point p);
    [DllImport("user32")] static extern IntPtr SendMessageTimeout(IntPtr w,int message,IntPtr wp,IntPtr lp,uint flags,uint timeout,out IntPtr result);
    [DllImport("user32")] static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
    [DllImport("dwmapi")] static extern int DwmGetWindowAttribute(IntPtr w,int prop,out int value,int size);

    public class Target { public long hwnd; public int pid; public long born; public string title; public string app; }
    #pragma warning disable 0649 // Fields populated by JavaScriptSerializer.
    public class Request {
        public string op,lang,text,kind,identity,stamp;
        public Target target;
        public double x,y;
    }
    #pragma warning restore 0649
    public class Item {
        public int index;
        public string label,role,identity;
        public double x,y,width,height;
        public bool clickable,writable,scroll,focused;
        internal AutomationElement element;
    }
    static Target Inspect(IntPtr w,bool titled=true) {
        if (!IsWindowVisible(w)||IsIconic(w)) return null;
        int cloak;
        if (DwmGetWindowAttribute(w,14,out cloak,4)==0 && cloak!=0) return null;
        var title=new StringBuilder(512);
        if(GetWindowText(w,title,title.Capacity)==0 && titled) return null;
        int pid;
        GetWindowThreadProcessId(w,out pid);
        using(var p=Process.GetProcessById(pid)){
            if(new[]{"mergen","assistant","credentialuibroker","consent","logonui","lockapp","shellexperiencehost","textinputhost"}.Contains(p.ProcessName.ToLowerInvariant())) return null;
            return new Target{hwnd=w.ToInt64(),pid=pid,born=p.StartTime.ToUniversalTime().Ticks/10000,title=title.ToString(),app=p.ProcessName};
        }
    }
    static List<Target> ListWindows() {
        var result=new List<Target>();
        EnumWindows((w,i)=>{
            try { var t=Inspect(w); if(t!=null && t.title!="Program Manager")result.Add(t); } catch{}
            return result.Count<80;
        },IntPtr.Zero);
        return result;
    }
    // The window and its process identify the target. A title changes with
    // every tab, song or unsaved edit, so it proves nothing.
    static IntPtr Verify(Target t) {
        var w=new IntPtr(t.hwnd);
        if(IsIconic(w)){
            int owner;
            GetWindowThreadProcessId(w,out owner);
            if(owner!=t.pid)throw new Exception("changed");
            ShowWindowAsync(w,9);
            for(int i=0;i<20&&IsIconic(w);i++)Thread.Sleep(50);
        }
        var now=Inspect(w,false);
        if(now==null || t.pid!=now.pid || t.born!=now.born || t.app!=now.app)
            throw new Exception("changed");
        return w;
    }
    static Rect Bounds(IntPtr w) {
        Rect r;
        if(!GetWindowRect(w,out r)||r.R-r.L<10||r.B-r.T<10||r.R-r.L>8192||r.B-r.T>8192)throw new Exception("changed");
        return r;
    }
    static List<Item> Controls(IntPtr w, Rect r){
        var result=new List<Item>();
        var queue=new Queue<AutomationElement>();
        queue.Enqueue(AutomationElement.FromHandle(w));
        var watch=Stopwatch.StartNew();
        var walker=TreeWalker.ControlViewWalker;
        int scanned=0;
        while(queue.Count>0 && scanned++<480 && result.Count<120 && watch.ElapsedMilliseconds<4500){
            var node=queue.Dequeue();
            try{
                var c=node.Current;
                if(c.IsPassword || c.IsOffscreen)continue;
                var child=walker.GetFirstChild(node);
                while(child!=null && queue.Count<480 && watch.ElapsedMilliseconds<4500){
                    queue.Enqueue(child);child=walker.GetNextSibling(child);
                }
                var b=c.BoundingRectangle;
                if(b.IsEmpty||b.Width<2||b.Height<2||b.Left<r.L-1||b.Top<r.T-1||b.Right>r.R+1||b.Bottom>r.B+1)continue;
                // Some File Explorer elements report no control type at all.
                string role=c.ControlType==null?"Custom":c.ControlType.ProgrammaticName.Replace("ControlType.","");
                string name=(c.Name??"").Trim();
                if(name.Length>120)name=name.Substring(0,120);
                bool click=c.IsEnabled&&new[]{"Button","Hyperlink","CheckBox","MenuItem","ListItem","RadioButton","TabItem","TreeItem","SplitButton"}.Contains(role);
                bool edit=c.IsEnabled&&(role=="Edit"||role=="Document")&&(bool)node.GetCurrentPropertyValue(AutomationElement.IsValuePatternAvailableProperty);
                bool scroll=(bool)node.GetCurrentPropertyValue(AutomationElement.IsScrollPatternAvailableProperty);
                if(!click&&!edit&&!scroll && (name==""||role=="Window"||role=="Pane"))continue;
                double width=r.R-r.L,height=r.B-r.T;
                result.Add(new Item{index=result.Count,label=name,role=role,element=node,
                    identity=String.Join(".",node.GetRuntimeId())+"|"+role+"|"+name,
                    x=(b.Left-r.L)/width,y=(b.Top-r.T)/height,width=b.Width/width,height=b.Height/height,
                    clickable=click,writable=edit,scroll=scroll,focused=c.HasKeyboardFocus});
            }catch(ElementNotAvailableException){}catch(InvalidOperationException){}catch(COMException){}
        }
        return result;
    }
    static string Capture(IntPtr w,Rect r){
        using(var bmp=new Bitmap(r.R-r.L,r.B-r.T,PixelFormat.Format24bppRgb)){
            using(var g=Graphics.FromImage(bmp)){
                var dc=g.GetHdc();
                try {if(!PrintWindow(w,dc,2))return "";} finally{g.ReleaseHdc(dc);}
            }
            double ratio=Math.Min(1,Math.Min(1280.0/bmp.Width,900.0/bmp.Height));
            using(var small=new Bitmap(bmp,Math.Max(1,(int)(bmp.Width*ratio)),Math.Max(1,(int)(bmp.Height*ratio))))
            using(var ms=new MemoryStream()){
                small.Save(ms,ImageFormat.Jpeg);
                return Convert.ToBase64String(ms.ToArray());
            }
        }
    }
    static string Stamp(string image){
        using(var hash=System.Security.Cryptography.SHA256.Create())
            return Convert.ToBase64String(hash.ComputeHash(Encoding.ASCII.GetBytes(image)));
    }
    static void Activate(IntPtr w){
        SetForegroundWindow(w);
        Thread.Sleep(100);
        if(GetForegroundWindow()!=w)throw new Exception("focus");
    }
    static void Pointer(Request q,IntPtr w,Rect r){
        if(!(q.x>0&&q.x<1&&q.y>0&&q.y<1))throw new Exception("invalid");
        if(String.IsNullOrEmpty(q.stamp)||Stamp(Capture(w,r))!=q.stamp)throw new Exception("changed");
        Activate(w);
        Verify(q.target);
        if(!r.Equals(Bounds(w)))throw new Exception("changed");
        var p=new Point(r.L+(int)(q.x*(r.R-r.L)),r.T+(int)(q.y*(r.B-r.T)));
        var child=WindowFromPoint(p);
        if(GetAncestor(child,2)!=w)throw new Exception("changed");
        var el=AutomationElement.FromPoint(new System.Windows.Point(p.X,p.Y));
        if(el==null||el.Current.IsPassword)throw new Exception("blocked");
        SetCursorPos(p.X,p.Y);
        if(q.kind=="point")return;
        if(WindowFromPoint(p)!=child||GetForegroundWindow()!=w||!ScreenToClient(child,ref p)||p.X<0||p.Y<0)throw new Exception("changed");
        var lp=new IntPtr((p.Y<<16)|p.X);
        IntPtr result;
        if(SendMessageTimeout(child,0x201,new IntPtr(1),lp,2,800,out result)==IntPtr.Zero)throw new Exception("unknown");
        if(SendMessageTimeout(child,0x202,IntPtr.Zero,lp,2,800,out result)==IntPtr.Zero)throw new Exception("unknown");
    }
    // Enter in a console would run the line, so consoles are left alone.
    static object Enter(Request q,IntPtr w,Rect r){
        if(new[]{"cmd","powershell","pwsh","windowsterminal","openconsole","conhost","wsl","mintty","putty","regedit"}.Contains(q.target.app.ToLowerInvariant()))
            throw new Exception("blocked");
        Activate(w);
        if(!String.IsNullOrEmpty(q.identity)){
            var item=Controls(w,r).SingleOrDefault(e=>e.identity==q.identity);
            if(item==null)throw new Exception("changed");
            item.element.SetFocus();
            Thread.Sleep(80);
        }
        var focused=AutomationElement.FocusedElement;
        if(focused==null||focused.Current.IsPassword)throw new Exception("blocked");
        Verify(q.target);
        if(GetForegroundWindow()!=w)throw new Exception("focus");
        var keys=new[]{new Key{Type=1,Code=13},new Key{Type=1,Code=13,Flags=2}};
        if(SendInput(2,keys,Marshal.SizeOf(typeof(Key)))!=2)throw new Exception("blocked");
        Thread.Sleep(250);
        return new{ok=true,verified=false};
    }
    static object Act(Request q,IntPtr w,Rect r){
        if(q.kind=="focus"){Activate(w);return new{ok=true,verified=true};}
        if(q.kind=="point"||q.kind=="clickPoint"){Pointer(q,w,r);return new{ok=true,verified=false};}
        if(q.kind=="enter")return Enter(q,w,r);
        var item=Controls(w,r).SingleOrDefault(e=>e.identity==q.identity);
        if(item==null)throw new Exception("changed");
        var node=item.element;
        Verify(q.target);
        if(!node.Current.IsEnabled||node.Current.IsPassword||node.Current.IsOffscreen)throw new Exception("changed");
        object o;
        if(q.kind=="fill"&&item.writable&&!String.IsNullOrEmpty(q.text)&&q.text.Length<=2000){
            var vp=(ValuePattern)node.GetCurrentPattern(ValuePattern.Pattern);
            if(vp.Current.IsReadOnly)throw new Exception("blocked");
            vp.SetValue(q.text);
            return new{ok=true,verified=vp.Current.Value==q.text};
        }
        if((q.kind=="down"||q.kind=="up")&&item.scroll){
            var sp=(ScrollPattern)node.GetCurrentPattern(ScrollPattern.Pattern);
            var before=sp.Current.VerticalScrollPercent;
            sp.Scroll(ScrollAmount.NoAmount,q.kind=="down"?ScrollAmount.LargeIncrement:ScrollAmount.LargeDecrement);
            Thread.Sleep(180);
            return new{ok=true,verified=before!=sp.Current.VerticalScrollPercent};
        }
        if(q.kind=="click"&&item.clickable){
            // "Invoke" on a file means open, which could start a program. A click
            // selects it here, as in the window itself. Enter opens it.
            if((item.role=="ListItem"||item.role=="TreeItem")&&(node.Current.ClassName=="UIItem"||q.target.app.Equals("explorer",StringComparison.OrdinalIgnoreCase))
                &&node.TryGetCurrentPattern(SelectionItemPattern.Pattern,out o)){
                var file=(SelectionItemPattern)o;file.Select();return new{ok=true,verified=file.Current.IsSelected};
            }
            // UIA's legacy Win32 button proxy tries to steal keyboard focus
            // before invoking. Target the verified native button directly.
            var handle=new IntPtr(node.Current.NativeWindowHandle);
            var cls=new StringBuilder(128);
            int pid;
            if(item.role=="Button" && handle!=IntPtr.Zero && GetAncestor(handle,2)==w &&
                GetWindowThreadProcessId(handle,out pid)!=0 && pid==q.target.pid &&
                GetClassName(handle,cls,cls.Capacity)>0 &&
                (cls.ToString()=="Button"||cls.ToString().StartsWith("WindowsForms10.BUTTON.",StringComparison.OrdinalIgnoreCase))){
                IntPtr ignored;
                if(SendMessageTimeout(handle,0x00F5,IntPtr.Zero,IntPtr.Zero,2,1500,out ignored)==IntPtr.Zero)
                    throw new Exception("unknown");
            }
            else if(node.TryGetCurrentPattern(InvokePattern.Pattern,out o))((InvokePattern)o).Invoke();
            else if(node.TryGetCurrentPattern(TogglePattern.Pattern,out o)){
                var toggle=(TogglePattern)o;
                var old=toggle.Current.ToggleState;
                toggle.Toggle();
                return new{ok=true,verified=old!=toggle.Current.ToggleState};
            }
            else if(node.TryGetCurrentPattern(SelectionItemPattern.Pattern,out o)){
                var si=(SelectionItemPattern)o;si.Select();return new{ok=true,verified=si.Current.IsSelected};
            } else throw new Exception("unsupported");
            return new{ok=true,verified=false};
        }
        throw new Exception("unsupported");
    }
    // Shorten extended silence between phrases without resampling speech.
    // Unknown formats are returned unchanged.
    static byte[] NaturalPauses(byte[] wav){
        if(wav.Length<44 || Encoding.ASCII.GetString(wav,0,4)!="RIFF" ||
            Encoding.ASCII.GetString(wav,12,4)!="fmt " ||
            BitConverter.ToInt16(wav,20)!=1 || BitConverter.ToInt16(wav,22)!=1 ||
            BitConverter.ToInt16(wav,34)!=16)return wav;
        int sampleRate=BitConverter.ToInt32(wav,24), i=12;
        if(sampleRate<8000||sampleRate>48000)return wav;
        while(i+8<=wav.Length && Encoding.ASCII.GetString(wav,i,4)!="data"){
            int size=BitConverter.ToInt32(wav,i+4);
            if(size<0||size>wav.Length-i-8)return wav;
            i+=8+size+(size%2);
        }
        if(i+8>wav.Length)return wav;
        int start=i+8, length=BitConverter.ToInt32(wav,i+4);
        if(length<=0 || length>wav.Length-start || length%2!=0)return wav;
        int end=start+length, kept=start, pause=0;
        int block=sampleRate/100*2;
        for(int read=start;read<end;read+=block){
            int n=Math.Min(block,end-read);
            bool quiet=true;
            for(int s=read;s<read+n;s+=2){
                if(Math.Abs((int)BitConverter.ToInt16(wav,s))>45){quiet=false;break;}
            }
            if(quiet){pause+=n;continue;}
            int preserve=Math.Min(pause,(kept==start?5:32)*block);
            if(pause>preserve && kept>start){
                System.Buffer.BlockCopy(wav,read-pause,wav,kept,preserve/2);
                kept+=preserve/2;
                preserve-=preserve/2;
            }
            System.Buffer.BlockCopy(wav,read-preserve,wav,kept,preserve+n);
            kept+=preserve+n;
            pause=0;
        }
        if(kept==start)return wav;
        int tail=Math.Min(pause,9*block);
        System.Buffer.BlockCopy(wav,end-pause,wav,kept,tail);
        kept+=tail;
        System.Buffer.BlockCopy(wav,end,wav,kept,wav.Length-end);
        System.Buffer.BlockCopy(BitConverter.GetBytes(kept-start),0,wav,i+4,4);
        Array.Resize(ref wav,kept+wav.Length-end);
        System.Buffer.BlockCopy(BitConverter.GetBytes(wav.Length-8),0,wav,4,4);
        return wav;
    }
    static object Speak(Request q){
        if(String.IsNullOrWhiteSpace(q.text)||q.text.Length>1500)throw new Exception("length");
        using(var synth=new SpeechSynthesizer()){
            var voices=SpeechSynthesizer.AllVoices.Where(v=>v.Language.StartsWith(q.lang=="tr"?"tr-":"en-"));
            var voice=voices.Where(v=>v.Gender==VoiceGender.Male)
                .OrderByDescending(v=>v.DisplayName.IndexOf("Natural",StringComparison.OrdinalIgnoreCase)>=0)
                .ThenByDescending(v=>v.DisplayName.IndexOf("David",StringComparison.OrdinalIgnoreCase)>=0)
                .FirstOrDefault() ?? voices.FirstOrDefault();
            if(voice==null)throw new Exception("voiceMissing");
            synth.Voice=voice;
            synth.Options.AudioPitch=q.lang=="tr"?0.745:0.88;
            synth.Options.SpeakingRate=1.01;
            var speech=synth.SynthesizeTextToStreamAsync(q.text);
            while(speech.Status==Windows.Foundation.AsyncStatus.Started)Thread.Sleep(15);
            using(var stream=speech.GetResults())
            using(var reader=new DataReader(stream)){
                if(stream.Size>12000000)throw new Exception("length");
                var bytes=new byte[(int)stream.Size];
                var load=reader.LoadAsync((uint)bytes.Length);
                while(load.Status==Windows.Foundation.AsyncStatus.Started)Thread.Sleep(10);
                if(load.GetResults()!=bytes.Length)throw new Exception("audio");
                reader.ReadBytes(bytes);
                return new{audio=Convert.ToBase64String(NaturalPauses(bytes)),voice=voice.DisplayName};
            }
        }
    }
    static object Run(Request q){
        if(q.op=="speak")return Speak(q);
        if(q.op=="screenList")return new{windows=ListWindows()};
        var w=Verify(q.target);
        var r=Bounds(w);
        if(q.op=="screenAct")return Act(q,w,r);
        if(q.op!="screenRead")throw new Exception("invalid");
        var image=Capture(w,r);
        var items=Controls(w,r);
        Verify(q.target);
        return new{items,image,stamp=Stamp(image)};
    }
    [MTAThread] static void Main(){
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        Console.InputEncoding=new UTF8Encoding(false);Console.OutputEncoding=new UTF8Encoding(false);
        var json=new JavaScriptSerializer{MaxJsonLength=20000000};
        try{Console.WriteLine(json.Serialize(Run(json.Deserialize<Request>(Console.In.ReadToEnd()))));}
        catch(Exception e){
            string code=new[]{"changed","focus","blocked","unsupported","length","voiceMissing"}.Contains(e.Message)?e.Message:"unknown";
            Console.WriteLine(json.Serialize(new{failure=code}));
        }
    }
}
