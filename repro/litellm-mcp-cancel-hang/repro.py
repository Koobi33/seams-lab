"""LiteLLM MCP gateway: notifications/cancelled for an in-flight tools/call leaves the stateful session stuck.

Usage: python repro.py [path/to/litellm]   (the litellm CLI from the venv under test)
Raw HTTP, so no client SDK is involved. Steps: initialize a session, start tools/call `slow` (3 s) and keep its
POST open, send notifications/cancelled for it after 0.8 s, wait 4 s, then call `echo` on the same session and on
a fresh one.
"""
import asyncio
import json
import os
import socket
import subprocess
import sys
import tempfile
import time

import httpx

HERE = os.path.dirname(os.path.abspath(__file__))
LITELLM = sys.argv[1] if len(sys.argv) > 1 else "litellm"
KEY = "sk-repro"
PV = "2025-11-25"
T0 = time.monotonic()


def log(*a):
    print(f"[{time.monotonic() - T0:5.1f}s]", *a, flush=True)


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def parse(resp_text):
    for line in resp_text.splitlines():
        if line.startswith("data:") and line[5:].strip():
            return json.loads(line[5:])
    return json.loads(resp_text) if resp_text.strip().startswith("{") else resp_text


def cpu_seconds(pid):
    out = subprocess.run(["ps", "-o", "time=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
    m, sec = out.split(":")[-2:]
    return int(m) * 60 + float(sec)


class Session:
    def __init__(self, http, url):
        self.http, self.url, self.sid = http, url, None

    def headers(self):
        h = {"Authorization": f"Bearer {KEY}", "Accept": "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": PV}
        if self.sid:
            h["Mcp-Session-Id"] = self.sid
        return h

    async def post(self, msg, timeout=15):
        r = await self.http.post(self.url, headers=self.headers(), json=msg, timeout=timeout)
        self.sid = self.sid or r.headers.get("mcp-session-id")
        return r.status_code, parse(r.text) if r.text else ""

    async def open(self):
        await self.post({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": PV, "capabilities": {}, "clientInfo": {"name": "repro", "version": "0"}}})
        await self.post({"jsonrpc": "2.0", "method": "notifications/initialized"})
        return self

    async def call(self, rid, name, args, timeout=15):
        try:
            # wall-clock deadline: the gateway's SSE pings would keep resetting an httpx read timeout
            code, body = await asyncio.wait_for(self.post({"jsonrpc": "2.0", "id": rid, "method": "tools/call", "params": {"name": name, "arguments": args}}, None), timeout)
            return f"HTTP {code} {json.dumps(body)[:160]}"
        except (asyncio.TimeoutError, httpx.TimeoutException):
            return f"no response in {timeout}s"


async def main():
    port = free_port()
    d = tempfile.mkdtemp()
    cfg = os.path.join(d, "config.yaml")
    with open(cfg, "w") as f:
        f.write(f"model_list: []\nmcp_servers:\n  lab:\n    transport: stdio\n    command: {json.dumps(sys.executable)}\n    args: [{json.dumps(os.path.join(HERE, 'slow_server.py'))}]\ngeneral_settings:\n  master_key: {KEY}\n")
    proxy_log = open(os.path.join(d, "proxy.log"), "w")
    proxy = subprocess.Popen([LITELLM, "--config", cfg, "--port", str(port)], env={**os.environ, "LITELLM_ENABLE_MCP_STDIO": "true"}, stdout=proxy_log, stderr=subprocess.STDOUT, start_new_session=True)
    base = f"http://127.0.0.1:{port}"
    try:
        async with httpx.AsyncClient() as http:
            for _ in range(240):
                if proxy.poll() is not None:
                    sys.exit(f"proxy exited, see {proxy_log.name}")
                try:
                    if (await http.get(f"{base}/health/liveliness")).status_code == 200:
                        break
                except httpx.HTTPError:
                    pass
                await asyncio.sleep(0.5)
            log("proxy up, log:", proxy_log.name)
            cpu0 = cpu_seconds(proxy.pid)
            s = await Session(http, f"{base}/mcp/").open()
            log("session", s.sid)
            log("warm-up echo:", await s.call(2, "lab-echo", {"text": "warm"}))

            slow = asyncio.create_task(s.call(3, "lab-slow", {}, timeout=20))
            await asyncio.sleep(0.8)
            t = time.monotonic()
            code, _ = await s.post({"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": 3, "reason": "user abort"}})
            log(f"notifications/cancelled -> HTTP {code} in {time.monotonic() - t:.1f}s")
            await asyncio.sleep(4)
            log("same session, echo:", await s.call(4, "lab-echo", {"text": "after"}))
            fresh = await Session(http, f"{base}/mcp/").open()
            log("fresh session, echo:", await fresh.call(2, "lab-echo", {"text": "fresh"}))
            log("cancelled slow call:", await slow)
            log(f"proxy CPU time since start-up: {cpu_seconds(proxy.pid) - cpu0:.1f}s")
    finally:
        if proxy.poll() is None:
            os.killpg(proxy.pid, 9)


asyncio.run(main())
