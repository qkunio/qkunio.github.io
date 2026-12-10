/*
 * Adapted from living-ascii (https://github.com/yusen-dev/living-ascii)
 * MIT License — Copyright (c) 2026 Yusen
 *
 * Precomputed full-frame grass metadata (dominant wind angle, linear tint,
 * and packed map texture dimensions) plus GPU crop-rect math replacing
 * runtime CPU canvas cropping and structure-tensor derivation.
 */

export const GRASS_IMAGE_URL = "/images/grass.webp";
export const GRASS_MAP_URL = "/images/grass-map.png";

export interface GrassMeta {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly mapWidth: number;
  readonly mapHeight: number;
  readonly dominant: number;
  readonly coherence: number;
  readonly tint: readonly [number, number, number];
}

// Derived offline from public/images/grass.webp (640x1050) at 384x630
// matching living-ascii's separable Gaussian structure-tensor analysis.
export const GRASS_META: GrassMeta = {
  sourceWidth: 640,
  sourceHeight: 1050,
  mapWidth: 320,
  mapHeight: 262,
  dominant: 0.866766,
  coherence: 0.487029,
  tint: [0.659085, 1.0, 0.227746],
};

/**
 * Computes the normalized WebGL UV crop rectangle `[offsetX, offsetY, scaleX, scaleY]`
 * matching `cropToAspect(img, aspect, focus)` in GL bottom-up UV coordinates.
 */
export function computeCropRect(
  srcW: number,
  srcH: number,
  aspect: number,
  focus: readonly [number, number] = [0.5, 0.5],
): [number, number, number, number] {
  let w = srcW;
  let h = srcH;
  if (w / h > aspect) {
    w = Math.max(2, Math.round(h * aspect));
  } else {
    h = Math.max(2, Math.round(w / aspect));
  }
  const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);
  const fx = clamp01(focus[0]);
  const fy = clamp01(focus[1]);

  const scaleX = w / srcW;
  const scaleY = h / srcH;
  const offsetX = (1 - scaleX) * fx;
  // Convert top-down canvas focus `fy` into bottom-up GL UV space (v=0 bottom, v=1 top).
  const offsetY = (1 - scaleY) * (1 - fy);
  return [offsetX, offsetY, scaleX, scaleY];
}
