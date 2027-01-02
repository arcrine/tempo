mod discord_rpc;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const AUDIO_EXTS: &[&str] = &["m4a", "mp4", "mp3", "webm", "ogg", "opus", "wav", "flac"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtDlpStatus {
    pub available: bool,
    pub version: Option<String>,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TrackCacheInfo {
    #[serde(default)]
    pub file: String,
    #[serde(default)]
    pub file_path: String,
    #[serde(default)]
    pub stream_url: String,
    #[serde(default)]
    pub source_type: String,
    #[serde(default)]
    pub source_url: String,
    #[serde(default)]
    pub video_title: String,
    #[serde(default)]
    pub uploader: String,
    pub duration: Option<f64>,
    pub size: Option<u64>,
}

#[derive(Debug, Deserialize)]
pub struct ExportFileInput {
    pub filename: String,
    pub base64: String,
}

fn is_safe_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn is_audio_ext(ext: &str) -> bool {
    let lower = ext.trim_start_matches('.').to_ascii_lowercase();
    AUDIO_EXTS.contains(&lower.as_str())
}

fn cache_root(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Could not resolve cache dir: {e}"))?;
    let dir = base.join("tempo-cache");
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create cache dir: {e}"))?;
    Ok(dir)
}

fn album_dir(app: &AppHandle, album_id: &str) -> Result<PathBuf, String> {
    if !is_safe_id(album_id) {
        return Err("Invalid albumId".into());
    }
    Ok(cache_root(app)?.join(album_id))
}

fn read_meta(dir: &Path) -> HashMap<String, TrackCacheInfo> {
    let meta_path = dir.join("meta.json");
    if let Ok(raw) = fs::read_to_string(meta_path) {
        if let Ok(parsed) = serde_json::from_str::<HashMap<String, TrackCacheInfo>>(&raw) {
            return parsed;
        }
    }
    HashMap::new()
}

fn write_meta(dir: &Path, meta: &HashMap<String, TrackCacheInfo>) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let raw = serde_json::to_string_pretty(meta).map_err(|e| e.to_string())?;
    fs::write(dir.join("meta.json"), raw).map_err(|e| e.to_string())
}

#[cfg(not(mobile))]
fn find_track_file(dir: &Path, track_id: &str) -> Option<PathBuf> {
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
        let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
        if stem == track_id && is_audio_ext(ext) {
            return Some(path);
        }
    }
    None
}

fn remove_track_files(dir: &Path, track_id: &str) {
    if let Ok(entries) = fs::read_dir(dir) {
        let prefix = format!("{track_id}.");
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
            let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
            let is_temp = name.starts_with(&prefix)
                && (name.ends_with(".part")
                    || name.ends_with(".ytdl")
                    || name.ends_with(".temp")
                    || name.ends_with(".info.json"));
            if (stem == track_id && is_audio_ext(ext)) || is_temp {
                let _ = fs::remove_file(path);
            }
        }
    }
}

#[cfg(not(mobile))]
fn resolve_ytdlp_bin() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            let link = PathBuf::from(&local_app_data)
                .join("Microsoft")
                .join("WinGet")
                .join("Links")
                .join("yt-dlp.exe");
            if link.exists() {
                return Some(link);
            }
            let pkgs = PathBuf::from(&local_app_data)
                .join("Microsoft")
                .join("WinGet")
                .join("Packages");
            if let Ok(entries) = fs::read_dir(pkgs) {
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                    if name.starts_with("yt-dlp") {
                        let candidate = entry.path().join("yt-dlp.exe");
                        if candidate.exists() {
                            return Some(candidate);
                        }
                    }
                }
            }
        }
    }

    if let Ok(path_env) = std::env::var("PATH") {
        let sep = if cfg!(target_os = "windows") { ';' } else { ':' };
        let exes: &[&str] = if cfg!(target_os = "windows") {
            &["yt-dlp.exe", "yt-dlp.cmd", "yt-dlp.bat"]
        } else {
            &["yt-dlp"]
        };
        for dir in path_env.split(sep).filter(|s| !s.is_empty()) {
            for exe in exes {
                let candidate = Path::new(dir).join(exe);
                if candidate.exists() {
                    return Some(candidate);
                }
            }
        }
    }

    None
}

#[cfg(not(mobile))]
fn read_and_delete_info_json(dir: &Path, track_id: &str) -> Option<serde_json::Value> {
    let prefix = format!("{track_id}.");
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with(&prefix) && name.ends_with(".info.json") {
            let path = entry.path();
            let val = fs::read_to_string(&path)
                .ok()
                .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok());
            let _ = fs::remove_file(path);
            return val;
        }
    }
    None
}

