import re
import urllib.parse

import requests

HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; TabSync)", "Accept": "application/json"}

# Simple in-memory caches so we don't look the same song up twice.
# Only successes are stored, so a failed lookup gets retried next time.
_link_cache = {}
_chord_cache = {}
MAX_CACHE = 500


def _remember(cache, key, value):
    if len(cache) >= MAX_CACHE:
        cache.pop(next(iter(cache)), None)  # drop the oldest
    cache[key] = value


def clean_title(title):
    """'One - Remastered 2021' or 'One (feat. X)' → 'One', so searches actually match."""
    extra = r"(?:remaster|live|feat\.|ft\.|with |mono|stereo|deluxe|bonus|radio edit|single version|album version)"
    cleaned = re.sub(rf"\s*[(\[][^)\]]*\b{extra}[^)\]]*[)\]]", "", title, flags=re.I)
    cleaned = re.sub(rf"\s+-\s+[^-]*\b{extra}.*$", "", cleaned, flags=re.I)
    return cleaned.strip() or title


def _normalize(text):
    return re.sub(r"[^\w]+", " ", text.lower().replace("&", "and").replace("'", "")).strip()


def _artist_name(song):
    artist = song.get("artist") or ""
    return artist.get("name", "") if isinstance(artist, dict) else artist


def pick_song(results, title, artist):
    """Best result by the right artist: exact title first, then a partial title."""
    want_title, want_artist = _normalize(title), _normalize(artist)
    partial = None
    for song in results:
        s_title, s_artist = _normalize(song.get("title", "")), _normalize(_artist_name(song))
        same_artist = s_artist and (s_artist in want_artist or want_artist in s_artist)
        if not same_artist or not s_title:
            continue
        if s_title == want_title:
            return song
        if partial is None and want_title and want_title in s_title:
            partial = song
    return partial


def search_songsterr(title, artist):
    """Songsterr's own site search. It's undocumented, so any failure just means no match."""
    try:
        r = requests.get(
            "https://www.songsterr.com/api/songs",
            params={"pattern": f"{title} {artist}"},
            headers=HEADERS,
            timeout=6,
        )
        r.raise_for_status()
        return pick_song(r.json(), title, artist)
    except Exception as e:
        print(f"[Scraper] Songsterr search failed: {e}")
        return None


def get_tab_link(title, artist):
    """Returns { url, direct }. Falls back to the search page if there's no match."""
    title = clean_title(title)
    key = f"{title}::{artist}".lower()
    if key in _link_cache:
        return _link_cache[key]

    song = search_songsterr(title, artist)
    song_id = song and (song.get("songId") or song.get("id"))
    if not song_id:
        query = urllib.parse.quote(f"{title} {artist}")
        return {"url": f"https://www.songsterr.com/?pattern={query}", "direct": False}

    slug = re.sub(r"[^a-z0-9]+", "-", f"{_artist_name(song)} {song['title']}".lower()).strip("-")
    link = {"url": f"https://www.songsterr.com/a/wsa/{slug}-tab-s{song_id}", "direct": True}
    _remember(_link_cache, key, link)
    return link


def get_chords_from_ai(title, artist):
    """Generate chord chart via OpenAI."""
    try:
        from openai import OpenAI
        from config import OPENAI_API_KEY

        client = OpenAI(api_key=OPENAI_API_KEY)
        response = client.chat.completions.create(
            model="gpt-5.4-mini",
            messages=[
                {
                    "role": "system",
                    "content": "You are an expert guitarist. Write accurate, well-formatted guitar chord charts in plain text."
                },
                {
                    "role": "user",
                    "content": (
                        f"Write a guitar chord chart for '{title}' by {artist}. "
                        f"Include the key, capo if helpful, chord shapes, and the tuning used you can put multiple possible tunings especially if a 7 string can be used and get information from ultimate guitar website for best accuracy. "
                        f"no need to include lyrics double check and make sure key of the song is correct get info from online sources for accuracy. "
                        f"Plain text only, no markdown."
                    )
                }
            ],
            max_completion_tokens=1000,
        )
        return response.choices[0].message.content.strip()

    except Exception as e:
        print(f"[Scraper] AI chord generation error: {e}")
        return None


def get_chords(title, artist):
    """AI chord chart, cached per song. Returns None if OpenAI fails."""
    title = clean_title(title)
    key = f"{title}::{artist}".lower()
    if key not in _chord_cache:
        chords = get_chords_from_ai(title, artist)
        if not chords:
            return None
        _remember(_chord_cache, key, chords)
    return _chord_cache[key]
