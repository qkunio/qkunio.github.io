/*
 * Adapted from living-ascii (https://github.com/yusen-dev/living-ascii)
 * MIT License — Copyright (c) 2026 Yusen
 *
 * Self-contained real-time Three.js engine managing the WebGL2 MRT strand
 * pass, directional ASCII stroke rendering, and clean GPU resource disposal.
 */
import * as THREE from "three";
import { AsciiStrokes } from "./ascii";
import { buildField } from "./field";
import { cropToAspect, deriveMaps } from "./maps";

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
  opts: LivingAsciiEngineOptions,
): LivingAsciiEngine {
  const width = Math.max(2, Math.round(opts.width / 2) * 2);
  const height = Math.max(2, Math.round(opts.height / 2) * 2);
  const fieldWidth = Math.max(2, Math.round((width * FIELD_SCALE) / 2) * 2);
  const fieldHeight = Math.max(2, Math.round((height * FIELD_SCALE) / 2) * 2);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: "default",
  });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);

  if (!renderer.capabilities.isWebGL2) {
    renderer.dispose();
    throw new Error("WebGL2 is required for LivingAsciiBackground MRT pass");
  }

  const cropped = cropToAspect(sourceImage, width / height, opts.focus ?? [0.5, 0.48]);
  const maps = deriveMaps(cropped);

  const field = buildField({
    image: cropped,
    maps,
    fieldWidth,
    fieldHeight,
    outputWidth: width,
    outputHeight: height,
    wind: maps.dominant,
    light: ((opts.lightDeg ?? 130) * Math.PI) / 180,
    amp: opts.amp ?? 1.05,
    targetStrands: opts.targetStrands ?? 22000,
  });

  const mrt = new THREE.WebGLRenderTarget(fieldWidth, fieldHeight, {
    type: THREE.HalfFloatType,
    count: 2,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });

  const ascii = new AsciiStrokes(renderer, width, height, {
    lift: opts.lift ?? 1.0,
  });

  function render(phase: number) {
    field.update(phase);
    renderer.setRenderTarget(mrt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(field.scene, field.camera);

    ascii.render(mrt.textures[0], mrt.textures[1]);
  }

  function dispose() {
    ascii.dispose();
    mrt.dispose();
    field.dispose();
    maps.tex.dispose();
    renderer.dispose();
  }

  return { render, dispose };
}
