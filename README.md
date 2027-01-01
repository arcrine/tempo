<p align="center">
  <img src="./tempo-readme-logo.png" alt="tempo logo" width="500" />
</p>

<p align="center">
  Rate every track, rank the album, export the slides.
</p>

<p align="center">
  <img src="./github-image.png" alt="tempo preview" width="880" />
</p>

## What it is

`tempo` is an album review app built with React and Tauri v2 (Rust) for Windows, Android, and iOS. Search an album, listen through it with live synced lyrics, score each track from `1.0` to `11.0`, settle the final order head-to-head, and export `2160x2160` PNG slides ready to post.

No account or Spotify login required. Metadata, high-res artwork, and previews come from the iTunes Search API, and synced lyrics come from LRCLIB.

## How to use it

1. **Search** — Look up any album or artist.
2. **Listen & rate** — Play tracks, follow live synced lyrics, jot down album notes, add a short thought per track (shown on Slide 2), score each song (`1.0–11.0`), and mark tags:
   - `👑` Best
   - `🌟` Underrated
   - `🎶` Now Playing
   - `⊘` Skip
   - On Windows, `yt-dlp` automatically fetches the current track and the next two ahead in the background, then cleans up the temporary cache when you finish ranking. You can also paste a custom URL or attach a local audio file from **Audio Options** on any track.
3. **Rank** — Compare active tracks head-to-head to lock in the order, then tweak rankings or final scores on the results screen.
4. **Studio** — Pick a gradient preset (or build a custom one), choose a background effect (`Film Grain`, `Halftone Dots`, `VHS Scanlines`, `Spotlight Vignette`, `Poster Bands`, `Radial Bloom`, `Studio Grid`), pick a slide font, and hit **Export Slide** or **Export All** to save every slide as a `2160x2160` PNG.

### Keyboard shortcuts (desktop player)

- `Space` — Play / pause
- `Left` / `Right` — Seek ±5s
- `Shift` + `Left` / `Right` — Previous / next track

## Builds

### Windows

Requires Node.js 20+, Rust, Visual Studio C++ Build Tools (with Windows SDK), and optionally `yt-dlp` for automatic track fetching.

```bash
npm install
npx tauri build
```

Outputs are written to `src-tauri/target/release/bundle/`.

### Android (APK sideload)

Requires Android Studio / SDK, NDK, and the Rust Android target (`rustup target add aarch64-linux-android`).

```bash
npm install
npx tauri android init
npx tauri android build --apk --target aarch64
```

Outputs are written to `src-tauri/gen/android/app/build/outputs/apk/`.

### iOS (unsigned IPA sideload)

Uses the included GitHub Actions workflow (`.github/workflows/ios.yml`) since Apple requires macOS to compile iOS apps:

1. Open **Actions** on GitHub.
2. Select **Build iOS (unsigned IPA for sideloading)** and click **Run workflow**.
3. Download the `tempo-ios-ipa` artifact and sideload with AltStore or SideStore.
