#!/usr/bin/env python3
"""JackYun Desktop Polyglot Sidecar Backend (Python 3).

Demonstrates running a real native Python 3 backend process managed by
JackYun Desktop's Sidecar Compatibility Layer while the Web UI acts purely
as a thin frontend.
"""

import json
import math
import os
import platform
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer

PORT = int(os.environ.get("JACKYUN_PLUGIN_PORT", "0"))
TOKEN = os.environ.get("JACKYUN_PLUGIN_TOKEN", "")
DATA_DIR = os.environ.get("JACKYUN_PLUGIN_DATA_DIR", ".")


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
