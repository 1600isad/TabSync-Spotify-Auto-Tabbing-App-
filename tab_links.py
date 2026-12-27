import re
import urllib.parse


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
