#!/usr/bin/env python3
"""
quED Live Bench: a local web page that drives the quED.

    python server.py              talk to the quED at the address in qued_settings.json
    python server.py --demo       no quED needed: a simulated one answers instead

Then open http://localhost:8000 (it opens by itself). The quED's address is read from
qued_settings.json in this folder: {"address": "IP:PORT"}. It comes with a placeholder,
QUED_IP:8080: put your quED's IP address in it before you start (if the file is missing, the first
run makes it again). --qued IP:PORT overrides it for one run.

Why a server? A web page in the browser is not allowed to call the quED directly,
so this small program does it for the page, the same way `curl` does:

    http://<quED>:8080/?action=set&param=pm1&value=22.5    Alice's half-wave plate (motor 1)
    http://<quED>:8080/?action=set&param=pm2&value=45      Bob's polarizer (motor 2)
    http://<quED>:8080/?action=get&param=cnt               count rates
    http://<quED>:8080/?action=get&param=int               integration time (ms)

Only the Python standard library is used. The server listens on this computer only (127.0.0.1).
"""
import argparse
import errno
import http.client
import socket
import ipaddress
import json
import math
import os
import random
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from collections import deque
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "web")
SETTINGS = os.path.join(HERE, "qued_settings.json")
PLACEHOLDER = "QUED_IP:8080"                  # written to a new qued_settings.json: replace QUED_IP with your quED's IP
SERVER_VERSION = "2026-12-09.1"              # the page checks this, so an old server still running gets noticed


def load_settings():
    try:
        with open(SETTINGS) as f:
            s = json.load(f)
        return s if isinstance(s, dict) else {}
    except (OSError, ValueError):
        return {}


def save_settings(**kw):
    s = load_settings()
    s.update(kw)
    try:
        with open(SETTINGS, "w") as f:
            json.dump(s, f, indent=2)
    except OSError:
        pass
MOTOR = {"hwp": "pm1", "pol": "pm2"}          # which quED parameter turns which optic
NAMES = {"hwp": "Alice's half-wave plate", "pol": "Bob's polarizer"}
ALIGNED = {"hwp": 0.0, "pol": 0.0}           # Alice sends H (bit 0, + basis), Bob's polarizer at H: the reference "1"
REF_WINDOWS = 3                               # counting windows averaged for the reference
INT_MIN, INT_MAX = 100, 60000                  # integration times the page may ask for, in ms


# ------------------------------------------------------------------ reading the quED's replies
def parse_counts(text):
    """Read a `cnt` reply such as
    <html><body>Number of Measurements: 12<br>Integration Time (ms): 1000<br>0: 1660<br>1: 1210<br></body></html>
    into {"n": 12, "int_ms": 1000, "channels": {"0": 1660, "1": 1210}}."""
    plain = re.sub(r"<br\s*/?>", "\n", text, flags=re.I)
    plain = re.sub(r"<[^>]+>", "", plain)
    out = {"n": None, "int_ms": None, "channels": {}}
    for line in plain.splitlines():
        line = line.strip()
        m = re.match(r"number of measurements\s*:\s*(\d+)", line, re.I)
        if m:
            out["n"] = int(m.group(1)); continue
        m = re.match(r"integration time[^:]*:\s*([\d.]+)", line, re.I)
        if m:
            out["int_ms"] = float(m.group(1)); continue
        m = re.match(r"(\d+)\s*:\s*(-?[\d.]+)$", line)
        if m:
            out["channels"][m.group(1)] = float(m.group(2))
    if not out["channels"]:
        raise ValueError("no channel counts found in the reply")
    return out


def fmt_deg(v):
    """22.50 -> '22.5', 45.0 -> '45'"""
    return f"{v:.2f}".rstrip("0").rstrip(".")


# ------------------------------------------------------------------ fetching a URL, with curl as a fallback on macOS
# macOS's "Local Network" privacy setting blocks apps that haven't been allowed (Python included) from talking to
# devices on the local network; they get EHOSTUNREACH, "No route to host". Apple's own /usr/bin/curl is not blocked,
# so when that happens we send the same request through curl instead.
CURL = "/usr/bin/curl" if os.path.exists("/usr/bin/curl") else "curl"


def blocked_by_macos(e):
    if sys.platform != "darwin":
        return False
    code = getattr(getattr(e, "reason", None), "errno", None) or getattr(e, "errno", None)
    return code == errno.EHOSTUNREACH or "No route to host" in str(e)


