// Isaac acuna 2026 - main.js

const $ = (id) => document.getElementById(id);

// ── State ────────────────────────────────────────────────────
let currentTrack = null;   // { title, artist, album, album_art, tab_url }
let currentTab   = null;   // { content }
let chatHistory  = [];
let chatOpen     = false;
let chatLoading  = false;
let polling      = false;

const sameSong = (a, b) => a && b && a.title === b.title && a.artist === b.artist;

// Saved in this browser, per song: { "title::artist": { tabUrl, chords } }
const store = {
  key: (track) => `${track.title}::${track.artist}`.toLowerCase(),
  all() {
    try { return JSON.parse(localStorage.getItem("songs")) || {}; } catch { return {}; }
  },
  get(track) { return this.all()[this.key(track)] || {}; },
  set(track, changes) {
    const songs = this.all();
    songs[this.key(track)] = { ...songs[this.key(track)], ...changes };
    localStorage.setItem("songs", JSON.stringify(songs));
  },
};

async function api(url, body) {
  const res = await fetch(url, body && {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: "server_error" }));
  if (data.error === "not_logged_in") window.location.href = "/";
  if (!res.ok) throw new Error(data.error || "server_error");
  return data;
}

function showNotice(text) {
  $("notice").textContent = text || "";
  $("notice").classList.toggle("hidden", !text);
}

// ── Polling ──────────────────────────────────────────────────

async function pollNowPlaying() {
  if (polling) return;   // keeps going in the background, since you'll be looking at Songsterr
  polling = true;
  try {
    const data = await api("/api/now-playing");
    if ($("notice").dataset.kind === "spotify") setSpotifyNotice("");

    if (!data.playing) {
      showIdle();
    } else if (!sameSong(currentTrack, data.track)) {
      startSong(data.track);
    }
  } catch (err) {
    // Leave the current tab on screen, it's probably just a blip
    setSpotifyNotice(err.message === "spotify_forbidden"
      ? "Spotify blocked this account. The app owner has to add it as a user in the Spotify developer dashboard."
      : "Can't reach Spotify right now. Retrying...");
  } finally {
    polling = false;
  }
}

function setSpotifyNotice(text) {
  $("notice").dataset.kind = text ? "spotify" : "";
  showNotice(text);
}

// ── Songs ────────────────────────────────────────────────────

function startSong(track) {
  currentTrack = track;
  currentTab   = { content: "" };
  chatHistory  = [];
  $("chat-messages").replaceChildren();
  closeAiOutput();
  renderTrack(track);

  if ($("auto-open-toggle").checked) openTab(tabUrl(track));
  showChords(store.get(track).chords || "");
}

function showIdle() {
  currentTrack = null;
  currentTab   = null;
  $("idle-state").classList.remove("hidden");
  $("now-playing").classList.add("hidden");
  $("tab-idle").classList.remove("hidden");
  $("tab-content").classList.add("hidden");
  closeAiOutput();
}

function renderTrack(track) {
  $("idle-state").classList.add("hidden");
  $("now-playing").classList.remove("hidden");
  $("tab-idle").classList.add("hidden");
  $("tab-content").classList.remove("hidden");

  $("album-art").src = track.album_art || "";
  $("album-art").classList.toggle("hidden", !track.album_art);
  $("track-title").textContent  = track.title;
  $("track-artist").textContent = track.artist;
  $("track-album").textContent  = track.album;
  renderTabLink(track);
}

const songQuery = (track) => new URLSearchParams({ title: track.title, artist: track.artist });

// ── Tab link ─────────────────────────────────────────────────

const tabUrl = (track) => store.get(track).tabUrl || track.tab_url;

function renderTabLink(track) {
  const saved = Boolean(store.get(track).tabUrl);
  $("tab-source-link").href = tabUrl(track);
  $("tab-source-link").textContent = saved ? "Open saved tab ↗" : "Find tab on Songsterr ↗";
  $("tab-link-form").classList.toggle("hidden", saved);
  $("tab-link-forget").classList.toggle("hidden", !saved);
  $("tab-link-input").value = "";
}

// Only accept real Songsterr links, since we open these automatically
function parseTabLink(text) {
  try {
    const url = new URL(text.trim());
    const isSongsterr = /^(www\.)?songsterr\.com$/.test(url.hostname);
    return url.protocol === "https:" && isSongsterr && url.pathname.startsWith("/a/") ? url.href : null;
  } catch {
    return null;
  }
}

$("tab-link-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!currentTrack) return;
  const url = parseTabLink($("tab-link-input").value);
  if (!url) {
    showNotice("That isn't a Songsterr tab link. Open the tab on Songsterr and copy the address from your browser.");
    return;
  }
  showNotice("");
  store.set(currentTrack, { tabUrl: url });
  renderTabLink(currentTrack);
});

