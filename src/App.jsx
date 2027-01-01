import { useEffect, useState, useRef } from 'react';
import { toPng } from 'html-to-image';
import ListeningRoom from './components/ListeningRoom';
import GradientBackground from './components/GradientBackground';
import { clearAlbumAudioCache, fetchJsonWithFallback, saveExportPngs } from './lib/audioBackend';
import './App.css';

function toHiResArtwork(url) {
  if (!url) return '';
  return url.replace('100x100bb', '1000x1000bb');
}

const gradientMaps = {
  template: [ { loc: 0, hex: '#000830' }, { loc: 21, hex: '#6b50cf' }, { loc: 46, hex: '#3bf3bd' }, { loc: 72, hex: '#5041a7' }, { loc: 100, hex: '#ffedb7' } ],
  map2: [ { loc: 0, hex: '#222222' }, { loc: 31, hex: '#0072ff' }, { loc: 65, hex: '#e08dff' }, { loc: 100, hex: '#ff7b41' } ],
  map3: [ { loc: 0, hex: '#001552' }, { loc: 29, hex: '#5a00e0' }, { loc: 48, hex: '#d35dff' }, { loc: 100, hex: '#00fac8' } ],
  cyberpunk: [ { loc: 0, hex: '#000b18' }, { loc: 25, hex: '#2a0a5e' }, { loc: 50, hex: '#f000ff' }, { loc: 75, hex: '#00ffff' }, { loc: 100, hex: '#ffffff' } ],
  heatmap: [ { loc: 0, hex: '#000000' }, { loc: 25, hex: '#0000ff' }, { loc: 50, hex: '#00ffff' }, { loc: 75, hex: '#ffff00' }, { loc: 100, hex: '#ff0000' } ],
  toxic: [ { loc: 0, hex: '#050505' }, { loc: 30, hex: '#1b4d00' }, { loc: 60, hex: '#39ff14' }, { loc: 100, hex: '#d4ffb2' } ],
  sunset: [ { loc: 0, hex: '#0f0c29' }, { loc: 30, hex: '#302b63' }, { loc: 60, hex: '#24243e' }, { loc: 80, hex: '#ff7e5f' }, { loc: 100, hex: '#feb47b' } ],
  bloodmoon: [ { loc: 0, hex: '#000000' }, { loc: 30, hex: '#3a0000' }, { loc: 60, hex: '#ff0000' }, { loc: 100, hex: '#ff7b00' } ],
  vaporwave: [ { loc: 0, hex: '#000022' }, { loc: 33, hex: '#ff00ff' }, { loc: 66, hex: '#00ffff' }, { loc: 100, hex: '#ffffff' } ],
  forest: [ { loc: 0, hex: '#001100' }, { loc: 33, hex: '#004400' }, { loc: 66, hex: '#00aa00' }, { loc: 100, hex: '#aaffaa' } ],
  ocean: [ { loc: 0, hex: '#000011' }, { loc: 33, hex: '#002255' }, { loc: 66, hex: '#0088aa' }, { loc: 100, hex: '#aaffff' } ],
  amethyst: [ { loc: 0, hex: '#110022' }, { loc: 33, hex: '#440088' }, { loc: 66, hex: '#aa00ff' }, { loc: 100, hex: '#ffaaff' } ],
  goldrush: [ { loc: 0, hex: '#110000' }, { loc: 33, hex: '#552200' }, { loc: 66, hex: '#aa8800' }, { loc: 100, hex: '#ffffaa' } ],
  ghost: [ { loc: 0, hex: '#000000' }, { loc: 33, hex: '#333333' }, { loc: 66, hex: '#888888' }, { loc: 100, hex: '#ffffff' } ],
  inferno: [ { loc: 0, hex: '#000000' }, { loc: 33, hex: '#880000' }, { loc: 66, hex: '#ff4400' }, { loc: 100, hex: '#ffff00' } ],
  aurora: [ { loc: 0, hex: '#030816' }, { loc: 28, hex: '#0f3c66' }, { loc: 58, hex: '#10e8a4' }, { loc: 82, hex: '#a16eff' }, { loc: 100, hex: '#e9f7ff' } ],
  twilight: [ { loc: 0, hex: '#0b0618' }, { loc: 30, hex: '#361b66' }, { loc: 62, hex: '#b6437d' }, { loc: 100, hex: '#ffb57b' } ],
  sakura: [ { loc: 0, hex: '#160711' }, { loc: 32, hex: '#6e244c' }, { loc: 65, hex: '#ff7fb0' }, { loc: 100, hex: '#ffeaf2' } ],
  emerald: [ { loc: 0, hex: '#02120c' }, { loc: 30, hex: '#054d38' }, { loc: 65, hex: '#19d18e' }, { loc: 100, hex: '#d7ffe9' } ],
  cobalt: [ { loc: 0, hex: '#020617' }, { loc: 35, hex: '#1e3a8a' }, { loc: 70, hex: '#38bdf8' }, { loc: 100, hex: '#e0f2fe' } ],
  peach: [ { loc: 0, hex: '#1c0b10' }, { loc: 35, hex: '#8f3447' }, { loc: 68, hex: '#ff8a65' }, { loc: 100, hex: '#fff0d4' } ],
  lava: [ { loc: 0, hex: '#100303' }, { loc: 30, hex: '#5c0612' }, { loc: 62, hex: '#f94f00' }, { loc: 100, hex: '#ffe36e' } ],
  noir: [ { loc: 0, hex: '#050505' }, { loc: 35, hex: '#1f2330' }, { loc: 70, hex: '#5d657c' }, { loc: 100, hex: '#e6e8f0' } ],
  arctic: [ { loc: 0, hex: '#04121f' }, { loc: 35, hex: '#0e4e73' }, { loc: 68, hex: '#6ee7ff' }, { loc: 100, hex: '#f5fdff' } ],
  velvet: [ { loc: 0, hex: '#12041a' }, { loc: 33, hex: '#4c1147' }, { loc: 66, hex: '#c72c6b' }, { loc: 100, hex: '#ffccb8' } ],
  prism: [ { loc: 0, hex: '#0c0524' }, { loc: 25, hex: '#4e27ff' }, { loc: 50, hex: '#00d9ff' }, { loc: 75, hex: '#ff3ec8' }, { loc: 100, hex: '#ffe86b' } ],
  copper: [ { loc: 0, hex: '#120906' }, { loc: 35, hex: '#5c2d17' }, { loc: 68, hex: '#cc7a44' }, { loc: 100, hex: '#ffebd2' } ]
};

