// Isaac acuna 2026 - main.js

const $ = (id) => document.getElementById(id);

// ── Saved data (this browser only) ───────────────────────────

function readJson(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
}

const DEFAULTS = {
  autoOpen:  localStorage.getItem("autoOpen") === "1",   // carried over from the old toggles
  ai:        localStorage.getItem("ai") !== "0",
  notify:    false,
  source:    "songsterr",
  wakeLock:  false,
  chordSize: "medium",
  theme:     "system",
  recent:    true,
};
const settings = { ...DEFAULTS, ...readJson("settings") };

// Per song: { title, artist, tabUrl, foundUrl, chords, tuning, notes, playedAt }
const MAX_SONGS = 500;
const songKey = (track) => `${track.title}::${track.artist}`.toLowerCase();
const saved   = (track) => readJson("songs")[songKey(track)] || {};

function save(track, changes) {
  const songs = readJson("songs");
  const key = songKey(track);
  songs[key] = { title: track.title, artist: track.artist, ...songs[key], ...changes };

  // Drop the oldest songs, but never ones you wrote something for
  const extra = Object.keys(songs).length - MAX_SONGS;
  if (extra > 0) {
    Object.entries(songs)
      .filter(([k, s]) => k !== key && !s.tabUrl && !s.notes && !s.tuning)
      .sort((a, b) => (a[1].playedAt || 0) - (b[1].playedAt || 0))
      .slice(0, extra)
      .forEach(([k]) => delete songs[k]);
  }
  localStorage.setItem("songs", JSON.stringify(songs));
}

// ── Helpers ──────────────────────────────────────────────────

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

function showNotice(text, kind = "") {
  $("notice").textContent = text;
  $("notice").dataset.kind = kind;
  $("notice").hidden = !text;
}

function clearNotice(kind) {
  if ($("notice").dataset.kind === kind) showNotice("");
}

const songQuery = (track) => new URLSearchParams({ title: track.title, artist: track.artist });

// ── Watching Spotify ─────────────────────────────────────────

const POLL_MS = 5000;
let currentTrack = null;
let polling = false;

const timer = new Worker("/static/js/timer.js");
timer.onmessage = pollNowPlaying;

async function pollNowPlaying() {
  if (polling) return;
  polling = true;
  let wait = POLL_MS;
  try {
    const { playing, track } = await api("/api/now-playing");
    clearNotice("spotify");
    if (!playing) {
      showIdle();
    } else {
      // Check again right as the song ends, so the next tab is up sooner
      if (track.is_playing && track.remaining_ms) wait = Math.min(wait, track.remaining_ms + 700);
      if (!currentTrack || songKey(currentTrack) !== songKey(track)) startSong(track);
      if (track.is_playing) announceSong(currentTrack);
    }
  } catch (err) {
    // Leave the current song on screen, it's probably just a blip
    showNotice(err.message === "spotify_forbidden"
      ? "Spotify blocked this account. The app owner has to add it as a user in the Spotify developer dashboard."
      : "Can't reach Spotify right now. Trying again.", "spotify");
  } finally {
    polling = false;
    timer.postMessage(wait);
  }
}

function showIdle() {
  currentTrack = null;
  document.title = "TabSync";
  $("idle").hidden = false;
  $("song").hidden = true;
}

function startSong(track) {
  currentTrack = track;
  chatHistory = [];
  save(track, { playedAt: Date.now() });

  document.title = `${track.title} by ${track.artist}`;
  $("idle").hidden = true;
  $("song").hidden = false;
  $("album-art").hidden = !track.album_art;
  if (track.album_art) $("album-art").src = track.album_art;
  $("track-title").textContent  = track.title;
  $("track-artist").textContent = track.artist;
  $("track-album").textContent  = track.album;

  const song = saved(track);
  $("tuning").value = song.tuning || "";
  $("notes").value  = song.notes || "";
  $("chat").replaceChildren();
  $("blocked").hidden = true;
  $("link-form").hidden = true;
  showChords(song.chords || "");
  renderTabLink();
  renderRecent();
}