$("tab-link-forget").addEventListener("click", () => {
  if (!currentTrack) return;
  store.set(currentTrack, { tabUrl: undefined });
  renderTabLink(currentTrack);
});

// Always reuses one Songsterr window instead of piling up new ones
function openTab(url) {
  const win = window.open(url, "tabsync-songsterr");
  showNotice(win ? "" : "Your browser blocked the tab from opening. Allow pop-ups for this site to use auto-open.");
}

// ── Chords (AI, only when asked, then saved) ─────────────────

function showChords(content, error = "") {
  currentTab.content = content;
  $("tab-text").textContent = content;
  $("tab-error-text").textContent = error;
  $("tab-loading").classList.add("hidden");
  $("chord-prompt").classList.toggle("hidden", Boolean(content));
}

async function loadChords(track) {
  $("chord-prompt").classList.add("hidden");
  $("tab-loading").classList.remove("hidden");

  let content = "";
  try {
    content = (await api(`/api/chords?${songQuery(track)}`)).content;
    store.set(track, { chords: content });
  } catch (err) {
    console.error("Chord error:", err);
  }
  if (currentTrack !== track) return;   // song changed while we waited
  showChords(content, content ? "" : "Couldn't get an AI chord chart. Try again in a bit.");
}

// ── AI Actions ───────────────────────────────────────────────

const AI_LABELS = {
  difficulty: "Difficulty Rating",
  simplify:   "Recreate Tone",
  tips:       "Practice Tips",
};
let aiRequest = 0;

const songPayload = () => ({
  tab:    currentTab.content,
  title:  currentTrack.title,
  artist: currentTrack.artist,
});

async function aiAction(type) {
  if (!currentTrack) return;
  const id = ++aiRequest;   // only the newest click gets to show its answer
  showAiOutput(AI_LABELS[type], "Loading...");

  let text;
  try {
    text = (await api(`/api/ai/${type}`, songPayload())).result;
  } catch (err) {
    text = "The AI didn't respond. Try again in a bit.";
  }
  if (id === aiRequest) showAiOutput(AI_LABELS[type], text);
}

function showAiOutput(label, text) {
  $("ai-output-label").textContent = label;
  $("ai-output-text").textContent  = text;
  $("ai-output").classList.remove("hidden");
}

function closeAiOutput() {
  aiRequest++;   // drop any answer still on its way
  $("ai-output").classList.add("hidden");
}

// ── Chat ─────────────────────────────────────────────────────

function toggleChat() {
  chatOpen = !chatOpen;
  $("chat-panel").classList.toggle("hidden", !chatOpen);
  if (chatOpen) $("chat-input").focus();
}

async function sendChat() {
  const input = $("chat-input");
  const msg   = input.value.trim();
  if (!msg || chatLoading) return;
  if (!currentTrack) {
    appendChatMsg("ai", "Play a song first, then ask me about it.");
    return;
  }

  const track = currentTrack;
  chatLoading = true;
  input.value = "";
  appendChatMsg("user", msg);
  const bubble = appendChatMsg("ai", "...");

  try {
    const { result } = await api("/api/ai/chat", {
      ...songPayload(),
      message: msg,
      history: chatHistory.slice(-8),
    });
    bubble.textContent = result;
    if (currentTrack === track) {
      chatHistory.push({ role: "user", content: msg }, { role: "assistant", content: result });
    }
  } catch (err) {
    bubble.textContent = "The AI didn't respond. Try again.";
  } finally {
    chatLoading = false;
  }
}

function appendChatMsg(role, text) {
  const msgs = $("chat-messages");
  const div  = document.createElement("div");
  div.className   = `chat-msg ${role}`;
  div.textContent = text;
  msgs.appendChild(div);
  msgs.scrollTop  = msgs.scrollHeight;
  return div;
}

// ── Start ────────────────────────────────────────────────────

const aiToggle = $("ai-toggle");
function setAi(on) {
  aiToggle.checked = on;
  document.body.classList.toggle("ai-off", !on);
  localStorage.setItem("ai", on ? "1" : "0");
}
aiToggle.addEventListener("change", () => setAi(aiToggle.checked));
setAi(localStorage.getItem("ai") !== "0");

const autoOpen = $("auto-open-toggle");
autoOpen.checked = localStorage.getItem("autoOpen") === "1";
autoOpen.addEventListener("change", () => {
  localStorage.setItem("autoOpen", autoOpen.checked ? "1" : "0");
  if (autoOpen.checked && currentTrack) openTab(tabUrl(currentTrack));
});

document.addEventListener("visibilitychange", pollNowPlaying);
pollNowPlaying();
setInterval(pollNowPlaying, 5000);
