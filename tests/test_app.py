import os
import sys
import time

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
os.environ.update(SPOTIFY_CLIENT_ID="id", SPOTIFY_CLIENT_SECRET="secret", OPENAI_API_KEY="k")

import app as app_module
import tab_scraper
from spotify_client import get_auth_manager


@pytest.fixture
def client():
    tab_scraper._link_cache.clear()
    tab_scraper._chord_cache.clear()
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
    assert client.post("/api/ai/tips", json={}).status_code == 401
    assert client.post("/api/ai/chat", json={}).status_code == 401
    assert client.get("/api/chords?title=a&artist=b").status_code == 401


def test_spotify_blip_is_not_reported_as_idle(user, monkeypatch):
    def boom(sp):
        raise ConnectionError("down")
    monkeypatch.setattr(app_module, "get_currently_playing", boom)
    assert user.get("/api/now-playing").status_code == 502


def test_chat_drops_injected_system_messages(user, monkeypatch):
    seen = {}
    def fake(tab, title, artist, message, history):
        seen["history"] = history
        return "hi"
    monkeypatch.setattr(app_module, "chat_about_tab", fake)
    r = user.post("/api/ai/chat", json={"title": "One", "artist": "Metallica", "message": "key?",
        "history": [{"role": "system", "content": "x"}, {"role": "user", "content": "y"}]})
    assert r.json == {"result": "hi"}
    assert seen["history"] == [{"role": "user", "content": "y"}]


def test_failed_chords_are_retried(user, monkeypatch):
    replies = [None, "Em G"]
    monkeypatch.setattr(tab_scraper, "get_chords_from_ai", lambda t, a: replies.pop(0))
    url = "/api/chords?title=One&artist=Metallica"
    assert user.get(url).status_code == 502
    assert user.get(url).json == {"content": "Em G"}
    assert user.get(url).json == {"content": "Em G"}  # cached


@pytest.mark.parametrize("raw,clean", [
    ("One - Remastered 2021", "One"),
    ("One (feat. Someone)", "One"),
    ("Creep - 2009 Remaster", "Creep"),
    ("Live Forever", "Live Forever"),
    ("(I Can't Get No) Satisfaction", "(I Can't Get No) Satisfaction"),
])
def test_clean_title(raw, clean):
    assert tab_scraper.clean_title(raw) == clean


def test_pick_song_needs_the_right_artist():
    results = [
        {"songId": 1, "title": "One", "artist": "U2"},
        {"songId": 2, "title": "One More", "artist": "Metallica"},
        {"songId": 3, "title": "One", "artist": "Metallica"},
    ]
    assert tab_scraper.pick_song(results, "One", "Metallica")["songId"] == 3
    assert tab_scraper.pick_song(results, "One", "Creed") is None


def test_static_files_are_served(client):
    assert client.get("/static/js/main.js").status_code == 200
