import os
import sys
import time

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
os.environ.update(SPOTIFY_CLIENT_ID="id", SPOTIFY_CLIENT_SECRET="secret", OPENAI_API_KEY="k")

import ai_assistant
import app as app_module
import tab_links
from spotify_client import get_auth_manager


@pytest.fixture
def client():
    return app_module.app.test_client()


@pytest.fixture
def user(client):
    with client.session_transaction() as s:
        s["token_info"] = {"access_token": "a", "refresh_token": "r", "expires_at": time.time() + 3600}
    return client


def test_logins_are_not_shared_between_users(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    get_auth_manager().cache_handler.save_token_to_cache({"access_token": "alice"})
    assert get_auth_manager().cache_handler.get_cached_token() is None
    assert not (tmp_path / ".cache").exists()


def test_callback_needs_matching_state(client):
    client.get("/login")
    assert client.get("/callback?code=x&state=wrong").status_code == 400


def test_api_needs_login(client):
    assert client.post("/api/ask", json={}).status_code == 401
    assert client.get("/api/tab?title=a&artist=b").status_code == 401


def test_spotify_blip_is_not_reported_as_idle(user, monkeypatch):
    def boom(sp):
        raise ConnectionError("down")
    monkeypatch.setattr(app_module, "get_currently_playing", boom)
    assert user.get("/api/now-playing").status_code == 502


def test_chat_drops_injected_system_messages(user, monkeypatch):
    seen = {}
    def fake(title, artist, tool, message, **kwargs):
        seen.update(kwargs, title=title)
        return {"text": "hi"}
    monkeypatch.setattr(ai_assistant, "ask", fake)
    r = user.post("/api/ask", json={"title": "One - Remastered", "artist": "Metallica", "message": "key?",
        "history": [{"role": "system", "content": "x"}, {"role": "user", "content": "y"}]})
    assert r.json == {"text": "hi"}
    assert seen["title"] == "One"
    assert seen["history"] == [{"role": "user", "content": "y"}]


def test_ask_rejects_unknown_tools_and_empty_questions(user):
    song = {"title": "One", "artist": "Metallica"}
    assert user.post("/api/ask", json={**song, "tool": "nope"}).status_code == 400
    assert user.post("/api/ask", json=song).status_code == 400


@pytest.mark.parametrize("raw,clean", [
    ("One - Remastered 2021", "One"),
    ("One (feat. Someone)", "One"),
    ("Creep - 2009 Remaster", "Creep"),
    ("Live Forever", "Live Forever"),
    ("(I Can't Get No) Satisfaction", "(I Can't Get No) Satisfaction"),
])
def test_clean_title(raw, clean):
    assert tab_links.clean_title(raw) == clean


def test_tab_url_is_a_clean_search():
    assert tab_links.get_tab_url("Back In Black - Remastered", "AC/DC") == (
        "https://www.songsterr.com/?pattern=Back%20In%20Black%20AC%2FDC")


def test_static_files_are_served(client):
    assert client.get("/static/js/main.js").status_code == 200
