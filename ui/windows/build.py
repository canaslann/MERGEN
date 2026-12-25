"""Package the compiled UI and Rust worker as an x64 Windows desktop app."""
from pathlib import Path
import hashlib
import os
import subprocess
import urllib.request
import zipfile

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "target/desktop"
SDK = ROOT / ".tools/webview2-sdk.zip"
VERSION = "1.0.3537.50"
DIGEST = "5ea526bbd728adda0da4d31219267e96460494a427e4894c4e09d9f320f4b9aa"


def sdk():
    if not SDK.exists():
        url = ("https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/"
               f"{VERSION}/microsoft.web.webview2.{VERSION}.nupkg")
        urllib.request.urlretrieve(url, SDK)
    if hashlib.sha256(SDK.read_bytes()).hexdigest() != DIGEST:
        raise ValueError("Unexpected WebView2 SDK digest")
    with zipfile.ZipFile(SDK) as package:
        for name in ["lib/net462/Microsoft.Web.WebView2.Core.dll",
                     "lib/net462/Microsoft.Web.WebView2.WinForms.dll",
                     "build/native/x64/WebView2Loader.dll", "LICENSE.txt"]:
            (OUT / Path(name).name).write_bytes(package.read(name))


def icon():
    image = Image.new("RGBA", (1024, 1024))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((0, 0, 1023, 1023), 230, "#0b0c0c")
    # The two-crested wave of ui/mark.svg on a black Windows tile.
    curves = [((3, 33), (8, 33), (9, 12), (14, 12)), ((14, 12), (19, 12), (18, 24), (20, 24)),
              ((20, 24), (22, 24), (21, 12), (26, 12)), ((26, 12), (31, 12), (32, 33), (37, 33))]
    for color, width, lift in [("#127e86", 60, 74), ("#33dccd", 96, 0)]:
        for p in curves:
            for i in range(161):
                t = i / 160
                w = ((1-t)**3, 3*t*(1-t)**2, 3*t*t*(1-t), t**3)
                x = 112 + 20 * sum(k*q[0] for k, q in zip(w, p))
                y = 72 - lift + 20 * sum(k*q[1] for k, q in zip(w, p))
                draw.ellipse((x-width/2, y-width/2, x+width/2, y+width/2), fill=color)
    image.save(OUT / "mergen.ico", sizes=[(s,s) for s in (16,24,32,48,64,128,256)])


def build():
    OUT.mkdir(exist_ok=True, parents=True)
    sdk()
    icon()
    compiler = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    recycle = ROOT / "target/release/examples/mergen_recycle.exe"
    subprocess.run([compiler, "/nologo", "/target:winexe", "/platform:x64",
                    "/out:" + str(recycle), ROOT / "ui/windows/Recycle.cs"], check=True)
    assistant = recycle.with_name("mergen_assistant.exe")
    metadata = Path(os.environ["WINDIR"]) / "System32/WinMetadata"
    refs = [compiler.parent / "WPF" / (x + ".dll") for x in ("UIAutomationClient","UIAutomationTypes","WindowsBase")]
    refs += [metadata / ("Windows." + x + ".winmd") for x in ("Foundation","Media","Storage")]
    subprocess.run([compiler, "/nologo", "/target:exe", "/platform:x64", "/optimize+",
                    "/reference:System.Web.Extensions.dll", "/reference:System.Runtime.dll",
                    "/reference:System.Runtime.WindowsRuntime.dll", *["/reference:"+str(r) for r in refs],
                    "/out:"+str(assistant), ROOT / "ui/windows/Assistant.cs"], check=True)
    resources = {file.name:file for file in [
        assistant,
        recycle,
        OUT / "Microsoft.Web.WebView2.Core.dll", OUT / "Microsoft.Web.WebView2.WinForms.dll",
        OUT / "WebView2Loader.dll", OUT / "LICENSE.txt", ROOT / "target/release/examples/desktop_worker.exe"
    ]}
    for name in ["index.html", "mark.svg", "dist/main.js", "dist/main.css"]:
        resources["web/" + Path(name).name] = ROOT / "ui" / name
    subprocess.run([
        compiler, "/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/codepage:65001",
        "/win32icon:mergen.ico", "/out:MERGEN.exe", "/reference:System.Web.Extensions.dll", "/reference:Microsoft.CSharp.dll",
        "/reference:Microsoft.Web.WebView2.Core.dll", "/reference:Microsoft.Web.WebView2.WinForms.dll",
        *[f"/resource:{file},{name}" for name,file in resources.items()],
        ROOT / "ui/windows/Program.cs", ROOT / "ui/windows/MainWindow.cs", ROOT / "ui/windows/DesktopApps.cs",
        ROOT / "ui/windows/SystemActions.cs", ROOT / "ui/windows/Startup.cs"
    ], cwd=OUT, check=True)
    # Windows locks a running image against replacement, but allows renaming.
    app = ROOT / "MERGEN.exe"
    try:
        os.replace(OUT / "MERGEN.exe", app)
    except PermissionError:
        backup = OUT / f"MERGEN-{app.stat().st_mtime_ns}.exe"
        app.rename(backup)
        try:
            os.replace(OUT / "MERGEN.exe", app)
        except OSError:
            backup.rename(app)
            raise


if __name__ == "__main__":
    build()