#[cfg(not(mobile))]
fn run_ytdlp_command(bin: &Path, args: &[String]) -> std::io::Result<std::process::Output> {
    use std::io::Read;
    use std::process::Stdio;
    use std::time::{Duration, Instant};

    let mut cmd = std::process::Command::new(bin);
    cmd.args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd.spawn()?;
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();
    let stdout_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut out) = stdout_pipe {
            let _ = out.read_to_end(&mut buf);
        }
        buf
    });
    let stderr_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut err) = stderr_pipe {
            let _ = err.read_to_end(&mut buf);
        }
        buf
    });

    let timeout = Duration::from_secs(45);
    let start = Instant::now();

    loop {
        if let Some(status) = child.try_wait()? {
            let stdout = stdout_thread.join().unwrap_or_default();
            let stderr = stderr_thread.join().unwrap_or_default();
            return Ok(std::process::Output {
                status,
                stdout,
                stderr,
            });
        }
        if start.elapsed() >= timeout {
            let _ = child.kill();
            let _ = child.wait();
            let _ = stdout_thread.join();
            let _ = stderr_thread.join();
            return Err(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                "yt-dlp timed out after 45 seconds",
            ));
        }
        std::thread::sleep(Duration::from_millis(120));
    }
}

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "slide.png".to_string()
    } else {
        trimmed.to_string()
    }
}

#[tauri::command]
fn ytdlp_status() -> YtDlpStatus {
    #[cfg(not(mobile))]
    {
        let available = resolve_ytdlp_bin().is_some();
        YtDlpStatus {
            available,
            version: None,
            platform: "desktop".into(),
        }
    }
    #[cfg(mobile)]
    {
        YtDlpStatus {
            available: false,
            version: None,
            platform: "mobile".into(),
        }
    }
}

#[tauri::command]
fn get_album_cache(app: AppHandle, album_id: String) -> Result<HashMap<String, TrackCacheInfo>, String> {
    let dir = album_dir(&app, &album_id)?;
    if !dir.exists() {
        return Ok(HashMap::new());
    }
    let meta = read_meta(&dir);
    let mut out = HashMap::new();
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
            let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
            if !is_audio_ext(ext) || !is_safe_id(stem) {
                continue;
            }
            let size = entry.metadata().ok().map(|m| m.len());
            let mut info = meta.get(stem).cloned().unwrap_or_default();
            info.file = entry.file_name().to_string_lossy().to_string();
            info.file_path = path.to_string_lossy().to_string();
            info.size = size;
            if info.source_type.is_empty() {
                info.source_type = "ytdlp".into();
            }
            out.insert(stem.to_string(), info);
        }
    }
    Ok(out)
}

fn extract_youtube_id(raw: &str) -> Option<String> {
    let s = raw.trim();
    if s.len() == 11 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Some(s.to_string());
    }
    if let Some(idx) = s.find("v=") {
        let rest = &s[idx + 2..];
        let id: String = rest
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .collect();
        if id.len() == 11 {
            return Some(id);
        }
    }
    for marker in ["youtu.be/", "/embed/", "/shorts/", "/live/"] {
        if let Some(idx) = s.find(marker) {
            let rest = &s[idx + marker.len()..];
            let id: String = rest
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
                .collect();
            if id.len() == 11 {
                return Some(id);
            }
        }
    }
    None
}

fn parse_duration_text(text: &str) -> Option<u64> {
    let parts: Vec<u64> = text
        .trim()
        .split(':')
        .filter_map(|p| p.parse::<u64>().ok())
        .collect();
    match parts.as_slice() {
        [m, s] => Some(m * 60 + s),
        [h, m, s] => Some(h * 3600 + m * 60 + s),
        _ => None,
    }
}

fn score_video_candidate(title: &str, channel: &str, cand_sec: Option<u64>, artist: &str, track_title: &str, expected_sec: u64) -> i64 {
    let t_low = title.to_ascii_lowercase();
    let c_low = channel.to_ascii_lowercase();
    let a_low = artist.to_ascii_lowercase();
    let q_low = track_title.to_ascii_lowercase();
    let mut score = 0i64;

    if c_low.contains("- topic") {
        score += 45;
    } else if !a_low.is_empty() && c_low.contains(&a_low) {
        score += 22;
    }
    if !q_low.is_empty() && t_low.contains(&q_low) {
        score += 35;
    }
    if !a_low.is_empty() && t_low.contains(&a_low) {
        score += 12;
    }
    if t_low.contains("official audio") {
        score += 18;
    } else if t_low.contains("audio") {
        score += 8;
    }

    if expected_sec > 0 {
        if let Some(sec) = cand_sec {
            let diff = (sec as i64 - expected_sec as i64).abs();
            if diff <= 4 {
                score += 40;
            } else if diff <= 12 {
                score += 25;
            } else if diff <= 25 {
                score += 10;
            } else if diff > 60 {
                score -= 55;
            }
        }
    }

    for bad in ["live", "reaction", "cover", "karaoke", "instrumental", "slowed", "reverb", "nightcore", "1 hour", "loop", "sped up", "remix"] {
        if t_low.contains(bad) && !q_low.contains(bad) && !a_low.contains(bad) {
            score -= 35;
        }
    }
    score
}

