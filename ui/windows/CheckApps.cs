// Compile with DesktopApps.cs only. Run in a temporary output directory.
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
            using(var timer=new System.Windows.Forms.Timer {Interval=6000})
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
            if(LaunchMatch(new List<Candidate>(),"nomatch",true)!="missing")throw new Exception("Missing lookup");
            var duplicates=new List<Candidate>{
                new Candidate {Label="Sample",Detail="First",Rank=3},
                new Candidate {Label="Sample",Detail="Second",Rank=3}
            };
            if(LaunchMatch(duplicates,"sample",true)!="ambiguous")throw new Exception("Ambiguous lookup");
            if(Launch("Not Defteri",true)!="simulated")throw new Exception("Direct app resolution");
            var catalog=Installed("mi");
            var notepad=Installed(Alias("Not Defteri"));
            if(!notepad.Any(c=>c.Rank==3))throw new Exception("Notepad not resolved");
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
            File.WriteAllLines(report,diagnostics);
            foreach(var scenario in new[]{"closed","stillOpen","background"}){
                Environment.SetEnvironmentVariable("MERGEN_APP_FIXTURE",scenario);
                if(LaunchMatch(list,query,false)!="started")throw new Exception("Start failed");
                var file=Path.Combine(home,scenario+".pid");
                for(int i=0;i<60&&!File.Exists(file);i++)Thread.Sleep(80);
                Thread.Sleep(150);
                int pid=int.Parse(File.ReadAllText(file));
                using(var p=Process.GetProcessById(pid)){
                    if(p.MainModule.FileName!=path)throw new Exception("Wrong fixture");
                    var result=ExecuteAsync(null,"closeApp",query+"i",true,false,pid).GetAwaiter().GetResult();
                    diagnostics.Add(scenario+" -> "+result);
                    if(result!=scenario)throw new Exception(scenario+" -> "+result);
                    if(scenario=="closed"&&!File.Exists(Path.Combine(home,scenario+".done")))
                        throw new Exception("No actual close");
                }
            }
            File.WriteAllLines(report,diagnostics);
            return 0;
        }
        catch(Exception e){File.AppendAllText(report,e.ToString());return 1;}
    }
}
