import { invoke, convertFileSrc } from '@tauri-apps/api/core';

export function isTauriApp() {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

export const APP_VERSION = '0.1.2';

/**
 * Fetches JSON via standard fetch() with timeout, falling back to Rust reqwest
 * (webpki-root-certs) inside Tauri if the WebView fetch throws (e.g. CORS/TLS/timeout).
 */
export async function fetchJsonWithFallback(url, timeoutMs = 10000) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
    if (res.status === 429) {
      throw new Error('Rate-limited by music lookup service (HTTP 429). Wait a few seconds and retry.');
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } catch (webErr) {
    if (isTauriApp()) {
      return await invoke('http_get_json', { url });
    }
    if (webErr?.name === 'AbortError') {
      throw new Error('Request timed out. Check your connection and try again.');
    }
    throw webErr;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function checkForAppUpdate() {
  if (!isTauriApp()) return null;
  try {
    return await invoke('check_for_update');
  } catch {
    return null;
  }
}

export async function installWindowsUpdate({ url, filename }) {
  if (!isTauriApp()) throw new Error('Auto-install requires the desktop app.');
  return await invoke('install_windows_update', { url, filename });
}

export async function downloadAndroidUpdate({ url, filename }) {
  if (!isTauriApp()) throw new Error('APK download requires the Android app.');
  return await invoke('download_android_update', { url, filename });
}

export async function openExternalUrl(url) {
  if (isTauriApp()) {
    try {
      await invoke('open_external_url', { url });
      return true;
    } catch {
      // Fall through to browser open on mobile
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
}

export function setDiscordPresence(activity) {
  if (!isTauriApp() || isMobileDevice()) return;
  invoke('set_discord_presence', { activity: activity || null }).catch(() => {});
}

function hydrateTauriTrack(track) {
  if (!track) return track;
  if (track.streamUrl && !track.url) {
    return { ...track, url: track.streamUrl };
  }
  if (track.filePath && !track.url) {
    return { ...track, url: convertFileSrc(track.filePath) };
  }
  return track;
}

export async function resolveMobileStream(payload) {
  if (!isTauriApp()) {
    throw new Error('Mobile stream resolver is only available inside the app.');
  }
  const result = await invoke('resolve_mobile_stream', {
    artist: payload.artist || '',
    title: payload.title || '',
    durationMs: payload.durationMs || 0,
    customUrl: payload.customUrl || null,
  });
  return hydrateTauriTrack(result);
}

export async function cacheStreamToFile(payload) {
  if (!isTauriApp()) {
    throw new Error('Stream cache is only available inside the app.');
  }
  const result = await invoke('cache_stream_to_file', {
    albumId: String(payload.albumId || ''),
    trackId: String(payload.trackId || ''),
    url: payload.url || '',
    videoTitle: payload.videoTitle || null,
    sourceUrl: payload.sourceUrl || null,
  });
  return hydrateTauriTrack(result);
}

export async function getYtDlpStatus() {
  if (isTauriApp()) {
    try {
      return await invoke('ytdlp_status');
    } catch {
      return { available: false, version: null, platform: 'unknown' };
    }
  }
  try {
    const res = await fetch('/api/ytdlp-status');
    return await res.json();
  } catch {
    return { available: false, version: null };
  }
}

export async function getAlbumCache(albumId) {
  const id = String(albumId || '');
  if (isTauriApp()) {
    try {
      const tracks = await invoke('get_album_cache', { albumId: id });
      const hydrated = {};
      for (const [trackId, info] of Object.entries(tracks || {})) {
        hydrated[trackId] = hydrateTauriTrack(info);
      }
      return hydrated;
    } catch {
      return {};
    }
  }
  try {
    const res = await fetch(`/api/album-cache?albumId=${encodeURIComponent(id)}`);
    const data = await res.json();
    return data.tracks || {};
  } catch {
    return {};
  }
}

export async function downloadTrackAudio(payload) {
  const safePayload = {
    albumId: String(payload.albumId || ''),
    trackId: String(payload.trackId || ''),
    artist: payload.artist || '',
    album: payload.album || '',
    title: payload.title || '',
    durationMs: payload.durationMs || 0,
    customUrl: payload.customUrl || null,
    force: Boolean(payload.force),
  };

  if (isTauriApp()) {
    const result = await invoke('download_track', safePayload);
    return hydrateTauriTrack(result);
  }

  const res = await fetch('/api/download-track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...safePayload,
      customUrl: safePayload.customUrl || undefined,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Download failed');
  }
  return data;
}

export async function uploadLocalTrackAudio({ albumId, trackId, file }) {
  const aId = String(albumId || '');
  const tId = String(trackId || '');

  if (isTauriApp()) {
    const buffer = await file.arrayBuffer();
    const bytes = Array.from(new Uint8Array(buffer));
    const result = await invoke('save_local_track', {
      albumId: aId,
      trackId: tId,
      filename: file.name || 'audio.mp3',
      bytes,
    });
    return hydrateTauriTrack(result);
  }

  const res = await fetch(
    `/api/upload-track?albumId=${encodeURIComponent(aId)}&trackId=${encodeURIComponent(tId)}&filename=${encodeURIComponent(file.name)}`,
    { method: 'POST', body: file }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data;
}

export async function clearAlbumAudioCache(albumId) {
  const id = String(albumId || '');
  if (!id) return;
  if (isTauriApp()) {
    await invoke('clear_album_cache', { albumId: id }).catch(() => {});
    return;
  }
  await fetch(`/api/album-cache/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
}

function isMobileDevice() {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
}

async function dataUrlToFile(dataUrl, filename) {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], filename, { type: 'image/png' });
}

/**
 * Saves an array of { filename, dataUrl } PNGs.
 * Desktop Tauri: prompts once for a folder and writes every PNG directly.
 * Mobile Tauri: tries native Share sheet, falling back to saving directly to app Downloads/Data dir.
 * Browser: tries Share sheet on mobile, or sequential downloads on desktop.
 */
export async function saveExportPngs(files) {
  if (!files || files.length === 0) return { saved: 0 };

  if (isTauriApp()) {
    const payload = files.map((f) => ({
      filename: f.filename,
      base64: f.dataUrl.split(',')[1] || '',
    }));

    // On Android/iOS, directory picker isn't supported — use native Save/Share or direct Rust save!
    if (isMobileDevice()) {
      try {
        const shareFiles = await Promise.all(files.map((f) => dataUrlToFile(f.dataUrl, f.filename)));
        if (navigator.canShare && navigator.canShare({ files: shareFiles })) {
          await navigator.share({ files: shareFiles, title: 'tempo slides' });
          return { saved: files.length, shared: true };
        }
      } catch (err) {
        if (err?.name === 'AbortError') return { cancelled: true, saved: 0 };
        // Fall through to direct Rust save
      }

      const result = await invoke('save_export_pngs_mobile', { files: payload });
      return { saved: result.saved, folder: result.folder };
    }

    const { open } = await import('@tauri-apps/plugin-dialog');
    const dir = await open({
      directory: true,
      multiple: false,
      title: 'Choose folder for exported slides',
    });
    if (!dir || Array.isArray(dir)) {
      return { cancelled: true, saved: 0 };
    }
    const count = await invoke('save_export_pngs', { folder: dir, files: payload });
    return { saved: count, folder: dir };
  }

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const link = document.createElement('a');
    link.download = f.filename;
    link.href = f.dataUrl;
    link.click();
    if (i < files.length - 1) {
      await new Promise((r) => setTimeout(r, 220));
    }
  }
  return { saved: files.length };
}
