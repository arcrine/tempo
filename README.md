<p align="center">
  <img src="./tempo-readme-logo.png" alt="tempo logo" width="220" />
</p>

<p align="center">
  Rate every track, rank the album, export the slides.
</p>

<p align="center">
  <img src="./github-image.png" alt="tempo preview" width="880" />
</p>

## What it is

`tempo` is a desktop/mobile album review app built with React and Tauri v2 (Rust). You search an album, listen through it with live synced lyrics, score each track from `1.0` to `11.0`, settle the final order head-to-head, and export `2160x2160` PNG slides ready to post.

No account or Spotify login required — metadata, high-res artwork, and previews come from the iTunes Search API, and synced lyrics come from LRCLIB.

## How to use it

1. **Search** — Look up any album or artist.
2. **Listen & rate** — Play tracks, read synced lyrics, jot down album notes, add a short thought per track (shows on Slide 2), score each song (`1.0–11.0`), and mark tags:
   - `👑` Best
   - `🌟` Underrated
   - `🎶` Now Playing
   - `⊘` Skip
   - On desktop, `yt-dlp` automatically fetches the current track and the next two ahead in the background, then cleans up the temporary cache when you finish ranking. You can also paste a custom URL or upload a local audio file from **Audio Options** on any track.
3. **Rank** — Compare active tracks head-to-head to lock in the order, then tweak rankings or final scores on the results screen.
4. **Studio** — Pick a gradient preset (or build a custom one), choose a background effect (`Film Grain`, `Halftone Dots`, `VHS Scanlines`, `Spotlight Vignette`, `Poster Bands`, `Radial Bloom`, `Studio Grid`), switch the slide font, and hit **Export Slide** or **Export All** to save every slide as a `2160x2160` PNG.

### Keyboard shortcuts (player)

- `Space` — Play / pause
- `Left` / `Right` — Seek ±5s
- `Shift` + `Left` / `Right` — Previous / next track

## Running locally

### Requirements

- Node.js 20+
- `yt-dlp` (optional, for automatic desktop audio fetching; local file uploads work without it)
- Rust + Visual Studio C++ Build Tools (only if building the native desktop app)

### Dev mode (browser)

```bash
npm install
npm run dev
```

### Build standalone Windows app (Tauri v2)

```bash
npm install
npx tauri build
```

Outputs are written to `src-tauri/target/release/bundle/`.

### iOS (unsigned sideload build)

This repo includes a GitHub Actions workflow at `.github/workflows/ios.yml`:

1. Open **Actions** on GitHub.
2. Select **Build iOS (unsigned IPA for sideloading)** and click **Run workflow**.
3. Download the `tempo-ios-ipa` artifact and sideload with AltStore or SideStore.
