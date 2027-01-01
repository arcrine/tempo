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
        for entry in entries.flatten() {
            let path = entry.path();
            let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
            let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
            if stem == track_id && is_audio_ext(ext) {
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
    let mut cmd = std::process::Command::new(bin);
    cmd.args(args);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.output()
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            ytdlp_status,
            get_album_cache,
            download_track,
            save_local_track,
            clear_album_cache,
            save_export_pngs,
            save_export_pngs_mobile,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tempo");
}
