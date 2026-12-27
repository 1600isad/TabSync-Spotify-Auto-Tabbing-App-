// Isaac acuna 2026 - main.js

const $ = (id) => document.getElementById(id);

// ── Saved data (this browser only) ───────────────────────────

function readJson(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    showNotice("This browser is out of space for saved songs. Clear some in Settings.");
  }
}

const DEFAULTS = {
  autoOpen:   localStorage.getItem("autoOpen") === "1",   // carried over from the old toggles
  ai:         localStorage.getItem("ai") !== "0",
  autoLookup: false,
  notify:     false,
  source:     "songsterr",
  wakeLock:   false,
  chordSize:  "medium",
  theme:      "dark",
  design:     "glow",
  tint:       "#a32d9c",
  matchArt:   false,
  artTint:    "",       // last color taken from an album cover
  recent:     true,
};
const settings = { ...DEFAULTS, ...readJson("settings") };

// Per song: { title, artist, album, album_art, tab_url, tabUrl, foundUrl, tuning, notes,
//             playedAt, thread: [{ role, text, tool, searched, at }], chatId }
const MAX_SONGS = 500;
const MAX_MESSAGES = 40;
const TWO_YEARS = 2 * 365 * 24 * 3600 * 1000;   // longest Google lets us keep search answers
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
  writeJson("songs", songs);
}