// ── Tab links ────────────────────────────────────────────────

let songsterrConnected = $("songsterr-account")?.dataset.connected === "1";

function searchUrl(track) {
  if (settings.source === "ultimateguitar") {
    return "https://www.ultimate-guitar.com/search.php?search_type=title&value="
      + encodeURIComponent(`${track.artist} ${track.title}`);
  }
  return track.tab_url;
}

// Your own link wins, then the exact one Songsterr gave us
function exactUrl(track) {
  const song = saved(track);
  return song.tabUrl || (settings.source === "songsterr" && song.foundUrl) || null;
}

const lookups = new Map();   // one Songsterr lookup per song per visit

async function findTab(track) {
  if (exactUrl(track)) return exactUrl(track);
  if (settings.source === "songsterr" && songsterrConnected) {
    const key = songKey(track);
    if (!lookups.has(key)) {
      lookups.set(key, api(`/api/tab?${songQuery(track)}`)
        .then((found) => {
          if (!found.connected) {
            songsterrConnected = false;
            showNotice("Songsterr signed you out. Reconnect it in Settings to get exact tabs.");
          }
          if (found.url) save(track, { foundUrl: found.url });
        })
        .catch((err) => {
          console.error("Songsterr lookup:", err);
          lookups.delete(key);
        }));
    }
    await lookups.get(key);
    if (currentTrack === track) renderTabLink();
  }
  return exactUrl(track) || searchUrl(track);
}

function renderTabLink() {
  const exact = exactUrl(currentTrack);
  const site = settings.source === "ultimateguitar" ? "Ultimate Guitar" : "Songsterr";
  $("tab-link").href = exact || searchUrl(currentTrack);
  $("tab-link").textContent = exact ? "Open tab" : `Search ${site}`;
  $("edit-link").textContent = saved(currentTrack).tabUrl ? "Remove saved link" : "Use a different link";
}

// These open automatically, so only accept real tab pages
function parseTabLink(text) {
  try {
    const url = new URL(text.trim());
    const host = url.hostname.replace(/^www\./, "");
    const ok = (host === "songsterr.com" && url.pathname.startsWith("/a/"))
      || ((host === "ultimate-guitar.com" || host === "tabs.ultimate-guitar.com") && url.pathname.startsWith("/tab/"));
    return url.protocol === "https:" && ok ? url.href : null;
  } catch {
    return null;
  }
}

$("edit-link").addEventListener("click", () => {
  if (saved(currentTrack).tabUrl) {
    save(currentTrack, { tabUrl: undefined });
    renderTabLink();
    return;
  }
  $("link-form").hidden = !$("link-form").hidden;
  $("link-input").value = "";
  $("link-error").textContent = "";
  if (!$("link-form").hidden) $("link-input").focus();
});

$("link-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const url = parseTabLink($("link-input").value);
  if (!url) {
    $("link-error").textContent = "That isn't a Songsterr or Ultimate Guitar tab link. Open the tab, then copy the address from your browser.";
    return;
  }
  save(currentTrack, { tabUrl: url });
  $("link-form").hidden = true;
  renderTabLink();
});

// ── Opening tabs ─────────────────────────────────────────────
// Browsers only let a page open a new tab right after a click, and a song change isn't one.
// So we get hold of one window during a click and keep loading songs into it.

const TAB_WINDOW = "tabsync-songsterr";
let tabWindow = null;
let announced = null;   // last song we opened or notified about

function openTab(url) {
  if (tabWindow && !tabWindow.closed) {
    try {
      tabWindow.location.href = url;
      return true;
    } catch { /* lost control of that window, so try a new one */ }
  }
  tabWindow = window.open(url, TAB_WINDOW);
  return Boolean(tabWindow);
}

