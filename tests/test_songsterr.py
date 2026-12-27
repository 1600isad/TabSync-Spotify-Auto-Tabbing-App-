import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlsplit

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
os.environ.update(SPOTIFY_CLIENT_ID="id", SPOTIFY_CLIENT_SECRET="secret", OPENAI_API_KEY="k")

import app as app_module
import songsterr

ONE = "https://www.songsterr.com/a/wsa/metallica-one-tab-s444"
TOOLS = [
    {"name": "edit_favorites", "inputSchema": {"properties": {"songId": {"type": "number"}}}},
    {"name": "search_songs", "inputSchema": {
        "properties": {"query": {"type": "string"}, "limit": {"type": "number"}}, "required": ["query"]}},
]


class FakeSongsterr(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, body, kind="application/json", headers=()):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        for header in headers:
            self.send_header(*header)
        self.end_headers()
        self.wfile.write(body.encode())

    def do_POST(self):
        raw = self.rfile.read(int(self.headers["Content-Length"])).decode()
        if self.path == "/token":
            form = {k: v[0] for k, v in parse_qs(raw).items()}
            self.server.token_requests.append(form)
            if form.get("refresh_token") == "revoked":
                return self.reply(400, '{"error":"invalid_grant"}')
            return self.reply(200, '{"access_token":"good","refresh_token":"r2","expires_in":3600}')

        if self.headers["Authorization"] != "Bearer good":
            return self.reply(401, "sign in")
        msg = json.loads(raw)
        if "id" not in msg:
            return self.reply(202, "")
        results = {
            "initialize": {"protocolVersion": "2025-06-18", "capabilities": {}},
            "tools/list": {"tools": TOOLS},
            "tools/call": {"content": [{"type": "text", "text": f"One by Metallica: {ONE}"}]},
        }
        answer = json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": results[msg["method"]]})
        self.server.calls.append(msg)
        if msg["method"] == "initialize":
            return self.reply(200, answer, headers=[("Mcp-Session-Id", "s1")])
        assert self.headers["Mcp-Session-Id"] == "s1"
        self.reply(200, f"event: message\ndata: {answer}\n\n", "text/event-stream")


@pytest.fixture
def server(monkeypatch):
    srv = HTTPServer(("127.0.0.1", 0), FakeSongsterr)
    srv.calls, srv.token_requests = [], []
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_port}"
    monkeypatch.setattr(songsterr, "MCP_URL", f"{base}/mcp")
    monkeypatch.setattr(songsterr, "TOKEN_URL", f"{base}/token")
    monkeypatch.setattr(songsterr, "AVAILABLE", True)
    yield srv
    srv.shutdown()


@pytest.fixture
def user(server):
    client = app_module.app.test_client()
    with client.session_transaction() as s:
        s["token_info"] = {"access_token": "a", "refresh_token": "r", "expires_at": time.time() + 3600}
    return client


def connect(client, **token):
    token = {"access": "good", "refresh": "r1", "expires": time.time() + 3600, **token}
    client.set_cookie("songsterr", app_module._songsterr_signer.dumps(token))


def test_sign_in_then_find_exact_tab(user, server):
    target = urlsplit(user.get("/songsterr/connect").location)
    query = parse_qs(target.query)
    assert query["scope"] == ["transcriptions:read"] and query["code_challenge_method"] == ["S256"]

    done = user.get(f"/songsterr/callback?code=c&state={query['state'][0]}")
    assert done.location == "/?songsterr=connected"
    assert server.token_requests[0]["code_verifier"]

    r = user.get("/api/tab?title=One - Remastered&artist=Metallica")
    assert r.json == {"url": ONE, "connected": True}
    assert server.calls[-1]["params"] == {"name": "search_songs", "arguments": {"query": "One Metallica"}}


def test_callback_rejects_wrong_state(user, server):
    user.get("/songsterr/connect")
    assert user.get("/songsterr/callback?code=c&state=wrong").location == "/?songsterr=failed"
    assert server.token_requests == []


def test_not_connected(user):
    assert user.get("/api/tab?title=One&artist=Metallica").json == {"url": None, "connected": False}


def test_expired_token_is_refreshed(user, server):
    connect(user, access="old", expires=0)
    r = user.get("/api/tab?title=One&artist=Metallica")
    assert r.json["url"] == ONE
    assert server.token_requests[0]["grant_type"] == "refresh_token"
    assert "songsterr=" in r.headers["Set-Cookie"]


def test_revoked_token_disconnects(user):
    connect(user, refresh="revoked", expires=0)
    assert user.get("/api/tab?title=One&artist=Metallica").json == {"url": None, "connected": False}
    assert user.get_cookie("songsterr") is None


def test_outage_keeps_the_connection(user, monkeypatch):
    connect(user)
    monkeypatch.setattr(songsterr, "MCP_URL", "http://127.0.0.1:9/mcp")
    assert user.get("/api/tab?title=One&artist=Metallica").status_code == 502
    assert user.get_cookie("songsterr") is not None


@pytest.mark.parametrize("title,artist,link", [
    ("One", "Metallica", "metallica-one-tab-s444"),
    ("Sweet Child O' Mine", "Guns N' Roses", "guns-n-roses-sweet-child-o-mine-tab-s23"),
    ("All About That Bass", "Meghan Trainor", "meghan-trainor-all-about-that-bass-tab-s1"),
    ("Déjà Vu", "Beyoncé", "beyonce-deja-vu-tab-s2"),
])
def test_pick_link(title, artist, link):
    wrong = "https://www.songsterr.com/a/wsa/u2-one-tab-s1"
    right = f"https://www.songsterr.com/a/wsa/{link}"
    assert songsterr.pick_link({"x": [wrong, right]}, title, artist) == right
    assert songsterr.pick_link({"x": [wrong]}, title, artist) is None