fn collect_video_renderers(val: &serde_json::Value, out: &mut Vec<(String, String, String, Option<u64>)>) {
    match val {
        serde_json::Value::Object(map) => {
            if let Some(vr) = map.get("videoRenderer").and_then(|v| v.as_object()) {
                if let Some(id) = vr.get("videoId").and_then(|v| v.as_str()) {
                    let title = vr
                        .get("title")
                        .and_then(|t| t.get("runs"))
                        .and_then(|r| r.as_array())
                        .and_then(|arr| arr.first())
                        .and_then(|x| x.get("text"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string();
                    let channel = vr
                        .get("ownerText")
                        .and_then(|t| t.get("runs"))
                        .and_then(|r| r.as_array())
                        .and_then(|arr| arr.first())
                        .and_then(|x| x.get("text"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string();
                    let dur = vr
                        .get("lengthText")
                        .and_then(|t| t.get("simpleText"))
                        .and_then(|s| s.as_str())
                        .and_then(parse_duration_text);
                    out.push((id.to_string(), title, channel, dur));
                }
            }
            for v in map.values() {
                if out.len() >= 10 {
                    return;
                }
                collect_video_renderers(v, out);
            }
        }
        serde_json::Value::Array(arr) => {
            for v in arr {
                if out.len() >= 10 {
                    return;
                }
                collect_video_renderers(v, out);
            }
        }
        _ => {}
    }
}

async fn resolve_innertube_stream(
    client: &reqwest::Client,
    artist: &str,
    title: &str,
    duration_ms: Option<u64>,
    custom_url: Option<&str>,
) -> Result<TrackCacheInfo, String> {
    let expected_sec = duration_ms.unwrap_or(0) / 1000;

    let (video_id, matched_title, matched_channel) = if let Some(url) = custom_url {
        let id = extract_youtube_id(url).ok_or_else(|| "Could not extract a YouTube video ID from that URL.".to_string())?;
        (id, title.to_string(), String::new())
    } else {
        let query = format!("{artist} {title} audio").trim().to_string();
        let search_body = serde_json::json!({
            "context": {
                "client": {
                    "clientName": "WEB",
                    "clientVersion": "2.20260101.00.00",
                    "hl": "en",
                    "gl": "US"
                }
            },
            "query": query
        });

        let search_json: serde_json::Value = client
            .post("https://www.youtube.com/youtubei/v1/search?prettyPrint=false")
            .json(&search_body)
            .send()
            .await
            .map_err(|e| format!("Search request failed: {e}"))?
            .json()
            .await
            .map_err(|e| format!("Invalid search response: {e}"))?;

        let mut candidates = Vec::new();
        collect_video_renderers(&search_json, &mut candidates);
        if candidates.is_empty() {
            return Err("No matching YouTube tracks found.".into());
        }

        candidates.sort_by_key(|(_, t, c, d)| {
            -score_video_candidate(t, c, *d, artist, title, expected_sec)
        });
        let best = candidates.remove(0);
        (best.0, best.1, best.2)
    };

    // Use IOS InnerTube client — returns direct audio/mp4 stream URL with HTTP 206 Range seeking
    let player_body = serde_json::json!({
        "context": {
            "client": {
                "clientName": "IOS",
                "clientVersion": "20.10.4",
                "hl": "en",
                "gl": "US"
            }
        },
        "videoId": video_id
    });

    let player_json: serde_json::Value = client
        .post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
        .header(
            "User-Agent",
            "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
        )
        .json(&player_body)
        .send()
        .await
        .map_err(|e| format!("Player request failed: {e}"))?
        .json()
        .await
        .map_err(|e| format!("Invalid player response: {e}"))?;

    let formats = player_json
        .pointer("/streamingData/adaptiveFormats")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "No playable streams returned by YouTube.".to_string())?;

    let mut best_audio: Option<(i64, String, Option<f64>)> = None;
    for fmt in formats {
        let mime = fmt.get("mimeType").and_then(|v| v.as_str()).unwrap_or("");
        let url = fmt.get("url").and_then(|v| v.as_str()).unwrap_or("");
        if !mime.starts_with("audio/") || !url.starts_with("http") {
            continue;
        }
        let bitrate = fmt.get("bitrate").and_then(|v| v.as_i64()).unwrap_or(0);
        // Prefer audio/mp4 (universal on both Android WebView & iOS WKWebView)
        let bonus = if mime.starts_with("audio/mp4") { 500_000 } else { 0 };
        let rank = bonus + bitrate;
        let dur_sec = fmt
            .get("approxDurationMs")
            .and_then(|v| v.as_str())
            .and_then(|s| s.parse::<f64>().ok())
            .map(|ms| ms / 1000.0);

        if best_audio.as_ref().map(|b| rank > b.0).unwrap_or(true) {
            best_audio = Some((rank, url.to_string(), dur_sec));
        }
    }

    let (_, stream_url, duration) =
        best_audio.ok_or_else(|| "No direct audio stream found for this video.".to_string())?;

    let video_title = player_json
        .pointer("/videoDetails/title")
        .and_then(|v| v.as_str())
        .unwrap_or(&matched_title)
        .to_string();
    let uploader = player_json
        .pointer("/videoDetails/author")
        .and_then(|v| v.as_str())
        .unwrap_or(&matched_channel)
        .to_string();

    Ok(TrackCacheInfo {
        file: String::new(),
        file_path: String::new(),
        stream_url,
        source_type: if custom_url.is_some() { "custom".into() } else { "stream".into() },
        source_url: format!("https://www.youtube.com/watch?v={video_id}"),
        video_title,
        uploader,
        duration,
        size: None,
    })
}

async fn resolve_piped_stream(
    client: &reqwest::Client,
    artist: &str,
    title: &str,
    duration_ms: Option<u64>,
) -> Result<TrackCacheInfo, String> {
    let base = "https://pipedapi.ducks.party";
    let query = format!("{artist} {title}").trim().to_string();
    let encoded_query: String = query
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            b' ' => "+".to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect();
    let search_json: serde_json::Value = client
        .get(format!("{base}/search?q={encoded_query}&filter=music_songs"))
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let items = search_json
        .get("items")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "Empty Piped search".to_string())?;
    let expected_sec = duration_ms.unwrap_or(0) / 1000;

    let mut ranked: Vec<(i64, String, String, String)> = items
        .iter()
        .filter_map(|item| {
            let rel = item.get("url").and_then(|v| v.as_str())?;
            let id = extract_youtube_id(rel)?;
            let t = item.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let c = item.get("uploaderName").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let dur = item.get("duration").and_then(|v| v.as_u64());
            let sc = score_video_candidate(&t, &c, dur, artist, title, expected_sec);
            Some((sc, id, t, c))
        })
        .collect();

    if ranked.is_empty() {
        return Err("No Piped matches found".into());
    }
    ranked.sort_by_key(|x| -x.0);
    let (_, video_id, t, c) = ranked.remove(0);

    let streams_json: serde_json::Value = client
        .get(format!("{base}/streams/{video_id}"))
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let audio_streams = streams_json
        .get("audioStreams")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "No Piped audio streams".to_string())?;

    let mut best: Option<(i64, String)> = None;
    for s in audio_streams {
        let url = s.get("url").and_then(|v| v.as_str()).unwrap_or("");
        if !url.starts_with("http") {
            continue;
        }
        let mime = s.get("mimeType").and_then(|v| v.as_str()).unwrap_or("");
        let br = s.get("bitrate").and_then(|v| v.as_i64()).unwrap_or(0);
        let bonus = if mime.starts_with("audio/mp4") { 500_000 } else { 0 };
        let rank = bonus + br;
        if best.as_ref().map(|b| rank > b.0).unwrap_or(true) {
            best = Some((rank, url.to_string()));
        }
    }

    let (_, stream_url) = best.ok_or_else(|| "No usable Piped stream URL".to_string())?;
    Ok(TrackCacheInfo {
        file: String::new(),
        file_path: String::new(),
        stream_url,
        source_type: "stream".into(),
        source_url: format!("https://www.youtube.com/watch?v={video_id}"),
        video_title: t,
        uploader: c,
        duration: None,
        size: None,
    })
}

fn build_http_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    let certs: Vec<reqwest::Certificate> = webpki_root_certs::TLS_SERVER_ROOT_CERTS
        .iter()
        .filter_map(|c| reqwest::Certificate::from_der(c.as_ref()).ok())
        .collect();
    reqwest::Client::builder()
        .tls_certs_only(certs)
        .timeout(std::time::Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("Failed building HTTP client: {e}"))
}