function allSongs() {
  return Object.values(readJson("songs"))
    .filter((song) => song.title && song.playedAt)
    .sort((a, b) => b.playedAt - a.playedAt);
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

function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function artwork(track) {
  if (!track.album_art) return make("div", "no-art");
  const img = make("img");
  img.src = track.album_art;
  img.alt = "";
  img.loading = "lazy";
  return img;
}

// ── Watching Spotify ─────────────────────────────────────────

const POLL_MS = 5000;
let playing = null;       // what Spotify is playing
let viewed  = null;       // the song on screen, which can be an older one
let view    = "playing";  // "playing" follows Spotify, or "song", or "library"
let polling = false;

const timer = new Worker("/static/js/timer.js");
timer.onmessage = pollNowPlaying;

async function pollNowPlaying() {
  if (polling) return;
  polling = true;
  let wait = POLL_MS;
  try {
    const { playing: active, track } = await api("/api/now-playing");
    clearNotice("spotify");
    if (!active) {
      if (playing) stopSong();
    } else {
      // Check again right as the song ends, so the next tab is up sooner
      if (track.is_playing && track.remaining_ms) wait = Math.min(wait, track.remaining_ms + 700);
      if (!playing || songKey(playing) !== songKey(track)) startSong(track);
      if (track.is_playing) announceSong(playing);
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

function stopSong() {
  playing = null;
  document.title = "TabSync";
  $("blocked").hidden = true;
  if (view === "playing") show("playing");
}

function startSong(track) {
  playing = track;
  const { title, artist, album, album_art, tab_url } = track;
  save(track, { title, artist, album, album_art, tab_url, playedAt: Date.now() });
  document.title = `${title} by ${artist}`;
  $("blocked").hidden = true;
  if (view === "playing") show("playing");
  else renderSidebar();
  if (songsterrConnected) findTab(track);   // have the exact link ready before you click
  if (settings.ai && settings.autoLookup) setTimeout(() => autoLookup(track), 10000);
}

// ── Views ────────────────────────────────────────────────────

function show(name, track) {
  view = name;
  const before = viewed;
  viewed = name === "library" ? null : name === "song" ? track : playing;
  // Opening the song that's playing is the same as following Spotify
  if (name === "song" && playing && songKey(track) === songKey(playing)) { view = "playing"; viewed = playing; }

  $("idle").hidden = view !== "playing" || Boolean(viewed);
  $("library").hidden = view !== "library";
  $("song").hidden = !viewed;
  $("toggle-details").hidden = !viewed;
  $("back").hidden = view !== "song";
  $("crumb-root").textContent = view === "playing" ? "Now playing" : "Library";
  $("crumb-next").hidden = !viewed;
  $("crumb-song").textContent = viewed ? viewed.title : "";
  document.body.classList.remove("nav-open", "details-open");

  if (view === "library") renderLibrary();
  if (viewed) renderSong(!before || songKey(before) !== songKey(viewed));
  renderSidebar();
}

function renderSong(changed) {
  $("album-art").hidden = !viewed.album_art;
  if (viewed.album_art) $("album-art").src = viewed.album_art;
  const live = view === "playing";
  $("track-status").classList.toggle("live", live);
  $("track-status").textContent = live ? "Playing on Spotify" : `Last played ${shortDate(viewed.playedAt)}`;
  $("track-title").textContent  = viewed.title;
  $("track-artist").textContent = [viewed.artist, viewed.album].filter(Boolean).join(", ");
  $("ask-input").placeholder = `Ask about ${viewed.title}`;
  renderTabLink();
  if (!changed) return;

  const song = saved(viewed);
  $("tuning").value = song.tuning || "";
  $("notes").value  = song.notes || "";
  $("link-input").value = "";
  $("link-error").textContent = "";
  $("ask-input").value = "";
  renderThread();
  $("center-scroll").scrollTop = 0;
}

const shortDate = (time) => new Date(time).toLocaleDateString([], { month: "short", day: "numeric" });

// The bar at the bottom always shows what Spotify is playing, whatever page you're on
function renderPlayer() {
  renderBackground();
  $("player").hidden = !playing;
  $("player-auto").checked = settings.autoOpen;
  if (!playing) return;
  $("player-art").hidden = !playing.album_art;
  if (playing.album_art) $("player-art").src = playing.album_art;
  $("player-title").textContent  = playing.title;
  $("player-artist").textContent = playing.artist;
  $("player-open").href = tabUrl(playing);
}

function renderSidebar() {
  renderPlayer();
  const current = (el, on) => on ? el.setAttribute("aria-current", "page") : el.removeAttribute("aria-current");
  current($("nav-playing"), view === "playing");
  current($("nav-library"), view === "library");

  const now = playing && songKey(playing);
  const songs = allSongs().filter((song) => songKey(song) !== now).slice(0, 15);
  $("recent").hidden = !settings.recent || !songs.length;
  $("recent-list").replaceChildren(...songs.map((song) => {
    const button = make("button", "nav-item");
    const label = make("span", "", song.title);
    label.append(make("small", "", song.artist));
    button.append(artwork(song), label);
    current(button, view === "song" && songKey(song) === songKey(viewed));
    button.addEventListener("click", () => show("song", song));
    const item = make("li");
    item.append(button);
    return item;
  }));
}

function renderLibrary() {
  const query = $("library-search").value.trim().toLowerCase();
  const all = allSongs();
  const songs = all.filter((song) => `${song.title} ${song.artist} ${song.tuning || ""}`.toLowerCase().includes(query));
  $("library-empty").hidden = songs.length > 0;
  $("library-empty").textContent = all.length ? "No songs match that." : "Songs you play on Spotify are saved here with your notes and tabs.";
  $("library-list").replaceChildren(...songs.map((song) => {
    const row = make("button");
    const text = make("span", "row-title");
    text.append(make("strong", "", song.title), make("small", "", song.artist));
    row.append(artwork(song), text, make("span", "row-tuning", song.tuning || ""), make("span", "", shortDate(song.playedAt)));
    row.addEventListener("click", () => show("song", song));
    const item = make("li");
    item.append(row);
    return item;
  }));
}

$("nav-playing").addEventListener("click", () => show("playing"));
$("nav-library").addEventListener("click", () => show("library"));
$("back").addEventListener("click", () => show("library"));
$("player-song").addEventListener("click", () => show("playing"));
$("library-search").addEventListener("input", () => {
  // Typing takes you to the results, but keeps the menu open on phones until you press enter
  const menuOpen = document.body.classList.contains("nav-open");
  if (view !== "library") show("library");
  else renderLibrary();
  document.body.classList.toggle("nav-open", menuOpen);
});
$("search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  show("library");
});
$("toggle-nav").addEventListener("click", () => document.body.classList.toggle("nav-open"));
$("toggle-details").addEventListener("click", () => document.body.classList.toggle("details-open"));
$("scrim").addEventListener("click", () => document.body.classList.remove("nav-open", "details-open"));

// ── Background ───────────────────────────────────────────────

function renderBackground() {
  applyLook(settings);
  const art = (viewed || playing)?.album_art;
  document.querySelectorAll(".backdrop-art").forEach((img) => {
    img.hidden = !art;
    if (art) img.src = art;
  });
  if (settings.matchArt && art) useArtColor(art);

  const swatches = [...document.querySelectorAll('[data-setting="tint"]')];
  swatches.forEach((input) => { input.checked = !settings.matchArt && input.value === settings.tint; });
  $("custom-tint").value = settings.tint;
  $("custom-tint").classList.toggle("chosen", !settings.matchArt && swatches.every((input) => input.value !== settings.tint));
  document.querySelector('[data-setting="matchArt"]').checked = settings.matchArt;
}

let artColorFrom = "";

async function useArtColor(url) {
  if (artColorFrom === url) return;
  artColorFrom = url;
  const color = await mainColor(url).catch(() => settings.tint);
  if (artColorFrom !== url || !settings.matchArt) return;   // the song or setting changed meanwhile
  settings.artTint = color;
  writeJson("settings", settings);
  applyLook(settings);
}

// The average color of a cover, counting vivid pixels far more than gray ones
async function mainColor(url) {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = url;
  await img.decode();
  const size = 32;
  const canvas = make("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  context.drawImage(img, 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);

  const sum = [0, 0, 0];
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    const rgb = [data[i], data[i + 1], data[i + 2]];
    const weight = 1 + (Math.max(...rgb) - Math.min(...rgb)) ** 2;
    rgb.forEach((value, channel) => { sum[channel] += value * weight; });
    total += weight;
  }
  return "#" + sum.map((value) => Math.round(value / total).toString(16).padStart(2, "0")).join("");
}

$("custom-tint").addEventListener("input", (event) => changeSetting("tint", event.target.value));
$("custom-tint").addEventListener("click", (event) => changeSetting("tint", event.target.value));

// ── Tab links ────────────────────────────────────────────────

let songsterrConnected = $("songsterr-account")?.dataset.connected === "1";

function searchUrl(track) {
  const words = encodeURIComponent(`${track.artist} ${track.title}`);
  if (settings.source === "ultimateguitar") {
    return `https://www.ultimate-guitar.com/search.php?search_type=title&value=${words}`;
  }
  return track.tab_url || `https://www.songsterr.com/?pattern=${words}`;
}

// Your own link wins, then the exact one Songsterr gave us
function exactUrl(track) {
  const song = saved(track);
  return song.tabUrl || (settings.source === "songsterr" && song.foundUrl) || null;
}

const tabUrl = (track) => exactUrl(track) || searchUrl(track);
const lookups = new Map();   // one Songsterr lookup per song per visit

async function findTab(track) {
  if (!exactUrl(track) && settings.source === "songsterr" && songsterrConnected) {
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
    if (viewed && songKey(viewed) === key) renderTabLink();
    renderPlayer();
  }
  return tabUrl(track);
}

function renderTabLink() {
  const site = settings.source === "ultimateguitar" ? "Ultimate Guitar" : "Songsterr";
  const { tabUrl: own, foundUrl } = saved(viewed);
  $("tab-link").href = tabUrl(viewed);
  $("tab-link").textContent = exactUrl(viewed) ? "Open tab" : `Search ${site}`;
  $("link-status").textContent = own ? "Your saved link"
    : foundUrl && settings.source === "songsterr" ? "Exact tab found" : "";
  if (playing) $("player-open").href = tabUrl(playing);
  $("link-form").hidden = Boolean(own);
  $("link-remove").hidden = !own;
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

$("link-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const url = parseTabLink($("link-input").value);
  $("link-error").textContent = url ? ""
    : "That isn't a Songsterr or Ultimate Guitar tab link. Open the tab, then copy the address from your browser.";
  if (!url) return;
  save(viewed, { tabUrl: url });
  $("link-input").value = "";
  renderTabLink();
});

$("link-remove").addEventListener("click", () => {
  save(viewed, { tabUrl: undefined });
  renderTabLink();
});

for (const field of ["tuning", "notes"]) {
  $(field).addEventListener("input", (event) => {
    if (viewed) save(viewed, { [field]: event.target.value });
  });
}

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
  if (playing !== track) return;   // skipped while we were looking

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
    if (playing && songKey(playing) === songKey(track)) $("blocked").hidden = true;
  }
}

$("tab-link").addEventListener("click", (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  openByHand(viewed, tabUrl(viewed));
  tabWindow?.focus();
});
$("player-open").addEventListener("click", (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  openByHand(playing, tabUrl(playing));
  tabWindow?.focus();
});
$("blocked-open").addEventListener("click", () => {
  openByHand(playing, tabUrl(playing));
  tabWindow?.focus();
});

// ── Song threads (AI) ────────────────────────────────────────
// Each song keeps its own chat history in this browser. Google allows that for search
// answers, but only their text, so sources and suggestions show once and aren't saved.

const pending = new Set();     // songs waiting for an answer
const extras  = new WeakMap(); // message → { sources, suggestions }, for this visit only
let liveThreads = {};          // song key → messages, so extras stay attached

const ERRORS = {
  ai_not_set_up: "AI isn't set up yet. The app owner needs to add a GEMINI_API_KEY.",
  ai_limit: "The AI has hit its usage limit. Try again later.",
};

function threadFor(track) {
  const key = songKey(track);
  if (!liveThreads[key]) {
    const song = saved(track);
    const thread = (song.thread || []).filter((message) => message.at > Date.now() - TWO_YEARS);
    // Chord charts saved by the previous version of the app
    if (!thread.length && song.chords) {
      thread.push({ role: "assistant", tool: "chords", text: song.chords, at: song.playedAt || Date.now() });
    }
    liveThreads[key] = thread;
  }
  return liveThreads[key];
}

function renderMessage(message) {
  const fromUser = message.role === "user";
  const el = make("article", "message");
  const body = make("div");
  const head = make("header");
  const time = make("time", "", new Date(message.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }));
  head.append(make("strong", "", fromUser ? "You" : "TabSync"), time);
  if (!fromUser && !message.error) {
    head.append(make("span", "origin", message.searched ? "From Google Search" : "From memory, not looked up"));
  }
  body.append(head, make("div", `text ${message.tool === "chords" && !fromUser ? "chords" : ""}`, message.text));

  const { sources = [], suggestions } = extras.get(message) || {};
  if (sources.length) {
    const list = make("div", "sources", "Sources:");
    for (const source of sources) {
      const link = make("a", "", source.title);
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noopener";
      list.append(link);
    }
    body.append(list);
  }
  if (suggestions) {
    // Google's own HTML, shown as they require but kept apart from our page
    const frame = make("iframe", "suggestions");
    frame.title = "Google Search suggestions";
    frame.setAttribute("sandbox", "allow-popups allow-popups-to-escape-sandbox");
    frame.srcdoc = `<base target="_blank"><style>:root{color-scheme:${document.documentElement.dataset.theme}}body{margin:0}</style>${suggestions}`;
    body.append(frame);
  }
  el.append(body);
  return el;
}

