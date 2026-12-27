import spotipy
from spotipy.cache_handler import MemoryCacheHandler
from spotipy.oauth2 import SpotifyOAuth
from config import (
    SPOTIFY_CLIENT_ID,
    SPOTIFY_CLIENT_SECRET,
    SPOTIFY_REDIRECT_URI,
    SPOTIFY_SCOPE,
)


def get_auth_manager():
    """Returns a SpotifyOAuth manager — used for login flow."""
    return SpotifyOAuth(
        client_id=SPOTIFY_CLIENT_ID,
        client_secret=SPOTIFY_CLIENT_SECRET,
        redirect_uri=SPOTIFY_REDIRECT_URI,
        scope=SPOTIFY_SCOPE,
        show_dialog=True,
        # Tokens live in each user's session. Spotipy's default is one .cache file
        # on the server, which would hand one user's login to the next person.
        cache_handler=MemoryCacheHandler(),
        requests_timeout=10,
    )


def get_spotify_client(token_info):
    """Returns an authenticated Spotify client from a stored token."""
    return spotipy.Spotify(auth=token_info["access_token"], requests_timeout=10)


def get_currently_playing(sp):
    """
    Returns a dict with the current song info, or None if nothing is playing.
    Raises if Spotify can't be reached, so a blip isn't mistaken for silence.

    Example return:
    {
        "title": "Wish You Were Here",
        "artist": "Pink Floyd",
        "album": "Wish You Were Here",
        "album_art": "https://...",
        "is_playing": True,
    }
    """
    result = sp.currently_playing()
    if not result or not result.get("item"):
        return None

    item = result["item"]
    if not item.get("artists"):  # podcasts have no artist
        return None

    images = item["album"].get("images")
    return {
        "title": item["name"],
        "artist": item["artists"][0]["name"],
        "album": item["album"]["name"],
        "album_art": images[0]["url"] if images else None,
        "is_playing": bool(result.get("is_playing")),
        "remaining_ms": max(0, (item.get("duration_ms") or 0) - (result.get("progress_ms") or 0)),
    }