#[tauri::command]
async fn resolve_mobile_stream(
    artist: String,
    title: String,
    duration_ms: Option<u64>,
    custom_url: Option<String>,
) -> Result<TrackCacheInfo, String> {
    let client = build_http_client(10)?;

    match resolve_innertube_stream(&client, &artist, &title, duration_ms, custom_url.as_deref()).await {
        Ok(info) => Ok(info),
        Err(first_err) => {
            if custom_url.is_some() {
                return Err(first_err);
            }
            resolve_piped_stream(&client, &artist, &title, duration_ms)
                .await
                .map_err(|second_err| format!("{first_err} | fallback: {second_err}"))
        }
    }
}

/// Downloads a resolved remote audio stream URL directly into app cache via Rust
/// (bypasses mobile WebView cross-origin / User-Agent / DASH buffering issues).
#[tauri::command]
async fn cache_stream_to_file(
    app: AppHandle,
    album_id: String,
    track_id: String,
    url: String,
    video_title: Option<String>,
    source_url: Option<String>,
) -> Result<TrackCacheInfo, String> {
    if !is_safe_id(&album_id) || !is_safe_id(&track_id) {
        return Err("Invalid albumId or trackId".into());
    }
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Invalid stream URL".into());
    }

    let client = build_http_client(45)?;
    let resp = client
        .get(&url)
        .header(
            "User-Agent",
            "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
        )
        .send()
        .await
        .map_err(|e| format!("Stream download failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Stream server returned HTTP {}", resp.status()));
    }

    let ext = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(|ct| {
            if ct.contains("webm") {
                "webm"
            } else if ct.contains("mpeg") {
                "mp3"
            } else if ct.contains("ogg") {
                "ogg"
            } else {
                "m4a"
            }
        })
        .unwrap_or("m4a");

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading stream bytes: {e}"))?;

    if bytes.is_empty() {
        return Err("Downloaded stream was empty".into());
    }

    let dir = album_dir(&app, &album_id)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    remove_track_files(&dir, &track_id);

    let saved_name = format!("{track_id}.{ext}");
    let full_path = dir.join(&saved_name);
    fs::write(&full_path, &bytes).map_err(|e| e.to_string())?;

    let info = TrackCacheInfo {
        file: saved_name,
        file_path: full_path.to_string_lossy().to_string(),
        stream_url: String::new(),
        source_type: "stream-cached".into(),
        source_url: source_url.unwrap_or_default(),
        video_title: video_title.unwrap_or_default(),
        uploader: String::new(),
        duration: None,
        size: Some(bytes.len() as u64),
    };

    let mut meta = read_meta(&dir);
    meta.insert(track_id, info.clone());
    write_meta(&dir, &meta)?;
    Ok(info)
}

