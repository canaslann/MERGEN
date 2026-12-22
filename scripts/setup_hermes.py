"""Install MERGEN's optional local task planner without changing system Python."""
from pathlib import Path
import subprocess
import sys
import venv

if __name__ == "__main__":
    if sys.platform != "win32" or sys.version_info < (3, 11):
        raise SystemExit("Windows and Python 3.11+ required")
    home = Path(__file__).resolve().parents[1] / ".tools" / "hermes"
    python = home / "Scripts" / "python.exe"
    if not python.exists():
        venv.create(home, with_pip=True)
    subprocess.run([python, "-m", "pip", "install", "hermes-agent==0.19.0"], check=True)
    subprocess.run([python, "-m", "pip", "check"], check=True)