function renderThread() {
  const thread = threadFor(viewed);
  const waiting = pending.has(songKey(viewed));
  const items = thread.map(renderMessage);
  if (waiting) {
    items.push(renderMessage({ role: "assistant", text: "Looking it up. This can take up to a minute.", at: Date.now(), error: true }));
  }
  $("thread").replaceChildren(...items);
  $("tools").classList.toggle("compact", items.length > 0);
  $("tools").hidden = waiting;
}

function scrollToEnd() {
  const box = $("center-scroll");
  box.scrollTop = box.scrollHeight;
}

async function ask(track, { tool, message }) {
  const key = songKey(track);
  if (pending.has(key)) return;
  const thread = threadFor(track);
  const isViewed = () => viewed && songKey(viewed) === key;
  const song = saved(track);
  // Search answers only go back to Google, through chatId, never to another AI
  const history = thread.filter((m) => !m.searched && !m.error)
    .slice(-8).map((m) => ({ role: m.role, content: m.text }));

  thread.push({ role: "user", tool, text: message, at: Date.now() });
  pending.add(key);
  if (isViewed()) { renderThread(); scrollToEnd(); }

  let reply;
  try {
    const answer = await api("/api/ask", {
      title: track.title, artist: track.artist, tool, message, history,
      notes: [song.tuning && `Tuning: ${song.tuning}`, song.notes].filter(Boolean).join("\n"),
      previous_id: song.chatId,
    });
    reply = { role: "assistant", tool, text: answer.text, searched: answer.searched, at: Date.now() };
    extras.set(reply, answer);
    save(track, { chatId: answer.id || undefined });
  } catch (err) {
    console.error("Ask:", err);
    reply = { role: "assistant", error: true, text: ERRORS[err.message] || "The AI didn't respond. Try again in a bit.", at: Date.now() };
  }

  pending.delete(key);
  thread.push(reply);
  if (!reply.error) {
    // Failed questions stay on screen but aren't worth keeping
    const keep = thread.filter((m, i) => !m.error && !(m.role === "user" && thread[i + 1]?.error));
    save(track, { thread: keep.slice(-MAX_MESSAGES), chords: undefined });
  }
  if (isViewed()) {
    renderThread();
    // Land on the start of the answer, not the end
    $("thread").lastElementChild.scrollIntoView({ block: "start" });
  }
}

