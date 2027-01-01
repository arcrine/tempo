import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const AUDIO_EXT_MIME = {
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
};

const PENALTY_TERMS = [
  'live',
  'reaction',
  'cover',
  'karaoke',
  'instrumental',
  'slowed',
  'reverb',
  'nightcore',
  '8d',
  'remix',
  'acoustic',
  'tutorial',
  'piano',
  'guitar',
  'teaser',
  'trailer',
  '1 hour',
  'loop',
  'sped up',
  'bass boosted',
  'concert',
];

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function readBinaryBody(req, maxBytes = 150 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('File too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function getAlbumDir(cacheRoot, albumId) {
  return path.join(cacheRoot, albumId);
}

function readMeta(albumDir) {
  const metaPath = path.join(albumDir, 'meta.json');
  if (!fs.existsSync(metaPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch {
    return {};
  }
}

function writeMeta(albumDir, meta) {
  fs.mkdirSync(albumDir, { recursive: true });
  fs.writeFileSync(path.join(albumDir, 'meta.json'), JSON.stringify(meta, null, 2));
}

function findTrackFile(albumDir, trackId) {
  if (!fs.existsSync(albumDir)) return null;
  const files = fs.readdirSync(albumDir);
  for (const file of files) {
    const parsed = path.parse(file);
    if (parsed.name === trackId && AUDIO_EXT_MIME[parsed.ext.toLowerCase()]) {
      return file;
    }
  }
  return null;
}

function removeExistingTrackFiles(albumDir, trackId) {
  if (!fs.existsSync(albumDir)) return;
  for (const file of fs.readdirSync(albumDir)) {
    const parsed = path.parse(file);
    if (parsed.name === trackId && AUDIO_EXT_MIME[parsed.ext.toLowerCase()]) {
      fs.rmSync(path.join(albumDir, file), { force: true });
    }
  }
}

function normalize(str) {
  return (str || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function scoreCandidate(entry, { artist, title, durationMs }) {
  const candTitle = normalize(entry.title);
  const candChannel = normalize(entry.channel || entry.uploader || '');
  const normArtist = normalize(artist);
  const normTitle = normalize(title);
  const expectedSec = durationMs ? durationMs / 1000 : 0;

  let score = 0;

  // Channel / Topic bonus
  const rawChannel = (entry.channel || entry.uploader || '').toLowerCase();
  if (rawChannel.includes(' - topic')) score += 45;
  else if (normArtist && candChannel.includes(normArtist)) score += 25;
  if (rawChannel.includes('vevo')) score += 20;

  // Title relevance
  if (normTitle && candTitle.includes(normTitle)) score += 35;
  else {
    const words = normTitle.split(' ').filter((w) => w.length > 2);
    if (words.length > 0) {
      const hits = words.filter((w) => candTitle.includes(w)).length;
      score += Math.round((hits / words.length) * 30);
    }
  }
  if (normArtist && candTitle.includes(normArtist)) score += 10;

  // Official audio bonuses
  if (candTitle.includes('official audio')) score += 18;
  else if (candTitle.includes('audio')) score += 8;

  // Duration closeness
  if (expectedSec > 0 && typeof entry.duration === 'number' && entry.duration > 0) {
    const diff = Math.abs(entry.duration - expectedSec);
    if (diff <= 3) score += 40;
    else if (diff <= 8) score += 28;
    else if (diff <= 15) score += 15;
    else if (diff <= 30) score -= 5;
    else if (diff <= 60) score -= 25;
    else score -= 60;
  }

  // Penalize non-studio versions unless the track title itself mentions them
  const combinedSource = `${normTitle} ${normArtist}`;
  for (const term of PENALTY_TERMS) {
    if (candTitle.includes(term) && !combinedSource.includes(term)) {
      score -= 35;
    }
  }

  return score;
}

async function pickBestYouTubeMatch({ artist, title, album, durationMs }) {
  const query = `${artist} ${title} audio`;
  const { stdout } = await execFileAsync(
    'yt-dlp',
    ['--dump-json', '--flat-playlist', '--no-warnings', '--', `ytsearch6:${query}`],
    { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }
  );

  const entries = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  if (entries.length === 0) {
    throw new Error(`No YouTube results found for "${artist} - ${title}"${album ? ` (${album})` : ''}`);
  }

  const ranked = entries
    .map((entry) => ({ entry, score: scoreCandidate(entry, { artist, title, durationMs }) }))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0].entry;
  const videoUrl = best.url?.startsWith('http')
    ? best.url
    : best.id
      ? `https://www.youtube.com/watch?v=${best.id}`
      : null;

  if (!videoUrl) {
    throw new Error('Could not resolve video URL from search results');
  }

  return {
    videoUrl,
    videoTitle: best.title || title,
    uploader: best.channel || best.uploader || '',
    duration: best.duration || null,
  };
}

function validateExternalUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('-')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

let resolvedYtDlpBin = null;

function resolveYtDlpPathFast() {
  if (resolvedYtDlpBin && (resolvedYtDlpBin === 'yt-dlp' || fs.existsSync(resolvedYtDlpBin))) {
    return resolvedYtDlpBin;
  }

  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const linkCandidate = path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'yt-dlp.exe');
    if (fs.existsSync(linkCandidate)) {
      resolvedYtDlpBin = linkCandidate;
      return linkCandidate;
    }
    const wingetPkgRoot = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    if (fs.existsSync(wingetPkgRoot)) {
      for (const entry of fs.readdirSync(wingetPkgRoot)) {
        if (entry.toLowerCase().startsWith('yt-dlp')) {
          const candidate = path.join(wingetPkgRoot, entry, 'yt-dlp.exe');
          if (fs.existsSync(candidate)) {
            resolvedYtDlpBin = candidate;
            return candidate;
          }
        }
      }
    }
  }

  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const exeNames = process.platform === 'win32' ? ['yt-dlp.exe', 'yt-dlp.cmd', 'yt-dlp.bat'] : ['yt-dlp'];
  for (const dir of pathDirs) {
    for (const exe of exeNames) {
      const candidate = path.join(dir, exe);
      if (fs.existsSync(candidate)) {
        resolvedYtDlpBin = candidate;
        return candidate;
      }
    }
  }

  return null;
}

async function findYtDlpBin() {
  const bin = resolveYtDlpPathFast();
  if (bin) {
    return { available: true, bin, version: null };
  }
  return { available: false, bin: 'yt-dlp', version: null };
}

function readAndDeleteInfoJson(albumDir, trackId) {
  if (!fs.existsSync(albumDir)) return null;
  for (const file of fs.readdirSync(albumDir)) {
    if (file.startsWith(`${trackId}.`) && file.endsWith('.info.json')) {
      const full = path.join(albumDir, file);
      try {
        const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
        return parsed;
      } catch {
        return null;
      } finally {
        fs.rmSync(full, { force: true });
      }
    }
  }
  return null;
}

function getOptionalCookieArgs() {
  const browser = (process.env.AURA_YTDLP_COOKIES || '').trim();
  if (!browser) return [];
  return ['--cookies-from-browser', browser];
}

async function execYtDlpSingleShot(bin, args, { albumDir, trackId }) {
  try {
    await execFileAsync(bin, args, { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
    return true;
  } catch (err) {
    // yt-dlp exits with code 101 when --max-downloads 1 finishes the download
    if (err?.code === 101 && findTrackFile(albumDir, trackId)) {
      return true;
    }
    throw err;
  }
}

async function runSingleCallDownload({ albumDir, trackId, artist, title, durationMs, customUrl }) {
  const { bin, available } = await findYtDlpBin();
  if (!available) {
    throw new Error('yt-dlp was not found. Make sure it is installed and on PATH.');
  }

  const outputTemplate = path.join(albumDir, `${trackId}.%(ext)s`);
  const cookieArgs = getOptionalCookieArgs();
  const baseArgs = [
    '--no-playlist',
    '--no-warnings',
    '--no-mtime',
    '--write-info-json',
    '-f',
    'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio',
    '-o',
    outputTemplate,
    ...cookieArgs,
  ];

  const attempts = [];
  if (customUrl) {
    attempts.push([...baseArgs, '--', customUrl]);
    attempts.push([
      '--no-playlist',
      '--no-warnings',
      '--no-mtime',
      '--write-info-json',
      '--extractor-args',
      'youtube:player_client=default,-android_vr',
      '-f',
      'bestaudio/best',
      '-o',
      outputTemplate,
      ...cookieArgs,
      '--',
      customUrl,
    ]);
  } else {
    const query = `${artist} ${title} audio`.trim();
    const expectedSec = durationMs ? Math.round(durationMs / 1000) : 0;

    // Fast single-call search + download with duration guardrail (avoids 1-hour loops/clips/live)
    if (expectedSec > 20) {
      const minSec = Math.max(15, expectedSec - 45);
      const maxSec = expectedSec + 45;
      attempts.push([
        ...baseArgs,
        '--max-downloads',
        '1',
        '--match-filter',
        `!is_live & duration >= ${minSec} & duration <= ${maxSec}`,
        '--',
        `ytsearch4:${query}`,
      ]);
    }
    // Fallback without duration filter if strict window skipped the track
    attempts.push([...baseArgs, '--max-downloads', '1', '--', `ytsearch1:${query}`]);
    attempts.push([
      '--no-playlist',
      '--no-warnings',
      '--no-mtime',
      '--write-info-json',
      '--extractor-args',
      'youtube:player_client=default,-android_vr',
      '-f',
      'bestaudio/best',
      '--max-downloads',
      '1',
      '-o',
      outputTemplate,
      ...cookieArgs,
      '--',
      `ytsearch1:${query}`,
    ]);
  }

  let lastErr = null;
  let sawBlock = false;

  for (const args of attempts) {
    removeExistingTrackFiles(albumDir, trackId);
    try {
      await execYtDlpSingleShot(bin, args, { albumDir, trackId });
      const savedFile = findTrackFile(albumDir, trackId);
      if (savedFile) {
        const infoJson = readAndDeleteInfoJson(albumDir, trackId);
        return { savedFile, infoJson };
      }
    } catch (err) {
      lastErr = err;
      const msg = `${err?.stderr || ''}\n${err?.message || ''}`;
      if (/403|Forbidden|The page needs to be reloaded|SABR|Sign in to confirm/i.test(msg)) {
        sawBlock = true;
      }
    }
  }

  if (sawBlock) {
    throw new Error('YouTube blocked this download. Try again, update yt-dlp ("yt-dlp -U"), or paste a different URL in Audio Options.');
  }
  throw lastErr || new Error('Could not find or download audio for this track.');
}

export function ytdlpServerPlugin(options = {}) {
  const cacheRoot = options.cacheRoot || path.resolve(process.cwd(), '.aura-cache');
  const activeDownloads = new Map();

  return {
    name: 'aura-ytdlp-plugin',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || '';
        if (!rawUrl.startsWith('/api/')) {
          return next();
        }

        const urlObj = new URL(rawUrl, 'http://127.0.0.1');
        const pathname = urlObj.pathname;

        try {
          // GET /api/ytdlp-status
          if (req.method === 'GET' && pathname === '/api/ytdlp-status') {
            const status = await findYtDlpBin();
            return sendJson(res, 200, { available: status.available, version: status.version, cacheRoot });
          }

          // GET /api/album-cache?albumId=...
          if (req.method === 'GET' && pathname === '/api/album-cache') {
            const albumId = urlObj.searchParams.get('albumId') || '';
            if (!SAFE_ID_RE.test(albumId)) {
              return sendJson(res, 400, { error: 'Invalid albumId' });
            }
            const albumDir = getAlbumDir(cacheRoot, albumId);
            if (!fs.existsSync(albumDir)) {
              return sendJson(res, 200, { tracks: {} });
            }
            const meta = readMeta(albumDir);
            const tracks = {};
            for (const file of fs.readdirSync(albumDir)) {
              const parsed = path.parse(file);
              const ext = parsed.ext.toLowerCase();
              if (!AUDIO_EXT_MIME[ext] || !SAFE_ID_RE.test(parsed.name)) continue;
              const stat = fs.statSync(path.join(albumDir, file));
              const info = meta[parsed.name] || {};
              tracks[parsed.name] = {
                url: `/api/audio/${albumId}/${parsed.name}?v=${Math.round(stat.mtimeMs)}`,
                size: stat.size,
                ext,
                sourceType: info.sourceType || 'ytdlp',
                videoTitle: info.videoTitle || '',
                uploader: info.uploader || '',
                sourceUrl: info.sourceUrl || '',
                duration: info.duration || null,
              };
            }
            return sendJson(res, 200, { tracks });
          }

          // DELETE /api/album-cache/:albumId
          if (req.method === 'DELETE' && pathname.startsWith('/api/album-cache/')) {
            const albumId = pathname.slice('/api/album-cache/'.length);
            if (!SAFE_ID_RE.test(albumId)) {
              return sendJson(res, 400, { error: 'Invalid albumId' });
            }
            const albumDir = getAlbumDir(cacheRoot, albumId);
            if (fs.existsSync(albumDir)) {
              fs.rmSync(albumDir, { recursive: true, force: true });
            }
            return sendJson(res, 200, { ok: true });
          }

          // POST /api/download-track
          if (req.method === 'POST' && pathname === '/api/download-track') {
            const body = await readJsonBody(req);
            const albumId = String(body.albumId || '');
            const trackId = String(body.trackId || '');
            const { artist, title, durationMs, customUrl, force } = body;

            if (!SAFE_ID_RE.test(albumId) || !SAFE_ID_RE.test(trackId)) {
              return sendJson(res, 400, { error: 'Invalid albumId or trackId' });
            }

            const albumDir = getAlbumDir(cacheRoot, albumId);
            const key = `${albumId}:${trackId}`;

            if (!force && !customUrl) {
              const existing = findTrackFile(albumDir, trackId);
              if (existing) {
                const stat = fs.statSync(path.join(albumDir, existing));
                const meta = readMeta(albumDir)[trackId] || {};
                return sendJson(res, 200, {
                  status: 'cached',
                  url: `/api/audio/${albumId}/${trackId}?v=${Math.round(stat.mtimeMs)}`,
                  size: stat.size,
                  ...meta,
                });
              }
            }

            let promise = activeDownloads.get(key);
            if (!promise) {
              promise = (async () => {
                fs.mkdirSync(albumDir, { recursive: true });
                let validatedCustomUrl = null;
                if (customUrl) {
                  validatedCustomUrl = validateExternalUrl(customUrl);
                  if (!validatedCustomUrl) {
                    throw new Error('Invalid URL provided. Paste a valid http(s) link.');
                  }
                }

                const { savedFile, infoJson } = await runSingleCallDownload({
                  albumDir,
                  trackId,
                  artist: artist || '',
                  title: title || '',
                  durationMs,
                  customUrl: validatedCustomUrl,
                });

                const stat = fs.statSync(path.join(albumDir, savedFile));
                const meta = readMeta(albumDir);
                meta[trackId] = {
                  file: savedFile,
                  sourceType: validatedCustomUrl ? 'custom' : 'ytdlp',
                  sourceUrl: infoJson?.webpage_url || validatedCustomUrl || '',
                  videoTitle: infoJson?.title || title || '',
                  uploader: infoJson?.channel || infoJson?.uploader || '',
                  duration: infoJson?.duration || null,
                  downloadedAt: new Date().toISOString(),
                };
                writeMeta(albumDir, meta);

                return {
                  status: 'downloaded',
                  url: `/api/audio/${albumId}/${trackId}?v=${Math.round(stat.mtimeMs)}`,
                  size: stat.size,
                  ...meta[trackId],
                };
              })().finally(() => {
                activeDownloads.delete(key);
              });
              activeDownloads.set(key, promise);
            }

            const result = await promise;
            return sendJson(res, 200, result);
          }

          // POST /api/upload-track?albumId=...&trackId=...&filename=...
          if (req.method === 'POST' && pathname === '/api/upload-track') {
            const albumId = urlObj.searchParams.get('albumId') || '';
            const trackId = urlObj.searchParams.get('trackId') || '';
            const filename = urlObj.searchParams.get('filename') || 'audio.mp3';

            if (!SAFE_ID_RE.test(albumId) || !SAFE_ID_RE.test(trackId)) {
              return sendJson(res, 400, { error: 'Invalid albumId or trackId' });
            }

            const ext = path.extname(filename).toLowerCase();
            if (!AUDIO_EXT_MIME[ext]) {
              return sendJson(res, 400, { error: `Unsupported audio format: ${ext || 'unknown'}` });
            }

            const buffer = await readBinaryBody(req);
            const albumDir = getAlbumDir(cacheRoot, albumId);
            fs.mkdirSync(albumDir, { recursive: true });
            removeExistingTrackFiles(albumDir, trackId);

            const savedFile = `${trackId}${ext}`;
            const fullPath = path.join(albumDir, savedFile);
            fs.writeFileSync(fullPath, buffer);
            const stat = fs.statSync(fullPath);

            const meta = readMeta(albumDir);
            meta[trackId] = {
              file: savedFile,
              sourceType: 'local',
              sourceUrl: '',
              videoTitle: filename,
              uploader: 'Local file',
              duration: null,
              downloadedAt: new Date().toISOString(),
            };
            writeMeta(albumDir, meta);

            return sendJson(res, 200, {
              status: 'uploaded',
              url: `/api/audio/${albumId}/${trackId}?v=${Math.round(stat.mtimeMs)}`,
              size: stat.size,
              ...meta[trackId],
            });
          }

          // DELETE /api/audio/:albumId/:trackId (single-track cleanup for delete-after-play mode)
          if (req.method === 'DELETE' && pathname.startsWith('/api/audio/')) {
            const parts = pathname.slice('/api/audio/'.length).split('/');
            if (parts.length !== 2) {
              return sendJson(res, 400, { error: 'Invalid audio path' });
            }
            const [albumId, trackId] = parts;
            if (!SAFE_ID_RE.test(albumId) || !SAFE_ID_RE.test(trackId)) {
              return sendJson(res, 400, { error: 'Invalid albumId or trackId' });
            }
            const albumDir = getAlbumDir(cacheRoot, albumId);
            removeExistingTrackFiles(albumDir, trackId);
            const meta = readMeta(albumDir);
            if (meta[trackId]) {
              delete meta[trackId];
              writeMeta(albumDir, meta);
            }
            return sendJson(res, 200, { ok: true });
          }

          // GET /api/audio/:albumId/:trackId (with full HTTP Range support for seeking)
          if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/api/audio/')) {
            const parts = pathname.slice('/api/audio/'.length).split('/');
            if (parts.length !== 2) {
              return sendJson(res, 400, { error: 'Invalid audio path' });
            }
            const [albumId, trackId] = parts;
            if (!SAFE_ID_RE.test(albumId) || !SAFE_ID_RE.test(trackId)) {
              return sendJson(res, 400, { error: 'Invalid albumId or trackId' });
            }

            const albumDir = getAlbumDir(cacheRoot, albumId);
            const fileName = findTrackFile(albumDir, trackId);
            if (!fileName) {
              res.statusCode = 404;
              res.end('Audio file not found');
              return;
            }

            const filePath = path.join(albumDir, fileName);
            const stat = fs.statSync(filePath);
            const ext = path.extname(fileName).toLowerCase();
            const contentType = AUDIO_EXT_MIME[ext] || 'application/octet-stream';
            const fileSize = stat.size;
            const range = req.headers.range;

            res.setHeader('Content-Type', contentType);
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Cache-Control', 'no-cache');

            if (range) {
              const match = range.match(/bytes=(\d*)-(\d*)/);
              if (!match) {
                res.statusCode = 416;
                res.setHeader('Content-Range', `bytes */${fileSize}`);
                res.end();
                return;
              }
              const start = match[1] ? parseInt(match[1], 10) : 0;
              const end = match[2] ? Math.min(parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
              if (start >= fileSize || start > end) {
                res.statusCode = 416;
                res.setHeader('Content-Range', `bytes */${fileSize}`);
                res.end();
                return;
              }
              res.statusCode = 206;
              res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
              res.setHeader('Content-Length', end - start + 1);
              if (req.method === 'HEAD') {
                res.end();
                return;
              }
              fs.createReadStream(filePath, { start, end }).pipe(res);
            } else {
              res.statusCode = 200;
              res.setHeader('Content-Length', fileSize);
              if (req.method === 'HEAD') {
                res.end();
                return;
              }
              fs.createReadStream(filePath).pipe(res);
            }
            return;
          }

          return sendJson(res, 404, { error: 'Not found' });
        } catch (err) {
          console.error('[aura-ytdlp-plugin]', err);
          return sendJson(res, 500, { error: err?.message || 'Internal server error' });
        }
      });
    },
  };
}
