import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJsonWithFallback } from '../lib/audioBackend';

const lyricsCache = new Map();

function parseLrc(lrcText) {
  if (!lrcText) return [];
  const lines = lrcText.split(/\r?\n/);
  const parsed = [];
  const timeRe = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const line of lines) {
    const matches = [...line.matchAll(timeRe)];
    if (matches.length === 0) continue;
    const text = line.replace(timeRe, '').trim();
    for (const m of matches) {
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      const msRaw = m[3] || '0';
      const ms = parseInt(msRaw.padEnd(3, '0').slice(0, 3), 10);
      parsed.push({ time: min * 60 + sec + ms / 1000, text: text || '♪' });
    }
  }
  return parsed.sort((a, b) => a.time - b.time);
}

async function fetchLyrics({ artist, album, title, durationSec }) {
  const key = `${artist}::${title}`.toLowerCase();
  if (lyricsCache.has(key)) return lyricsCache.get(key);

  const params = new URLSearchParams({
    artist_name: artist,
    track_name: title,
  });
  if (album) params.set('album_name', album);
  if (durationSec > 0) params.set('duration', String(Math.round(durationSec)));

  let result = null;
  try {
    result = await fetchJsonWithFallback(`https://lrclib.net/api/get?${params.toString()}`);
  } catch {
    // fallback below
  }

  if (!result || (!result.syncedLyrics && !result.plainLyrics && !result.instrumental)) {
    try {
      const q = new URLSearchParams({ q: `${artist} ${title}` });
      const list = await fetchJsonWithFallback(`https://lrclib.net/api/search?${q.toString()}`);
      if (Array.isArray(list) && list.length > 0) {
        const withSynced = list.find((item) => item.syncedLyrics);
        result = withSynced || list[0];
      }
    } catch {
      // handled as not found
    }
  }

  const normalized = {
    instrumental: Boolean(result?.instrumental),
    synced: parseLrc(result?.syncedLyrics || ''),
    plain: result?.plainLyrics || '',
  };
  if (lyricsCache.size >= 100) {
    const firstKey = lyricsCache.keys().next().value;
    if (firstKey !== undefined) lyricsCache.delete(firstKey);
  }
  lyricsCache.set(key, normalized);
  return normalized;
}

export default function LyricsView({ artist, album, title, durationMs, currentTime, isCurrentTrackPlaying, onSeek }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const activeLineRef = useRef(null);
  const scrollWrapRef = useRef(null);
  const lastActiveIdxRef = useRef(-1);

  const durationSec = (durationMs || 0) / 1000;

  useEffect(() => {
    if (!artist || !title) return;
    let cancelled = false;
    setLoading(true);
    setData(null);
    lastActiveIdxRef.current = -1;

    fetchLyrics({ artist, album, title, durationSec })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [artist, album, title, durationSec]);

  const activeIndex = useMemo(() => {
    if (!data?.synced?.length || !isCurrentTrackPlaying) return -1;
    let idx = -1;
    for (let i = 0; i < data.synced.length; i++) {
      if (currentTime >= data.synced[i].time - 0.15) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [data, currentTime, isCurrentTrackPlaying]);

  // Smooth auto-scroll active synced line into center
  useEffect(() => {
    if (activeIndex < 0 || activeIndex === lastActiveIdxRef.current) return;
    lastActiveIdxRef.current = activeIndex;
    const el = activeLineRef.current;
    const wrap = scrollWrapRef.current;
    if (el && wrap) {
      const top = el.offsetTop - wrap.clientHeight / 2 + el.clientHeight / 2;
      wrap.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  }, [activeIndex]);

  if (loading) {
    return (
      <div className="lyrics-empty">
        <span className="lr-spinner" />
        <span>Finding lyrics...</span>
      </div>
    );
  }

  if (!data || (!data.instrumental && data.synced.length === 0 && !data.plain)) {
    return (
      <div className="lyrics-empty">
        <span>No lyrics found for this track.</span>
      </div>
    );
  }

  if (data.instrumental) {
    return (
      <div className="lyrics-empty">
        <span>Instrumental track.</span>
      </div>
    );
  }

  if (data.synced.length > 0) {
    return (
      <div className="lyrics-scroll" ref={scrollWrapRef}>
        <div className="lyrics-lines">
          {data.synced.map((line, i) => {
            const isActive = i === activeIndex;
            const isPast = activeIndex >= 0 && i < activeIndex;
            return (
              <button
                key={`${line.time}-${i}`}
                type="button"
                ref={isActive ? activeLineRef : null}
                className={`lyrics-line ${isActive ? 'is-active' : ''} ${isPast ? 'is-past' : ''}`}
                onClick={() => onSeek?.(line.time)}
              >
                {line.text}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="lyrics-scroll" ref={scrollWrapRef}>
      <div className="lyrics-plain">{data.plain}</div>
    </div>
  );
}