// Runs on every check while music plays, but acts once per song
async function announceSong(track) {
  const key = songKey(track);
  if (announced === key || (!settings.autoOpen && !settings.notify)) return;
  announced = key;

  const url = await findTab(track);
  if (currentTrack !== track) return;   // skipped while we were looking

  let opened = false;
  // A page refresh shouldn't reload the tab you're already reading
  if (settings.autoOpen && sessionStorage.getItem("opened") !== key) {
    opened = openTab(url);
    if (opened) sessionStorage.setItem("opened", key);
    $("blocked").hidden = opened;
  }
  if (settings.notify && !opened) notifySong(track, url);
}

function notifySong(track, url) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const note = new Notification(track.title, {
      body: `${track.artist}. Click to open the tab.`,
      icon: track.album_art || undefined,
      tag: "tabsync-song",   // replaces the last one instead of stacking
    });
    note.onclick = () => { note.close(); openByHand(track, url); };
  } catch (err) {
    console.error("Notification:", err);   // Android Chrome doesn't allow these from a page
  }
}

function openByHand(track, url) {
  if (openTab(url)) {
    sessionStorage.setItem("opened", songKey(track));
    if (currentTrack === track) $("blocked").hidden = true;
  }
}

$("tab-link").addEventListener("click", (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  openByHand(currentTrack, $("tab-link").href);
  tabWindow?.focus();
});
$("blocked-open").addEventListener("click", () => {
  openByHand(currentTrack, $("tab-link").href);
  tabWindow?.focus();
});

// ── Notes ────────────────────────────────────────────────────

for (const field of ["tuning", "notes"]) {
  $(field).addEventListener("input", (event) => {
    if (currentTrack) save(currentTrack, { [field]: event.target.value });
  });
}

// ── Recent songs ─────────────────────────────────────────────

function renderRecent() {
  const now = currentTrack && songKey(currentTrack);
  const songs = Object.entries(readJson("songs"))
    .filter(([key, song]) => key !== now && song.title && song.playedAt)
    .sort((a, b) => b[1].playedAt - a[1].playedAt)
    .slice(0, 12);

  $("recent").hidden = !settings.recent || !songs.length;
  $("recent-list").replaceChildren(...songs.map(([, song]) => {
    const link = document.createElement("a");
    const track = { ...song, tab_url: `https://www.songsterr.com/?pattern=${encodeURIComponent(`${song.title} ${song.artist}`)}` };
    link.href = exactUrl(track) || searchUrl(track);
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = song.title;
    const artist = document.createElement("span");
    artist.textContent = song.tuning ? `${song.artist}, ${song.tuning}` : song.artist;
    const item = document.createElement("li");
    item.append(link, artist);
    return item;
  }));
}

// ── Chords (AI, only when asked, then saved) ─────────────────

let chords = "";

function showChords(content, status = "") {
  chords = content;
  $("chords").textContent = content;
  $("chords").hidden = !content;
  $("chords-status").textContent = status;
  $("get-chords").hidden = Boolean(content);
  $("get-chords").disabled = false;
}

$("get-chords").addEventListener("click", async () => {
  const track = currentTrack;
  $("get-chords").disabled = true;
  $("chords-status").textContent = "Writing the chart. This takes a few seconds.";
  let content = "";
  try {
    content = (await api(`/api/chords?${songQuery(track)}`)).content;
    save(track, { chords: content });
  } catch (err) {
    console.error("Chords:", err);
  }
  if (currentTrack === track) {
    showChords(content, content ? "" : "The AI didn't respond. Try again in a bit.");
  }
});

// ── Questions (AI) ───────────────────────────────────────────

let chatHistory = [];
let asking = false;

function addMessage(role, text) {
  const div = document.createElement("div");
  div.className = `message ${role}`;
  div.textContent = text;
  $("chat").append(div);
  return div;
}

async function ask(question, url, extra = {}) {
  if (asking || !currentTrack) return;
  const track = currentTrack;
  asking = true;
  addMessage("user", question);
  const answer = addMessage("assistant", "Thinking...");
  try {
    const { result } = await api(url, { tab: chords, title: track.title, artist: track.artist, ...extra });
    answer.textContent = result;
    if (currentTrack === track) {
      chatHistory.push({ role: "user", content: question }, { role: "assistant", content: result });
    }
  } catch (err) {
    answer.textContent = "The AI didn't respond. Try again in a bit.";
  } finally {
    asking = false;
  }
}

