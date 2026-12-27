import re
import urllib.parse

# Simple in-memory cache so we don't pay for the same song twice.
# Only successes are stored, so a failed lookup gets retried next time.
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


def get_tab_url(title, artist):
    """Songsterr search page for a song. (They don't allow apps to look up tabs directly.)"""
    query = urllib.parse.quote(f"{clean_title(title)} {artist}", safe="")
    return f"https://www.songsterr.com/?pattern={query}"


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
