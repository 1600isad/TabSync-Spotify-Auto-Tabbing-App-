"""
Gemini with Google Search, through the Interactions API.
Docs: https://aistudio.google.com/docs/google-search

Google's rules for search answers, which the rest of the app follows:
- show them unchanged, with the search suggestions that came with them
- don't cache or share them. Each user's own chat history may keep the text (not the links)
So nothing is stored on the server here.
"""
import requests

from config import GEMINI_API_KEY, GEMINI_MODEL

URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
TIMEOUT = 50


class GeminiError(Exception):
    def __init__(self, status, message):
        super().__init__(f"{status}: {message}")
        self.status = status


def _request(system, prompt, search, previous_id):
    body = {"model": GEMINI_MODEL, "system_instruction": system, "input": prompt}
    if search:
        body["tools"] = [{"type": "google_search"}]
    if previous_id:
        body["previous_interaction_id"] = previous_id
    r = requests.post(
        URL, json=body, timeout=TIMEOUT,
        headers={"x-goog-api-key": GEMINI_API_KEY, "Api-Revision": "2026-05-20"},
    )
    if r.status_code != 200:
        raise GeminiError(r.status_code, r.text[:300])
    return r.json()


def _read(reply):
    text, sources, suggestions = [], {}, ""
    for step in reply.get("steps") or []:
        if step.get("type") == "model_output":
            for part in step.get("content") or []:
                if part.get("type") != "text":
                    continue
                text.append(part.get("text") or "")
                for note in part.get("annotations") or []:
                    url = note.get("url") or ""
                    if note.get("type") == "url_citation" and url.startswith("https://"):
                        sources[url] = note.get("title") or url
        elif step.get("type") == "google_search_result":
            for result in step.get("result") or []:
                suggestions = result.get("search_suggestions") or suggestions
    return {
        "text": "".join(text).strip(),
        "sources": [{"url": u, "title": t} for u, t in sources.items()],
        "suggestions": suggestions,
        "searched": bool(sources or suggestions),
        "id": reply.get("id"),
    }


def ask(system, prompt, previous_id=None):
    """Returns { text, sources, suggestions, searched, id }. Raises GeminiError."""
    search = True
    while True:
        try:
            answer = _read(_request(system, prompt, search, previous_id))
            if not answer["text"]:
                raise GeminiError(502, "empty answer")
            return answer
        except GeminiError as e:
            print(f"[Gemini] {e}")
            if previous_id and e.status in (400, 404):
                previous_id = None   # Google deletes old conversations, so start a new one
            elif search and e.status in (403, 429):
                search = False       # search needs billing on the key, plain answers don't
            else:
                raise