#[tauri::command]
async fn download_track(
    app: AppHandle,
    album_id: String,
    track_id: String,
    artist: String,
    title: String,
    duration_ms: Option<u64>,
    custom_url: Option<String>,
    force: Option<bool>,
) -> Result<TrackCacheInfo, String> {
    #[cfg(mobile)]
    {
        let _ = (app, album_id, track_id, artist, title, duration_ms, custom_url, force);
        return Err("Auto-download isn't available on mobile. Use Audio Options to attach local audio files.".into());
    }

    #[cfg(not(mobile))]
    {
        if !is_safe_id(&album_id) || !is_safe_id(&track_id) {
            return Err("Invalid albumId or trackId".into());
        }

        let dir = album_dir(&app, &album_id)?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

        let force_flag = force.unwrap_or(false);
        let validated_url = match custom_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(raw) => {
                if raw.starts_with('-') || !(raw.starts_with("http://") || raw.starts_with("https://")) {
                    return Err("Invalid URL provided. Paste a valid http(s) link.".into());
                }
                Some(raw.to_string())
            }
            None => None,
        };

        if !force_flag && validated_url.is_none() {
            if let Some(existing) = find_track_file(&dir, &track_id) {
                let mut info = read_meta(&dir).get(&track_id).cloned().unwrap_or_default();
                info.file = existing.file_name().unwrap_or_default().to_string_lossy().to_string();
                info.file_path = existing.to_string_lossy().to_string();
                info.size = fs::metadata(&existing).ok().map(|m| m.len());
                if info.source_type.is_empty() {
                    info.source_type = "ytdlp".into();
                }
                return Ok(info);
            }
        }

        let bin = resolve_ytdlp_bin().ok_or_else(|| "yt-dlp was not found on PATH.".to_string())?;
        let output_template = dir
            .join(format!("{track_id}.%(ext)s"))
            .to_string_lossy()
            .to_string();

        let dir_clone = dir.clone();
        let track_id_clone = track_id.clone();
        let title_clone = title.clone();

        let (saved_path, info_json) = tauri::async_runtime::spawn_blocking(move || -> Result<(PathBuf, Option<serde_json::Value>), String> {
            let mut attempts: Vec<Vec<String>> = Vec::new();
            let base = vec![
                "--no-playlist".into(),
                "--no-warnings".into(),
                "--no-mtime".into(),
                "--write-info-json".into(),
                "-f".into(),
                "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio".into(),
                "-o".into(),
                output_template.clone(),
            ];

            if let Some(ref url) = validated_url {
                let mut a1 = base.clone();
                a1.push("--".into());
                a1.push(url.clone());
                attempts.push(a1);

                attempts.push(vec![
                    "--no-playlist".into(),
                    "--no-warnings".into(),
                    "--no-mtime".into(),
                    "--write-info-json".into(),
                    "--extractor-args".into(),
                    "youtube:player_client=default,-android_vr".into(),
                    "-f".into(),
                    "bestaudio/best".into(),
                    "-o".into(),
                    output_template.clone(),
                    "--".into(),
                    url.clone(),
                ]);
            } else {
                let query = format!("{artist} {title_clone} audio").trim().to_string();
                let expected_sec = duration_ms.unwrap_or(0) / 1000;
                if expected_sec > 20 {
                    let min_sec = expected_sec.saturating_sub(45).max(15);
                    let max_sec = expected_sec + 45;
                    let mut a1 = base.clone();
                    a1.push("--max-downloads".into());
                    a1.push("1".into());
                    a1.push("--match-filter".into());
                    a1.push(format!("!is_live & duration >= {min_sec} & duration <= {max_sec}"));
                    a1.push("--".into());
                    a1.push(format!("ytsearch4:{query}"));
                    attempts.push(a1);
                }
                let mut a2 = base.clone();
                a2.push("--max-downloads".into());
                a2.push("1".into());
                a2.push("--".into());
                a2.push(format!("ytsearch1:{query}"));
                attempts.push(a2);

                attempts.push(vec![
                    "--no-playlist".into(),
                    "--no-warnings".into(),
                    "--no-mtime".into(),
                    "--write-info-json".into(),
                    "--extractor-args".into(),
                    "youtube:player_client=default,-android_vr".into(),
                    "-f".into(),
                    "bestaudio/best".into(),
                    "--max-downloads".into(),
                    "1".into(),
                    "-o".into(),
                    output_template.clone(),
                    "--".into(),
                    format!("ytsearch1:{query}"),
                ]);
            }

            let mut saw_block = false;
            let mut last_err = String::new();

            for args in attempts {
                remove_track_files(&dir_clone, &track_id_clone);
                match run_ytdlp_command(&bin, &args) {
                    Ok(out) => {
                        let code = out.status.code().unwrap_or(1);
                        if (code == 0 || code == 101) && find_track_file(&dir_clone, &track_id_clone).is_some() {
                            let saved = find_track_file(&dir_clone, &track_id_clone).unwrap();
                            let info = read_and_delete_info_json(&dir_clone, &track_id_clone);
                            return Ok((saved, info));
                        }
                        let stderr = String::from_utf8_lossy(&out.stderr).to_string();
                        if stderr.contains("403")
                            || stderr.contains("Forbidden")
                            || stderr.contains("The page needs to be reloaded")
                            || stderr.contains("Sign in to confirm")
                        {
                            saw_block = true;
                        }
                        last_err = stderr;
                    }
                    Err(e) => {
                        last_err = e.to_string();
                    }
                }
            }

            if saw_block {
                Err("YouTube blocked this download. Try again, update yt-dlp (\"yt-dlp -U\"), or paste a URL in Audio Options.".into())
            } else if last_err.trim().is_empty() {
                Err("Could not find or download audio for this track.".into())
            } else {
                Err(last_err.trim().to_string())
            }
        })
        .await
        .map_err(|e| e.to_string())??;

        let mut meta = read_meta(&dir);
        let source_type = if custom_url.is_some() { "custom" } else { "ytdlp" };
        let video_title = info_json
            .as_ref()
            .and_then(|v| v.get("title"))
            .and_then(|v| v.as_str())
            .unwrap_or(&title)
            .to_string();
        let uploader = info_json
            .as_ref()
            .and_then(|v| v.get("channel").or_else(|| v.get("uploader")))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let source_url = info_json
            .as_ref()
            .and_then(|v| v.get("webpage_url"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .or(custom_url)
            .unwrap_or_default();
        let duration = info_json
            .as_ref()
            .and_then(|v| v.get("duration"))
            .and_then(|v| v.as_f64());

        let info = TrackCacheInfo {
            file: saved_path.file_name().unwrap_or_default().to_string_lossy().to_string(),
            file_path: saved_path.to_string_lossy().to_string(),
            stream_url: String::new(),
            source_type: source_type.into(),
            source_url,
            video_title,
            uploader,
            duration,
            size: fs::metadata(&saved_path).ok().map(|m| m.len()),
        };

        meta.insert(track_id, info.clone());
        write_meta(&dir, &meta)?;
        Ok(info)
    }
}

#[tauri::command]
fn save_local_track(
    app: AppHandle,
    album_id: String,
    track_id: String,
    filename: String,
    bytes: Vec<u8>,
) -> Result<TrackCacheInfo, String> {
    if !is_safe_id(&album_id) || !is_safe_id(&track_id) {
        return Err("Invalid albumId or trackId".into());
    }
    let ext = Path::new(&filename)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !is_audio_ext(&ext) {
        return Err(format!("Unsupported audio format: .{ext}"));
    }

    let dir = album_dir(&app, &album_id)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    remove_track_files(&dir, &track_id);

    let saved_name = format!("{track_id}.{ext}");
    let full_path = dir.join(&saved_name);
    fs::write(&full_path, &bytes).map_err(|e| e.to_string())?;

    let info = TrackCacheInfo {
        file: saved_name,
        file_path: full_path.to_string_lossy().to_string(),
        stream_url: String::new(),
        source_type: "local".into(),
        source_url: String::new(),
        video_title: filename,
        uploader: "Local file".into(),
        duration: None,
        size: Some(bytes.len() as u64),
    };

    let mut meta = read_meta(&dir);
    meta.insert(track_id, info.clone());
    write_meta(&dir, &meta)?;
    Ok(info)
}

#[tauri::command]
fn clear_album_cache(app: AppHandle, album_id: String) -> Result<(), String> {
    let dir = album_dir(&app, &album_id)?;
    if dir.exists() {
        let _ = fs::remove_dir_all(dir);
    }
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileExportResult {
    pub saved: usize,
    pub folder: String,
}

#[tauri::command]
async fn http_get_json(url: String) -> Result<serde_json::Value, String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://itunes.apple.com/")
        || trimmed.starts_with("https://lrclib.net/"))
    {
        return Err("URL host not permitted".into());
    }
    let client = build_http_client(15)?;
    let resp = client
        .get(trimmed)
        .header("User-Agent", format!("tempo/{}", env!("CARGO_PKG_VERSION")))
        .send()
        .await
        .map_err(|e| format!("Network request failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Server returned HTTP {}", resp.status()));
    }
    resp.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid JSON response: {e}"))
}

