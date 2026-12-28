#!/usr/bin/env python3
"""Read-only bridge from Steel Browser's private Docker network to tailscaled."""
from __future__ import annotations

import http.client
import json
import os
import socket
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

SOCKET_PATH = os.environ.get("TAILSCALE_SOCKET", "/var/run/tailscale/tailscaled.sock")
BIND = os.environ.get("STATUS_BIND", "0.0.0.0")
PORT = int(os.environ.get("STATUS_PORT", "8765"))


class UnixHTTPConnection(http.client.HTTPConnection):
    def __init__(self, socket_path: str, timeout: float = 3.0):
        super().__init__("localhost", timeout=timeout)
        self.socket_path = socket_path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self.socket_path)


def local_status() -> dict:
    conn = UnixHTTPConnection(SOCKET_PATH)
    try:
        conn.request("GET", "/localapi/v0/status?peers=true", headers={"Host": "local-tailscaled"})
        response = conn.getresponse()
        body = response.read(2_000_000)
        if response.status != 200:
            raise RuntimeError(f"tailscaled LocalAPI returned HTTP {response.status}")
        raw = json.loads(body)
    finally:
        conn.close()

    self_node = raw.get("Self") or {}
    raw_peers = raw.get("Peer") or {}
    peers = []
    for peer in raw_peers.values():
        peers.append({
            "name": peer.get("HostName") or peer.get("DNSName") or "Unknown",
            "dnsName": peer.get("DNSName") or "",
            "ips": [str(ip).split("/")[0] for ip in peer.get("TailscaleIPs") or []],
            "online": bool(peer.get("Online")),
            "active": bool(peer.get("Active")),
            "os": peer.get("OS") or "",
        })
    peers.sort(key=lambda item: (not item["online"], item["name"].lower()))
    tailnet = raw.get("CurrentTailnet") or {}
    return {
        "ok": True,
        "backendState": raw.get("BackendState") or "Unknown",
        "tailnet": tailnet.get("Name") or tailnet.get("MagicDNSSuffix") or "Not reported",
        "self": {
            "name": self_node.get("HostName") or self_node.get("DNSName") or "Unknown",
            "dnsName": self_node.get("DNSName") or "",
            "ips": [str(ip).split("/")[0] for ip in self_node.get("TailscaleIPs") or []],
            "os": self_node.get("OS") or "",
            "online": bool(self_node.get("Online", raw.get("BackendState") == "Running")),
        },
        "health": raw.get("Health") or [],
        "peerCounts": {
            "online": sum(1 for peer in peers if peer["online"]),
            "total": len(peers),
        },
        "peers": peers,
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "AVA007-Tailscale-Status/1.0"

    def _send(self, status: int, payload: dict):
        body = json.dumps(payload, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/healthz":
            self._send(200, {"ok": True, "adapter": "tailscaled-localapi"})
            return
        if path != "/api/status":
            self._send(404, {"ok": False, "error": "not found"})
            return
        try:
            self._send(200, local_status())
        except (OSError, RuntimeError, ValueError, json.JSONDecodeError) as exc:
            self._send(503, {"ok": False, "error": str(exc)[:240]})

    def log_message(self, *_args):
        return


if __name__ == "__main__":
    ThreadingHTTPServer((BIND, PORT), Handler).serve_forever()
