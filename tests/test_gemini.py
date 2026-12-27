import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
os.environ.update(SPOTIFY_CLIENT_ID="id", SPOTIFY_CLIENT_SECRET="secret", OPENAI_API_KEY="k")

import ai_assistant
import gemini

# Shape from https://aistudio.google.com/docs/google-search
SEARCHED = {"id": "int_1", "steps": [
    {"type": "thought", "summary": [{"type": "text", "text": "ignore me"}]},
    {"type": "google_search_call", "arguments": {"queries": ["one metallica tuning"]}},
    {"type": "google_search_result", "result": [{"search_suggestions": "<div>chips</div>"}]},
    {"type": "model_output", "content": [{"type": "text", "text": "Tuning: E A D G B E", "annotations": [
        {"type": "url_citation", "url": "https://a.com/x", "title": "a.com"},
        {"type": "url_citation", "url": "https://a.com/x", "title": "a.com"},
        {"type": "url_citation", "url": "javascript:alert(1)", "title": "bad"},
    ]}]},
]}
PLAIN = {"id": "int_2", "steps": [{"type": "model_output", "content": [{"type": "text", "text": "Hi"}]}]}


class Reply:
    def __init__(self, status, body=None):
        self.status_code, self.body, self.text = status, body, "error text"

    def json(self):
        return self.body


@pytest.fixture
def google(monkeypatch):
    """Queue up replies, and see what was sent."""
    monkeypatch.setattr(gemini, "GEMINI_API_KEY", "key")
    monkeypatch.setattr(ai_assistant, "GEMINI_API_KEY", "key")
    class Google:
        replies, sent = [], []
    Google.replies, Google.sent = [], []
    def post(url, json, headers, timeout):
        Google.sent.append(json)
        assert headers["x-goog-api-key"] == "key"
        return Google.replies.pop(0)
    monkeypatch.setattr(gemini.requests, "post", post)
    return Google


def test_search_answer(google):
    google.replies = [Reply(200, SEARCHED)]
    answer = ai_assistant.ask("One", "Metallica", tool="chords", notes="Tuning: Eb")
    assert answer == {"text": "Tuning: E A D G B E", "searched": True, "id": "int_1",
                      "suggestions": "<div>chips</div>", "sources": [{"url": "https://a.com/x", "title": "a.com"}]}
    assert google.sent[0]["tools"] == [{"type": "google_search"}]
    assert "One by Metallica" in google.sent[0]["input"] and "Tuning: Eb" in google.sent[0]["input"]


@pytest.mark.parametrize("status", [403, 429])
def test_key_without_search_still_answers(google, status):
    google.replies = [Reply(status), Reply(200, PLAIN)]
    answer = ai_assistant.ask("One", "Metallica", tool="tips")
    assert answer["text"] == "Hi" and answer["searched"] is False
    assert "tools" not in google.sent[1]


def test_forgotten_conversation_starts_over(google):
    google.replies = [Reply(404), Reply(200, PLAIN)]
    ai_assistant.ask("One", "Metallica", message="key?", previous_id="old")
    assert google.sent[0]["previous_interaction_id"] == "old"
    assert "previous_interaction_id" not in google.sent[1]


@pytest.mark.parametrize("replies,code", [
    ([429, 429], "limit"), ([500], "unavailable"), ([400], "unavailable"),
])
def test_failures(google, replies, code):
    google.replies = [Reply(status) for status in replies]
    with pytest.raises(ai_assistant.AiError) as error:
        ai_assistant.ask("One", "Metallica", tool="chords")
    assert error.value.code == code


def test_no_keys(monkeypatch):
    monkeypatch.setattr(ai_assistant, "GEMINI_API_KEY", None)
    monkeypatch.setattr(ai_assistant, "OPENAI_API_KEY", None)
    with pytest.raises(ai_assistant.AiError) as error:
        ai_assistant.ask("One", "Metallica", tool="chords")
    assert error.value.code == "not_set_up"