const bgEffects = [
  { id: 'none', label: 'Smooth Glow' },
  { id: 'grain', label: 'Film Grain' },
  { id: 'halftone', label: 'Halftone Dots' },
  { id: 'scanlines', label: 'VHS Scanlines' },
  { id: 'vignette', label: 'Spotlight Vignette' },
  { id: 'poster', label: 'Poster Bands' },
  { id: 'radial', label: 'Radial Bloom' },
  { id: 'grid', label: 'Studio Grid' },
];

const studioFonts = [
  { id: 'avenir', label: 'Avenir Next (Default)', family: '"Avenir Next LT Pro", "Avenir Next", "Nunito Sans", sans-serif' },
  { id: 'jakarta', label: 'Plus Jakarta Sans', family: '"Plus Jakarta Sans", sans-serif' },
  { id: 'space', label: 'Space Grotesk', family: '"Space Grotesk", sans-serif' },
  { id: 'outfit', label: 'Outfit', family: '"Outfit", sans-serif' },
  { id: 'syne', label: 'Syne', family: '"Syne", sans-serif' },
  { id: 'playfair', label: 'Playfair Display', family: '"Playfair Display", serif' },
  { id: 'mono', label: 'JetBrains Mono', family: '"JetBrains Mono", monospace' },
  { id: 'impact', label: 'Condensed Bold', family: 'Impact, "Arial Narrow", sans-serif' },
];

const workflowSteps = [
  { id: 'search', label: 'Search' },
  { id: 'listen', label: 'Listen' },
  { id: 'ranker', label: 'Rank' },
  { id: 'results', label: 'Results' },
  { id: 'export', label: 'Studio' },
];

function hexToRgb(hex) {
  const bigint = parseInt(hex.replace('#', ''), 16);
  return { r: (bigint >> 16) & 255, g: (bigint >> 8) & 255, b: bigint & 255 };
}

