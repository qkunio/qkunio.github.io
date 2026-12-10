/*
 * Adapted from living-ascii (https://github.com/yusen-dev/living-ascii)
 * MIT License — Copyright (c) 2026 Yusen
 *
 * Zero-dependency real-time native WebGL2 engine managing the MRT strand pass,
 * directional ASCII stroke rendering, and clean GPU resource disposal.
 */
import { AsciiStrokes } from "./ascii";
import { buildField } from "./field";
import { createRenderTarget, createTextureFromImage } from "./glUtils";
import { computeCropRect, GRASS_META } from "./grassMeta";

const FIELD_SCALE = 0.4;

export interface LivingAsciiEngineOptions {
  width: number;
  height: number;
  focus?: [number, number];
  lightDeg?: number;
  amp?: number;
  targetStrands?: number;
  lift?: number;
}

export interface LivingAsciiEngine {
  render: (phase: number) => void;
  dispose: () => void;
}

export function createLivingAsciiEngine(
  canvas: HTMLCanvasElement,
  sourceImage: HTMLImageElement,
  mapImage: HTMLImageElement,
  opts: LivingAsciiEngineOptions,
): LivingAsciiEngine {
  const width = Math.max(2, Math.round(opts.width / 2) * 2);
  const height = Math.max(2, Math.round(opts.height / 2) * 2);
  const fieldWidth = Math.max(2, Math.round((width * FIELD_SCALE) / 2) * 2);
  const fieldHeight = Math.max(2, Math.round((height * FIELD_SCALE) / 2) * 2);

  canvas.width = width;
  canvas.height = height;

  const rawGl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: "default",
  });

  if (!rawGl) {
    throw new Error("WebGL2 is required for LivingAsciiBackground MRT pass");
  }
  const gl: WebGL2RenderingContext = rawGl;

  const hasFloatRT = !!(
    gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float")
  );
  if (!hasFloatRT) {
    throw new Error("Half-float color render targets are required for LivingAsciiBackground");
  }

  let photoTex: WebGLTexture | null = null;
  let mapTex: WebGLTexture | null = null;
  let mrt: ReturnType<typeof createRenderTarget> | null = null;
  let field: ReturnType<typeof buildField> | null = null;
  let ascii: AsciiStrokes | null = null;
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    ascii?.dispose();
    mrt?.dispose();
    field?.dispose();
    if (photoTex) gl.deleteTexture(photoTex);
    if (mapTex) gl.deleteTexture(mapTex);
    ascii = null;
    mrt = null;
    field = null;
    photoTex = null;
    mapTex = null;
    if (!gl.isContextLost()) {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  };

  try {
    photoTex = createTextureFromImage(gl, sourceImage, {
      flipY: true,
      mipmaps: true,
      minFilter: gl.LINEAR_MIPMAP_LINEAR,
      magFilter: gl.LINEAR,
    });

    mapTex = createTextureFromImage(gl, mapImage, {
      flipY: true,
      mipmaps: false,
      minFilter: gl.LINEAR,
      magFilter: gl.LINEAR,
    });

    const srcW = sourceImage.naturalWidth || GRASS_META.sourceWidth;
    const srcH = sourceImage.naturalHeight || GRASS_META.sourceHeight;
    const mapTexW = mapImage.naturalWidth || GRASS_META.mapWidth;
    const crop = computeCropRect(srcW, srcH, width / height, opts.focus ?? [0.5, 0.48]);

    mrt = createRenderTarget(gl, fieldWidth, fieldHeight, 2, gl.LINEAR, true);

    field = buildField(gl, {
      photoTex,
      mapTex,
      mapTexWidth: mapTexW,
      crop,
      tint: GRASS_META.tint,
      fieldWidth,
      fieldHeight,
      outputWidth: width,
      outputHeight: height,
      wind: GRASS_META.dominant,
      light: ((opts.lightDeg ?? 130) * Math.PI) / 180,
      amp: opts.amp ?? 1.05,
      targetStrands: opts.targetStrands ?? 22000,
    });

    ascii = new AsciiStrokes(gl, width, height, {
      lift: opts.lift ?? 1.0,
    });
  } catch (err) {
    dispose();
    throw err;
  }

  function render(phase: number) {
    if (disposed || !mrt || !field || !ascii || gl.isContextLost()) {
      return;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, mrt.fbo);
    gl.viewport(0, 0, fieldWidth, fieldHeight);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    field.render(phase);

    ascii.render(mrt.textures[0], mrt.textures[1]);
  }

  return { render, dispose };
}
