"""After a crash: started again, locked if it was (or hadn't yet been unlocked), never more than twice in a minute."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

# A stand-in compositor: notes how it was started, says `events` to its watchdog, and crashes; the last time, exits.
CHILD = """#!{python}
import os, signal, sys
with open({log!r}, "a") as log: print("--locked" in sys.argv, os.environ.get("ATMOS_START_LOCKED"), os.environ.get("ATMOS_CRASHED"), file=log)
starts = len(open({log!r}).readlines())
os.write(int(sys.argv[sys.argv.index("--watchdog-fd") + 1]), {events!r})
if starts > {crashes}: os.write(int(sys.argv[sys.argv.index("--watchdog-fd") + 1]), b"end\\n"); sys.exit(0)
os.kill(os.getpid(), signal.SIGKILL)
"""


def run(launcher, events, first=None, crashes=1):
    with tempfile.TemporaryDirectory(prefix="start-hyprland-crash-") as directory:
        log, child = Path(directory) / "log", Path(directory) / "child"
        child.write_text(CHILD.format(python=sys.executable, log=str(log), events=events, crashes=crashes))
        child.chmod(0o700)
        env = {k: v for k, v in os.environ.items() if not k.startswith("ATMOS_")}
        if first:
            env["ATMOS_START_LOCKED"] = first
        done = subprocess.run([launcher, "--path", str(child)], env=env, capture_output=True, text=True, timeout=10)
        return done.returncode, log.read_text().split("\n")[:-1]


def main():
    launcher = sys.argv[1]
    back, locked = "False None 1", "True 1 1"
    for events, first, after in [
        (b"vax\n", None, back),
        (b"vax\nlock\n", None, locked),
        (b"vax\nlock\nunlock\n", None, back),
        (b"vax\n", "1", locked),  # crashed before the lock screen came up
        (b"vax\nlock\n", "1", locked),
        (b"vax\nlock\nunlock\n", "1", back),
        (b"vax\nlock\nunlock\nlock\n", "1", locked),
    ]:
        code, starts = run(launcher, events, first)
        assert (code, starts) == (0, [f"False {first} None", after]), (events, first, code, starts)
    # Locked, and crashing again before anything's said: still locked.
    assert run(launcher, b"vax\nlock\n", None, 2) == (0, ["False None None", locked, locked])
    code, starts = run(launcher, b"vax\n", None, 99)
    assert (code, len(starts)) == (1, 3), (code, starts)


if __name__ == "__main__":
    main()