function autoLookup(track) {
  if (playing !== track || !settings.ai || !settings.autoLookup) return;
  if (threadFor(track).some((message) => message.tool === "chords")) return;
  ask(track, { tool: "chords", message: "Chords and tuning" });
}

document.querySelectorAll("[data-tool]").forEach((button) => {
  button.addEventListener("click", () => {
    ask(viewed, { tool: button.dataset.tool, message: button.querySelector("strong").textContent });
  });
});

$("ask-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const message = $("ask-input").value.trim();
  if (!message || pending.has(songKey(viewed))) return;
  $("ask-input").value = "";
  ask(viewed, { message });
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
  if (viewed) renderTabLink();
  renderSidebar();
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
      if (playing) {
        announced = songKey(playing);
        openByHand(playing, tabUrl(playing));
      } else {
        openTab("/waiting");
      }
      if (!tabWindow) showNotice("Your browser blocked the new tab. Allow pop-ups for this site, then turn this on again.");
    }
  }
  if (name === "tint") settings.matchArt = false;   // picking a color takes over from the album cover
  if (name === "matchArt") artColorFrom = "";
  if (name === "autoLookup" && value && playing) autoLookup(playing);
  writeJson("settings", settings);
  applySettings();
}

document.querySelectorAll("[data-setting]").forEach((input) => {
  const name = input.dataset.setting;
  const isToggle = input.type === "checkbox";
  if (isToggle) input.checked = settings[name];
  else if (input.type === "radio") input.checked = input.value === settings[name];
  else input.value = settings[name];
  input.addEventListener("change", () => changeSetting(name, isToggle ? input.checked : input.value));
});

