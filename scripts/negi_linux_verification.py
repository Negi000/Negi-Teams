"""One trusted verification command per Linux subreaper. No shared daemon."""
import ctypes
import os
import select
import signal
import subprocess
import sys
import time


def drain():
    # Only signal direct children. A child cannot have its PID recycled before
    # we reap it. Each generation (including setsid children) is adopted here.
    deadline = time.monotonic() + 4
    while True:
        try:
            pid, _ = os.waitpid(-1, os.WNOHANG)
        except ChildProcessError:
            return  # ECHILD is the only successful termination proof.
        if time.monotonic() >= deadline:
            raise TimeoutError("descendants still present")
        if pid:
            continue
        with open("/proc/thread-self/children", encoding="ascii") as children:
            for child in children.read().split():
                try:
                    os.kill(int(child), signal.SIGKILL)
                except ProcessLookupError:
                    pass
        time.sleep(0.01)


def run():
    signal.signal(signal.SIGCHLD, signal.SIG_DFL)
    # PR_SET_CHILD_SUBREAPER. Capability checks precede permission to launch.
    if ctypes.CDLL(None).prctl(36, 1, 0, 0, 0) != 0:
        raise RuntimeError("subreaper unavailable")
    with open("/proc/thread-self/children", encoding="ascii") as children:
        children.read()
    os.close(os.pidfd_open(os.getpid()))
    if os.read(0, 1) != b"G":
        return False
    try:
        root = subprocess.Popen(sys.argv[1:], stdin=subprocess.DEVNULL, start_new_session=True)
    except OSError:
        return False
    try:
        descriptor = os.pidfd_open(root.pid)
        # The parent closes stdin on cancellation, timeout or host death.
        poll = select.poll()
        poll.register(0, select.POLLIN)
        poll.register(descriptor, select.POLLIN)
        ready = dict(poll.poll())
        return 0 not in ready and descriptor in ready and root.wait() == 0
    finally:
        if root.returncode is None:
            root.kill()
            root.wait(timeout=4)
        drain()


if __name__ == "__main__":
    # Reserved supervisor exits, never the command's own exit status.
    sys.exit(40 if run() else 41)
