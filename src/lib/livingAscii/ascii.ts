/*
 * Adapted from living-ascii (https://github.com/yusen-dev/living-ascii)
 * MIT License — Copyright (c) 2026 Yusen
 *
 * Directional ASCII stroke post-processing layer: reduces each 5x7 cell's
 * color and doubled-angle strand heading via a 2x3 supersampled cell grid,
 * then draws crisp 5x7 rotated stroke glyphs at full output resolution.
 */
import * as THREE from "three";
import {
  CELL_H,
  CELL_W,
  RAMP,
  RAMP_GLYPHS,
  STROKE_BINS,
  STROKE_GLYPHS,
  STROKE_WEIGHTS_COUNT,
} from "./font5x7";

interface AtlasData {
  data: Uint8Array;
  width: number;
  count: number;
  strokes: number;
  covers: number[];
}

let cachedAtlasData: AtlasData | null = null;

function litCount(rows: readonly string[]): number {
  let hits = 0;
  for (let y = 0; y < rows.length; y += 1) {
    const row = rows[y];
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] === "#") hits += 1;
    }
  }
  return hits;
}

function getAtlasData(): AtlasData {
  if (cachedAtlasData) {
    return cachedAtlasData;
  }

  const glyphs: (readonly string[])[] = [];
  for (const ch of RAMP) {
    glyphs.push(RAMP_GLYPHS[ch].slice().reverse());
  }
  for (const stroke of STROKE_GLYPHS) {
    glyphs.push(stroke);
  }

  const covers = glyphs.map((g) => litCount(g) / (CELL_W * CELL_H));
  const width = CELL_W * glyphs.length;
  const data = new Uint8Array(width * CELL_H * 4);

  glyphs.forEach((g, gi) => {
    for (let y = 0; y < CELL_H; y += 1) {
      const row = g[y];
      for (let x = 0; x < CELL_W; x += 1) {
        if (row[x] !== "#") continue;
        const o = (y * width + gi * CELL_W + x) * 4;
        data[o] = 255;
        data[o + 1] = 255;
        data[o + 2] = 255;
        data[o + 3] = 255;
      }
    }
  });

  cachedAtlasData = {
    data,
    width,
    count: glyphs.length,
    strokes: RAMP.length,
    covers,
  };
  return cachedAtlasData;
}

const QUAD_VS =
  "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";

export interface AsciiStrokeOptions {
  sat?: number;
  glyphBoost?: number;
  highlightBoost?: number;
  lift?: number;
}

export class AsciiStrokes {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly cellRT: THREE.WebGLRenderTarget;
  private readonly atlasTex: THREE.DataTexture;
  private readonly reduceMat: THREE.ShaderMaterial;
  private readonly drawMat: THREE.ShaderMaterial;
  private readonly cam: THREE.OrthographicCamera;
  private readonly quadGeo: THREE.PlaneGeometry;
  private readonly quad: THREE.Mesh;
  private readonly quadScene: THREE.Scene;