document.querySelectorAll("[data-tool]").forEach((button) => {
  button.addEventListener("click", () => ask(button.textContent, `/api/ai/${button.dataset.tool}`));
});

$("chat-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const message = $("chat-input").value.trim();
  if (!message || asking) return;
  $("chat-input").value = "";
  ask(message, "/api/ai/chat", { message, history: chatHistory.slice(-8) });
});

// ── Settings ─────────────────────────────────────────────────

let wakeLock = null;

async function updateWakeLock() {
  const wanted = settings.wakeLock && !document.hidden;
  try {
    if (wanted && (!wakeLock || wakeLock.released)) wakeLock = await navigator.wakeLock?.request("screen");
    if (!wanted && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* the browser can refuse, e.g. on low battery */ }
}

function applySettings() {
  document.body.classList.toggle("ai-off", !settings.ai);
  document.body.dataset.chordSize = settings.chordSize;
  if (settings.theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = settings.theme;
  if (currentTrack) renderTabLink();
  renderRecent();
  updateWakeLock();
}

async function changeSetting(name, value) {
  settings[name] = value;

  if (name === "notify" && value) {
    const permission = "Notification" in window ? await Notification.requestPermission() : "denied";
    if (permission !== "granted") {
      settings.notify = false;
      document.querySelector('[data-setting="notify"]').checked = false;
      $("settings").close();
      showNotice("Your browser is blocking notifications for this site. Allow them in the site settings, then turn this on again.");
    }
  }
  if (name === "autoOpen") {
    $("blocked").hidden = true;
    if (value) {
      // This click is our chance to get a window the browser will let us reuse
      if (currentTrack) {
        announced = songKey(currentTrack);
        openByHand(currentTrack, $("tab-link").href);
      } else {
        openTab("/waiting");
      }
      if (!tabWindow) showNotice("Your browser blocked the new tab. Allow pop-ups for this site, then turn this on again.");
    }
  }
  localStorage.setItem("settings", JSON.stringify(settings));
  applySettings();
}

document.querySelectorAll("[data-setting]").forEach((input) => {
  const name = input.dataset.setting;
  const isToggle = input.type === "checkbox";
  if (isToggle) input.checked = settings[name];
  else input.value = settings[name];
  input.addEventListener("change", () => changeSetting(name, isToggle ? input.checked : input.value));
});

$("open-settings").addEventListener("click", () => $("settings").showModal());
$("close-settings").addEventListener("click", () => $("settings").close());
$("settings").addEventListener("click", (event) => {
  if (event.target === $("settings")) $("settings").close();   // clicked outside the panel
});

$("clear-songs").addEventListener("click", () => {
  if (!confirm("Delete every saved tab link, note and chord chart in this browser?")) return;
  localStorage.removeItem("songs");
  lookups.clear();
  $("settings").close();
  if (currentTrack) startSong(currentTrack);
  else renderRecent();
});

$("songsterr-disconnect")?.addEventListener("click", async () => {
  await api("/songsterr/disconnect", {});
  window.location.href = "/";
});

document.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || $("settings").open) return;
  if (event.target.closest("input, textarea, select")) return;
  if (event.key === "o" && currentTrack) $("tab-link").click();
  if (event.key === "s") $("settings").showModal();
});

// ── Start ────────────────────────────────────────────────────

const songsterrResult = new URLSearchParams(location.search).get("songsterr");
if (songsterrResult) {
  history.replaceState(null, "", "/");
  showNotice(songsterrResult === "connected"
    ? "Songsterr is connected. TabSync will look for the exact tab from now on."
    : "Couldn't connect Songsterr. Try again from Settings.");
}

applySettings();
document.addEventListener("visibilitychange", () => {
  updateWakeLock();
  if (!document.hidden) pollNowPlaying();
});
pollNowPlaying();
