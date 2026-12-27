# 🎸 TabSync — Spotify Guitar Tab App
Why I even made this because im too lazy to pull up the tabs if i forgot them every time im playing along to a song on spotify so this will see the song im playing along to on guitar and will auto pull up the guitar tabs on songsterr (I wish they had their own public API since it only allows to go to the search rather than actual tab so you have to do an extra click). Also added an ai assistant to help with tone or technique tips on the fly if i forget those as well which is pretty cool.
Live website: https://tab-sync-spotify-auto-tabbing-app.vercel.app/

## How It Works

Log in with your Spotify account
Play any song on Spotify
TabSync detects what's playing and links you to it on Songsterr. Ask for the chords and tuning if you want them
Use the AI tools to rate the song's difficulty, get a gear/tone breakdown, or get practice tips
Chat with the AI assistant to ask questions about the tab, chords, or technique

## Tech Stack

Python + Flask — backend server and routing
Spotipy — Spotify API integration for real-time now playing detection
Gemini with Google Search — finds chords and tuning, answers questions (OpenAI works as a fallback)
Songsterr — tab search integration
HTML/CSS/JavaScript — frontend UI with dark mode

## Screenshots

<img width="959" height="475" alt="pro1" src="https://github.com/user-attachments/assets/a6c5c795-221f-4963-976d-34160039e660" />

<img width="959" height="472" alt="pro2" src="https://github.com/user-attachments/assets/a8f3872e-5796-4526-9d2c-95ed9316a507" />

<img width="959" height="470" alt="pro3" src="https://github.com/user-attachments/assets/a9fbc5da-b829-4197-a2ff-443305fc76f0" />

<img width="958" height="470" alt="pro4" src="https://github.com/user-attachments/assets/be6d69a6-d74a-4abd-8c6b-a162a38d7b41" />

<img width="959" height="477" alt="pro5" src="https://github.com/user-attachments/assets/101043b4-4394-46b1-b1de-f31390df01b6" />

## Setup

### 1. Clone & install dependencies
```bash
pip install -r requirements.txt
```

### 2. Create your `.env` file
```bash
cp .env.example .env
```
Then fill in your keys:

**Spotify API:**
1. Go to https://developer.spotify.com/dashboard
2. Create a new app
3. Add `http://127.0.0.1:5000/callback` as a Redirect URI
4. Copy your Client ID and Client Secret into `.env`

**Gemini API:**
1. Go to https://aistudio.google.com/api-keys and create a key
2. Paste it into `.env` as `GEMINI_API_KEY`
3. Turn on billing for it if you want web search. Without billing, answers come from the model's memory

**OpenAI API (optional, only used without a Gemini key):**
1. Go to https://platform.openai.com/api-keys
2. Create a new key and paste it into `.env`

### 3. Run the app
```bash
python app.py
```

Open http://127.0.0.1:5000 in your browser, log in with Spotify, and play a song!

## Deploy (Vercel)

1. Import this repo at https://vercel.com/new. It detects Flask, so no build settings are needed.
2. Add these environment variables: `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `GEMINI_API_KEY`, `FLASK_SECRET_KEY` (any long random string), and `SPOTIFY_REDIRECT_URI` set to `https://YOUR-APP.vercel.app/callback`.
3. Add that same callback URL as a Redirect URI in the Spotify developer dashboard, then redeploy.

The `Procfile` also works on Railway or Render.

## Tests
```bash
pip install pytest && pytest
```

## Project Structure

```
spotify-tab-app/
├── app.py              # Flask routes
├── spotify_client.py   # Spotify auth + now playing
├── songsterr.py        # Songsterr sign-in + exact tab links
├── tab_links.py        # Songsterr search links
├── ai_assistant.py     # AI prompts, picks Gemini or OpenAI
├── gemini.py           # Gemini with Google Search
├── config.py           # Environment config
├── templates/
│   ├── index.html      # Main app UI
│   ├── login.html      # Login page
│   ├── waiting.html    # Shown in the tab window until a song starts
│   └── base.html       # Shared page shell
├── public/static/
│   ├── css/style.css
│   └── js/main.js
├── requirements.txt
└── .env.example
```

## Features
Auto-detects currently playing Spotify song (polls every 5 seconds)
Opens a Songsterr search for the song, or the exact tab once you save its link
Connect a Songsterr account in Settings to go straight to the exact tab (uses their official MCP server)
Settings for auto-open, song notifications, keeping the screen on, tab site, chart size and theme
Background colors and designs, including your own color or one that follows the album cover
Your own tuning and notes for every song, plus a recent songs list
AI is optional: switch it off in Settings, and it only runs when you ask (or once per new song, if you turn that on)
Finds chords and tuning with Google Search and shows its sources
Difficulty rating, tone breakdown, practice tips and questions
Every song keeps its own chat, tuning and notes in your browser