  constructor(
    renderer: THREE.WebGLRenderer,
    W: number,
    H: number,
    { sat = 0.97, glyphBoost = 2.0, highlightBoost = 1.3, lift = 1.0 }: AsciiStrokeOptions = {},
  ) {
    this.renderer = renderer;
    const cols = Math.ceil(W / CELL_W);
    const rows = Math.ceil(H / CELL_H);

    this.cellRT = new THREE.WebGLRenderTarget(cols, rows, {
      type: THREE.HalfFloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
    });

    const atlas = getAtlasData();
    this.atlasTex = new THREE.DataTexture(atlas.data, atlas.width, CELL_H, THREE.RGBAFormat);
    this.atlasTex.minFilter = THREE.NearestFilter;
    this.atlasTex.magFilter = THREE.NearestFilter;
    this.atlasTex.needsUpdate = true;

    const cell = new THREE.Vector2(CELL_W, CELL_H);
    const res = new THREE.Vector2(W, H);
    const totalGlyphs = RAMP.length + STROKE_BINS * STROKE_WEIGHTS_COUNT;

    this.reduceMat = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: null },
        tDir: { value: null },
        uRes: { value: res },
        uCell: { value: cell },
      },
      vertexShader: QUAD_VS,
      fragmentShader: /* glsl */ `
        uniform sampler2D tColor, tDir;
        uniform vec2 uRes, uCell;

        void main() {
          vec2 cell = floor(gl_FragCoord.xy);
          vec3 sum = vec3(0.0), mx = vec3(0.0);
          vec3 dir = vec3(0.0);
          for (int y = 0; y < 3; y++) {
            for (int x = 0; x < 2; x++) {
              vec2 sub = vec2((float(x) + 0.5) / 2.0, (float(y) + 0.5) / 3.0);
              vec2 uv = (cell * uCell + sub * uCell) / uRes;
              vec3 c = clamp(texture2D(tColor, uv).rgb, 0.0, 16.0);
              sum += c;
              mx = max(mx, c);
              dir += texture2D(tDir, uv).rgb;
            }
          }
          float coh = dir.z > 1e-4 ? length(dir.xy) / dir.z : 0.0;
          float cover = dir.z / 6.0;
          float theta = dir.z > 1e-4 ? mod(0.5 * atan(dir.y, dir.x), 3.14159265) : 0.0;
          float bin = mod(floor(theta / (3.14159265 / ${STROKE_BINS}.0) + 0.5), ${STROKE_BINS}.0);
          gl_FragColor = vec4(
            mix(sum / 6.0, mx, 0.3),
            bin + 0.9 * clamp(coh * smoothstep(0.15, 0.6, cover), 0.0, 1.0)
          );
        }
      `,
    });

    this.drawMat = new THREE.ShaderMaterial({
      uniforms: {
        tCells: { value: this.cellRT.texture },
        tAtlas: { value: this.atlasTex },
        uCell: { value: cell },
        uGrid: { value: new THREE.Vector2(cols, rows) },
        uRes: { value: res },
        uCount: { value: atlas.count },
        uStrokes: { value: atlas.strokes },
        uCover: { value: atlas.covers },
        uSat: { value: sat },
        uGlyphBoost: { value: glyphBoost },
        uHighlightBoost: { value: highlightBoost },
        uLift: { value: lift },
      },
      vertexShader: QUAD_VS,
      fragmentShader: /* glsl */ `
        uniform sampler2D tCells, tAtlas;
        uniform vec2 uCell, uGrid, uRes;
        uniform float uCount, uStrokes, uSat, uGlyphBoost, uHighlightBoost, uLift;
        uniform float uCover[${totalGlyphs}];

        float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

        void main() {
          vec2 fc = gl_FragCoord.xy;
          vec2 cell = floor(fc / uCell);
          vec2 local = fract(fc / uCell);
          vec4 texel = texture2D(tCells, (cell + 0.5) / uGrid);

          vec3 c = pow(max(texel.rgb, 0.0), vec3(1.0 / 2.2));
          c = clamp(mix(vec3(luma(c)), c, 1.2) * 1.06, 0.0, 1.0);
          c = mix(vec3(luma(c)), c, uSat);

          float l = luma(c);
          float bin = floor(texel.a);
          float conf = fract(texel.a) / 0.9;
          float v = smoothstep(0.0, 0.8, l);
          float idx;
          if (conf > 0.3 && v > 0.03) {
            float weight = v < 0.12 ? 0.0 : v < 0.35 ? 1.0 : v < 0.65 ? 2.0 : 3.0;
            idx = uStrokes + weight * ${STROKE_BINS}.0 + bin;
          } else {
            idx = clamp(floor(pow(v, 1.3) * ${RAMP.length}.0), 0.0, ${RAMP.length - 1}.0);
          }

          float m = texture2D(tAtlas, vec2((idx + local.x) / uCount, local.y)).r;
          float f = uCover[int(idx + 0.5)];

          float target = l * uLift * (0.82 + 0.17 * smoothstep(0.15, 0.7, l));
          float mx = max(c.r, max(c.g, c.b));
          vec3 hue = c / max(mx, 1e-4);
          float boost = mix(uGlyphBoost, uHighlightBoost, smoothstep(0.2, 0.7, l));
          float gv = min(min(1.0, mx * boost), target / max(f * max(luma(hue), 1e-4), 1e-4));
          vec3 ink = hue * gv;
          float shoulder = smoothstep(0.75, 1.0, gv);
          ink = mix(ink, vec3(luma(ink)) * vec3(1.04, 1.0, 0.82), 0.35 * shoulder);

          float lg = luma(ink);
          float b = f < 0.999
            ? clamp((target - f * lg) / ((1.0 - f) * max(l, 1e-4)), 0.0, 1.0 / max(mx, 1e-4))
            : 0.0;
          vec3 col = m > 0.5 ? ink : c * b;

          vec2 vg = (fc / uRes - 0.5) * vec2(1.15, 0.85);
          col *= 1.0 - 0.22 * pow(clamp(dot(vg, vg) * 2.4, 0.0, 1.0), 1.6);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadGeo = new THREE.PlaneGeometry(2, 2);
    this.quad = new THREE.Mesh(this.quadGeo);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
  }

  private pass(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.cam);
  }

  render(colorTex: THREE.Texture, dirTex: THREE.Texture) {
    this.reduceMat.uniforms.tColor.value = colorTex;
    this.reduceMat.uniforms.tDir.value = dirTex;
    this.pass(this.reduceMat, this.cellRT);
    this.pass(this.drawMat, null);
  }

  dispose() {
    this.cellRT.dispose();
    this.atlasTex.dispose();
    this.reduceMat.dispose();
    this.drawMat.dispose();
    this.quadGeo.dispose();
  }
}
