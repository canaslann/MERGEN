// Compile with DesktopApps.cs and SystemActions.cs. Run in a temporary output directory.
// The test targets its own transparent child window, never an existing app.
using System;
using System.Diagnostics;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows.Forms;

static partial class DesktopApps
{
    [STAThread]
    static int Main()
    {
        string home=AppDomain.CurrentDomain.BaseDirectory;
        string report=Path.Combine(home,"apps-test.txt");
        string mode=Environment.GetEnvironmentVariable("MERGEN_APP_FIXTURE");
        if(mode=="closed"||mode=="stillOpen"||mode=="background")
        {
            using(var f=new Form {Text="MERGEN test "+Process.GetCurrentProcess().Id,ShowInTaskbar=false,Opacity=0})
            using(var timer=new System.Windows.Forms.Timer {Interval=9000})
            {
                bool finish=false;
                timer.Tick+=delegate{finish=true;f.Close();};
                timer.Start();
                f.Shown+=delegate{
                    File.WriteAllText(Path.Combine(home,mode+".pid"),Process.GetCurrentProcess().Id.ToString());
                };
                f.FormClosing+=(sender,e)=>{
                    if(!finish&&mode!="closed"){
                        e.Cancel=true;
                        if(mode=="background")f.Hide();
                    }
                };
                f.FormClosed+=delegate{File.WriteAllText(Path.Combine(home,mode+".done"),"OK");};
                Application.Run(f);
            }
            return 0;
        }
        try
        {
            Names();
            if(mode=="names"){File.WriteAllText(report,"OK");return 0;}
            var catalog=Catalog();
            if(catalog.Count==0)throw new Exception("Empty app catalog");
            if(OpenAsync("Not Defteri",false,true,null).GetAwaiter().GetResult().status!="simulated")throw new Exception("Direct app resolution");
            if(Find(catalog,"not defterini",false)==null)throw new Exception("Notepad not resolved");
            string path=Application.ExecutablePath;
            var query=Alias(Path.GetFileNameWithoutExtension(path));
            var list=new System.Collections.Generic.List<Candidate>();
            AddExe(list,query,query,path);
            var diagnostics=new List<string>();
            foreach(string example in new[]{"microsoft edge i","Edgei","Epic Gamesi","Epic gamesi"}){
                var names=NameQueries(example).ToArray();
                var expected=example.StartsWith("Epic")?"EpicGamesLauncher":"msedge";
                if(AppRank(names,expected)<90)throw new Exception("No match: "+example);
                // Read-only checks. Never close a real Edge or Epic window.
                if(expected=="EpicGamesLauncher") {
                    foreach(var process in Process.GetProcessesByName(expected))
                    using(process)diagnostics.Add("Epic launcher verified (read only): "+IsEpicLauncher(process));
                }
                var matches=Windows(names).Where(c=>c.Rank>=90).ToList();
                int found=matches.Count;
                foreach(var match in matches){
                    var cls=new System.Text.StringBuilder(100);
                    GetClassName(match.Window,cls,100);
                    Bounds r;
                    GetWindowRect(match.Window,out r);
                    diagnostics.Add(String.Format("{0} {1} {2}x{3} titleLength={4} enabled={5}",match.Label,cls,r.Right-r.Left,r.Bottom-r.Top,match.Detail.Length,IsWindowEnabled(match.Window)));
                }
                diagnostics.Add(example+" -> "+expected+": "+found+" visible, running="+IsRunning(names));
            }
            // Explorer always runs. Only its folder windows may count as open, or closing it never succeeds.
            var explorer=Windows(NameQueries("Windows Explorer").ToArray()).Where(c=>c.Rank>=90).ToList();
            diagnostics.Add("Explorer folder windows: "+explorer.Count);
            if(explorer.Any(c=>GetWindowTextLength(c.Window)==0))throw new Exception("A hidden Explorer window counts as open");
            File.WriteAllLines(report,diagnostics);
            // Direct mode also ends an app that only hides in the tray.
            foreach(var scenario in new[]{"closed","stillOpen","background","background/direct","stillOpen/direct","closed/direct"}){
                bool direct=scenario.EndsWith("/direct");
                string kind=scenario.Split('/')[0];
                File.Delete(Path.Combine(home,kind+".pid"));
                File.Delete(Path.Combine(home,kind+".done"));
                Environment.SetEnvironmentVariable("MERGEN_APP_FIXTURE",kind);
                if(list[0].Run()!="started")throw new Exception("Start failed");
                var file=Path.Combine(home,kind+".pid");
                for(int i=0;i<60&&!File.Exists(file);i++)Thread.Sleep(80);
                Thread.Sleep(150);
                int pid=int.Parse(File.ReadAllText(file));
                using(var p=Process.GetProcessById(pid)){
                    if(p.MainModule.FileName!=path)throw new Exception("Wrong fixture");
                    var result=ExecuteAsync(null,"closeApp",query+"i",true,false,pid,null,direct).GetAwaiter().GetResult().status;
                    diagnostics.Add(scenario+" -> "+result);
                    string expected=direct&&kind=="background"?"exited":kind;
                    if(result!=expected)throw new Exception(scenario+" -> "+result);
                    if(direct&&kind!="stillOpen"&&!p.HasExited)throw new Exception("Still running after "+scenario);
                    if(kind=="closed"&&!File.Exists(Path.Combine(home,kind+".done")))
                        throw new Exception("No actual close");
                }
            }
            File.WriteAllLines(report,diagnostics);
            return 0;
        }
        catch(Exception e){File.AppendAllText(report,e.ToString());return 1;}
    }