#[tauri::command]
fn save_export_pngs(folder: String, files: Vec<ExportFileInput>) -> Result<usize, String> {
    let target = PathBuf::from(&folder);
    fs::create_dir_all(&target).map_err(|e| format!("Could not open target folder: {e}"))?;

    let mut saved = 0usize;
    for f in files {
        let decoded = BASE64
            .decode(f.base64.trim())
            .map_err(|e| format!("Invalid PNG data: {e}"))?;
        let out_path = target.join(sanitize_filename(&f.filename));
        fs::write(&out_path, decoded).map_err(|e| format!("Failed writing slide: {e}"))?;
        saved += 1;
    }
    Ok(saved)
}

#[tauri::command]
fn save_export_pngs_mobile(app: AppHandle, files: Vec<ExportFileInput>) -> Result<MobileExportResult, String> {
    let base = app
        .path()
        .download_dir()
        .or_else(|_| app.path().document_dir())
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| format!("Could not resolve export folder: {e}"))?;
    let target = base.join("tempo");
    let saved = save_export_pngs(target.to_string_lossy().to_string(), files)?;
    Ok(MobileExportResult {
        saved,
        folder: target.to_string_lossy().to_string(),
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub has_update: bool,
    pub current_version: String,
    pub latest_version: String,
    pub release_url: String,
    pub notes: String,
    pub windows_url: Option<String>,
    pub windows_filename: Option<String>,
    pub android_url: Option<String>,
    pub android_filename: Option<String>,
    pub ios_url: Option<String>,
    pub ios_filename: Option<String>,
}

fn parse_semver(raw: &str) -> (u64, u64, u64) {
    let clean = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let base = clean.split('-').next().unwrap_or(clean);
    let mut parts = base.split('.').filter_map(|p| p.parse::<u64>().ok());
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

fn is_allowed_update_url(url: &str) -> bool {
    let trimmed = url.trim();
    trimmed.starts_with("https://github.com/arcrine/tempo/")
}

#[tauri::command]
async fn check_for_update() -> Result<UpdateInfo, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let client = build_http_client(12)?;
    let resp = client
        .get("https://api.github.com/repos/arcrine/tempo/releases/latest")
        .header("User-Agent", format!("tempo/{current_version}"))
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Could not check updates: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub returned HTTP {}", resp.status()));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid release metadata: {e}"))?;

    let tag = json
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let latest_version = tag.trim_start_matches('v').trim_start_matches('V').to_string();
    let has_update = parse_semver(&latest_version) > parse_semver(&current_version);
    let release_url = json
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("https://github.com/arcrine/tempo/releases/latest")
        .to_string();
    let notes = json
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let mut windows_url = None;
    let mut windows_filename = None;
    let mut android_url = None;
    let mut android_filename = None;
    let mut ios_url = None;
    let mut ios_filename = None;

    if let Some(assets) = json.get("assets").and_then(|v| v.as_array()) {
        for asset in assets {
            let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let lower = name.to_ascii_lowercase();
            let dl = asset
                .get("browser_download_url")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if dl.is_empty() || !is_allowed_update_url(dl) {
                continue;
            }
            if lower.ends_with("-setup.exe") || (windows_url.is_none() && lower.ends_with(".msi")) {
                windows_url = Some(dl.to_string());
                windows_filename = Some(name.to_string());
            } else if lower.ends_with(".apk") && android_url.is_none() {
                android_url = Some(dl.to_string());
                android_filename = Some(name.to_string());
            } else if lower.ends_with(".ipa") && ios_url.is_none() {
                ios_url = Some(dl.to_string());
                ios_filename = Some(name.to_string());
            }
        }
    }

    Ok(UpdateInfo {
        has_update,
        current_version,
        latest_version,
        release_url,
        notes,
        windows_url,
        windows_filename,
        android_url,
        android_filename,
        ios_url,
        ios_filename,
    })
}

