import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import LyricsView from './LyricsView';
import {
  isTauriApp,
  getYtDlpStatus,
  getAlbumCache,
  downloadTrackAudio,
  resolveMobileStream,
  cacheStreamToFile,
  uploadLocalTrackAudio,
} from '../lib/audioBackend';

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function getScoreTier(score, excluded) {
  if (excluded) {
    return { cls: 'g-skip', accent: '#94a3b8', glow: 'rgba(148,163,184,0.16)', vibe: 'Skipped' };
  }
  const n = parseFloat(score) || 0;
  if (n >= 11) return { cls: 'g-11', accent: '#ffd820', glow: 'rgba(255,216,32,0.34)', vibe: 'All-timer' };
  if (n >= 9) return { cls: 'g-9', accent: '#41fffd', glow: 'rgba(65,255,253,0.28)', vibe: 'Standout' };
  if (n >= 7) return { cls: 'g-7', accent: '#ff41f8', glow: 'rgba(255,65,248,0.26)', vibe: 'Great' };
  if (n >= 5) return { cls: 'g-5', accent: '#41ff6e', glow: 'rgba(65,255,110,0.22)', vibe: 'Solid' };
  if (n >= 3) return { cls: 'g-3', accent: '#ffa800', glow: 'rgba(255,168,0,0.24)', vibe: 'Rough' };
  return { cls: 'g-1', accent: '#ff4545', glow: 'rgba(255,69,69,0.26)', vibe: 'Skip' };
}

function clampScore(val) {
  const num = parseFloat(val);
  if (Number.isNaN(num)) return 1.0;
  return Math.min(11, Math.max(1, Math.round(num * 10) / 10));
}

function safeScore(val, fallback = 5) {
  const num = parseFloat(val);
  return Number.isFinite(num) ? num : fallback;
}

function artworkFallbackHandler(fallbacks) {
  return (e) => {
    const img = e.currentTarget;
    const step = parseInt(img.dataset.fbStep || '0', 10);
    if (step < fallbacks.length && fallbacks[step]) {
      img.dataset.fbStep = String(step + 1);
      img.src = fallbacks[step];
    }
  };
}

const Icons = {
  Play: ({ size = 24 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14Z" />
    </svg>
  ),
  Pause: ({ size = 24 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6" y="4.5" width="4.5" height="15" rx="1.4" />
      <rect x="13.5" y="4.5" width="4.5" height="15" rx="1.4" />
    </svg>
  ),
  Prev: ({ size = 22 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="5" y="5" width="2.6" height="14" rx="1" />
      <path d="M18.5 5.6v12.8a1 1 0 0 1-1.55.83l-9.2-6.4a1 1 0 0 1 0-1.66l9.2-6.4a1 1 0 0 1 1.55.83Z" />
    </svg>
  ),
  Next: ({ size = 22 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="16.4" y="5" width="2.6" height="14" rx="1" />
      <path d="M5.5 5.6v12.8a1 1 0 0 0 1.55.83l9.2-6.4a1 1 0 0 0 0-1.66l-9.2-6.4a1 1 0 0 0-1.55.83Z" />
    </svg>
  ),
  Loop: () => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m17 2 4 4-4 4" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <path d="m7 22-4-4 4-4" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </svg>
  ),
  Volume: ({ muted }) =>
    muted ? (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M11 5 6 9H2v6h4l5 4V5Z" />
        <line x1="22" y1="9" x2="16" y2="15" />
        <line x1="16" y1="9" x2="22" y2="15" />
      </svg>
    ) : (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M11 5 6 9H2v6h4l5 4V5Z" />
        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
        <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
      </svg>
    ),
  Check: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  ),
  Upload: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </svg>
  ),
  Refresh: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="23 4 23 10 17 10" />
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
    </svg>
  ),
  Link: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  ),
  Sliders: () => (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="4" y1="21" x2="4" y2="14" />
      <line x1="4" y1="10" x2="4" y2="3" />
      <line x1="12" y1="21" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12" y2="3" />
      <line x1="20" y1="21" x2="20" y2="16" />
      <line x1="20" y1="12" x2="20" y2="3" />
      <line x1="1" y1="14" x2="7" y2="14" />
      <line x1="9" y1="8" x2="15" y2="8" />
      <line x1="17" y1="16" x2="23" y2="16" />
    </svg>
  ),
};

