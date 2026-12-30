#!/usr/bin/env python3
"""JackYun Desktop Polyglot Sidecar Backend (Python 3).

Runs an isolated native Python 3 backend process managed by JackYun Desktop's
Sidecar Compatibility Layer for AP/A-Level Math & CS study scripts, SM-2
spaced repetition calculations, and score distribution analytics.
"""

import json
import math
import os
import platform
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

PORT = int(os.environ.get("JACKYUN_PLUGIN_PORT", "0"))
TOKEN = os.environ.get("JACKYUN_PLUGIN_TOKEN", "")
DATA_DIR = os.environ.get("JACKYUN_PLUGIN_DATA_DIR", ".")
MAX_OUTPUT_CHARS = 65536


def sm2_next_review(quality: int, reps: int, ease: float, interval: int):
    q = max(0, min(5, int(quality)))
    if q < 3:
        new_reps = 0
        new_interval = 1
    else:
        new_reps = reps + 1
        if new_reps == 1:
            new_interval = 1
        elif new_reps == 2:
            new_interval = 6
        else:
            new_interval = int(round(interval * ease))
    new_ease = max(1.3, ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)))
    return {
        "repetitions": new_reps,
        "intervalDays": new_interval,
        "easeFactor": round(new_ease, 2),
        "retentionEstimate": round(math.exp(-new_interval / max(1.0, new_ease * 4.0)) * 100, 1),
    }


def run_python_code(code: str, timeout_sec: float = 8.0):
    t0 = time.perf_counter()
    capped_timeout = max(0.5, min(10.0, float(timeout_sec or 8.0)))
    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"
    env.pop("JACKYUN_PLUGIN_TOKEN", None)
    try:
        proc = subprocess.run(
            [sys.executable, "-I", "-c", code],
            capture_output=True,
            text=True,
            timeout=capped_timeout,
            cwd=DATA_DIR if os.path.isdir(DATA_DIR) else None,
            env=env,
        )
        duration_ms = round((time.perf_counter() - t0) * 1000, 1)
        stdout = (proc.stdout or "")[:MAX_OUTPUT_CHARS]
        stderr = (proc.stderr or "")[:MAX_OUTPUT_CHARS]
        return {
            "ok": proc.returncode == 0,
            "exitCode": proc.returncode,
            "stdout": stdout,
            "stderr": stderr,
            "timedOut": False,
            "durationMs": duration_ms,
            "pythonVersion": sys.version.split()[0],
        }
    except subprocess.TimeoutExpired as exc:
        duration_ms = round((time.perf_counter() - t0) * 1000, 1)
        out = exc.stdout.decode("utf-8", errors="replace") if isinstance(exc.stdout, bytes) else (exc.stdout or "")
        err = exc.stderr.decode("utf-8", errors="replace") if isinstance(exc.stderr, bytes) else (exc.stderr or "")
        return {
            "ok": False,
            "exitCode": -1,
            "stdout": out[:MAX_OUTPUT_CHARS],
            "stderr": (err + f"\n[Timeout] 脚本执行超过 {capped_timeout:.1f}s 已被终止。").strip(),
            "timedOut": True,
            "durationMs": duration_ms,
            "pythonVersion": sys.version.split()[0],
        }
    except Exception as exc:
        duration_ms = round((time.perf_counter() - t0) * 1000, 1)
        return {
            "ok": False,
            "exitCode": -1,
            "stdout": "",
            "stderr": str(exc),
            "timedOut": False,
            "durationMs": duration_ms,
            "pythonVersion": sys.version.split()[0],
        }


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def _send(self, code: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _authorized(self):
        if not TOKEN:
            return True
        return self.headers.get("X-JackYun-Plugin-Token") == TOKEN

    def do_GET(self):
        if self.path == "/health":
            return self._send(200, {"ok": True, "runtime": "python3"})
        if not self._authorized():
            return self._send(403, {"error": "Unauthorized plugin token"})
        if self.path == "/info":
            return self._send(
                200,
                {
                    "runtime": "python3",
                    "pythonVersion": sys.version.split()[0],
                    "platform": platform.platform(),
                    "pid": os.getpid(),
                    "dataDir": DATA_DIR,
                },
            )
        return self._send(404, {"error": "Not found"})

    def do_POST(self):
        if not self._authorized():
            return self._send(403, {"error": "Unauthorized plugin token"})
        length = int(self.headers.get("Content-Length", "0") or "0")
        raw = self.rfile.read(min(length, 1024 * 1024))
        try:
            body = json.loads(raw.decode("utf-8") or "{}")
        except Exception:
            return self._send(400, {"error": "Invalid JSON"})

        if self.path == "/exec":
            code = body.get("code", "")
            if not isinstance(code, str) or not code.strip():
                return self._send(400, {"error": "请输入要执行的 Python 代码"})
            if len(code) > 200_000:
                return self._send(413, {"error": "代码长度超过 200 KB 限制"})
            result = run_python_code(code, body.get("timeout", 8.0))
            return self._send(200, result)

        if self.path == "/sm2":
            result = sm2_next_review(
                body.get("quality", 4),
                body.get("repetitions", 1),
                float(body.get("easeFactor", 2.5)),
                int(body.get("intervalDays", 1)),
            )
            return self._send(200, result)

        if self.path == "/stats":
            scores = [float(x) for x in body.get("scores", []) if isinstance(x, (int, float))]
            if not scores:
                return self._send(400, {"error": "请提供至少一个成绩数字"})
            mean = sum(scores) / len(scores)
            variance = sum((x - mean) ** 2 for x in scores) / len(scores)
            std_dev = math.sqrt(variance)
            return self._send(
                200,
                {
                    "count": len(scores),
                    "mean": round(mean, 2),
                    "stdDev": round(std_dev, 2),
                    "min": min(scores),
                    "max": max(scores),
                },
            )

        return self._send(404, {"error": "Unknown endpoint"})


if __name__ == "__main__":
    if PORT <= 0:
        raise SystemExit("JACKYUN_PLUGIN_PORT is required")
    server = HTTPServer(("127.0.0.1", PORT), Handler)
    server.serve_forever()