#[tauri::command]
async fn install_windows_update(app: AppHandle, url: String, filename: String) -> Result<String, String> {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, url, filename);
        return Err("Windows auto-install is only available on Windows.".into());
    }

    #[cfg(target_os = "windows")]
    {
        if !is_allowed_update_url(&url) {
            return Err("Update URL is not permitted.".into());
        }
        let safe_name = sanitize_filename(&filename);
        let lower = safe_name.to_ascii_lowercase();
        if !(lower.ends_with(".exe") || lower.ends_with(".msi")) {
            return Err("Unsupported Windows installer type.".into());
        }

        let client = build_http_client(120)?;
        let resp = client
            .get(url.trim())
            .header("User-Agent", format!("tempo/{}", env!("CARGO_PKG_VERSION")))
            .send()
            .await
            .map_err(|e| format!("Update download failed: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Download failed (HTTP {})", resp.status()));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Failed reading update bytes: {e}"))?;
        if bytes.len() < 100_000 {
            return Err("Downloaded installer looks incomplete.".into());
        }

        let dir = std::env::temp_dir().join("tempo-updates");
        fs::create_dir_all(&dir).map_err(|e| format!("Could not create temp dir: {e}"))?;
        let installer_path = dir.join(&safe_name);
        fs::write(&installer_path, &bytes).map_err(|e| format!("Could not save installer: {e}"))?;

        let launch = if lower.ends_with(".msi") {
            std::process::Command::new("msiexec")
                .arg("/i")
                .arg(&installer_path)
                .spawn()
        } else {
            std::process::Command::new(&installer_path).spawn()
        };
        launch.map_err(|e| format!("Could not launch installer: {e}"))?;

        let app_clone = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(600));
            app_clone.exit(0);
        });

        Ok(installer_path.to_string_lossy().to_string())
    }
}

