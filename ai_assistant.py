# Spotify guitar tab assistant with AI features by Isaac Acuna
# Uses Gemini (which can search the web) when GEMINI_API_KEY is set, otherwise OpenAI.

from openai import OpenAI

import gemini
from config import GEMINI_API_KEY, OPENAI_API_KEY


class AiError(Exception):
    """code is one of: not_set_up, limit, unavailable"""
    def __init__(self, code):
        super().__init__(code)
        self.code = code


SYSTEM = (
    "You are a guitar teacher helping someone play along to a song. "
    "Be concise and friendly. Write plain text only: no markdown, no asterisks, no tables. "
    "Never include lyrics. If sources disagree or you aren't sure, say so instead of guessing."
)

PROMPTS = {
    "chords": (
        "Find the guitar chords and tuning for this song. Check more than one source. Start with "
        "these lines: Key, Tuning (low to high), Capo, Tempo. Then give the chord progression for "
        "each section, and finish with the shape of each chord like this: G  320003. "
        "If it's played on a 7-string or has several common tunings, say so."
    ),
    "difficulty": (
        "Rate how hard this song is on guitar: Beginner, Intermediate, Advanced, Expert or "
        "Virtuoso GOD. Explain why in 2 sentences, and say roughly how many years of playing it takes."
    ),
    "tone": (
        "Give a rig rundown for this recording: the guitarist, the guitar, amp and pedals they used, "
        "and settings that get close to that tone with ordinary gear."
    ),
    "tips": (
        "Give exactly 3 specific practice tips for this song as a numbered list. "
        "Name the techniques to work on, like pinch harmonics or sweep picking."
    ),
}


def ask(title, artist, tool=None, message="", notes="", history=None, previous_id=None):
    """
    Answers a tool request or a typed question about a song.
    Returns { text, sources, suggestions, searched, id }. Raises AiError.
    """
    prompt = f"Song: {title} by {artist}\n"
    if notes:
        prompt += f"My own notes on it: {notes}\n"
    prompt += "\n" + (PROMPTS[tool] if tool else message)

    if GEMINI_API_KEY:
        try:
            return gemini.ask(SYSTEM, prompt, previous_id)
        except gemini.GeminiError as e:
            raise AiError("limit" if e.status == 429 else "unavailable") from e
        except Exception as e:
            print(f"[AI] Gemini error: {e}")
            raise AiError("unavailable") from e
    if OPENAI_API_KEY:
        return _ask_openai(prompt, history or [])
    raise AiError("not_set_up")


def _ask_openai(prompt, history):
    try:
        response = OpenAI(api_key=OPENAI_API_KEY, timeout=50).chat.completions.create(
            model="gpt-4o-mini",
            messages=[{"role": "system", "content": SYSTEM}, *history, {"role": "user", "content": prompt}],
            max_tokens=1000,
        )
        text = (response.choices[0].message.content or "").strip()
    except Exception as e:
        print(f"[AI] OpenAI error: {e}")
        raise AiError("limit" if getattr(e, "status_code", None) == 429 else "unavailable") from e
    if not text:
        raise AiError("unavailable")
    return {"text": text, "sources": [], "suggestions": "", "searched": False, "id": None}
