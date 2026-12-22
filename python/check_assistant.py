"""Live bridge tests use only a disposable Windows form and generated speech."""
import base64
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import wave

root = Path(__file__).resolve().parents[1]
exe = root / "target/release/examples/desktop_worker.exe"

def run():
    with tempfile.TemporaryDirectory() as home, subprocess.Popen(
        [exe], cwd=root, env=dict(os.environ, MERGEN_CHAT_HOME=home, MERGEN_PRELOAD="0"),
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf8"
    ) as proc:
        def rpc(op, **kw):
            proc.stdin.write(json.dumps(dict(op=op, **kw)) + "\n")
            proc.stdin.flush()
            while True:
                line=json.loads(proc.stdout.readline())
                if "error" in line:
                    return line["error"]
                if line.get("done"):
                    return line["result"]

        import uuid
        capture=str(uuid.uuid4())
        rpc("microphone",capture=capture,live=True)
        for lang, text in [("tr","Merhaba, bugün hava çok güzel. Bana bir hikaye anlatır mısın?"),
                           ("en","Hello, can you tell me a story about a little bird?")]:
            import numpy as np
            reply=rpc("speak",text=text,lang=lang)
            assert isinstance(reply,dict),reply
            with wave.open(io.BytesIO(base64.b64decode(reply["audio"]))) as wav:
                audio=np.frombuffer(wav.readframes(wav.getnframes()),dtype="<i2")
                ratio=wav.getframerate()/16000
                pcm=np.interp(np.arange(0,len(audio)-1,ratio),np.arange(len(audio)),audio).astype("<i2")
            heard=rpc("dictate",data=base64.b64encode(pcm.tobytes()).decode())
            print(reply["voice"],ascii(heard),flush=True)
            assert isinstance(heard,dict) and heard["language"]==lang
            start=time.monotonic()
            live=rpc("dictate",data=base64.b64encode(pcm.tobytes()).decode(),capture=capture,live=True)
            print("Live:",ascii(live),"seconds",round(time.monotonic()-start,2),flush=True)
            assert isinstance(live,dict) and live["language"]==lang
            assert ("merhaba" if lang=="tr" else "story") in live["text"].lower()
        assert rpc("voiceEnd",capture=capture) is True
        rpc("setPermission",tool="screen",mode="block")
        assert rpc("screenList")=="permission"
        rpc("setPermission",tool="screen",mode="allow")
        title="MERGEN_TEST_"+str(os.getpid())
        source="""
Add-Type -AssemblyName System.Windows.Forms
$form=New-Object Windows.Forms.Form
$form.Text='TITLE'
$form.ShowInTaskbar=$false
$form.Opacity=0.02
$form.Width=340
$form.Height=180
$edit=New-Object Windows.Forms.TextBox
$edit.AccessibleName='Test input'
$edit.Width=240
$edit.Top=20
$button=New-Object Windows.Forms.Button
$button.Text='Apply'
$button.Top=65
$button.Add_Click({$button.Text='Success '+$edit.Text})
$form.Controls.AddRange(@($edit,$button))
[Windows.Forms.Application]::Run($form)
""".replace("TITLE",title)
        with subprocess.Popen(["powershell.exe","-NoProfile","-Command",source],creationflags=subprocess.CREATE_NO_WINDOW) as form:
            try:
                for _ in range(20):
                    windows=rpc("screenList")["windows"]
                    target=next((w for w in windows if w["title"]==title and w["pid"]==form.pid),None)
                    if target: break
                    time.sleep(.3)
                assert target
                def snap():
                    result=rpc("screenRead",target=target)
                    assert isinstance(result,dict) and len(result["image"])>128, result if isinstance(result,str) else "no frame"
                    return result["items"]
                items=snap()
                challenge=rpc("screenAct",target=target,kind="clickPoint",x=0.5,y=0.5,stamp="stale")
                assert challenge["challenge"]["tool"]=="screen"
                assert rpc("decision",approve=True)=="changed"
                print([(i["label"],i["role"]) for i in items],flush=True)
                edit=next(i for i in items if i["writable"])
                button=next(i for i in items if i["label"]=="Apply")
                for approve,kind,item in [(False,"fill",edit),(True,"fill",edit),(True,"click",button)]:
                    ask=rpc("screenAct",target=target,identity=item["identity"],kind=kind,text="42" if kind=="fill" else "")
                    assert ask["challenge"]["tool"]=="screen"
                    result=rpc("decision",approve=approve)
                    print(kind,approve,result,flush=True)
                    assert result["ok"] if approve else result=="permission"
                    assert rpc("decision",approve=True)=="permission"
                time.sleep(.3)
                assert any(i["label"]=="Success 42" for i in snap())
                assert rpc("screenRead",target=dict(target,title="stale"))=="changed"
                rpc("setPermission",tool="paused",mode="yes")
                assert rpc("screenRead",target=target)=="permission"
                print("Window, control verification, permissions and voice OK")
            finally:
                form.terminate()
        proc.stdin.close()

if __name__=="__main__":
    run()