def curl_get(url, timeout):
    try:
        r = subprocess.run([CURL, "-sS", "--max-time", str(timeout), url], capture_output=True, text=True, timeout=timeout + 3)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise OSError(f"curl: {e}")
    if r.returncode != 0:
        raise OSError((r.stderr or "").strip().replace("curl: ", "curl: ", 1) or f"curl failed ({r.returncode})")
    return r.stdout


def describe(e):
    """A short, readable error, with the kind of error when it isn't an ordinary network one."""
    r = getattr(e, "reason", None)
    if isinstance(e, urllib.error.URLError) and r is not None:
        return tidy(str(r))
    if isinstance(e, OSError):
        return tidy(str(e) or type(e).__name__)
    return f"{type(e).__name__}: {e}" if str(e) else type(e).__name__


def tidy(msg):
    """'[Errno 61] Connection refused' -> 'connection refused', so the page can say: Can't reach the quED (connection refused)."""
    msg = re.sub(r"^\[Errno -?\d+\]\s*", "", msg).strip()
    if len(msg) > 1 and msg[0].isupper() and msg[1].islower():
        msg = msg[0].lower() + msg[1:]
    return msg


def worth_trying_curl(e):
    """Python failed; would curl do better? Not if the quED is simply off or refusing."""
    r = getattr(e, "reason", e)
    if isinstance(r, (ConnectionRefusedError, socket.timeout, TimeoutError)):
        return False
    if blocked_by_macos(e):
        return True                      # macOS Local Network setting blocks Python but not Apple's curl
    if isinstance(e, urllib.error.URLError):
        return False                     # ordinary network trouble (no route, bad name...): curl won't help
    return True                          # a reply Python can't read (http.client errors and the like); curl is more forgiving


def http_get(url, timeout, via_curl=False):
    """Returns (text, used_curl)."""
    if not via_curl:
        try:
            with urllib.request.urlopen(url, timeout=timeout) as r:
                try:
                    data = r.read()
                except http.client.IncompleteRead as e:
                    data = e.partial          # the reply was cut short at the end; what arrived is the answer
                return data.decode("utf-8", "replace"), False
        except Exception as e:
            if not worth_trying_curl(e):
                raise
            try:
                return curl_get(url, timeout), True
            except OSError as ce:
                why = "curl was blocked too" if blocked_by_macos(e) else "curl didn't work either"
                raise OSError(f"{describe(e)}; {why}: {ce}") from e
    return curl_get(url, timeout), True


# ------------------------------------------------------------------ no address yet
class QuedUnset:
    """Used when qued_settings.json has no usable address: every call fails with the reason, and the page shows it."""

    def __init__(self, why):
        self.label = "no quED address"
        self.why = why

    def url(self, action, param, value=None):
        q = {"action": action, "param": param}
        if value is not None:
            q["value"] = value
        return "http://QUED_IP:8080/?" + urllib.parse.urlencode(q)

    def call(self, action, param, value=None):
        raise OSError(self.why)


# ------------------------------------------------------------------ the real quED
class QuedHTTP:
    def __init__(self, host, timeout):
        if "://" not in host:
            host = "http://" + host
        u = urllib.parse.urlsplit(host)
        self.host, self.port = u.hostname, u.port or 8080
        self.base = f"{u.scheme}://{self.host}:{self.port}/"
        self.label = f"{self.host}:{self.port}"
        self.timeout = timeout
        self.lock = threading.Lock()          # one request to the quED at a time
        self.via_curl = False                 # switched on once macOS turns out to block Python

    def url(self, action, param, value=None):
        q = {"action": action, "param": param}
        if value is not None:
            q["value"] = value
        return self.base + "?" + urllib.parse.urlencode(q)

    def call(self, action, param, value=None):
        url = self.url(action, param, value)
        with self.lock:
            text, used_curl = http_get(url, self.timeout, self.via_curl)
            self.via_curl = self.via_curl or used_curl
            return url, text