function App() {
  const [searchKey, setSearchKey] = useState("");
  const [albums, setAlbums] = useState([]);
  const [selectedAlbum, setSelectedAlbum] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  
  const [trackData, setTrackData] = useState({});
  const [cachedAudio, setCachedAudio] = useState({});
  const [customGenres, setCustomGenres] = useState(""); 
  const [scratchpad, setScratchpad] = useState("");
  const [appPhase, setAppPhase] = useState("search");

  const [currentPair, setCurrentPair] = useState(null);
  const [matchupCount, setMatchupCount] = useState(0);
  const [rankedTracks, setRankedTracks] = useState([]);
  const [albumAverage, setAlbumAverage] = useState(0);
  const [audioPreview, setAudioPreview] = useState(null);
  const audioRef = useRef(new Audio());

  const [activeSlide, setActiveSlide] = useState('1');
  const [isExportingAll, setIsExportingAll] = useState(false);
  const [exportProgressText, setExportProgressText] = useState('');
  const [canvasScale, setCanvasScale] = useState(0.72);
  const [inlinedCover, setInlinedCover] = useState({ url: '', dataUrl: '' });
  const canvasFrameRef = useRef(null);
  const [activeMap, setActiveMap] = useState("template");
  const [bgContrast, setBgContrast] = useState(1.2);
  const [bgBrightness, setBgBrightness] = useState(0.7);
  const [bgBlur, setBgBlur] = useState(35);
  const [bgEffect, setBgEffect] = useState("none");
  const [effectIntensity, setEffectIntensity] = useState(0.6);
  const [canvasFont, setCanvasFont] = useState("avenir");
  const [svgFilterTable, setSvgFilterTable] = useState({ r: "", g: "", b: "" });
  
  const [customColors, setCustomColors] = useState(['#000000', '#4a92ff', '#ff00aa', '#ffffff']);
  const [scoreGradStart, setScoreGradStart] = useState("#33ccff");
  const [scoreGradEnd, setScoreGradEnd] = useState("#ff33cc");

  const cleanupAlbumAudio = (albumId) => {
    if (!albumId) return;
    clearAlbumAudioCache(albumId);
    setCachedAudio({});
  };

  const resetApp = () => {
    audioRef.current.pause();
    setAudioPreview(null);
    if (selectedAlbum?.id) {
      cleanupAlbumAudio(selectedAlbum.id);
    } else {
      setCachedAudio({});
    }
    setSelectedAlbum(null); setAlbums([]); setAppPhase("search"); setSearchKey(""); setScratchpad(""); setActiveSlide('1');
  };

  const searchAlbums = async (e) => {
    e.preventDefault();
    const term = searchKey.trim();
    if (!term) return;
    setIsLoading(true);
    try {
      const data = await fetchJsonWithFallback(
        `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=album&limit=12`
      );
      const mapped = (data.results || []).map(item => ({
        id: String(item.collectionId),
        name: item.collectionName,
        artists: [{ id: String(item.artistId || ''), name: item.artistName }],
        images: [{ url: toHiResArtwork(item.artworkUrl100) }],
        release_date: item.releaseDate || '',
        total_tracks: item.trackCount || 0,
        primaryGenreName: item.primaryGenreName || '',
      }));
      setAlbums(mapped);
    } catch (error) {
      console.error(error);
      alert(`Error searching albums: ${error?.message || String(error)}`);
    } finally {
      setIsLoading(false);
    }
  };

  const getAlbumDetails = async (albumId) => {
    try {
      setAlbums([]); setIsLoading(true);
      const data = await fetchJsonWithFallback(
        `https://itunes.apple.com/lookup?id=${encodeURIComponent(albumId)}&entity=song`
      );
      const results = data.results || [];
      const albumInfo = results.find(r => r.wrapperType === 'collection') || results[0];
      const songItems = results
        .filter(r => r.wrapperType === 'track')
        .map(t => ({
          id: String(t.trackId),
          name: t.trackName,
          duration_ms: t.trackTimeMillis || 0,
          preview_url: t.previewUrl || null,
          track_number: t.trackNumber || 0,
          disc_number: t.discNumber || 1,
        }));

      if (!albumInfo || songItems.length === 0) {
        throw new Error('Album tracks not found');
      }

      const totalMs = songItems.reduce((acc, track) => acc + (track.duration_ms || 0), 0);
      const totalMinutes = Math.round(totalMs / 60000);
      const normalizedAlbum = {
        id: String(albumInfo.collectionId),
        name: albumInfo.collectionName,
        artists: [{ id: String(albumInfo.artistId || ''), name: albumInfo.artistName }],
        images: [{ url: toHiResArtwork(albumInfo.artworkUrl100) }],
        release_date: albumInfo.releaseDate || '',
        total_tracks: songItems.length,
        totalMinutes,
        tracks: { items: songItems },
      };

      setSelectedAlbum(normalizedAlbum);
      setCustomGenres(albumInfo.primaryGenreName || ""); 
      setScratchpad("");
      setCachedAudio({});
      
      const initialTrackData = {};
      songItems.forEach(track => { 
        initialTrackData[track.id] = { score: 5.0, excluded: false, best: false, underrated: false, nowPlaying: false, name: track.name, thought: "" }; 
      });
      setTrackData(initialTrackData);
      setAppPhase("listen");
    } catch (error) { console.error(error); alert(`Error loading album: ${error?.message || String(error)}`); } 
    finally { setIsLoading(false); }
  };

  const updateTrackData = (trackId, property, value) => {
    setTrackData(prev => ({ ...prev, [trackId]: { ...prev[trackId], [property]: value } }));
  };

  const toggleTrackProperty = (trackId, property) => {
    setTrackData(prev => ({ ...prev, [trackId]: { ...prev[trackId], [property]: !prev[trackId][property] } }));
  };

  const updateCustomColor = (index, newColor) => {
    setCustomColors(prev => prev.map((c, i) => (i === index ? newColor : c)));
  };

  const startRanking = async () => {
    setMatchupCount(0);
    setAppPhase("ranker"); setIsLoading(true);
    
    const activeTracks = Object.keys(trackData).filter(id => !trackData[id].excluded).map(id => {
      const spotifyTrack = selectedAlbum.tracks.items.find(t => t.id === id);
      return { 
        id, 
        name: trackData[id].name, 
        thought: trackData[id].thought,
        originalScore: parseFloat(trackData[id].score) || 0,
        local_audio: cachedAudio[id]?.url || null,
        spotify_preview: spotifyTrack?.preview_url
      };
    });
    
    for (let track of activeTracks) {
      if (track.local_audio) { track.preview_url = track.local_audio; continue; }
      if (track.spotify_preview) { track.preview_url = track.spotify_preview; continue; }
      try {
        const query = encodeURIComponent(`${selectedAlbum.artists[0].name} ${track.name}`);
        const res = await fetch(`https://itunes.apple.com/search?term=${query}&entity=song&limit=10`);
        const data = await res.json();
        const artistLower = selectedAlbum.artists[0].name.toLowerCase();
        const trackLower = track.name.toLowerCase();
        const match = data.results.find(r => 
          (r.artistName.toLowerCase().includes(artistLower) || artistLower.includes(r.artistName.toLowerCase())) &&
          (r.trackName.toLowerCase().includes(trackLower) || trackLower.includes(r.trackName.toLowerCase()))
        );
        if (match) track.preview_url = match.previewUrl;
      } catch (e) {}
    }
    setIsLoading(false);

    const getPreference = (a, b) => new Promise(resolve => {
      setMatchupCount(prev => prev + 1);
      setCurrentPair({ a, b, resolve });
    });
    const merge = async (left, right) => {
      let result = []; let i = 0, j = 0;
      while (i < left.length && j < right.length) {
        const winner = await getPreference(left[i], right[j]);
        if (winner.id === left[i].id) { result.push(left[i]); i++; } else { result.push(right[j]); j++; }
      }
      return result.concat(left.slice(i)).concat(right.slice(j));
    };
    const mergeSort = async (arr) => {
      if (arr.length <= 1) return arr;
      const mid = Math.floor(arr.length / 2);
      return await merge(await mergeSort(arr.slice(0, mid)), await mergeSort(arr.slice(mid)));
    };

    const sorted = await mergeSort(activeTracks);
    
    const allScores = sorted.map(t => t.originalScore).sort((a, b) => b - a);
    let totalScore = 0;
    const reconciledTracks = sorted.map((track, index) => {
      const finalScore = allScores[index];
      totalScore += finalScore;
      return { ...track, finalScore, rank: index + 1 };
    });

    setCurrentPair(null);
    setRankedTracks(reconciledTracks);
    setAlbumAverage((totalScore / reconciledTracks.length).toFixed(1));
    setAppPhase("results");
  };

  const handleFinalScoreChange = (index, newScore) => {
    const newTracks = [...rankedTracks];
    newTracks[index].finalScore = newScore;
    setRankedTracks(newTracks);
    let total = 0;
    newTracks.forEach(t => total += parseFloat(t.finalScore) || 0);
    setAlbumAverage((total / newTracks.length).toFixed(1));
  };

  const moveTrack = (index, direction) => {
    if (direction === -1 && index === 0) return;
    if (direction === 1 && index === rankedTracks.length - 1) return;
    
    const newTracks = [...rankedTracks];
    const temp = newTracks[index];
    newTracks[index] = newTracks[index + direction];
    newTracks[index + direction] = temp;
    
    const sortedScores = newTracks.map(t => parseFloat(t.finalScore) || 0).sort((a, b) => b - a);
    const updated = newTracks.map((t, i) => ({ ...t, rank: i + 1, finalScore: sortedScores[i] }));
    
    setRankedTracks(updated);
  };

  useEffect(() => {
    let stops = [];
    if (activeMap === "custom") {
      stops = customColors.map((hex, i) => ({ loc: Math.round((i / (customColors.length - 1)) * 100), hex }));
    } else {
      stops = gradientMaps[activeMap];
    }
    
    if (!stops) return;
    let rTable = [], gTable = [], bTable = [];
    for (let i = 0; i <= 100; i++) {
      let startStop = stops[0], endStop = stops[stops.length - 1];
      for (let j = 0; j < stops.length - 1; j++) {
        if (i >= stops[j].loc && i <= stops[j+1].loc) { startStop = stops[j]; endStop = stops[j+1]; break; }
      }
      let range = endStop.loc - startStop.loc;
      let percent = range === 0 ? 0 : (i - startStop.loc) / range;
      let sRgb = hexToRgb(startStop.hex), eRgb = hexToRgb(endStop.hex);
      rTable.push((Math.round(sRgb.r + percent * (eRgb.r - sRgb.r)) / 255).toFixed(3));
      gTable.push((Math.round(sRgb.g + percent * (eRgb.g - sRgb.g)) / 255).toFixed(3));
      bTable.push((Math.round(sRgb.b + percent * (eRgb.b - sRgb.b)) / 255).toFixed(3));
    }
    setSvgFilterTable({ r: rTable.join(' '), g: gTable.join(' '), b: bTable.join(' ') });
  }, [activeMap, customColors]);

  // Dynamically scale the 1080x1080 Studio preview to fit any viewport (mobile → desktop)
  useEffect(() => {
    if (appPhase !== "export") return;
    const el = canvasFrameRef.current;
    if (!el) return;

    const updateScale = () => {
      const width = el.clientWidth || window.innerWidth - 28;
      setCanvasScale(Math.min(0.72, Math.max(0.24, width / 1080)));
    };
    updateScale();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateScale);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, [appPhase]);

  // Consistent math-based auto scaler (measures actual inner box height and keeps multi-page slides matched)
  const runTrackAutoScaler = () => {
    const panels = Array.from(document.querySelectorAll('.panel-tracks'));
    if (panels.length === 0) return;

    const groups = { slide2: [], slide4: [] };
    for (const panel of panels) {
      if (panel.dataset.panelType === 'slide4') groups.slide4.push(panel);
      else groups.slide2.push(panel);
    }

    for (const list of Object.values(groups)) {
      if (list.length === 0) continue;
      const maxCount = Math.max(...list.map(p => p.querySelectorAll('.track').length), 1);
      const isSlide4 = list[0].dataset.panelType === 'slide4';
      let fontSize = isSlide4
        ? Math.min(38, Math.max(16, (620 / maxCount) * 0.72))
        : Math.min(32, Math.max(15, (560 / maxCount) * 0.76));
      let gap = Math.min(isSlide4 ? 18 : 16, Math.max(4, 150 / maxCount));

      // Apply candidate size to every panel in this group and shrink until ALL fit cleanly
      const apply = () => {
        for (const panel of list) {
          panel.style.gap = `${gap}px`;
          panel.querySelectorAll('.track').forEach(track => {
            track.style.fontSize = `${fontSize}px`;
          });
        }
      };

      const fitsAll = () => {
        for (const panel of list) {
          if (panel.offsetParent === null) continue; // hidden slide
          const cs = getComputedStyle(panel);
          const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
          const maxInner = panel.clientHeight - padY;
          const tracks = Array.from(panel.querySelectorAll('.track'));
          const totalH =
            tracks.reduce((sum, t) => sum + t.getBoundingClientRect().height, 0) +
            Math.max(0, tracks.length - 1) * gap;
          if (maxInner > 0 && totalH > maxInner + 1) return false;
        }
        return true;
      };

      apply();
      let safety = 0;
      while (!fitsAll() && fontSize > 10 && safety < 100) {
        fontSize -= 0.5;
        if (gap > 2) gap -= 0.25;
        apply();
        safety++;
      }
    }
  };

  useEffect(() => {
    if (appPhase === "export") {
      const id = setTimeout(runTrackAutoScaler, 40);
      return () => clearTimeout(id);
    }
  }, [appPhase, activeSlide, canvasFont, selectedAlbum, rankedTracks]);

  const getScoreClass = (score, excluded) => {
    if (excluded) return "g-skip";
    if (score >= 11) return "g-11";
    if (score >= 9) return "g-9";
    if (score >= 7) return "g-7";
    if (score >= 5) return "g-5";
    if (score >= 3) return "g-3";
    return "g-1";
  };

  const getTrackIcons = (trackId) => {
    const track = rankedTracks.find(t => t.id === trackId);
    if (!track) return "";
    let icons = "";
    if (trackData[trackId]?.underrated) icons += "🌟 ";
    if (trackData[trackId]?.best || track.rank === 1) icons += "👑 ";
    if (trackData[trackId]?.nowPlaying) icons += "🎶 ";
    if (track.rank === rankedTracks.length) icons += "💔 ";
    return icons.trim();
  };

  const activeStops = activeMap === "custom"
    ? customColors.map((hex, i) => ({ loc: Math.round((i / (customColors.length - 1)) * 100), hex }))
    : gradientMaps[activeMap];

  const activeFontFamily = studioFonts.find(f => f.id === canvasFont)?.family || studioFonts[0].family;
  const rawCoverUrl = selectedAlbum?.images?.[0]?.url || '';
  const studioCoverUrl = (inlinedCover.url === rawCoverUrl && inlinedCover.dataUrl)
    ? inlinedCover.dataUrl
    : rawCoverUrl;

  // Inline album artwork as a data URL when entering Studio so iOS WKWebView
  // never fails remote CORS image decoding inside html-to-image's <foreignObject>.
  useEffect(() => {
    if (appPhase !== 'export' || !rawCoverUrl) return;
    if (inlinedCover.url === rawCoverUrl && inlinedCover.dataUrl) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(rawCoverUrl, { mode: 'cors' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        if (!cancelled && typeof dataUrl === 'string') {
          setInlinedCover({ url: rawCoverUrl, dataUrl });
        }
      } catch {
        if (!cancelled) setInlinedCover({ url: rawCoverUrl, dataUrl: '' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [appPhase, rawCoverUrl, inlinedCover.url, inlinedCover.dataUrl]);

  const waitForCanvasImages = async (node) => {
    if (document.fonts?.ready) {
      await document.fonts.ready.catch(() => {});
    }
    const imgs = Array.from(node.querySelectorAll('img'));
    await Promise.all(
      imgs.map(async (img) => {
        if (!img.complete || img.naturalWidth === 0) {
          await new Promise((resolve) => {
            img.addEventListener('load', resolve, { once: true });
            img.addEventListener('error', resolve, { once: true });
            setTimeout(resolve, 2000);
          });
        }
        if (typeof img.decode === 'function') {
          await Promise.race([
            img.decode().catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 1200)),
          ]);
        }
      })
    );
  };

  const captureCurrentCanvas = async () => {
    const node = document.getElementById('reviewCanvas');
    await waitForCanvasImages(node);

    const opts = {
      cacheBust: false,
      pixelRatio: 2,
      width: 1080,
      height: 1080,
      style: {
        transform: 'none',
        transformOrigin: 'top left',
        margin: '0',
      },
    };

    // Safari / iOS WKWebView lazily decodes <img> elements inside SVG <foreignObject>
    // on the first drawImage pass, which causes blank/black backgrounds or covers.
    const isWebKit = /AppleWebKit/i.test(navigator.userAgent) && !/Chrome|Chromium|Android/i.test(navigator.userAgent);
    if (isWebKit) {
      await toPng(node, opts);
      await new Promise((r) => setTimeout(r, 60));
      await toPng(node, opts);
      await new Promise((r) => setTimeout(r, 40));
    }

    return toPng(node, opts);
  };

  const exportImage = async () => {
    const currentSlideLabel = slideKeys.find(s => s.id === activeSlide)?.label || activeSlide;
    try {
      const dataUrl = await captureCurrentCanvas();
      const safeName = (selectedAlbum.name || 'album').replace(/[<>:"/\\|?*]+/g, '').trim();
      const res = await saveExportPngs([{ filename: `${safeName}-Slide${currentSlideLabel}.png`, dataUrl }]);
      if (res?.saved > 0 && res.folder) {
        alert(`Saved slide to:\n${res.folder}`);
      }
    } catch (err) {
      console.error('Export failed!', err);
      alert(`Export failed: ${err?.message || String(err)}`);
    }
  };

  const exportAllImages = async () => {
    if (isExportingAll || slideKeys.length === 0) return;
    const originalSlide = activeSlide;
    const safeName = (selectedAlbum.name || 'album').replace(/[<>:"/\\|?*]+/g, '').trim();
    const collected = [];

    setIsExportingAll(true);
    try {
      for (let i = 0; i < slideKeys.length; i++) {
        const slide = slideKeys[i];
        setExportProgressText(`Rendering ${i + 1}/${slideKeys.length}...`);
        setActiveSlide(slide.id);
        // Wait for React render, run auto-scaler explicitly, wait 2 frames for layout + paint
        await new Promise((r) => setTimeout(r, 150));
        runTrackAutoScaler();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const dataUrl = await captureCurrentCanvas();
        collected.push({ filename: `${safeName}-Slide${slide.label}.png`, dataUrl });
      }
      setActiveSlide(originalSlide);
      setExportProgressText('Saving...');
      const res = await saveExportPngs(collected);
      if (res?.saved > 0 && res.folder) {
        alert(`Saved ${res.saved} slides to:\n${res.folder}`);
      }
    } catch (err) {
      console.error('Export all failed!', err);
      alert(`Export all failed: ${err?.message || String(err)}`);
    } finally {
      setActiveSlide(originalSlide);
      setIsExportingAll(false);
      setExportProgressText('');
    }
  };

  // --- DYNAMIC CHUNKING LOGIC FOR BIG ALBUMS ---
  const MAX_TRACKS = 11; 
  let trackChunks = [];
  let rankedChunks = [];
  let slideKeys = [];

  if (appPhase === "export" && selectedAlbum) {
    const chunkArray = (arr, max) => {
      if (!arr || arr.length === 0) return [];
      if (arr.length <= max) return [arr];
      const numChunks = Math.ceil(arr.length / max);
      const chunkSize = Math.ceil(arr.length / numChunks);
      const chunks = [];
      for (let i = 0; i < arr.length; i += chunkSize) {
        chunks.push(arr.slice(i, i + chunkSize));
      }
      return chunks;
    };

    trackChunks = chunkArray(selectedAlbum.tracks.items, MAX_TRACKS);
    rankedChunks = chunkArray(rankedTracks, MAX_TRACKS);

    slideKeys = [
      { id: '1', label: '1' },
      ...trackChunks.map((_, i) => ({ id: `2-${i}`, label: trackChunks.length > 1 ? `2${String.fromCharCode(65+i)}` : '2' })),
      { id: '3', label: '3' },
      ...rankedChunks.map((_, i) => ({ id: `4-${i}`, label: rankedChunks.length > 1 ? `4${String.fromCharCode(65+i)}` : '4' }))
    ];
  }

  return (
    <div className="app-container">
      
      {/* HEADER */}
      <div className="app-header">
        <div className="app-header-brand" onClick={resetApp}>
          <span className="brand-mark" />
          <span>tempo</span>
        </div>

        <div className="app-step-pills" aria-label="Steps">
          {workflowSteps.map((step, i) => {
            const currentIdx = workflowSteps.findIndex((s) => s.id === appPhase);
            const isActive = step.id === appPhase;
            const isDone = i < currentIdx;
            return (
              <span
                key={step.id}
                className={`app-step-pill ${isActive ? 'is-active' : ''} ${isDone ? 'is-done' : ''}`}
              >
                {step.label}
              </span>
            );
          })}
        </div>

        <div className="app-header-actions">
          {appPhase !== "search" && appPhase !== "listen" && (
            <button onClick={() => { audioRef.current.pause(); setAudioPreview(null); setAppPhase("listen"); }} className="btn-secondary app-header-btn">
              Player
            </button>
          )}
          {appPhase !== "search" && <button onClick={resetApp} className="btn-secondary app-header-btn">New</button>}
        </div>
      </div>

      {appPhase === "search" && !isLoading && (
        <div className="search-stage">
          <div className="search-hero">
            <h1 className="search-title">tempo</h1>
            <form onSubmit={searchAlbums} className="search-form">
              <input
                type="text"
                placeholder="Album or artist"
                className="search-input"
                value={searchKey}
                onChange={e => setSearchKey(e.target.value)}
              />
              <button type="submit" className="btn-primary search-submit-btn">Search</button>
            </form>
          </div>
          {albums.length > 0 && (
            <div className="album-results-grid">
              {albums.map(album => (
                <div key={album.id} onClick={() => getAlbumDetails(album.id)} className="album-grid-item">
                  <img src={album.images[0]?.url} alt={album.name} />
                  <p className="album-grid-title">{album.name}</p>
                  <p className="album-grid-artist">{album.artists[0].name}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {isLoading && (
        <div className="loading-state">
          <span className="lr-spinner" />
          <span>Loading...</span>
        </div>
      )}

      {appPhase === "listen" && selectedAlbum && (
        <ListeningRoom
          selectedAlbum={selectedAlbum}
          trackData={trackData}
          updateTrackData={updateTrackData}
          toggleTrackProperty={toggleTrackProperty}
          customGenres={customGenres}
          setCustomGenres={setCustomGenres}
          scratchpad={scratchpad}
          setScratchpad={setScratchpad}
          cachedAudio={cachedAudio}
          setCachedAudio={setCachedAudio}
          onStartRanking={startRanking}
        />
      )}

      {appPhase === "ranker" && currentPair && !isLoading && (
        <div className="ranker-stage">
          {selectedAlbum?.images?.[0]?.url && (
            <div className="lr-ambient-bg" style={{ backgroundImage: `url(${selectedAlbum.images[0].url})` }} aria-hidden="true" />
          )}
          <div className="ranker-header">
            <span className="ranker-meta">
              {selectedAlbum?.name} · Matchup {matchupCount}
            </span>
            <h1 className="ranker-title">Pick one</h1>
          </div>

          <div className="vs-grid">
            {[currentPair.a, currentPair.b].map((track, idx) => {
              const isPreviewPlaying = audioPreview === track.preview_url && !!track.preview_url;
              const scoreCls = getScoreClass(track.originalScore, false);
              return (
                <div key={track.id} className="vs-slot">
                  {idx === 1 && <div className="vs-divider" aria-hidden="true">vs</div>}
                  <div
                    className={`vs-card ${isPreviewPlaying ? 'is-playing' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      audioRef.current.pause();
                      setAudioPreview(null);
                      currentPair.resolve(track);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        audioRef.current.pause();
                        setAudioPreview(null);
                        currentPair.resolve(track);
                      }
                    }}
                  >
                    <div className="vs-card-top">
                      <span className={`vs-score-pill ${scoreCls}`}>{Number(track.originalScore || 0).toFixed(1)}</span>
                      {track.preview_url && (
                        <button
                          type="button"
                          className={`vs-play-btn ${isPreviewPlaying ? 'is-active' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isPreviewPlaying) {
                              audioRef.current.pause();
                              setAudioPreview(null);
                            } else {
                              audioRef.current.src = track.preview_url;
                              audioRef.current.play().catch(() => {});
                              setAudioPreview(track.preview_url);
                            }
                          }}
                          aria-label={isPreviewPlaying ? `Pause ${track.name}` : `Play ${track.name}`}
                        >
                          {isPreviewPlaying ? (
                            <span className="lr-eq" aria-hidden="true"><i /><i /><i /></span>
                          ) : (
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                              <path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14Z" />
                            </svg>
                          )}
                        </button>
                      )}
                    </div>

                    <div className="vs-card-body">
                      <h2 className="vs-track-name">{track.name}</h2>
                      {track.thought && <p className="vs-track-thought">&ldquo;{track.thought}&rdquo;</p>}
                    </div>

                    <div className="vs-card-cta">Choose</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {appPhase === "results" && (
        <div className="results-stage">
          {selectedAlbum?.images?.[0]?.url && (
            <div className="lr-ambient-bg" style={{ backgroundImage: `url(${selectedAlbum.images[0].url})` }} aria-hidden="true" />
          )}

          <div className="results-hero">
            <img src={selectedAlbum?.images?.[0]?.url} alt="" className="results-cover" />
            <div className="results-hero-meta">
              <h1 className="results-title">Your ranking</h1>
              <p className="results-subtitle">{selectedAlbum?.name} — tweak the order or scores however you want.</p>
            </div>
            <div className="results-avg-box">
              <span className="results-avg-label">AVG</span>
              <span className={`results-avg-value ${getScoreClass(albumAverage, false)}`}>{albumAverage}</span>
            </div>
          </div>

          <div className="results-list-card">
            {rankedTracks.map((track, index) => (
              <div key={track.id} className="results-row">
                <div className="results-row-left">
                  <div className="results-move-btns">
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => moveTrack(index, -1)}
                      aria-label="Move up"
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      disabled={index === rankedTracks.length - 1}
                      onClick={() => moveTrack(index, 1)}
                      aria-label="Move down"
                    >
                      ▼
                    </button>
                  </div>
                  <span className="results-rank-num">#{index + 1}</span>
                  <span className="results-track-name">{track.name}</span>
                </div>

                <input
                  type="number"
                  step="0.1"
                  min="1"
                  max="11"
                  value={track.finalScore}
                  onChange={(e) => handleFinalScoreChange(index, e.target.value)}
                  className="results-score-input"
                  aria-label={`Score for ${track.name}`}
                />
              </div>
            ))}
          </div>

          <div className="results-footer">
            <button
              onClick={() => {
                audioRef.current.pause();
                setAudioPreview(null);
                if (selectedAlbum?.id) {
                  cleanupAlbumAudio(selectedAlbum.id);
                }
                setAppPhase("export");
              }}
              className="btn-primary results-cta-btn"
            >
              Make slides →
            </button>
          </div>
        </div>
      )}

      {appPhase === "export" && selectedAlbum && (
        <div className="studio-stage">
          <div className="studio-controls">
            <div className="studio-field studio-slides-field">
              <span className="studio-label">SLIDE</span>
              <div className="studio-slide-pills">
                {slideKeys.map(slide => (
                  <button
                    key={slide.id}
                    type="button"
                    onClick={() => setActiveSlide(slide.id)}
                    className={`studio-slide-pill ${activeSlide === slide.id ? 'is-active' : ''}`}
                  >
                    {slide.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="studio-field">
              <span className="studio-label">GRADIENT</span>
              <select value={activeMap} onChange={(e) => setActiveMap(e.target.value)} className="studio-select">
                {Object.keys(gradientMaps).map(key => <option key={key} value={key}>{key.toUpperCase()}</option>)}
                <option value="custom">Custom</option>
              </select>
            </div>

            <div className="studio-field">
              <span className="studio-label">EFFECT</span>
              <select value={bgEffect} onChange={(e) => setBgEffect(e.target.value)} className="studio-select">
                {bgEffects.map(fx => <option key={fx.id} value={fx.id}>{fx.label}</option>)}
              </select>
            </div>

            <div className="studio-field">
              <span className="studio-label">FONT</span>
              <select value={canvasFont} onChange={(e) => setCanvasFont(e.target.value)} className="studio-select">
                {studioFonts.map(font => <option key={font.id} value={font.id}>{font.label}</option>)}
              </select>
            </div>

            {activeMap === 'custom' && (
              <div className="studio-field">
                <span className="studio-label">COLORS</span>
                <div className="studio-swatches">
                  {customColors.map((color, index) => (
                    <input key={index} type="color" value={color} onChange={(e) => updateCustomColor(index, e.target.value)} />
                  ))}
                </div>
              </div>
            )}
            
            <div className="studio-field">
              <span className="studio-label">SCORE GRADIENT</span>
              <div className="studio-swatches">
                <input type="color" value={scoreGradStart} onChange={(e) => setScoreGradStart(e.target.value)} />
                <input type="color" value={scoreGradEnd} onChange={(e) => setScoreGradEnd(e.target.value)} />
              </div>
            </div>

            <div className="studio-field">
              <span className="studio-label">SCORE</span>
              <input type="text" value={albumAverage} onChange={(e) => setAlbumAverage(e.target.value)} className="studio-score-input" />
            </div>

            <div className="studio-field">
              <span className="studio-label">CONTRAST / BRIGHT</span>
              <div className="studio-sliders">
                <input type="range" min="0.5" max="2" step="0.1" value={bgContrast} onChange={e => setBgContrast(e.target.value)} />
                <input type="range" min="0.2" max="1.5" step="0.1" value={bgBrightness} onChange={e => setBgBrightness(e.target.value)} />
              </div>
            </div>

            <div className="studio-field">
              <span className="studio-label">BLUR {bgEffect !== 'none' ? '/ FX' : ''}</span>
              <div className="studio-sliders">
                <input type="range" min="0" max="70" step="1" value={bgBlur} onChange={e => setBgBlur(e.target.value)} title={`Blur: ${bgBlur}px`} />
                {bgEffect !== 'none' && (
                  <input type="range" min="0.1" max="1" step="0.05" value={effectIntensity} onChange={e => setEffectIntensity(e.target.value)} title={`Effect strength: ${Math.round(effectIntensity * 100)}%`} />
                )}
              </div>
            </div>

            <div className="studio-export-group">
              <button onClick={exportImage} disabled={isExportingAll} className="btn-secondary studio-export-one-btn">
                Export Slide
              </button>
              <button onClick={exportAllImages} disabled={isExportingAll} className="btn-primary studio-export-btn">
                {isExportingAll ? exportProgressText || 'Exporting...' : `Export All (${slideKeys.length})`}
              </button>
            </div>
          </div>

          <div
            className="canvas-wrapper"
            ref={canvasFrameRef}
            style={{ height: `${Math.round(1080 * canvasScale)}px` }}
          >
            <div
              className="canvas"
              id="reviewCanvas"
              style={{
                '--canvas-font': activeFontFamily,
                transform: `scale(${canvasScale})`,
                transformOrigin: 'top center',
                flexShrink: 0,
              }}
            >
              <div className="watermark"></div>
              <GradientBackground
                imageUrl={studioCoverUrl}
                stops={activeStops}
                brightness={bgBrightness}
                contrast={bgContrast}
                blurAmount={bgBlur}
                bgEffect={bgEffect}
                effectIntensity={effectIntensity}
                svgFilterTable={svgFilterTable}
              />

              {/* SLIDE 1 */}
              <div className="slide" style={{ display: activeSlide === '1' ? 'flex' : 'none' }}>
                <img src={studioCoverUrl} crossOrigin="anonymous" className="album-cover-main" />
                <h1 className="artist-name">{selectedAlbum.artists[0].name}</h1>
                <h1 className="album-name">{selectedAlbum.name}</h1>
                <p className="metadata">({selectedAlbum.release_date.substring(0, 4)}) | {selectedAlbum.total_tracks} TRACKS | {selectedAlbum.totalMinutes} MIN</p>
                <p className="genres">GENRES:<br/>{customGenres || "NO GENRES FOUND"}</p>
              </div>

              {/* DYNAMIC SLIDE 2s */}
              {trackChunks.map((chunk, chunkIndex) => (
                <div key={`slide2-${chunkIndex}`} className="slide" style={{ display: activeSlide === `2-${chunkIndex}` ? 'flex' : 'none' }}>
                  <h1 className="artist-name">{selectedAlbum.artists[0].name}</h1>
                  <h1 className="album-name">{selectedAlbum.name}</h1>
                  
                  <div className="layout-grid">
                    <div className="panel panel-tracks" data-panel-type="slide2">
                      {chunk.map(track => {
                        const finalTrack = rankedTracks.find(t => t.id === track.id);
                        const isExcluded = trackData[track.id]?.excluded;
                        const thought = trackData[track.id]?.thought;
                        const score = finalTrack ? finalTrack.finalScore : 0;
                        const colorClass = getScoreClass(score, isExcluded);
                        const icons = getTrackIcons(track.id);

                        return (
                          <div key={track.id} className="track" style={{ flexShrink: 0 }}>
                            <div className="track-info">
                              <span className={`track-name ${colorClass}`}>{track.name}</span>
                              {thought && !isExcluded && <span className="track-thought">{thought}</span>}
                            </div>
                            {icons && <span className="track-icons">{icons}</span>}
                          </div>
                        );
                      })}
                    </div>
                    
                    <div className="panel panel-legend-bottom">
                      <span>🎶 - now playing</span><span>💔 - worst</span><span>🌟 - underrated</span><span>👑 - best</span>
                    </div>

                    <div className="panel-right-info">
                      <img src={studioCoverUrl} crossOrigin="anonymous" className="album-cover-small" />
                      <p className="metadata" style={{ fontSize: '20px', lineHeight: 1.4 }}>({selectedAlbum.release_date.substring(0, 4)})<br/>{selectedAlbum.total_tracks} TRACKS<br/>{selectedAlbum.totalMinutes} MIN</p>
                      <div className="panel score-legend-box">
                        <div><span className="g-11">11</span></div>
                        <div><span className="g-9">9-10</span></div>
                        <div><span className="g-7">7-8</span></div>
                        <div><span className="g-5">5-6</span></div>
                        <div><span className="g-3">3-4</span></div>
                        <div><span className="g-1">1-2</span></div>
                      </div>
                    </div>
                  </div>
                </div>
              ))}

              {/* SLIDE 3 */}
              <div className="slide" style={{ display: activeSlide === '3' ? 'flex' : 'none' }}>
                <h2 className="header-text">ALBUM REVIEW</h2>
                <div className="score-overlay">
                  <img src={studioCoverUrl} crossOrigin="anonymous" className="album-cover-main" />
                  <svg
                    className="svg-score-container"
                    width="1000"
                    height="400"
                    viewBox="0 0 1000 400"
                    overflow="visible"
                  >
                    <defs>
                      <linearGradient id="score-gradient" x1="0%" y1="0%" x2="100%" y2="0%">
                        <stop offset="0%" stopColor={scoreGradStart} />
                        <stop offset="100%" stopColor={scoreGradEnd} />
                      </linearGradient>
                    </defs>
                    <text
                      x="500"
                      y="200"
                      className="svg-text-score"
                      fontSize="240"
                      fontWeight="900"
                      fontStyle="italic"
                      fontFamily={activeFontFamily}
                      fill="url(#score-gradient)"
                      stroke="#ffffff"
                      strokeWidth="16"
                      paintOrder="stroke fill"
                      textAnchor="middle"
                      dominantBaseline="middle"
                      style={{
                        fontSize: '240px',
                        fontWeight: 900,
                        fontStyle: 'italic',
                        fontFamily: activeFontFamily,
                      }}
                    >
                      {albumAverage}/10
                    </text>
                  </svg>
                </div>
                <h1 className="album-name" style={{ marginTop: '30px' }}>Overall Rating</h1>
              </div>

              {/* DYNAMIC SLIDE 4s */}
              {rankedChunks.map((chunk, chunkIndex) => (
                <div key={`slide4-${chunkIndex}`} className="slide" style={{ display: activeSlide === `4-${chunkIndex}` ? 'flex' : 'none' }}>
                  <h1 className="track-rankings-header">TRACK RANKINGS</h1>
                  <p className="metadata" style={{ marginBottom: '5px' }}>Best to Worst</p>
                  
                  <div className="layout-grid" style={{ gridTemplateColumns: '860px', gridTemplateRows: '740px' }}>
                    <div className="panel panel-tracks" data-panel-type="slide4" style={{ gridColumn: 1, height: '740px', padding: '34px 46px' }}>
                      {chunk.map((track) => {
                        const colorClass = getScoreClass(track.finalScore, false);
                        return (
                          <div key={track.id} className="track" style={{ flexShrink: 0 }}>
                            <div className="track-info">
                              <span className={`track-name ${colorClass}`}>#{track.rank}. {track.name}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ))}

            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;