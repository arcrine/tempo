import { useEffect, useRef, useState } from 'react';

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const bigint = parseInt(clean, 16);
  return {
    r: (bigint >> 16) & 255,
    g: (bigint >> 8) & 255,
    b: bigint & 255,
  };
}

function buildLut(stops) {
  const lutR = new Uint8ClampedArray(256);
  const lutG = new Uint8ClampedArray(256);
  const lutB = new Uint8ClampedArray(256);

  if (!stops || stops.length === 0) {
    for (let i = 0; i < 256; i++) {
      lutR[i] = lutG[i] = lutB[i] = i;
    }
    return { lutR, lutG, lutB };
  }

  for (let i = 0; i < 256; i++) {
    const pct = (i / 255) * 100;
    let startStop = stops[0];
    let endStop = stops[stops.length - 1];
    for (let j = 0; j < stops.length - 1; j++) {
      if (pct >= stops[j].loc && pct <= stops[j + 1].loc) {
        startStop = stops[j];
        endStop = stops[j + 1];
        break;
      }
    }
    const range = endStop.loc - startStop.loc;
    const t = range === 0 ? 0 : (pct - startStop.loc) / range;
    const sRgb = hexToRgb(startStop.hex);
    const eRgb = hexToRgb(endStop.hex);
    lutR[i] = Math.round(sRgb.r + t * (eRgb.r - sRgb.r));
    lutG[i] = Math.round(sRgb.g + t * (eRgb.g - sRgb.g));
    lutB[i] = Math.round(sRgb.b + t * (eRgb.b - sRgb.b));
  }

  return { lutR, lutG, lutB };
}

/**
 * Deterministic fast hash for repeatable film grain across renders & exports.
 */