# ------------------------------------------------------------------ a pretend quED for --demo
class QuedDemo:
    """Answers like the quED: motors take time to turn, counts follow Malus's law with noise."""
    SPEED = 180.0         # degrees per second (a half turn in under the 1 s the server waits)
    PEAK = 2000.0         # APD 0 counts per second when the photon and the polarizer line up
    LEAK = 0.016          # share that still gets through when crossed (measured on our quED: 1.6%)
    DARK = 25.0

    def __init__(self):
        self.label = "demo (simulated quED)"
        self.lock = threading.Lock()
        self.t0 = time.time()
        self.int_ms = 1000.0
        self.motor = {"pm1": [0.0, 0.0, self.t0, 0.0], "pm2": [0.0, 0.0, self.t0, 0.0]}  # from, to, start, duration

    def url(self, action, param, value=None):
        q = {"action": action, "param": param}
        if value is not None:
            q["value"] = value
        return "demo://quED/?" + urllib.parse.urlencode(q)

    def _pos(self, pm, t):
        a, b, s, d = self.motor[pm]
        if d <= 0 or t >= s + d:
            return b
        return a + (b - a) * (t - s) / d

    def _poisson(self, lam, rng):
        if lam > 40:
            return max(0, round(rng.gauss(lam, math.sqrt(lam))))
        L, k, p = math.exp(-lam), 0, 1.0
        while True:
            p *= rng.random()
            if p <= L:
                return k
            k += 1

    def call(self, action, param, value=None):
        url = self.url(action, param, value)
        time.sleep(0.03)
        with self.lock:
            now = time.time()
            if action == "set" and param in self.motor:
                v = float(value)
                cur = self._pos(param, now)
                self.motor[param] = [cur, v, now, abs(v - cur) / self.SPEED]
                return url, "OK"
            if action == "set" and param == "int":
                self.int_ms = float(value)
                self.t0 = now                                         # counting starts over with the new window
                return url, f"Set Integration Time to {fmt_deg(self.int_ms)}"
            if action == "get" and param == "int":
                return url, fmt_deg(self.int_ms)
            if action == "get" and param == "cnt":
                n = int((now - self.t0) * 1000 // self.int_ms)
                mid = self.t0 + (n - 0.5) * self.int_ms / 1000
                d = math.radians(2 * self._pos("pm1", mid) - self._pos("pm2", mid))
                rate = self.PEAK * (self.LEAK + (1 - self.LEAK) * math.cos(d) ** 2) + self.DARK
                rng = random.Random(n)                                # same window -> same numbers
                sec = self.int_ms / 1000
                c0 = self._poisson(rate * sec, rng)
                c1 = self._poisson(1450 * sec, rng)
                return url, (f"<html><body>Number of Measurements: {n}<br>Integration Time (ms): {fmt_deg(self.int_ms)}"
                             f"<br>0: {c0}<br>1: {c1}<br></body></html>")
            return url, f"unknown command {action} {param}"


# ------------------------------------------------------------------ the bench: what the page sees
class Bench:
    def __init__(self, qued, zero, settle, demo):
        self.q = qued
        self.zero = zero                    # degrees added to the page's angle before it goes to the motor
        self.settle = settle                # seconds to let a motor finish turning
        self.demo = demo
        self.state_lock = threading.Lock()
        self.wake = threading.Event()
        self.want = {"hwp": None, "pol": None}      # angles the page asked for
        self.at = {"hwp": None, "pol": None}        # angles the motors were last sent to (and have settled at)
        self.moving = {"hwp": False, "pol": False}
        self.latest = None                  # most recent count reading
        self.settled = None                 # the reading taken after the last move finished
        self.history = deque(maxlen=60)     # settled readings, newest last
        self.log = deque(maxlen=60)
        self.reachable = None
        self.error = ""
        self.int_ms = None
        self.seq = 0
        self.reference = None               # the aligned count rate that the page calls "1"
        self.ref_pending = False
        self.force_seq = 0                  # bumped to ask for a fresh reading even if no motor has to move
        self.done_seq = 0
        self.measuring = False              # a settled reading is being counted right now
        self.int_note = ""                  # what happened the last time the page changed the integration time

    # -- talking to the quED, with every command written to the log
    def call(self, action, param, value=None, quiet=False):
        t = time.time()
        try:
            url, reply = self.q.call(action, param, value)
            with self.state_lock:
                self.reachable, self.error = True, ""
                if not quiet:
                    self.log.append({"t": t, "url": url, "ok": True, "reply": reply[:300]})
            return reply
        except Exception as e:                          # any failure must show on the page, never leave it "connecting"
            msg = describe(e)
            with self.state_lock:
                if not quiet or self.reachable is not False:     # background polls log only the first failure
                    self.log.append({"t": t, "url": self.q.url(action, param, value), "ok": False, "reply": f"{msg}"})
                self.reachable, self.error = False, f"{msg}"
            raise

    def read_counts(self, quiet=True):
        c = parse_counts(self.call("get", "cnt", quiet=quiet))
        c["t"] = time.time()
        if c["int_ms"]:
            self.int_ms = c["int_ms"]
        sec = (c["int_ms"] or self.int_ms or 1000.0) / 1000
        c["cps"] = {k: v / sec for k, v in c["channels"].items()}
        with self.state_lock:
            c["hwp"], c["pol"] = self.at["hwp"], self.at["pol"]
            c["moving"] = any(self.moving.values())
            self.latest = c
        return c

    # -- background: keep the live count rate fresh
    def poll_loop(self):
        while True:
            try:
                self.read_counts()
                time.sleep(0.5)
            except Exception:
                time.sleep(2.0)

    # -- background: move the motors to whatever the page asked for last, then take a clean reading
    def move_loop(self):
        while True:
            self.wake.wait()
            self.wake.clear()
            while True:
                with self.state_lock:
                    todo = {k: v for k, v in self.want.items() if v is not None and v != self.at[k]}
                    for k in todo:
                        self.moving[k] = True
                    req = self.force_seq
                    force = req != self.done_seq
                if not todo and not force:
                    break
                ok = True
                for k, deg in todo.items():
                    value = fmt_deg((deg + self.zero[k]) % 360)
                    try:
                        self.call("set", MOTOR[k], value)
                        with self.state_lock:
                            self.at[k] = deg
                    except Exception:
                        ok = False
                        with self.state_lock:
                            if self.want[k] == deg:
                                self.want[k] = self.at[k]          # give up on this angle; page shows the error
                if not ok:
                    with self.state_lock:
                        for k in self.moving:
                            self.moving[k] = False
                        self.done_seq, self.ref_pending = self.force_seq, False
                    continue
                if todo:
                    time.sleep(self.settle)
                with self.state_lock:
                    changed = any(self.want[k] != self.at[k] for k in self.want if self.want[k] is not None)
                if changed:
                    continue                                       # a newer angle arrived; go there first
                with self.state_lock:
                    for_ref = self.ref_pending and all(self.at[k] == ALIGNED[k] for k in ALIGNED)
                    self.measuring = True
                    for k in self.moving:
                        self.moving[k] = False
                try:
                    reading = self.fresh_reading(REF_WINDOWS if for_ref else 1)
                finally:
                    with self.state_lock:
                        self.measuring = False
                if reading == "new angle":
                    continue                                       # the page asked for another angle mid-count: go there
                with self.state_lock:
                    self.done_seq = req
                    if reading:
                        self.seq += 1
                        reading["seq"] = self.seq
                        reading["reference"] = bool(for_ref)
                        self.settled = reading
                        self.history.append({k: reading[k] for k in ("seq", "t", "hwp", "pol", "cps", "channels", "int_ms", "windows", "reference")})
                        if for_ref:
                            self.reference = {k: reading[k] for k in ("seq", "t", "hwp", "pol", "cps", "channels", "windows")}
                    if for_ref:
                        self.ref_pending = False

    def new_angle_waiting(self):
        with self.state_lock:
            return any(v is not None and v != self.at[k] for k, v in self.want.items())

    def fresh_reading(self, windows=1):
        """Average `windows` whole counting windows, all started after the motors stopped."""
        try:
            first = self.read_counts()
        except Exception:
            return None
        win = (first["int_ms"] or self.int_ms or 1000.0) / 1000
        if first["n"] is None:                          # no window counter in the reply: just wait it out
            time.sleep(2 * win + 0.1)
            try:
                c = self.read_counts()
                c["windows"] = 1
                return c
            except Exception:
                return None
        got = {}
        deadline = time.time() + (2 + windows) * win + 3
        while time.time() < deadline and len(got) < windows:
            time.sleep(min(0.2, win / 4))
            if self.new_angle_waiting():
                return "new angle"
            try:
                c = self.read_counts()
            except Exception:
                return None
            if c["n"] is None:
                continue
            if c["n"] < first["n"] or (c["int_ms"] or 0) != (first["int_ms"] or 0):
                first, got = c, {}                      # the integration time changed (or the counter restarted): start over
                win = (c["int_ms"] or self.int_ms or 1000.0) / 1000
                deadline = time.time() + (2 + windows) * win + 3
                continue
            if c["n"] >= first["n"] + 2 and c["n"] not in got:
                got[c["n"]] = c
        if not got:
            return self.latest
        cs = list(got.values())
        out = dict(cs[-1])
        out["channels"] = {k: sum(c["channels"].get(k, 0) for c in cs) / len(cs) for k in cs[-1]["channels"]}
        sec = (out["int_ms"] or self.int_ms or 1000.0) / 1000
        out["cps"] = {k: v / sec for k, v in out["channels"].items()}
        out["windows"] = len(cs)
        return out

    # -- what the page calls
    def set_angle(self, motor, deg):
        with self.state_lock:
            self.want[motor] = deg
            if deg != ALIGNED[motor]:
                self.ref_pending = False                     # the user moved away before the reference was taken
        self.wake.set()

    def measure_at(self, hwp, pol):
        """Move both motors (if they need to move) and take one fresh reading there, even if they were already there.
        BattleShip 84 uses this for every BB84 try: two tries in a row often have the same angles."""
        with self.state_lock:
            self.want["hwp"], self.want["pol"] = hwp, pol
            if (hwp, pol) != (ALIGNED["hwp"], ALIGNED["pol"]):
                self.ref_pending = False
            self.force_seq += 1
        self.wake.set()

    def set_int(self, ms):
        """Change the quED's integration time (its counting window), then read back what it really uses."""
        before = self.int_ms
        self.call("set", "int", str(ms))
        got = None
        try:
            nums = re.findall(r"\d+(?:\.\d+)?", self.call("get", "int"))
            got = float(nums[0]) if nums else None
        except Exception:
            pass
        with self.state_lock:
            if got is not None:
                self.int_ms = got
            if got is None:
                self.int_note = f"Sent int = {ms}, but couldn't read the integration time back."
            elif abs(got - ms) > 0.5:
                self.int_note = f"Sent int = {ms}, but the quED kept {fmt_deg(got)} ms."
            else:
                self.int_note = ""
            if got is None or got != before:
                self.force_seq += 1                  # count again with the new window
        self.wake.set()
        return got

    def measure_reference(self):
        """Line Alice and Bob up (same basis, same bit) and measure the count rate that the page calls 1."""
        with self.state_lock:
            self.want.update(ALIGNED)
            self.ref_pending = True
            self.force_seq += 1
        self.wake.set()

    def snapshot(self):
        with self.state_lock:
            return {
                "version": SERVER_VERSION,
                "mode": "demo" if self.demo else "machine",
                "qued": self.q.label,
                "address": {"host": self.q.host, "port": self.q.port} if isinstance(self.q, QuedHTTP) else None,
                "via_curl": isinstance(self.q, QuedHTTP) and self.q.via_curl,
                "reachable": self.reachable,
                "error": self.error,
                "zero": self.zero,
                "want": dict(self.want),
                "at": dict(self.at),
                "moving": dict(self.moving),
                "int_ms": self.int_ms,
                "int_note": self.int_note,
                "int_range": [INT_MIN, INT_MAX],
                "measuring": self.measuring or self.force_seq != self.done_seq,
                "ref_windows": REF_WINDOWS,
                "settle": self.settle,
                "latest": self.latest,
                "settled": self.settled,
                "history": list(self.history),
                "reference": self.reference,
                "ref_pending": self.ref_pending,
                "aligned": ALIGNED,
                "log": list(self.log)[-25:],
                "now": time.time(),
            }


# ------------------------------------------------------------------ the web server
def make_handler(bench, timeout):
    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=WEB, **kw)

        def log_message(self, *a):
            pass

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def send_json(self, obj, code=200):
            body = json.dumps(obj).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path.startswith("/api/state"):
                return self.send_json(bench.snapshot())
            return super().do_GET()

        def do_POST(self):
            try:
                n = int(self.headers.get("Content-Length") or 0)
                data = json.loads(self.rfile.read(n) or b"{}")
            except ValueError:
                return self.send_json({"error": "bad request"}, 400)
            if self.path == "/api/angle":
                motor, deg = data.get("motor"), data.get("deg")
                if motor not in MOTOR or not isinstance(deg, (int, float)) or not math.isfinite(deg) or abs(deg) > 360:
                    return self.send_json({"error": "Angle must be a number from -360 to 360."}, 400)
                bench.set_angle(motor, round(float(deg), 2))
                return self.send_json(bench.snapshot())
            if self.path == "/api/measure":
                hwp, pol = data.get("hwp"), data.get("pol")
                if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and abs(v) <= 360 for v in (hwp, pol)):
                    return self.send_json({"error": "Angles must be numbers from -360 to 360."}, 400)
                bench.measure_at(round(float(hwp), 2), round(float(pol), 2))
                return self.send_json(bench.snapshot())
            if self.path == "/api/int":
                ms = data.get("ms")
                if not isinstance(ms, (int, float)) or not math.isfinite(ms) or not INT_MIN <= ms <= INT_MAX:
                    return self.send_json({"error": f"The integration time must be a number of milliseconds from {INT_MIN} to {INT_MAX}."}, 400)
                try:
                    bench.set_int(int(round(ms)))
                except Exception as e:
                    return self.send_json({"error": f"The quED didn't take it: {describe(e)}", **bench.snapshot()}, 502)
                return self.send_json(bench.snapshot())
            if self.path == "/api/reference":
                bench.measure_reference()
                return self.send_json(bench.snapshot())
            return self.send_json({"error": "not found"}, 404)

    return Handler


