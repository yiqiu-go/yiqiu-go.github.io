"""Smoke-test the built macOS bundle, including a real KataGo analysis."""
import json
import plistlib
import subprocess
import sys
import tempfile
from pathlib import Path

contents = Path(sys.argv[1]).resolve() / "Contents"
resources = contents / "Resources"
with (contents / "Info.plist").open("rb") as stream:
    executable = plistlib.load(stream)["CFBundleExecutable"]
with tempfile.TemporaryDirectory() as work:
    kata = resources / "katago"
    query = dict(id="release", moves=[["B", "D4"]], rules="tromp-taylor",
                 komi=7.5, boardXSize=19, boardYSize=19, maxVisits=2)
    # KataGo exits on EOF. -quit-without-waiting is deliberately omitted.
    result = subprocess.run([kata / "katago", "analysis", "-config", kata / "analysis.cfg",
                             "-model", kata / "model.bin.gz"], cwd=work, timeout=180,
                            input=json.dumps(query) + "\n", text=True, stdout=subprocess.PIPE, check=True)
    replies = [json.loads(line) for line in result.stdout.splitlines()]
    if not any(r.get("id") == "release" and r.get("moveInfos") for r in replies):
        raise RuntimeError(f"KataGo returned no move suggestions: {replies}")
    proc = subprocess.Popen([contents / "MacOS" / executable], cwd=work)
    try:
        proc.wait(timeout=8)
    except subprocess.TimeoutExpired:
        proc.terminate()
        proc.wait(timeout=15)
    else:
        raise RuntimeError(f"App exited during startup: {proc.returncode}")