function seededNoise(i) {
  let x = (i ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967295 - 0.5;
}

/**
 * Fast 3-pass separable box blur in pure JS (O(w*h) regardless of radius).
 * Avoids CanvasRenderingContext2D.filter, which is a no-op in iOS WKWebView.
 */
function boxBlurRgba(data, width, height, radius, scratch) {
  const r = Math.floor(radius);
  if (r < 1) return;
  const tmp = scratch && scratch.length === data.length ? scratch : new Uint8ClampedArray(data.length);
  const windowSize = r * 2 + 1;

  for (let pass = 0; pass < 3; pass++) {
    // Horizontal pass
    for (let y = 0; y < height; y++) {
      const rowOffset = y * width * 4;
      let sumR = 0, sumG = 0, sumB = 0;
      for (let x = -r; x <= r; x++) {
        const cx = Math.min(width - 1, Math.max(0, x));
        const idx = rowOffset + cx * 4;
        sumR += data[idx];
        sumG += data[idx + 1];
        sumB += data[idx + 2];
      }
      for (let x = 0; x < width; x++) {
        const outIdx = rowOffset + x * 4;
        tmp[outIdx] = sumR / windowSize;
        tmp[outIdx + 1] = sumG / windowSize;
        tmp[outIdx + 2] = sumB / windowSize;
        tmp[outIdx + 3] = 255;

        const addX = Math.min(width - 1, x + r + 1);
        const subX = Math.max(0, x - r);
        const addIdx = rowOffset + addX * 4;
        const subIdx = rowOffset + subX * 4;
        sumR += data[addIdx] - data[subIdx];
        sumG += data[addIdx + 1] - data[subIdx + 1];
        sumB += data[addIdx + 2] - data[subIdx + 2];
      }
    }

    // Vertical pass
    for (let x = 0; x < width; x++) {
      let sumR = 0, sumG = 0, sumB = 0;
      for (let y = -r; y <= r; y++) {
        const cy = Math.min(height - 1, Math.max(0, y));
        const idx = (cy * width + x) * 4;
        sumR += tmp[idx];
        sumG += tmp[idx + 1];
        sumB += tmp[idx + 2];
      }
      for (let y = 0; y < height; y++) {
        const outIdx = (y * width + x) * 4;
        data[outIdx] = sumR / windowSize;
        data[outIdx + 1] = sumG / windowSize;
        data[outIdx + 2] = sumB / windowSize;
        data[outIdx + 3] = 255;

        const addY = Math.min(height - 1, y + r + 1);
        const subY = Math.max(0, y - r);
        const addIdx = (addY * width + x) * 4;
        const subIdx = (subY * width + x) * 4;
        sumR += tmp[addIdx] - tmp[subIdx];
        sumG += tmp[addIdx + 1] - tmp[subIdx + 1];
        sumB += tmp[addIdx + 2] - tmp[subIdx + 2];
      }
    }
  }
}

/**
 * Renders a blurred, brightness/contrast-adjusted, gradient-mapped background directly
 * onto a <canvas> with optional stylized effects so html-to-image PNG exports always
 * match the live preview reliably.
 */
export default function GradientBackground({
  imageUrl,
  stops,
  brightness,
  contrast,
  blurAmount = 35,
  bgEffect = 'none',
  effectIntensity = 0.6,
  svgFilterTable,
}) {
  const canvasRef = useRef(null);
  const workCanvasRef = useRef(null);
  const blurScratchRef = useRef(null);
  const imageRef = useRef(null);
  const [loadedSrc, setLoadedSrc] = useState(null);
  const [bgDataUrl, setBgDataUrl] = useState(null);
  const [fallbackForSrc, setFallbackForSrc] = useState(null);
  const useFallback = !imageUrl || fallbackForSrc === imageUrl;

  // Load image with CORS enabled whenever imageUrl changes
  useEffect(() => {
    if (!imageUrl) return;
    let cancelled = false;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      imageRef.current = img;
      setLoadedSrc(imageUrl);
    };
    img.onerror = () => {
      if (cancelled) return;
      setFallbackForSrc(imageUrl);
    };
    img.src = imageUrl;

    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  // Render blurred + brightness/contrast + gradient map + stylized effect into an offscreen canvas
  // and bake it into a static JPEG dataUrl <img> so html-to-image captures identical pixels on EVERY slide.
  // Slightly debounced + RAF-scheduled so dragging Blur/Contrast/Brightness sliders never lags.
  useEffect(() => {
    if (useFallback || !imageRef.current || loadedSrc !== imageUrl) return;
    let cancelled = false;
    let rafId = 0;

    const renderBg = () => {
      if (cancelled || !imageRef.current) return;
      const canvas = canvasRef.current || document.createElement('canvas');
      canvasRef.current = canvas;

      const workSize = 270;
      const outSize = 1080;
      const parsedStrength = Number(effectIntensity);
      const strength = Math.min(1, Math.max(0, Number.isFinite(parsedStrength) ? parsedStrength : 0.6));
      const parsedBlur = Number(blurAmount);
      const blurPx = Math.max(0, Number.isFinite(parsedBlur) ? parsedBlur : 35);

      try {
        const blurCanvas = workCanvasRef.current || document.createElement('canvas');
        workCanvasRef.current = blurCanvas;
        blurCanvas.width = workSize;
        blurCanvas.height = workSize;
        const bCtx = blurCanvas.getContext('2d', { willReadFrequently: true });
        if (!bCtx) throw new Error('No 2D context');

        const b = Number(brightness) || 0.7;
        const c = Number(contrast) || 1.2;

        const pad = workSize * 0.15;
        const drawSize = workSize + pad * 2;
        const scaledBlur = Math.round(blurPx * (workSize / 1080));

        bCtx.clearRect(0, 0, workSize, workSize);
        if (bgEffect === 'radial') {
          // Multi-pass radial bloom zoom (blurred in pure JS below for iOS WKWebView support)
          const layers = 4;
          for (let l = 0; l < layers; l++) {
            const zoom = 1 + (l / layers) * (0.28 * strength);
            const w = drawSize * zoom;
            const offset = (workSize - w) / 2;
            bCtx.globalAlpha = l === 0 ? 1 : 0.28;
            bCtx.drawImage(imageRef.current, offset, offset, w, w);
          }
          bCtx.globalAlpha = 1;
        } else {
          bCtx.drawImage(imageRef.current, -pad, -pad, drawSize, drawSize);
        }

        // Apply pure-JS brightness/contrast + Gaussian-like blur + luminance -> gradient map LUT
        const imgData = bCtx.getImageData(0, 0, workSize, workSize);
        const data = imgData.data;

        if (b !== 1 || c !== 1) {
          for (let i = 0; i < data.length; i += 4) {
            let r = data[i] * b;
            let g = data[i + 1] * b;
            let bl = data[i + 2] * b;
            r = (r - 128) * c + 128;
            g = (g - 128) * c + 128;
            bl = (bl - 128) * c + 128;
            data[i] = Math.min(255, Math.max(0, r));
            data[i + 1] = Math.min(255, Math.max(0, g));
            data[i + 2] = Math.min(255, Math.max(0, bl));
          }
        }

        const blurRadius = bgEffect === 'radial'
          ? Math.max(2, Math.round(scaledBlur * 0.9))
          : Math.round(scaledBlur * 0.9);
        if (blurRadius >= 1) {
          if (!blurScratchRef.current || blurScratchRef.current.length !== data.length) {
            blurScratchRef.current = new Uint8ClampedArray(data.length);
          }
          boxBlurRgba(data, workSize, workSize, blurRadius, blurScratchRef.current);
        }

        const { lutR, lutG, lutB } = buildLut(stops);
        const posterLevels = Math.max(2, Math.round(6 - strength * 3.5));

        for (let i = 0; i < data.length; i += 4) {
          let lum = Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
          if (bgEffect === 'poster') {
            const step = 255 / (posterLevels - 1);
            lum = Math.round(Math.round(lum / step) * step);
          }
          lum = Math.min(255, Math.max(0, lum));
          data[i] = lutR[lum];
          data[i + 1] = lutG[lum];
          data[i + 2] = lutB[lum];
        }
        bCtx.putImageData(imgData, 0, 0);

        // Upscale to final 1080x1080 canvas
        canvas.width = outSize;
        canvas.height = outSize;
        const outCtx = canvas.getContext('2d');
        outCtx.imageSmoothingEnabled = true;
        outCtx.imageSmoothingQuality = 'high';
        outCtx.clearRect(0, 0, outSize, outSize);
        outCtx.drawImage(blurCanvas, 0, 0, outSize, outSize);

        // Post-effects at full export resolution so patterns stay razor-sharp
        if (bgEffect === 'grain' && strength > 0) {
          const grainCanvas = document.createElement('canvas');
          const gSize = 360;
          grainCanvas.width = gSize;
          grainCanvas.height = gSize;
          const gCtx = grainCanvas.getContext('2d');
          const gData = gCtx.createImageData(gSize, gSize);
          const amp = 90 * strength;
          for (let i = 0; i < gData.data.length; i += 4) {
            const n = 128 + seededNoise(i) * amp;
            gData.data[i] = gData.data[i + 1] = gData.data[i + 2] = n;
            gData.data[i + 3] = Math.round(115 * strength);
          }
          gCtx.putImageData(gData, 0, 0);
          outCtx.save();
          outCtx.globalCompositeOperation = 'overlay';
          const pat = outCtx.createPattern(grainCanvas, 'repeat');
          outCtx.fillStyle = pat;
          outCtx.fillRect(0, 0, outSize, outSize);
          outCtx.restore();
        } else if (bgEffect === 'halftone' && strength > 0) {
          const spacing = 18;
          const sampleCanvas = document.createElement('canvas');
          const gridCount = Math.ceil(outSize / spacing);
          sampleCanvas.width = gridCount;
          sampleCanvas.height = gridCount;
          const sCtx = sampleCanvas.getContext('2d');
          sCtx.drawImage(blurCanvas, 0, 0, gridCount, gridCount);
          const sData = sCtx.getImageData(0, 0, gridCount, gridCount).data;

          outCtx.save();
          outCtx.fillStyle = `rgba(0, 0, 0, ${0.42 + strength * 0.45})`;
          outCtx.fillRect(0, 0, outSize, outSize);
          for (let y = 0; y < gridCount; y++) {
            for (let x = 0; x < gridCount; x++) {
              const idx = (y * gridCount + x) * 4;
              const r = sData[idx];
              const g = sData[idx + 1];
              const bl = sData[idx + 2];
              const lum = (0.2126 * r + 0.7152 * g + 0.0722 * bl) / 255;
              const radius = (0.25 + lum * 0.62) * (spacing * 0.55) * (0.7 + strength * 0.45);
              outCtx.fillStyle = `rgb(${r}, ${g}, ${bl})`;
              outCtx.beginPath();
              outCtx.arc(x * spacing + spacing / 2, y * spacing + spacing / 2, radius, 0, Math.PI * 2);
              outCtx.fill();
            }
          }
          outCtx.restore();
        } else if (bgEffect === 'scanlines' && strength > 0) {
          outCtx.save();
          const alpha = 0.08 + strength * 0.3;
          outCtx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
          for (let y = 0; y < outSize; y += 6) {
            outCtx.fillRect(0, y, outSize, 2);
          }
          outCtx.restore();
        } else if (bgEffect === 'vignette' && strength > 0) {
          outCtx.save();
          const grad = outCtx.createRadialGradient(
            outSize / 2,
            outSize / 2,
            outSize * (0.28 - strength * 0.1),
            outSize / 2,
            outSize / 2,
            outSize * 0.72
          );
          grad.addColorStop(0, 'rgba(0,0,0,0)');
          grad.addColorStop(1, `rgba(0,0,0,${0.45 + strength * 0.48})`);
          outCtx.fillStyle = grad;
          outCtx.fillRect(0, 0, outSize, outSize);
          outCtx.restore();
        } else if (bgEffect === 'grid' && strength > 0) {
          outCtx.save();
          outCtx.strokeStyle = `rgba(255, 255, 255, ${0.06 + strength * 0.16})`;
          outCtx.lineWidth = 1.5;
          const step = 60;
          for (let p = 0; p <= outSize; p += step) {
            outCtx.beginPath();
            outCtx.moveTo(p, 0);
            outCtx.lineTo(p, outSize);
            outCtx.stroke();
            outCtx.beginPath();
            outCtx.moveTo(0, p);
            outCtx.lineTo(outSize, p);
            outCtx.stroke();
          }
          outCtx.restore();
        }
        // Use high-quality JPEG so iOS WKWebView decodes the 1080x1080 data URL rapidly inside <foreignObject>
        if (!cancelled) {
          setBgDataUrl(canvas.toDataURL('image/jpeg', 0.92));
        }
      } catch {
        if (!cancelled) setFallbackForSrc(imageUrl);
      }
    };

    const timer = setTimeout(() => {
      rafId = requestAnimationFrame(renderBg);
    }, 30);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [imageUrl, loadedSrc, stops, brightness, contrast, blurAmount, bgEffect, effectIntensity, useFallback]);

  if (useFallback) {
    if (!imageUrl) {
      return (
        <div
          className="bg-blur-canvas"
          aria-hidden="true"
          style={{
            background: `linear-gradient(135deg, ${(stops?.[0]?.hex || '#09090b')}, ${(stops?.[stops.length - 1]?.hex || '#18181b')})`,
          }}
        />
      );
    }
    return (
      <>
        <svg style={{ width: 0, height: 0, position: 'absolute' }} aria-hidden="true" focusable="false">
          <defs>
            <filter id="dynamic-gmap-fallback" colorInterpolationFilters="sRGB">
              <feColorMatrix type="matrix" values="0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0 0 0 1 0" />
              <feComponentTransfer>
                <feFuncR type="table" tableValues={svgFilterTable.r} />
                <feFuncG type="table" tableValues={svgFilterTable.g} />
                <feFuncB type="table" tableValues={svgFilterTable.b} />
              </feComponentTransfer>
            </filter>
          </defs>
        </svg>
        <img
          src={imageUrl}
          crossOrigin="anonymous"
          className="bg-blur"
          alt=""
          style={{ filter: `brightness(${brightness}) contrast(${contrast}) blur(${blurAmount}px) url(#dynamic-gmap-fallback)` }}
        />
      </>
    );
  }

  if (!bgDataUrl) {
    return <div className="bg-blur-canvas" aria-hidden="true" style={{ background: '#09090b' }} />;
  }

  return (
    <img
      src={bgDataUrl}
      className="bg-blur-canvas"
      width={1080}
      height={1080}
      alt=""
      aria-hidden="true"
    />
  );
}
