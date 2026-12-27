import os
import secrets
from functools import wraps

from flask import (
    Flask, render_template, redirect, request,
    session, jsonify, url_for
)
from spotipy.exceptions import SpotifyException

from config import FLASK_SECRET_KEY, IS_HOSTED
from spotify_client import get_auth_manager, get_spotify_client, get_currently_playing
from tab_scraper import get_tab_link, get_chords
from ai_assistant import get_difficulty, tone, get_practice_tips, chat_about_tab

# Static files sit in public/ because Vercel serves that folder from its CDN
app = Flask(__name__, static_folder="public/static", static_url_path="/static")
app.secret_key = FLASK_SECRET_KEY

app.config.update(
    SESSION_COOKIE_SECURE=IS_HOSTED,  # local dev is plain http
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    MAX_CONTENT_LENGTH=256 * 1024,
)

# ─── Auth Routes ────────────────────────────────────────────────────────────

@app.route("/")
def index():
    """Home page — show the app if logged in, otherwise show login page."""
    if "token_info" not in session:
        return render_template("login.html")
    return render_template("index.html")


@app.route("/login")
def login():
    """Redirect user to Spotify login."""
    session["oauth_state"] = secrets.token_urlsafe(16)
    return redirect(get_auth_manager().get_authorize_url(state=session["oauth_state"]))


@app.route("/callback")
def callback():
    """Spotify redirects here after login — exchange code for token."""
    state = session.pop("oauth_state", None)
    code = request.args.get("code")
    if not code or not state or request.args.get("state") != state:
        return render_template("login.html", error="Login didn't finish. Please try again."), 400

    try:
        session["token_info"] = get_auth_manager().get_access_token(code, check_cache=False)
    except Exception as e:
        print(f"[Spotify] Login error: {e}")
        return render_template("login.html", error="Spotify rejected the login. Please try again."), 502
    return redirect(url_for("index"))


@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("index"))


# ─── Helper ─────────────────────────────────────────────────────────────────

def get_valid_token():
    """Returns a refreshed token or None if not logged in."""
    token_info = session.get("token_info")
    if not token_info:
        return None

    # Refresh if expired
    auth_manager = get_auth_manager()
    if auth_manager.is_token_expired(token_info):
        try:
            token_info = auth_manager.refresh_access_token(token_info["refresh_token"])
        except Exception as e:
            print(f"[Spotify] Token refresh failed: {e}")
            if getattr(e, "error", None) == "invalid_grant":
                session.clear()  # access was revoked, so they need to log in again
                return None
            raise
        session["token_info"] = token_info

    return token_info


def login_required(view):
    """Blocks API calls from anyone not logged in (AI calls cost money)."""
    @wraps(view)
    def wrapped(*args, **kwargs):
        if "token_info" not in session:
            return jsonify({"error": "not_logged_in"}), 401
        return view(*args, **kwargs)
    return wrapped


# ─── API Routes (called by frontend JS) ─────────────────────────────────────

@app.route("/api/now-playing")
def now_playing():
    """Returns the current Spotify track. Tabs load separately so this stays fast."""
    try:
        token_info = get_valid_token()
        if not token_info:
            return jsonify({"error": "not_logged_in"}), 401
        track = get_currently_playing(get_spotify_client(token_info))
    except SpotifyException as e:
        print(f"[Spotify] Error fetching currently playing: {e}")
        if e.http_status == 401:
            session.clear()
            return jsonify({"error": "not_logged_in"}), 401
        if e.http_status == 403:
            return jsonify({"error": "spotify_forbidden"}), 403
        return jsonify({"error": "spotify_unavailable"}), 502
    except Exception as e:
        print(f"[Spotify] Error fetching currently playing: {e}")
        return jsonify({"error": "spotify_unavailable"}), 502

    return jsonify({"playing": bool(track), "track": track})


def song_args(source):
    """Pulls title + artist out of a request, or returns None if either is missing."""
    title, artist = source.get("title"), source.get("artist")
    if not (isinstance(title, str) and isinstance(artist, str) and title and artist):
        return None
    return title[:300], artist[:300]


@app.route("/api/tab")
@login_required
def tab():
    """Songsterr link for a song."""
    song = song_args(request.args)
    if not song:
        return jsonify({"error": "bad_request"}), 400
    return jsonify(get_tab_link(*song))


@app.route("/api/chords")
@login_required
def chords():
    """AI chord chart for a song (slow the first time, then cached)."""
    song = song_args(request.args)
    if not song:
        return jsonify({"error": "bad_request"}), 400
    result = get_chords(*song)
    if not result:
        return jsonify({"error": "ai_unavailable"}), 502
    return jsonify({"content": result})


def ai_response(result):
    if not result:
        return jsonify({"error": "ai_unavailable"}), 502
    return jsonify({"result": result})


AI_TOOLS = {"difficulty": get_difficulty, "simplify": tone, "tips": get_practice_tips}


@app.route("/api/ai/<tool>", methods=["POST"])
@login_required
def ai_tool(tool):
    if tool not in AI_TOOLS:
        return jsonify({"error": "not_found"}), 404
    data = request.get_json()
    song = song_args(data)
    if not song:
        return jsonify({"error": "bad_request"}), 400
    return ai_response(AI_TOOLS[tool](str(data.get("tab") or ""), *song))


@app.route("/api/ai/chat", methods=["POST"])
@login_required
def ai_chat():
    data = request.get_json()
    song = song_args(data)
    message = str(data.get("message") or "")[:2000]
    if not song or not message:
        return jsonify({"error": "bad_request"}), 400

    # Only pass on real chat turns, never a client-supplied system prompt
    history = [
        {"role": m["role"], "content": str(m.get("content", ""))[:4000]}
        for m in (data.get("history") or [])[-8:]
        if isinstance(m, dict) and m.get("role") in ("user", "assistant")
    ]
    return ai_response(chat_about_tab(str(data.get("tab") or ""), *song, message, history))


# ─── Run ─────────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(debug=False, host="0.0.0.0", port=port)