#[tauri::command]
async fn download_android_update(app: AppHandle, url: String, filename: String) -> Result<MobileExportResult, String> {
    if !is_allowed_update_url(&url) {
        return Err("Update URL is not permitted.".into());
    }
    let safe_name = sanitize_filename(&filename);
    if !safe_name.to_ascii_lowercase().ends_with(".apk") {
        return Err("Expected an .apk update file.".into());
    }

    let client = build_http_client(120)?;
    let resp = client
        .get(url.trim())
        .header("User-Agent", format!("tempo/{}", env!("CARGO_PKG_VERSION")))
        .send()
        .await
        .map_err(|e| format!("APK download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Download failed (HTTP {})", resp.status()));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading APK bytes: {e}"))?;
    if bytes.len() < 100_000 {
        return Err("Downloaded APK looks incomplete.".into());
    }

    let base = app
        .path()
        .download_dir()
        .or_else(|_| app.path().document_dir())
        .or_else(|_| app.path().app_cache_dir())
        .map_err(|e| format!("Could not resolve Downloads folder: {e}"))?;
    let target_dir = base.join("tempo");
    fs::create_dir_all(&target_dir).map_err(|e| format!("Could not create folder: {e}"))?;
    let apk_path = target_dir.join(&safe_name);
    fs::write(&apk_path, &bytes).map_err(|e| format!("Could not save APK: {e}"))?;

    Ok(MobileExportResult {
        saved: 1,
        folder: apk_path.to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    if !is_allowed_update_url(&url) {
        return Err("URL not permitted.".into());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url.trim()])
            .spawn()
            .map_err(|e| format!("Could not open browser: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(url.trim())
            .spawn()
            .map_err(|e| format!("Could not open browser: {e}"))?;
        return Ok(());
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        Err("Open this URL from the link button instead.".into())
    }
}

#[tauri::command]
fn set_discord_presence(activity: Option<discord_rpc::DiscordActivityInput>) {
    discord_rpc::set_activity(activity);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            ytdlp_status,
            get_album_cache,
            download_track,
            resolve_mobile_stream,
            cache_stream_to_file,
            save_local_track,
            clear_album_cache,
            http_get_json,
            save_export_pngs,
            save_export_pngs_mobile,
            check_for_update,
            install_windows_update,
            download_android_update,
            open_external_url,
            set_discord_presence,
        ])
        .on_window_event(|_window, event| {
            if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                discord_rpc::set_activity(None);
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tempo");
}