    static void Expect(string name,string expected,bool exact,params string[] labels)
    {
        var items=labels.Select(l=>new Candidate {Label=l,Detail=l}).ToList();
        var hit=Pick(items,name,exact);
        if((hit==null?null:hit.Label)!=expected)
            throw new Exception(name+" -> "+(hit==null?"nothing":hit.Label)+", expected "+(expected??"nothing"));
    }
    // Name matching needs no Windows. These run first and on any system.
    static void Names()
    {
        var apps=new[]{"Spotify","Steam","Steam Support Center","Visual Studio Code","Visual Studio 2022","Adobe Photoshop 2026",
            "Uninstall Steam","Filmler ve TV","Not Defteri","Google Chrome","Epic Games Launcher","Discord","Stream Deck","VLC media player",
            "YouTube Music","Görev Yöneticisi","OBS Studio","Fotoğraflar"};
        foreach(var pair in new[]{"spotify>Spotify","Spotify'ı>Spotify","sipotify>Spotify","spotfy>Spotify","Spotify uygulamasini>Spotify",
            "Steam>Steam","Steamı>Steam","steam app>Steam","chrome>Google Chrome","Google Chromeu>Google Chrome","photoshop>Adobe Photoshop 2026",
            "vs code>Visual Studio Code","diskort>Discord","Epic Gamesi>Epic Games Launcher","not defterini>Not Defteri","NOTEPAD>Not Defteri",
            "gorev yoneticisini>Görev Yöneticisi","vlc>VLC media player","obs>OBS Studio","visual studio>Visual Studio 2022","fotograflar>Fotoğraflar"})
            Expect(pair.Split('>')[0],pair.Split('>')[1],false,apps);
        foreach(var name in new[]{"Film","Photo","Excel","ab","tarayıcı","Konu"})Expect(name,null,false,apps);
        // A web page of the same name must not start a similar app.
        Expect("YouTube",null,true,apps);
        Expect("YouTube","YouTube",true,"YouTube","YouTube Music");
        // Two names equally close: guess neither.
        Expect("notion",null,false,"Nation","Motion");
        // Ties have one fixed answer, whatever the order.
        var first=new Candidate {Label="Sample",Detail="B",Source=0};
        var second=new Candidate {Label="Sample",Detail="A",Source=1};
        if(Pick(new List<Candidate>{second,first},"sample",false)!=first)throw new Exception("Tie order");
        if(Pick(new List<Candidate>(),"nomatch",false)!=null)throw new Exception("Missing lookup");
        var near=Near(apps.Select(l=>new Candidate {Label=l,Detail=l}).ToList(),"Film");
        if(near.Length==0||near[0]!="Filmler ve TV"||near.Length>3)throw new Exception("Near: "+String.Join(", ",near));
        near=Near(apps.Select(l=>new Candidate {Label=l,Detail=l}).ToList(),"Zzqqxx");
        if(near.Length!=0)throw new Exception("Unrelated suggestions: "+String.Join(", ",near));
        foreach(var name in new[]{"SAP","xyz"})
            if(AppRank(NameQueries(name).ToArray(),"explorer")>0)throw new Exception(name);
    }
}
