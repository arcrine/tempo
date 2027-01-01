import { invoke, convertFileSrc } from '@tauri-apps/api/core';

export function isTauriApp() {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

function hydrateTauriTrack(track) {
  if (!track) return track;
  if (track.filePath && !track.url) {
    return { ...track, url: convertFileSrc(track.filePath) };
  }
  return track;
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

/**
 * Saves an array of { filename, dataUrl } PNGs.
 * In Tauri: prompts once for a folder and writes every PNG directly.
 * In browser: triggers sequential downloads.
 */
export async function saveExportPngs(files) {
  if (!files || files.length === 0) return { saved: 0 };

  if (isTauriApp()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const dir = await open({
      directory: true,
      multiple: false,
      title: 'Choose folder for exported slides',
    });
    if (!dir || Array.isArray(dir)) {
      return { cancelled: true, saved: 0 };
    }
    const payload = files.map((f) => ({
      filename: f.filename,
      base64: f.dataUrl.split(',')[1] || '',
    }));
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