$("player-auto").addEventListener("change", (event) => {
  document.querySelector('[data-setting="autoOpen"]').checked = event.target.checked;
  changeSetting("autoOpen", event.target.checked);
});
$("open-settings").addEventListener("click", () => {
  document.body.classList.remove("nav-open");
  $("settings").showModal();
});
$("close-settings").addEventListener("click", () => $("settings").close());
$("settings").addEventListener("click", (event) => {
  if (event.target === $("settings")) $("settings").close();   // clicked outside the panel
});

matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => applyLook(settings));

$("clear-songs").addEventListener("click", () => {
  if (!confirm("Delete every saved tab link, note and chat in this browser?")) return;
  localStorage.removeItem("songs");
  lookups.clear();
  liveThreads = {};
  viewed = null;
  $("settings").close();
  if (playing) startSong(playing);
  show("playing");
});

$("songsterr-disconnect")?.addEventListener("click", async () => {
  await api("/songsterr/disconnect", {});
  window.location.href = "/";
});

document.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || $("settings").open) return;
  if (event.target.closest("input, textarea, select")) return;
  if (event.key === "Escape") document.body.classList.remove("nav-open", "details-open");
  if (event.key === "o" && viewed) $("tab-link").click();
  if (event.key === "l") show("library");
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
show("playing");
document.addEventListener("visibilitychange", () => {
  updateWakeLock();
  if (!document.hidden) pollNowPlaying();
});
pollNowPlaying();
