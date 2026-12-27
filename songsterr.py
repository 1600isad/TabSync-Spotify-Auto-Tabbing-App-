"""
Exact Songsterr tab links through their official MCP server (https://www.songsterr.com/mcp).

Each user signs in with their own Songsterr account, so this only runs for people who
connected one. Songsterr returns links, never the notes. Any failure returns None and the
app falls back to a plain Songsterr search link.
"""
import base64
import hashlib
import json
import re
import secrets
import time
import unicodedata
from urllib.parse import urlencode, urlsplit

import requests

from config import SPOTIFY_REDIRECT_URI

ISSUER = "https://www.songsterr.com"
MCP_URL = f"{ISSUER}/mcp"
AUTHORIZE_URL = f"{ISSUER}/auth/oidc/authorize"
TOKEN_URL = f"{ISSUER}/auth/oidc/token"
# The narrowest permission they offer. We never edit favorites or start transcriptions.
SCOPE = "transcriptions:read"
TIMEOUT = 8

_parts = urlsplit(SPOTIFY_REDIRECT_URI)
BASE_URL = f"{_parts.scheme}://{_parts.netloc}"
# Songsterr reads our client details from a public https address, so this can't work locally
AVAILABLE = _parts.scheme == "https"
CLIENT_ID = f"{BASE_URL}/songsterr/client.json"
REDIRECT_URI = f"{BASE_URL}/songsterr/callback"


class SignInExpired(Exception):
    """Songsterr no longer accepts this user's sign-in."""


# ─── Sign-in ─────────────────────────────────────────────────────────────────

def client_metadata():
    return {
        "client_id": CLIENT_ID,
        "client_name": "TabSync",
        "client_uri": BASE_URL,
        "redirect_uris": [REDIRECT_URI],
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "token_endpoint_auth_method": "none",
        "scope": SCOPE,
    }


def start_sign_in():
    """Returns (url to send the user to, { state, verifier } to keep in their session)."""
    pending = {"state": secrets.token_urlsafe(16), "verifier": secrets.token_urlsafe(48)}
    digest = hashlib.sha256(pending["verifier"].encode()).digest()
    query = urlencode({
        "response_type": "code",
        "client_id": CLIENT_ID,
        "redirect_uri": REDIRECT_URI,
        "scope": SCOPE,
        "state": pending["state"],
        "code_challenge": base64.urlsafe_b64encode(digest).rstrip(b"=").decode(),
        "code_challenge_method": "S256",
        "resource": MCP_URL,
    })
    return f"{AUTHORIZE_URL}?{query}", pending


def _request_token(fields, old_refresh=None):
    r = requests.post(
        TOKEN_URL,
        data={**fields, "client_id": CLIENT_ID, "resource": MCP_URL},
        timeout=TIMEOUT,
    )
    if r.status_code in (400, 401):
        raise SignInExpired(r.text[:200])
    r.raise_for_status()
    data = r.json()
    return {
        "access": data["access_token"],
        "refresh": data.get("refresh_token") or old_refresh,
        "expires": int(time.time()) + int(data.get("expires_in", 3600)),
    }


def finish_sign_in(code, verifier):
    return _request_token({
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": REDIRECT_URI,
        "code_verifier": verifier,
    })


def fresh_token(token):
    """Same token if it still has a minute left, otherwise a refreshed one."""
    if token["expires"] > time.time() + 60:
        return token
    if not token.get("refresh"):
        raise SignInExpired("no refresh token")
    return _request_token(
        {"grant_type": "refresh_token", "refresh_token": token["refresh"]}, token["refresh"]
    )


# ─── Talking to the MCP server ───────────────────────────────────────────────

class _Mcp:
    def __init__(self, access_token):
        self.http = requests.Session()
        self.http.headers.update({
            "Authorization": f"Bearer {access_token}",
            "Accept": "application/json, text/event-stream",
        })
        self.next_id = 0
        hello = self.call("initialize", {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "TabSync", "version": "1.0"},
        })
        self.http.headers["MCP-Protocol-Version"] = hello.get("protocolVersion", "2025-06-18")
        self._post({"jsonrpc": "2.0", "method": "notifications/initialized"})

    def _post(self, body):
        r = self.http.post(MCP_URL, json=body, timeout=TIMEOUT)
        if r.status_code in (401, 403):
            raise SignInExpired(r.text[:200])
        r.raise_for_status()
        if r.headers.get("Mcp-Session-Id"):
            self.http.headers["Mcp-Session-Id"] = r.headers["Mcp-Session-Id"]
        return r

    def call(self, method, params):
        self.next_id += 1
        r = self._post({"jsonrpc": "2.0", "id": self.next_id, "method": method, "params": params})
        r.encoding = "utf-8"
        if r.headers.get("Content-Type", "").startswith("text/event-stream"):
            events = [json.loads(line[5:]) for line in r.text.splitlines()
                      if line.startswith("data:") and line[5:].strip()]
            reply = next(e for e in events if e.get("id") == self.next_id)
        else:
            reply = r.json()
        if "error" in reply:
            raise RuntimeError(f"Songsterr {method} error: {reply['error']}")
        return reply["result"]


def pick_search(tools):
    """Finds the song search tool and its text argument → (tool name, argument name)."""
    for tool in tools:
        if not re.search(r"search|find", tool["name"], re.I):
            continue
        schema = tool.get("inputSchema") or {}
        fields = {k: v for k, v in (schema.get("properties") or {}).items()
                  if v.get("type") == "string" and "enum" not in v}
        required = [k for k in schema.get("required") or []]
        if any(k not in fields for k in required) or len(required) > 1:
            continue  # needs something we don't know how to fill in
        named = [k for k in fields if re.search(r"query|pattern|search|text|^q$", k, re.I)]
        for name in required or named:
            return tool["name"], name
    return None


# ─── Matching ────────────────────────────────────────────────────────────────

def slugify(text):
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", text.replace("&", " and ")).strip("-")


def pick_link(result, title, artist):
    """
    Best tab link in a search result. Songsterr links spell out the song
    (/a/wsa/metallica-one-tab-s444), so we match on the link itself.
    """
    links = re.findall(r"https://www\.songsterr\.com/a/[\w\-./%]+", json.dumps(result))
    title, artist = slugify(title), slugify(artist)
    if not title or not artist:
        return None
    partial = None
    for link in links:
        slug = re.sub(r"-(?:tabs?|chords)-s\d+.*$", "", link.rsplit("/", 1)[-1].lower())
        if slug == f"{artist}-{title}":
            return link
        if partial is None and slug.startswith(f"{artist}-") and f"-{title}-" in f"{slug}-":
            partial = link
    return partial


def find_tab(access_token, title, artist):
    """Exact tab link for a song, or None if Songsterr has no clear match."""
    mcp = _Mcp(access_token)
    tools = mcp.call("tools/list", {}).get("tools", [])
    search = pick_search(tools)
    if not search:
        raise RuntimeError(f"no usable search tool in {[t.get('name') for t in tools]}")
    name, argument = search
    result = mcp.call("tools/call", {"name": name, "arguments": {argument: f"{title} {artist}"}})
    if result.get("isError"):
        raise RuntimeError(f"{name} failed: {str(result.get('content'))[:200]}")
    return pick_link(result, title, artist)