export default function ListeningRoom({
  selectedAlbum,
  trackData,
  updateTrackData,
  toggleTrackProperty,
  customGenres,
  setCustomGenres,
  scratchpad,
  setScratchpad,
  cachedAudio,
  setCachedAudio,
  onStartRanking,
  onPresenceChange,
}) {
  const tracks = useMemo(() => selectedAlbum.tracks?.items || [], [selectedAlbum.tracks?.items]);
  const albumId = selectedAlbum.id;
  const artistName = selectedAlbum.artists?.[0]?.name || 'Unknown Artist';
  const coverObj = selectedAlbum.images?.[0] || {};
  const coverUrl = coverObj.url600 || coverObj.url || '';
  const coverThumbUrl = coverObj.url400 || coverObj.url100 || coverUrl;
  const coverFallbacks = [coverObj.url600, coverObj.url100].filter(Boolean);
  const onCoverError = artworkFallbackHandler(coverFallbacks);

  const [selectedTrackId, setSelectedTrackId] = useState(tracks[0]?.id || null);
  const [playingTrackId, setPlayingTrackId] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [loopTrack, setLoopTrack] = useState(false);

  const [mobileTab, setMobileTab] = useState('now'); // 'now' | 'lyrics' | 'queue' | 'notes'
  const [desktopShowLyrics, setDesktopShowLyrics] = useState(false);
  const [ytdlpStatus, setYtdlpStatus] = useState({ checked: false, available: false, version: null });
  const [cacheLoaded, setCacheLoaded] = useState(false);
  const [downloadingIds, setDownloadingIds] = useState({});
  const [downloadErrors, setDownloadErrors] = useState({});
  const [showReplacePanel, setShowReplacePanel] = useState(false);
  const [customUrlInput, setCustomUrlInput] = useState('');

  const audioRef = useRef(null);
  const fileInputRef = useRef(null);
  const pendingAutoPlayRef = useRef(null);
  const inFlightRef = useRef(new Set());
  const cachedAudioRef = useRef(cachedAudio);
  const trackDataRef = useRef(trackData);
  const downloadErrorsRef = useRef(downloadErrors);
  const activeAlbumIdRef = useRef(albumId);
  const fallbackAttemptedRef = useRef(new Set());
  const bufferingTimerRef = useRef(null);

  const clearBufferingTimer = useCallback(() => {
    if (bufferingTimerRef.current) {
      clearTimeout(bufferingTimerRef.current);
      bufferingTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    cachedAudioRef.current = cachedAudio;
  }, [cachedAudio]);

  useEffect(() => {
    trackDataRef.current = trackData;
  }, [trackData]);

  useEffect(() => {
    downloadErrorsRef.current = downloadErrors;
  }, [downloadErrors]);

  // Check yt-dlp availability & load existing cached tracks on mount / album change
  useEffect(() => {
    let active = true;
    activeAlbumIdRef.current = albumId;
    clearBufferingTimer();
    fallbackAttemptedRef.current.clear();
    inFlightRef.current.clear();
    pendingAutoPlayRef.current = null;
    setCacheLoaded(false);
    setSelectedTrackId(tracks[0]?.id || null);
    setPlayingTrackId(null);
    setIsPlaying(false);
    setIsBuffering(false);
    setCurrentTime(0);
    setDuration(0);
    setDownloadingIds({});
    setDownloadErrors({});
    setMobileTab('now');

    getYtDlpStatus()
      .then((data) => {
        if (active) setYtdlpStatus({ checked: true, available: !!data.available, version: data.version || null });
      })
      .catch(() => {
        if (active) setYtdlpStatus({ checked: true, available: false, version: null });
      });

    getAlbumCache(albumId)
      .then((cachedTracks) => {
        if (active) {
          if (cachedTracks && Object.keys(cachedTracks).length > 0) {
            setCachedAudio((prev) => ({ ...prev, ...cachedTracks }));
          }
          setCacheLoaded(true);
        }
      })
      .catch(() => {
        if (active) setCacheLoaded(true);
      });

    return () => {
      active = false;
      clearBufferingTimer();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [albumId]);

  useEffect(() => {
    if (!audioRef.current) return;
    audioRef.current.volume = isMuted ? 0 : volume;
    audioRef.current.loop = loopTrack;
  }, [volume, isMuted, loopTrack]);

  useEffect(() => {
    setShowReplacePanel(false);
    setCustomUrlInput('');
  }, [selectedTrackId]);

  const fallbackToCachedFileOrPreview = useCallback(
    async (trackId, reason) => {
      clearBufferingTimer();
      const track = tracks.find((t) => t.id === trackId);
      const current = cachedAudioRef.current[trackId];

      // Prevent infinite retry loops
      if (fallbackAttemptedRef.current.has(trackId)) {
        setIsBuffering(false);
        setIsPlaying(false);
        setDownloadErrors((prev) => ({ ...prev, [trackId]: reason || 'Audio playback failed.' }));
        return;
      }
      fallbackAttemptedRef.current.add(trackId);

      // Step 1: if direct stream URL stalled/failed on mobile WebView, download it in Rust and play locally
      if (isTauriApp() && current?.streamUrl && current.sourceType !== 'stream-cached') {
        setIsBuffering(true);
        setDownloadErrors((prev) => ({ ...prev, [trackId]: 'Buffering full track locally...' }));
        try {
          const cached = await cacheStreamToFile({
            albumId,
            trackId,
            url: current.streamUrl,
            videoTitle: current.videoTitle,
            sourceUrl: current.sourceUrl,
          });
          setCachedAudio((prev) => ({ ...prev, [trackId]: cached }));
          setDownloadErrors((prev) => {
            const next = { ...prev };
            delete next[trackId];
            return next;
          });
          const audio = audioRef.current;
          if (audio) {
            audio.src = cached.url;
            audio.dataset.trackUrl = cached.url;
            await audio.play().catch(() => {});
          }
          return;
        } catch (err) {
          setDownloadErrors((prev) => ({ ...prev, [trackId]: err?.message || 'Could not cache track.' }));
        }
      }

      // Step 2: fall back to 30s preview so user always gets audio feedback
      if (track?.preview_url && current?.url !== track.preview_url) {
        const previewObj = { url: track.preview_url, sourceType: 'preview', videoTitle: '30s preview' };
        setCachedAudio((prev) => ({ ...prev, [trackId]: previewObj }));
        const audio = audioRef.current;
        if (audio) {
          audio.src = track.preview_url;
          audio.dataset.trackUrl = track.preview_url;
          audio.play().catch(() => {
            setIsBuffering(false);
            setIsPlaying(false);
          });
        }
        return;
      }

      setIsBuffering(false);
      setIsPlaying(false);
      setDownloadErrors((prev) => ({ ...prev, [trackId]: reason || 'Audio playback failed.' }));
    },
    [albumId, tracks, setCachedAudio, clearBufferingTimer]
  );

  const loadAndPlay = useCallback((trackId, url) => {
    const audio = audioRef.current;
    if (!audio || !url) return;
    clearBufferingTimer();
    setPlayingTrackId(trackId);
    setSelectedTrackId(trackId);
    if (audio.dataset.trackUrl !== url) {
      audio.src = url;
      audio.dataset.trackUrl = url;
      setCurrentTime(0);
      setDuration(0);
    }
    setIsBuffering(true);

    // 10s watchdog so mobile WebView never spins endlessly
    bufferingTimerRef.current = setTimeout(() => {
      if (audio.paused || audio.readyState < 2) {
        fallbackToCachedFileOrPreview(trackId, 'Stream timed out.');
      }
    }, 10_000);

    audio
      .play()
      .then(() => {
        clearBufferingTimer();
        setIsPlaying(true);
        setIsBuffering(false);
      })
      .catch((err) => {
        clearBufferingTimer();
        setIsPlaying(false);
        setIsBuffering(false);
        if (err?.name === 'NotAllowedError') {
          setDownloadErrors((prev) => ({ ...prev, [trackId]: 'Ready — tap Play to start audio.' }));
        } else {
          fallbackToCachedFileOrPreview(trackId, err?.message || 'Could not start playback.');
        }
      });
  }, [clearBufferingTimer, fallbackToCachedFileOrPreview]);

  const isMobilePlatform =
    ytdlpStatus.platform === 'mobile' ||
    (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || ''));

  const downloadTrack = useCallback(
    async (track, { customUrl = null, force = false, autoPlayAfter = false } = {}) => {
      if (!track) return null;
      const trackId = track.id;

      if (autoPlayAfter) {
        pendingAutoPlayRef.current = trackId;
      }

      if (!force && !customUrl && inFlightRef.current.has(trackId)) {
        return null;
      }

      inFlightRef.current.add(trackId);
      setDownloadingIds((prev) => ({ ...prev, [trackId]: true }));
      setDownloadErrors((prev) => {
        const next = { ...prev };
        delete next[trackId];
        return next;
      });

      try {
        const useMobileStream = isTauriApp() && !ytdlpStatus.available;
        const data = useMobileStream
          ? await resolveMobileStream({
              artist: artistName,
              title: track.name,
              durationMs: track.duration_ms,
              customUrl: customUrl || null,
            })
          : await downloadTrackAudio({
              albumId,
              trackId,
              artist: artistName,
              album: selectedAlbum.name,
              title: track.name,
              durationMs: track.duration_ms,
              customUrl: customUrl || null,
              force,
            });

        if (activeAlbumIdRef.current !== albumId) return null;
        setCachedAudio((prev) => ({ ...prev, [trackId]: data }));

        if (pendingAutoPlayRef.current === trackId) {
          pendingAutoPlayRef.current = null;
          loadAndPlay(trackId, data.url);
        }
        return data;
      } catch (err) {
        if (activeAlbumIdRef.current !== albumId) return null;
        // Fallback to 30s preview if mobile full-stream lookup fails and no customUrl was requested
        if (isTauriApp() && !customUrl && track.preview_url) {
          const fallback = { url: track.preview_url, sourceType: 'preview', videoTitle: '30s preview (stream unavailable)' };
          setCachedAudio((prev) => ({ ...prev, [trackId]: fallback }));
          if (pendingAutoPlayRef.current === trackId) {
            pendingAutoPlayRef.current = null;
            loadAndPlay(trackId, track.preview_url);
          }
          return fallback;
        }
        setDownloadErrors((prev) => ({ ...prev, [trackId]: err.message || 'Download failed' }));
        if (pendingAutoPlayRef.current === trackId) {
          pendingAutoPlayRef.current = null;
        }
        return null;
      } finally {
        if (activeAlbumIdRef.current === albumId) {
          inFlightRef.current.delete(trackId);
          setDownloadingIds((prev) => {
            const next = { ...prev };
            delete next[trackId];
            return next;
          });
        }
      }
    },
    [albumId, artistName, selectedAlbum.name, setCachedAudio, loadAndPlay, ytdlpStatus.available]
  );

  // Automatically prefetch current track + next 2 queued tracks in the background (desktop yt-dlp & mobile stream resolver)
  useEffect(() => {
    const canFetch = ytdlpStatus.available || isTauriApp();
    if (!cacheLoaded || !ytdlpStatus.checked || !canFetch || tracks.length === 0) return;

    const anchorId = playingTrackId || selectedTrackId || tracks[0].id;
    const anchorIdx = Math.max(
      0,
      tracks.findIndex((t) => t.id === anchorId)
    );

    const targets = [];
    for (let i = anchorIdx; i < tracks.length && targets.length < 3; i++) {
      const t = tracks[i];
      if (trackDataRef.current[t.id]?.excluded) continue;
      if (!cachedAudioRef.current[t.id] && !inFlightRef.current.has(t.id) && !downloadErrorsRef.current[t.id]) {
        targets.push(t);
      }
    }

    if (targets.length === 0) return;

    let cancelled = false;
    (async () => {
      for (const t of targets) {
        if (cancelled || activeAlbumIdRef.current !== albumId) break;
        await downloadTrack(t);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [cacheLoaded, ytdlpStatus.checked, ytdlpStatus.available, albumId, playingTrackId, selectedTrackId, tracks, downloadTrack]);

  const stopPlayback = useCallback(() => {
    clearBufferingTimer();
    const audio = audioRef.current;
    pendingAutoPlayRef.current = null;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
      audio.removeAttribute('src');
      audio.dataset.trackUrl = '';
    }
    setIsPlaying(false);
    setIsBuffering(false);
    setCurrentTime(0);
    setDuration(0);
    setPlayingTrackId(null);
  }, [clearBufferingTimer]);

  const handleTrackPlayToggle = useCallback(
    async (track) => {
      if (!track) return;
      const audio = audioRef.current;

      if (playingTrackId === track.id && audio && (cachedAudio[track.id] || (!ytdlpStatus.available && track.preview_url))) {
        if (isPlaying) {
          audio.pause();
          setIsPlaying(false);
        } else {
          setSelectedTrackId(track.id);
          audio.play().then(() => setIsPlaying(true)).catch(() => {});
        }
        return;
      }

      // Stop previous track cleanly before loading or fetching the next one
      if (playingTrackId && playingTrackId !== track.id) {
        stopPlayback();
      }

      setSelectedTrackId(track.id);

      if (cachedAudio[track.id]?.url) {
        loadAndPlay(track.id, cachedAudio[track.id].url);
        return;
      }

      // Desktop yt-dlp OR mobile full-length Rust stream resolver (InnerTube + Piped fallback)
      if (ytdlpStatus.available || isTauriApp()) {
        await downloadTrack(track, { autoPlayAfter: true });
      } else if (track.preview_url) {
        loadAndPlay(track.id, track.preview_url);
      } else {
        setDownloadErrors((prev) => ({
          ...prev,
          [track.id]: 'No preview available for this track. Attach a local file in Audio Options.',
        }));
      }
    },
    [playingTrackId, isPlaying, cachedAudio, stopPlayback, loadAndPlay, ytdlpStatus.available, downloadTrack]
  );

  // Switch selected track from the review Prev/Next buttons: stops old audio cleanly (and plays new one if audio was active)
  const handleSelectTrackFromNav = useCallback(
    (nextTrack) => {
      if (!nextTrack) return;
      if (isPlaying || playingTrackId) {
        handleTrackPlayToggle(nextTrack);
      } else {
        setSelectedTrackId(nextTrack.id);
      }
    },
    [isPlaying, playingTrackId, handleTrackPlayToggle]
  );

  const handleLocalFileUpload = async (track, file) => {
    if (!track || !file) return;
    setDownloadingIds((prev) => ({ ...prev, [track.id]: true }));
    setDownloadErrors((prev) => {
      const next = { ...prev };
      delete next[track.id];
      return next;
    });
    try {
      const data = await uploadLocalTrackAudio({ albumId, trackId: track.id, file });
      setCachedAudio((prev) => ({ ...prev, [track.id]: data }));
      loadAndPlay(track.id, data.url);
    } catch (err) {
      setDownloadErrors((prev) => ({ ...prev, [track.id]: err.message || 'Upload failed' }));
    } finally {
      setDownloadingIds((prev) => {
        const next = { ...prev };
        delete next[track.id];
        return next;
      });
    }
  };

  const handleStepTrack = useCallback(
    (delta) => {
      const baseId = playingTrackId || selectedTrackId;
      const idx = tracks.findIndex((t) => t.id === baseId);
      if (idx === -1) return;
      const nextIdx = (idx + delta + tracks.length) % tracks.length;
      handleTrackPlayToggle(tracks[nextIdx]);
    },
    [tracks, playingTrackId, selectedTrackId, handleTrackPlayToggle]
  );

  const handleEnded = useCallback(() => {
    setIsPlaying(false);
    if (loopTrack || !autoAdvance || !playingTrackId) return;

    const currentIdx = tracks.findIndex((t) => t.id === playingTrackId);
    for (let i = currentIdx + 1; i < tracks.length; i++) {
      if (!trackData[tracks[i].id]?.excluded) {
        handleTrackPlayToggle(tracks[i]);
        return;
      }
    }
  }, [loopTrack, autoAdvance, playingTrackId, tracks, trackData, handleTrackPlayToggle]);

  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = e.target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        const target = tracks.find((t) => t.id === (playingTrackId || selectedTrackId)) || tracks[0];
        handleTrackPlayToggle(target);
      } else if (e.code === 'ArrowRight' && e.shiftKey) {
        e.preventDefault();
        handleStepTrack(1);
      } else if (e.code === 'ArrowLeft' && e.shiftKey) {
        e.preventDefault();
        handleStepTrack(-1);
      } else if (e.code === 'ArrowRight' && audioRef.current) {
        e.preventDefault();
        audioRef.current.currentTime = Math.min(audioRef.current.duration || 0, audioRef.current.currentTime + 5);
      } else if (e.code === 'ArrowLeft' && audioRef.current) {
        e.preventDefault();
        audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - 5);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tracks, playingTrackId, selectedTrackId, handleTrackPlayToggle, handleStepTrack]);

  const activeTrackIndex = Math.max(
    0,
    tracks.findIndex((t) => t.id === selectedTrackId)
  );
  const activeTrack = tracks[activeTrackIndex];
  const activeMeta = activeTrack ? trackData[activeTrack.id] || {} : {};
  const activeCache = activeTrack ? cachedAudio[activeTrack.id] : null;
  const activeHasPreview = !ytdlpStatus.available && Boolean(activeTrack?.preview_url);
  const activeDownloading = activeTrack ? !!downloadingIds[activeTrack.id] : false;
  const activeError = activeTrack ? downloadErrors[activeTrack.id] : null;
  const activeTier = getScoreTier(activeMeta.score ?? 5, activeMeta.excluded);

  const playingTrack = tracks.find((t) => t.id === playingTrackId) || activeTrack;
  const cachedCount = tracks.filter((t) => !!cachedAudio[t.id]).length;
  const downloadingCount = Object.keys(downloadingIds).length;
  const isAnyDownloading = downloadingCount > 0;
  const cacheProgressPct = tracks.length > 0 ? Math.round((cachedCount / tracks.length) * 100) : 0;
  const activeTrackCount = tracks.filter((t) => !trackData[t.id]?.excluded).length;
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  // Report playback state changes to parent for Discord Rich Presence (coalesced, no per-tick spam)
  const lastSeekReportRef = useRef(0);
  useEffect(() => {
    if (!onPresenceChange) return;
    const t = playingTrack || activeTrack;
    onPresenceChange({
      trackName: t?.name || selectedAlbum.name,
      isPlaying,
      currentTime: audioRef.current?.currentTime || 0,
      duration: duration || (t?.duration_ms || 0) / 1000,
    });
  }, [onPresenceChange, playingTrack, activeTrack, isPlaying, duration, selectedAlbum.name]);

  const reportSeek = useCallback((sec) => {
    if (!onPresenceChange || !isPlaying) return;
    const now = Date.now();
    if (now - lastSeekReportRef.current < 800) return;
    lastSeekReportRef.current = now;
    const t = playingTrack || activeTrack;
    onPresenceChange({
      trackName: t?.name || selectedAlbum.name,
      isPlaying: true,
      currentTime: sec,
      duration: duration || (t?.duration_ms || 0) / 1000,
    });
  }, [onPresenceChange, isPlaying, playingTrack, activeTrack, duration, selectedAlbum.name]);

  return (
    <div
      className={`listening-room mobile-tab-${mobileTab}`}
      style={{ '--tier-accent': activeTier.accent, '--tier-glow': activeTier.glow }}
    >
      {/* Full-bleed ambient album backdrop */}
      <div className="lr-ambient-bg" style={{ backgroundImage: `url(${coverThumbUrl})` }} aria-hidden="true" />

      <audio
        ref={audioRef}
        preload="metadata"
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
        onWaiting={() => setIsBuffering(true)}
        onCanPlay={() => {
          clearBufferingTimer();
          setIsBuffering(false);
        }}
        onPlaying={() => {
          clearBufferingTimer();
          setIsPlaying(true);
          setIsBuffering(false);
        }}
        onPause={() => setIsPlaying(false)}
        onEnded={handleEnded}
        onError={(e) => {
          const code = e.currentTarget?.error?.code;
          const reason =
            code === 2
              ? 'Network error loading audio stream.'
              : code === 3
                ? 'Audio decode error.'
                : code === 4
                  ? 'Audio format/source not supported.'
                  : 'Audio failed to load.';
          if (playingTrackId) {
            fallbackToCachedFileOrPreview(playingTrackId, reason);
          } else {
            clearBufferingTimer();
            setIsPlaying(false);
            setIsBuffering(false);
          }
        }}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.m4a,.mp3,.webm,.ogg,.opus,.wav,.flac"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && activeTrack) handleLocalFileUpload(activeTrack, file);
          e.target.value = '';
        }}
      />

      {/* MOBILE TOP BAR (Spotify-style minimal switcher) */}
      <div className="lr-mobile-topbar">
        <div className="lr-mobile-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'now'}
            className={`lr-mobile-tab ${mobileTab === 'now' ? 'is-active' : ''}`}
            onClick={() => setMobileTab('now')}
          >
            Playing
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'lyrics'}
            className={`lr-mobile-tab ${mobileTab === 'lyrics' ? 'is-active' : ''}`}
            onClick={() => setMobileTab('lyrics')}
          >
            Lyrics
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'queue'}
            className={`lr-mobile-tab ${mobileTab === 'queue' ? 'is-active' : ''}`}
            onClick={() => setMobileTab('queue')}
          >
            Queue
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'notes'}
            className={`lr-mobile-tab ${mobileTab === 'notes' ? 'is-active' : ''}`}
            onClick={() => setMobileTab('notes')}
          >
            Notes{scratchpad.trim() ? ' •' : ''}
          </button>
        </div>
        {isAnyDownloading && (
          <div className="lr-mobile-fetch-strip">
            <div className="lr-hero-progress-fill" style={{ width: `${Math.max(12, cacheProgressPct)}%` }} />
          </div>
        )}
      </div>

      {/* DESKTOP ALBUM HERO (compact on desktop, hidden on mobile Playing tab for clean Spotify feel) */}
      <div className="lr-hero">
        <div className="lr-hero-glow" style={{ backgroundImage: `url(${coverThumbUrl})` }} />
        <div className="lr-hero-inner">
          <img src={coverThumbUrl} onError={onCoverError} alt={selectedAlbum.name} className={`lr-hero-cover ${isPlaying ? 'is-vibing' : ''}`} />
          <div className="lr-hero-info">
            <div className="lr-hero-eyebrow">
              <span>{selectedAlbum.release_date?.substring(0, 4)}</span>
              <span>•</span>
              <span>{selectedAlbum.total_tracks} tracks</span>
              <span>•</span>
              <span>{selectedAlbum.totalMinutes} min</span>
              <span
                className={
                  isAnyDownloading
                    ? 'lr-pill-loading'
                    : cachedCount === tracks.length && tracks.length > 0
                      ? 'lr-pill-ok'
                      : 'lr-pill-muted'
                }
              >
                {isAnyDownloading ? (
                  <>
                    <span className="lr-mini-bars" aria-hidden="true"><i /><i /><i /></span>
                    <span>Fetching {cachedCount}/{tracks.length}</span>
                  </>
                ) : (
                  `${cachedCount}/${tracks.length} ready`
                )}
              </span>
            </div>
            <h1 className="lr-hero-title">{selectedAlbum.name}</h1>
            <p className="lr-hero-artist">{artistName}</p>

            <div className="lr-genre-field">
              <label htmlFor="genre-input">GENRES</label>
              <input
                id="genre-input"
                type="text"
                value={customGenres}
                onChange={(e) => setCustomGenres(e.target.value)}
                placeholder="Add genres..."
              />
            </div>

            {ytdlpStatus.checked && !ytdlpStatus.available && !isMobilePlatform && (
              <div className="lr-warning-banner">
                `yt-dlp` wasn&apos;t found on PATH. Playing 30s previews or local files.
              </div>
            )}
          </div>
        </div>
        {isAnyDownloading && (
          <div className="lr-hero-progress" aria-label={`Downloading album ${cacheProgressPct}%`}>
            <div className="lr-hero-progress-fill" style={{ width: `${Math.max(8, cacheProgressPct)}%` }} />
          </div>
        )}
      </div>

      {/* MAIN WORKSPACE */}
      <div className={`lr-workspace tab-${mobileTab}`}>
        {/* LEFT: QUEUE */}
        <div className="lr-tracklist-card">
          <div className="lr-card-header">
            <span>QUEUE</span>
            <span className="lr-muted-sm">{activeTrackCount} active</span>
          </div>
          <div className="lr-tracklist">
            {tracks.map((track, idx) => {
              const td = trackData[track.id] || {};
              const tier = getScoreTier(td.score, td.excluded);
              const isSelected = track.id === activeTrack?.id;
              const isThisPlaying = track.id === playingTrackId && isPlaying;
              const isCached = !!cachedAudio[track.id];
              const isDownloading = !!downloadingIds[track.id];
              const hasError = !!downloadErrors[track.id];

              return (
                <div
                  key={track.id}
                  className={`lr-track-row ${isSelected ? 'is-selected' : ''} ${td.excluded ? 'is-excluded' : ''}`}
                  onClick={() => {
                    setSelectedTrackId(track.id);
                    setMobileTab('now');
                  }}
                >
                  <button
                    type="button"
                    className="lr-track-play-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleTrackPlayToggle(track);
                    }}
                    title={isThisPlaying ? 'Pause' : isCached ? 'Play' : 'Download & Play'}
                  >
                    {isDownloading ? (
                      <span className="lr-spinner" />
                    ) : isThisPlaying ? (
                      <span className="lr-eq" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                    ) : (
                      <>
                        <span className="lr-track-num">{idx + 1}</span>
                        <span className="lr-track-hover-play">
                          <Icons.Play size={16} />
                        </span>
                      </>
                    )}
                  </button>

                  <div className="lr-track-main">
                    <div className="lr-track-name">{track.name}</div>
                    <div className="lr-track-sub">
                      <span>{formatTime((track.duration_ms || 0) / 1000)}</span>
                      {td.best && <span title="Best">👑</span>}
                      {td.underrated && <span title="Underrated">🌟</span>}
                      {td.nowPlaying && <span title="Now Playing">🎶</span>}
                      {td.thought && <span className="lr-track-has-note">• note</span>}
                    </div>
                  </div>

                  <div className="lr-track-right">
                    {isDownloading ? (
                      <span className="lr-status-dot is-loading" title="Fetching..." />
                    ) : hasError ? (
                      <span className="lr-status-dot is-error" title={downloadErrors[track.id]} />
                    ) : isCached ? (
                      <span className="lr-status-cached" title="Ready">
                        <Icons.Check />
                      </span>
                    ) : (
                      <span className="lr-status-dot" title="In queue" />
                    )}
                    <span className={`lr-track-score ${tier.cls}`}>
                      {td.excluded ? 'SKIP' : safeScore(td.score, 5).toFixed(1)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT: SPOTIFY-STYLE NOW PLAYING STAGE + REVIEW + NOTES */}
        <div className="lr-side-column">
          {activeTrack && (
            <div className="lr-review-card">
              <div className="lr-stage-glow" />

              {/* MOBILE-FOCUSED SPOTIFY NOW PLAYING ARTWORK */}
              <div className="lr-mobile-now-art-wrap">
                <div className="lr-mobile-album-caption">
                  <span>{selectedAlbum.name}</span>
                  <span className="lr-mobile-track-pos">
                    {activeTrackIndex + 1} / {tracks.length}
                  </span>
                </div>
                <img
                  src={coverUrl}
                  onError={onCoverError}
                  alt={selectedAlbum.name}
                  className={`lr-mobile-now-art ${playingTrackId === activeTrack.id && isPlaying ? 'is-playing' : ''}`}
                />
              </div>

              {/* TRACK TITLE ROW */}
              <div className="lr-review-header">
                <div className="lr-stage-art-wrap">
                  <img
                    src={coverThumbUrl}
                    onError={onCoverError}
                    alt=""
                    className={`lr-stage-art ${playingTrackId === activeTrack.id && isPlaying ? 'is-playing' : ''}`}
                  />
                </div>
                <div className="lr-stage-title-wrap">
                  <span className="lr-review-kicker">
                    TRACK {activeTrackIndex + 1} / {tracks.length} • {formatTime((activeTrack.duration_ms || 0) / 1000)}
                  </span>
                  <h2 className="lr-review-title">{activeTrack.name}</h2>
                  <p className="lr-stage-artist">{artistName}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleTrackPlayToggle(activeTrack)}
                  className="lr-big-play-btn lr-desktop-play-btn"
                  title={playingTrackId === activeTrack.id && isPlaying ? 'Pause' : 'Play'}
                >
                  {activeDownloading ? (
                    <span className="lr-spinner lr-spinner-dark" />
                  ) : playingTrackId === activeTrack.id && isPlaying ? (
                    <Icons.Pause size={24} />
                  ) : (
                    <Icons.Play size={24} />
                  )}
                </button>
                <button
                  type="button"
                  className="lr-source-icon-btn"
                  onClick={() => setShowReplacePanel((v) => !v)}
                  title="Audio source options"
                >
                  <Icons.Sliders />
                </button>
              </div>

              {/* INLINE MOBILE SEEK + TRANSPORT (just like Spotify's Now Playing screen!) */}
              <div className="lr-mobile-transport">
                <div className="lr-seek-row">
                  <div className="lr-seek-track-wrap">
                    <div className="lr-seek-fill" style={{ width: `${progressPct}%` }} />
                    <input
                      type="range"
                      min="0"
                      max={duration || 0}
                      step="0.1"
                      value={Math.min(currentTime, duration || 0)}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        setCurrentTime(val);
                        if (audioRef.current) audioRef.current.currentTime = val;
                        reportSeek(val);
                      }}
                      disabled={!duration}
                      className="lr-seek-input"
                      aria-label="Seek track position"
                    />
                  </div>
                </div>
                <div className="lr-mobile-time-row">
                  <span>{formatTime(currentTime)}</span>
                  <span className="lr-mobile-state-text">
                    {activeDownloading ? 'Fetching audio…' : activeError ? 'Error' : activeCache ? 'Ready' : activeHasPreview ? '30s preview' : ''}
                  </span>
                  <span>{formatTime(duration || (activeTrack?.duration_ms || 0) / 1000)}</span>
                </div>

                <div className="lr-mobile-controls">
                  <button
                    type="button"
                    className={`lr-ctrl-btn ${autoAdvance ? 'is-active' : ''}`}
                    onClick={() => setAutoAdvance((v) => !v)}
                    title="Autoplay next track"
                  >
                    AUTO
                  </button>
                  <button type="button" className="lr-ctrl-btn" onClick={() => handleStepTrack(-1)} title="Previous">
                    <Icons.Prev size={28} />
                  </button>
                  <button
                    type="button"
                    className="lr-mobile-play-circle"
                    onClick={() => handleTrackPlayToggle(activeTrack)}
                    title={isPlaying ? 'Pause' : 'Play'}
                  >
                    {activeDownloading || (playingTrackId === activeTrack.id && isBuffering) ? (
                      <span className="lr-spinner lr-spinner-dark" />
                    ) : playingTrackId === activeTrack.id && isPlaying ? (
                      <Icons.Pause size={28} />
                    ) : (
                      <Icons.Play size={28} />
                    )}
                  </button>
                  <button type="button" className="lr-ctrl-btn" onClick={() => handleStepTrack(1)} title="Next">
                    <Icons.Next size={28} />
                  </button>
                  <button
                    type="button"
                    className={`lr-ctrl-btn ${loopTrack ? 'is-active' : ''}`}
                    onClick={() => setLoopTrack((v) => !v)}
                    title="Loop track"
                  >
                    <Icons.Loop />
                  </button>
                </div>
              </div>

              {/* SOURCE STATUS BAR (shown on desktop or when loading/error) */}
              <div className={`lr-source-bar ${activeDownloading ? 'is-loading' : ''} ${!activeDownloading && !activeError ? 'is-desktop-only' : ''}`}>
                <div className="lr-source-info">
                  {activeDownloading ? (
                    <span className="lr-source-text lr-source-loading">
                      <span className="lr-spinner lr-spinner-sm" />
                      <span>Downloading</span>
                      <span className="lr-dots" aria-hidden="true"><i /><i /><i /></span>
                    </span>
                  ) : activeCache ? (
                    <span className="lr-source-text" title={activeCache.videoTitle || activeCache.sourceUrl || ''}>
                      <span className="lr-source-badge">
                        {activeCache.sourceType === 'local'
                          ? 'LOCAL'
                          : activeCache.sourceType === 'custom'
                            ? 'CUSTOM'
                            : activeCache.sourceType === 'stream'
                              ? 'STREAM'
                              : activeCache.sourceType === 'preview'
                                ? 'PREVIEW'
                                : 'READY'}
                      </span>
                      <span className="lr-source-title">{activeCache.videoTitle || 'Cached & ready to play'}</span>
                    </span>
                  ) : activeError ? (
                    <span className="lr-source-error">{activeError}</span>
                  ) : !ytdlpStatus.available && !isTauriApp() && activeTrack.preview_url ? (
                    <span className="lr-source-text">
                      <span className="lr-source-badge">PREVIEW</span>
                      <span className="lr-source-title">30s preview ready (or upload a local file)</span>
                    </span>
                  ) : (
                    <span className="lr-source-text is-muted">
                      {isTauriApp() ? 'Queued — press Play to stream' : 'Attach a local file in Options'}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  className="lr-text-btn"
                  onClick={() => setShowReplacePanel((v) => !v)}
                >
                  {showReplacePanel ? 'Close' : activeCache ? 'Wrong audio?' : 'Options'}
                </button>
              </div>

              {showReplacePanel && (
                <div className="lr-replace-panel">
                  <div className="lr-replace-url-row">
                    <input
                      type="text"
                      value={customUrlInput}
                      onChange={(e) => setCustomUrlInput(e.target.value)}
                      placeholder="Paste YouTube or audio URL..."
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && customUrlInput.trim()) {
                          downloadTrack(activeTrack, { customUrl: customUrlInput.trim(), autoPlayAfter: true });
                          setShowReplacePanel(false);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={!customUrlInput.trim() || activeDownloading || (!ytdlpStatus.available && !isTauriApp())}
                      onClick={() => {
                        downloadTrack(activeTrack, { customUrl: customUrlInput.trim(), autoPlayAfter: true });
                        setShowReplacePanel(false);
                      }}
                    >
                      <Icons.Link /> Use URL
                    </button>
                  </div>
                  <div className="lr-replace-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Icons.Upload /> Upload Local File
                    </button>
                    {ytdlpStatus.available && !isMobilePlatform && (
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={activeDownloading}
                        onClick={() => {
                          downloadTrack(activeTrack, { force: true, autoPlayAfter: true });
                          setShowReplacePanel(false);
                        }}
                      >
                        <Icons.Refresh /> Retry Auto Match
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* DESKTOP RATE / LYRICS SWITCHER */}
              <div className="lr-desktop-mode-row">
                <button
                  type="button"
                  className={`lr-mode-pill ${!desktopShowLyrics ? 'is-active' : ''}`}
                  onClick={() => setDesktopShowLyrics(false)}
                >
                  Rate
                </button>
                <button
                  type="button"
                  className={`lr-mode-pill ${desktopShowLyrics ? 'is-active' : ''}`}
                  onClick={() => setDesktopShowLyrics(true)}
                >
                  Lyrics
                </button>
              </div>

              {desktopShowLyrics && (
                <div className="lr-lyrics-panel lr-desktop-lyrics-wrap">
                  <LyricsView
                    artist={artistName}
                    album={selectedAlbum.name}
                    title={activeTrack.name}
                    durationMs={activeTrack.duration_ms}
                    currentTime={currentTime}
                    isCurrentTrackPlaying={playingTrackId === activeTrack.id}
                    onSeek={(t) => {
                      if (playingTrackId === activeTrack.id && audioRef.current) {
                        audioRef.current.currentTime = t;
                        setCurrentTime(t);
                      }
                    }}
                  />
                </div>
              )}

              {/* CLEAN RATING PANEL */}
              <div className={`lr-rate-block ${desktopShowLyrics ? 'is-desktop-hidden' : ''}`}>
              <div className={`lr-score-section ${activeMeta.excluded ? 'is-disabled' : ''}`}>
                <div className="lr-score-top">
                  <div>
                    <span className="lr-field-label">TRACK RATING</span>
                    <div className="lr-vibe-label">{activeTier.vibe}</div>
                  </div>
                  <div className="lr-score-readout">
                    <span className={`lr-score-big ${activeTier.cls}`}>
                      {activeMeta.excluded ? 'SKIP' : safeScore(activeMeta.score, 5).toFixed(1)}
                    </span>
                    <input
                      type="number"
                      step="0.1"
                      min="1"
                      max="11"
                      disabled={activeMeta.excluded}
                      value={activeMeta.score ?? 5}
                      onChange={(e) => updateTrackData(activeTrack.id, 'score', e.target.value)}
                      className="lr-score-num-input"
                      aria-label="Track score"
                    />
                  </div>
                </div>

                <input
                  type="range"
                  min="1"
                  max="11"
                  step="0.1"
                  disabled={activeMeta.excluded}
                  value={activeMeta.score ?? 5}
                  onChange={(e) => updateTrackData(activeTrack.id, 'score', e.target.value)}
                  className="lr-score-slider"
                />

                <div className="lr-nudge-row">
                  <div className="lr-nudges">
                    {[-0.5, -0.1, 0.1, 0.5].map((step) => (
                      <button
                        key={step}
                        type="button"
                        disabled={activeMeta.excluded}
                        className="lr-nudge-btn"
                        onClick={() =>
                          updateTrackData(
                            activeTrack.id,
                            'score',
                            clampScore((parseFloat(activeMeta.score) || 5) + step).toFixed(1)
                          )
                        }
                      >
                        {step > 0 ? `+${step}` : step}
                      </button>
                    ))}
                  </div>
                  <div className="lr-presets">
                    {[5, 7, 8.5, 9.5, 10, 11].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={activeMeta.excluded}
                        className={`lr-preset-chip ${Number(activeMeta.score) === preset ? 'is-active' : ''}`}
                        onClick={() => updateTrackData(activeTrack.id, 'score', preset.toFixed(1))}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* TAGS */}
              <div className="lr-tags-row">
                <button
                  type="button"
                  onClick={() => toggleTrackProperty(activeTrack.id, 'best')}
                  className={`lr-tag-btn ${activeMeta.best ? 'is-on' : ''}`}
                >
                  <span>👑</span> Best
                </button>
                <button
                  type="button"
                  onClick={() => toggleTrackProperty(activeTrack.id, 'underrated')}
                  className={`lr-tag-btn ${activeMeta.underrated ? 'is-on' : ''}`}
                >
                  <span>🌟</span> Underrated
                </button>
                <button
                  type="button"
                  onClick={() => toggleTrackProperty(activeTrack.id, 'nowPlaying')}
                  className={`lr-tag-btn ${activeMeta.nowPlaying ? 'is-on' : ''}`}
                >
                  <span>🎶</span> Now Playing
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const willExclude = !activeMeta.excluded;
                    toggleTrackProperty(activeTrack.id, 'excluded');
                    if (willExclude && playingTrackId === activeTrack.id) {
                      stopPlayback();
                    }
                  }}
                  className={`lr-tag-btn is-exclude ${activeMeta.excluded ? 'is-on' : ''}`}
                >
                  <span>⊘</span> Skip
                </button>
              </div>

              {/* QUICK THOUGHT */}
              <div className="lr-field-group">
                <label htmlFor="track-thought-input" className="lr-field-label">
                  QUICK THOUGHT <span className="lr-label-hint">(Slide 2)</span>
                </label>
                <input
                  id="track-thought-input"
                  type="text"
                  disabled={activeMeta.excluded}
                  placeholder="Favorite lyric, wild beat switch, vibe..."
                  value={activeMeta.thought || ''}
                  onChange={(e) => updateTrackData(activeTrack.id, 'thought', e.target.value)}
                  className="lr-thought-input"
                />
              </div>

              {/* PREV / NEXT */}
              <div className="lr-nav-footer">
                <button
                  type="button"
                  className="btn-secondary lr-nav-btn"
                  disabled={activeTrackIndex === 0}
                  onClick={() => handleSelectTrackFromNav(tracks[activeTrackIndex - 1])}
                >
                  ← Prev
                </button>
                {activeTrackIndex < tracks.length - 1 ? (
                  <button
                    type="button"
                    className="btn-primary lr-nav-btn"
                    onClick={() => handleSelectTrackFromNav(tracks[activeTrackIndex + 1])}
                  >
                    Next Track →
                  </button>
                ) : (
                  <button type="button" className="btn-primary lr-nav-btn" onClick={onStartRanking}>
                    Rank tracks →
                  </button>
                )}
              </div>
              </div>
            </div>
          )}

          {/* MOBILE LYRICS TAB */}
          {activeTrack && (
            <div className="lr-lyrics-card lr-mobile-lyrics-card">
              <div className="lr-card-header">
                <span>LYRICS</span>
                <span className="lr-muted-sm">{activeTrack.name}</span>
              </div>
              <LyricsView
                artist={artistName}
                album={selectedAlbum.name}
                title={activeTrack.name}
                durationMs={activeTrack.duration_ms}
                currentTime={currentTime}
                isCurrentTrackPlaying={playingTrackId === activeTrack.id}
                onSeek={(t) => {
                  if (playingTrackId === activeTrack.id && audioRef.current) {
                    audioRef.current.currentTime = t;
                    setCurrentTime(t);
                  }
                }}
              />
            </div>
          )}

          {/* ALBUM SCRATCHPAD */}
          <div className="lr-notes-card">
            <div className="lr-card-header">
              <span>ALBUM NOTES</span>
              <span className="lr-muted-sm">Scratchpad</span>
            </div>
            <div className="lr-notes-mobile-genre">
              <label htmlFor="genre-input-mobile" className="lr-field-label">GENRES</label>
              <input
                id="genre-input-mobile"
                type="text"
                value={customGenres}
                onChange={(e) => setCustomGenres(e.target.value)}
                placeholder="Add genres..."
                className="lr-thought-input"
              />
            </div>
            <textarea
              value={scratchpad}
              onChange={(e) => setScratchpad(e.target.value)}
              placeholder="Overall vibe, production notes, standout transitions, lyrics..."
              className="lr-scratchpad"
            />
          </div>

          <div className="lr-finish-row">
            {!isMobilePlatform ? (
              <span className="lr-muted-sm lr-shortcuts-hint">
                <kbd>Space</kbd> play/pause · <kbd>←</kbd>/<kbd>→</kbd> seek · <kbd>Shift</kbd>+<kbd>←</kbd>/<kbd>→</kbd> track
              </span>
            ) : <span />}
            <button type="button" onClick={onStartRanking} className="btn-primary lr-lock-btn">
              Rank tracks →
            </button>
          </div>
        </div>
      </div>

      {/* FLOATING BOTTOM PLAYER BAR (always on desktop; slim mini-player on mobile Queue/Notes tabs) */}
      <div className={`lr-player-bar ${mobileTab === 'now' ? 'lr-hide-on-mobile' : ''}`}>
        <div
          className="lr-player-left"
          onClick={() => setMobileTab('now')}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && setMobileTab('now')}
        >
          <img src={coverThumbUrl} onError={onCoverError} alt="" className="lr-player-thumb" />
          <div className="lr-player-meta">
            <div className="lr-player-title">{playingTrack?.name || 'Pick a track'}</div>
            <div className="lr-player-artist">{artistName}</div>
          </div>
        </div>

        <div className="lr-player-center">
          <div className="lr-player-controls">
            <button
              type="button"
              className={`lr-ctrl-btn lr-desktop-only-flex ${autoAdvance ? 'is-active' : ''}`}
              onClick={() => setAutoAdvance((v) => !v)}
              title={autoAdvance ? 'Autoplay next: ON' : 'Autoplay next: OFF'}
            >
              AUTO
            </button>
            <button type="button" className="lr-ctrl-btn lr-desktop-only-flex" onClick={() => handleStepTrack(-1)} title="Previous">
              <Icons.Prev size={19} />
            </button>
            <button
              type="button"
              className="lr-ctrl-play"
              onClick={() => handleTrackPlayToggle(playingTrack || tracks[0])}
              title={isPlaying ? 'Pause' : 'Play'}
            >
              {isBuffering || (playingTrack && downloadingIds[playingTrack.id]) ? (
                <span className="lr-spinner lr-spinner-dark" />
              ) : isPlaying ? (
                <Icons.Pause size={20} />
              ) : (
                <Icons.Play size={20} />
              )}
            </button>
            <button type="button" className="lr-ctrl-btn" onClick={() => handleStepTrack(1)} title="Next">
              <Icons.Next size={19} />
            </button>
            <button
              type="button"
              className={`lr-ctrl-btn lr-desktop-only-flex ${loopTrack ? 'is-active' : ''}`}
              onClick={() => setLoopTrack((v) => !v)}
              title={loopTrack ? 'Loop: ON' : 'Loop: OFF'}
            >
              <Icons.Loop />
            </button>
          </div>

          <div className="lr-seek-row lr-desktop-only-flex">
            <span className="lr-time">{formatTime(currentTime)}</span>
            <div className="lr-seek-track-wrap">
              <div className="lr-seek-fill" style={{ width: `${progressPct}%` }} />
              <input
                type="range"
                min="0"
                max={duration || 0}
                step="0.1"
                value={Math.min(currentTime, duration || 0)}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  setCurrentTime(val);
                  if (audioRef.current) audioRef.current.currentTime = val;
                  reportSeek(val);
                }}
                disabled={!duration}
                className="lr-seek-input"
                aria-label="Seek track position"
              />
            </div>
            <span className="lr-time">{formatTime(duration || (playingTrack?.duration_ms || 0) / 1000)}</span>
          </div>
        </div>

        <div className="lr-player-right">
          <button
            type="button"
            className="lr-ctrl-btn"
            onClick={() => setIsMuted((m) => !m)}
            title={isMuted ? 'Unmute' : 'Mute'}
          >
            <Icons.Volume muted={isMuted || volume === 0} />
          </button>
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={isMuted ? 0 : volume}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              setVolume(v);
              if (v > 0 && isMuted) setIsMuted(false);
            }}
            className="lr-volume-slider"
            aria-label="Volume"
          />
        </div>
      </div>
    </div>
  );
}
