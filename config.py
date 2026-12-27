import os
from dotenv import load_dotenv

load_dotenv()

SPOTIFY_CLIENT_ID     = os.getenv("SPOTIFY_CLIENT_ID")
SPOTIFY_CLIENT_SECRET = os.getenv("SPOTIFY_CLIENT_SECRET")
SPOTIFY_REDIRECT_URI  = os.getenv("SPOTIFY_REDIRECT_URI", "http://127.0.0.1:5000/callback")

# Set one of these. Gemini is used if both are there, since it can search the web.
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
GEMINI_MODEL   = os.getenv("GEMINI_MODEL") or "gemini-3.5-flash-lite"
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
FLASK_SECRET_KEY = os.getenv("FLASK_SECRET_KEY")

# True when running on a real host (https) instead of your own computer
IS_HOSTED = bool(os.getenv("VERCEL") or os.getenv("RAILWAY_ENVIRONMENT") or os.getenv("RENDER"))

if not FLASK_SECRET_KEY:
    if IS_HOSTED:
        raise RuntimeError("Set FLASK_SECRET_KEY in your host's environment variables.")
    FLASK_SECRET_KEY = "dev-secret-key"

# Spotify scopes for current playback info super cool
SPOTIFY_SCOPE = "user-read-currently-playing user-read-playback-state"