def main():
    ap = argparse.ArgumentParser(description="quED Live Bench: a local page that drives the quED.")
    ap.add_argument("--qued", default=None, help="quED address for this run only (default: the address in qued_settings.json)")
    ap.add_argument("--demo", action="store_true", help="use a simulated quED instead of the real one")
    ap.add_argument("--port", type=int, default=8000, help="port for the page (default 8000)")
    ap.add_argument("--hwp-zero", type=float, default=0.0, help="motor 1 reading when the half-wave plate is at 0 degrees")
    ap.add_argument("--pol-zero", type=float, default=0.0, help="motor 2 reading when the polarizer is at 0 degrees (horizontal)")
    ap.add_argument("--settle", type=float, default=1.0, help="seconds to wait for a motor to finish turning (default 1)")
    ap.add_argument("--timeout", type=float, default=4.0, help="seconds to wait for the quED to answer (default 4)")
    ap.add_argument("--no-browser", action="store_true", help="don't open the page automatically")
    a = ap.parse_args()

    # The quED's address lives in qued_settings.json: {"address": "IP:PORT"}. A new file gets a placeholder.
    settings_name = os.path.basename(SETTINGS)
    saved = str(load_settings().get("address") or "").strip()
    if not saved:
        save_settings(address=PLACEHOLDER)
        saved = PLACEHOLDER
    address = (a.qued or saved).strip()
    source = "--qued" if a.qued else settings_name
    host = address.split("://")[-1].split(":")[0]
    problem = ""
    if not host or "QUED_IP" in address.upper():
        problem = f"no IP address set in {settings_name}"
    elif re.fullmatch(r"[\d.]+", host):
        try:
            ipaddress.IPv4Address(host)
        except ValueError:
            problem = f"{host} in {source} isn't a valid IP address"
    qued = QuedDemo() if a.demo else (QuedUnset(problem) if problem else QuedHTTP(address, a.timeout))
    bench = Bench(qued, {"hwp": a.hwp_zero, "pol": a.pol_zero}, a.settle, a.demo)
    try:
        bench.int_ms = float(re.findall(r"[\d.]+", bench.call("get", "int"))[0])
    except Exception:
        pass
    threading.Thread(target=bench.poll_loop, daemon=True).start()
    threading.Thread(target=bench.move_loop, daemon=True).start()

    server = ThreadingHTTPServer(("127.0.0.1", a.port), make_handler(bench, a.timeout))
    url = f"http://localhost:{a.port}"
    print(f"quED Live Bench (server version {SERVER_VERSION}) is running at {url}")
    if problem and not a.demo:
        print(f"Can't use the quED's address: {problem}.")
        print(f'Open {SETTINGS}, put your quED\'s IP address in it, like {{"address": "192.168.1.20:8080"}},')
        print("save it, and start the server again. (Or try it without a quED: python server.py --demo)")
    else:
        print("Talking to:", qued.label + ("" if a.demo else f"   (address from {source})"))
    if not a.demo and not problem and bench.reachable is False:
        print(f"The quED did not answer at {qued.label} ({bench.error}). Check that it's switched on and its Ethernet cable is plugged in.")
    print("Press Ctrl+C to stop.")
    if not a.no_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
