// Isaac acuna 2026 - main.js

const $ = (id) => document.getElementById(id);

// ── State ────────────────────────────────────────────────────
let currentTrack = null;   // { title, artist, album, album_art }
let currentTab   = null;   // { content, url, direct }
let chatHistory  = [];
let chatOpen     = false;
let chatLoading  = false;
let polling      = false;

const sameSong = (a, b) => a && b && a.title === b.title && a.artist === b.artist;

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
  currentTab   = { content: "", url: "", direct: false };
  chatHistory  = [];
  $("chat-messages").replaceChildren();
  closeAiOutput();
  renderTrack(track);

  loadTabLink(track);
  loadChords(track);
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
}

const songQuery = (track) => new URLSearchParams({ title: track.title, artist: track.artist });

async function loadTabLink(track) {
  const link = $("tab-source-link");
  link.removeAttribute("href");
  link.textContent = "Finding tab...";

  let tab;
  try {
    tab = await api(`/api/tab?${songQuery(track)}`);
  } catch (err) {
    const pattern = encodeURIComponent(`${track.title} ${track.artist}`);
    tab = { url: `https://www.songsterr.com/?pattern=${pattern}`, direct: false };
  }
  if (currentTrack !== track) return;   // song changed while we waited

  currentTab.url = tab.url;
  link.href = tab.url;
  link.textContent = tab.direct ? "Open tab on Songsterr ↗" : "Search on Songsterr ↗";
  if ($("auto-open-toggle").checked) openTab(tab.url);
}

// Always reuses one Songsterr window instead of piling up new ones
function openTab(url) {
  const win = window.open(url, "tabsync-songsterr");
  showNotice(win ? "" : "Your browser blocked the tab from opening. Allow pop-ups for this site to use auto-open.");
}

async function loadChords(track) {
  $("tab-text").textContent = "";
  $("tab-error").classList.add("hidden");
  $("tab-loading").classList.remove("hidden");

  let content = "";
  try {
    content = (await api(`/api/chords?${songQuery(track)}`)).content;
  } catch (err) {
    console.error("Chord error:", err);
  }
  if (currentTrack !== track) return;

  currentTab.content = content;
  $("tab-loading").classList.add("hidden");
  $("tab-text").textContent = content;
  if (!content) {
    $("tab-error-text").textContent = "Couldn't get an AI chord chart. The Songsterr link above still works.";
    $("tab-error").classList.remove("hidden");
  }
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

const autoOpen = $("auto-open-toggle");
autoOpen.checked = localStorage.getItem("autoOpen") === "1";
autoOpen.addEventListener("change", () => {
  localStorage.setItem("autoOpen", autoOpen.checked ? "1" : "0");
  if (autoOpen.checked && currentTab?.url) openTab(currentTab.url);
});

document.addEventListener("visibilitychange", pollNowPlaying);
pollNowPlaying();
setInterval(pollNowPlaying, 5000);
