/*
 * Adapted from living-ascii (https://github.com/yusen-dev/living-ascii)
 * MIT License — Copyright (c) 2026 Yusen
 *
 * Derives ridge height, clump height, and local strand orientation (structure
 * tensor) directly from the source photograph.
 */
import * as THREE from "three";

const REF_MAP_WIDTH = 640;
const MAP_WIDTH = 384;
const SIGMA_SCALE = MAP_WIDTH / REF_MAP_WIDTH;

export interface DerivedMaps {
  tex: THREE.DataTexture;
  dominant: number;
  coherence: number;
  tint: [number, number, number];
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load image: ${url}`));
    img.src = url;
  });
}

export function cropToAspect(
  img: HTMLImageElement,
  aspect: number,
  focus: [number, number] = [0.5, 0.5],
): HTMLCanvasElement {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  let w = srcW;
  let h = srcH;
  if (w / h > aspect) {
    w = Math.max(2, Math.round(h * aspect));
  } else {
    h = Math.max(2, Math.round(w / aspect));
  }
  const clamp = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);
  const [fx, fy] = focus;
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext("2d");
  if (!ctx) {
    throw new Error("Could not acquire 2D canvas context for cropping");
  }
  ctx.drawImage(img, (srcW - w) * clamp(fx), (srcH - h) * clamp(fy), w, h, 0, 0, w, h);
  return cv;
}

function blur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i += 1) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    k[i + r] = v;
    sum += v;
  }
  for (let i = 0; i < k.length; i += 1) {
    k[i] /= sum;
  }

  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);

  for (let y = 0; y < h; y += 1) {
    const rowOffset = y * w;
    for (let x = 0; x < w; x += 1) {
      let s = 0;
      for (let i = -r; i <= r; i += 1) {
        const sx = x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i;
        s += src[rowOffset + sx] * k[i + r];
      }
      tmp[rowOffset + x] = s;
    }
  }

  for (let y = 0; y < h; y += 1) {
    const rowOffset = y * w;
    for (let x = 0; x < w; x += 1) {
      let s = 0;
      for (let i = -r; i <= r; i += 1) {
        const sy = y + i < 0 ? 0 : y + i >= h ? h - 1 : y + i;
        s += tmp[sy * w + x] * k[i + r];
      }
      out[rowOffset + x] = s;
    }
  }

  return out;
}

function normalise(values: Float32Array): Float32Array {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }

  const range = Math.max(max - min, 1e-6);
  const bins = 1024;
  const hist = new Uint32Array(bins);
  const invRange = (bins - 1) / range;

  for (let i = 0; i < values.length; i += 1) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((values[i] - min) * invRange)));
    hist[idx] += 1;
  }

  const loTarget = Math.floor(values.length * 0.01);
  const hiTarget = Math.floor(values.length * 0.99);
  let acc = 0;
  let loBin = 0;
  let hiBin = bins - 1;
  let foundLo = false;

  for (let b = 0; b < bins; b += 1) {
    acc += hist[b];
    if (!foundLo && acc >= loTarget) {
      loBin = b;
      foundLo = true;
    }
    if (acc >= hiTarget) {
      hiBin = b;
      break;
    }
  }

  const lo = min + (loBin / (bins - 1)) * range;
  const hi = min + (hiBin / (bins - 1)) * range;
  const invSpan = 1 / Math.max(hi - lo, 1e-6);

  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i += 1) {
    const v = (values[i] - lo) * invSpan;
    out[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  return out;
}

export function deriveMaps(source: HTMLImageElement | HTMLCanvasElement): DerivedMaps {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
  const w = MAP_WIDTH;
  const h = Math.max(2, Math.round((MAP_WIDTH * srcH) / srcW));

  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext("2d");
  if (!ctx) {
    throw new Error("Could not acquire 2D canvas context for map analysis");
  }
  ctx.drawImage(source, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;

  const L = new Float32Array(w * h);
  const tint: [number, number, number] = [0, 0, 0];

  // Rows stored bottom-up to match GL texture coordinates
  for (let y = 0; y < h; y += 1) {
    const dstRow = (h - 1 - y) * w;
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const r = px[i] / 255;
      const g = px[i + 1] / 255;
      const b = px[i + 2] / 255;
      L[dstRow + x] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      tint[0] += r ** 2.2;
      tint[1] += g ** 2.2;
      tint[2] += b ** 2.2;
    }
  }

  const tmax = Math.max(tint[0], tint[1], tint[2], 1e-6);
  const ridge = normalise(blur(L, w, h, 14 * SIGMA_SCALE));
  const clump = normalise(blur(L, w, h, 3.5 * SIGMA_SCALE));
  const fine = blur(L, w, h, Math.max(0.7, 1.0 * SIGMA_SCALE));

  const gxx = new Float32Array(w * h);
  const gyy = new Float32Array(w * h);
  const gxy = new Float32Array(w * h);

  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const gx = (fine[i + 1] - fine[i - 1]) * 0.5;
      const gy = (fine[i + w] - fine[i - w]) * 0.5;
      gxx[i] = gx * gx;
      gyy[i] = gy * gy;
      gxy[i] = gx * gy;
    }
  }

  const Jxx = blur(gxx, w, h, 4 * SIGMA_SCALE);
  const Jyy = blur(gyy, w, h, 4 * SIGMA_SCALE);
  const Jxy = blur(gxy, w, h, 4 * SIGMA_SCALE);

  const data = new Uint8Array(w * h * 4);
  let sx = 0;
  let sy = 0;

  for (let i = 0; i < w * h; i += 1) {
    const tr = Jxx[i] + Jyy[i] + 1e-9;
    // Strands run perpendicular to the luminance gradient: negate its doubled angle
    const vx = -(Jxx[i] - Jyy[i]) / tr;
    const vy = -(2 * Jxy[i]) / tr;
    sx += vx;
    sy += vy;
    data[i * 4] = Math.round(ridge[i] * 255);
    data[i * 4 + 1] = Math.round(clump[i] * 255);
    data[i * 4 + 2] = Math.round((0.5 + 0.5 * vx) * 255);
    data[i * 4 + 3] = Math.round((0.5 + 0.5 * vy) * 255);
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;

  let dominant = 0.5 * Math.atan2(sy, sx);
  if (Math.abs(Math.cos(dominant)) < 0.2) {
    dominant = Math.PI / 2;
  }

  return {
    tex,
    dominant,
    coherence: Math.hypot(sx, sy) / (w * h),
    tint: [tint[0] / tmax, tint[1] / tmax, tint[2] / tmax],
  };
}
