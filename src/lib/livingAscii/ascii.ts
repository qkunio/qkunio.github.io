/*
 * Adapted from living-ascii (https://github.com/yusen-dev/living-ascii)
 * MIT License — Copyright (c) 2026 Yusen
 *
 * Native WebGL2 directional ASCII stroke post-processing layer: reduces each
 * 5x7 cell's color and doubled-angle strand heading via a 2x3 supersampled
 * cell grid, then draws crisp 5x7 rotated stroke glyphs at full output resolution.
 */
import {
  CELL_H,
  CELL_W,
  RAMP,
  RAMP_GLYPHS,
  STROKE_BINS,
  STROKE_GLYPHS,
  STROKE_WEIGHTS_COUNT,
} from "./font5x7";
import { createDataTextureRGBA, createProgram, createRenderTarget, type RenderTarget } from "./glUtils";

interface AtlasData {
  data: Uint8Array;
  width: number;
  count: number;
  strokes: number;
  covers: Float32Array;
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

  const covers = new Float32Array(glyphs.length);
  for (let i = 0; i < glyphs.length; i += 1) {
    covers[i] = litCount(glyphs[i]) / (CELL_W * CELL_H);
  }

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

const FULLSCREEN_VS = /* glsl */ `#version 300 es
  precision highp float;
  void main() {
    vec2 p = vec2(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0);
    gl_Position = vec4(p, 0.0, 1.0);
  }
`;

export interface AsciiStrokeOptions {
  sat?: number;
  glyphBoost?: number;
  highlightBoost?: number;
  lift?: number;
}

export class AsciiStrokes {
  private readonly gl: WebGL2RenderingContext;
  private readonly width: number;
  private readonly height: number;
  private readonly cellRT: RenderTarget;
  private readonly atlasTex: WebGLTexture;
  private readonly reduceProg: WebGLProgram;
  private readonly drawProg: WebGLProgram;
  private readonly quadVao: WebGLVertexArrayObject;

  constructor(
    gl: WebGL2RenderingContext,
    W: number,
    H: number,
    { sat = 0.97, glyphBoost = 2.0, highlightBoost = 1.3, lift = 1.0 }: AsciiStrokeOptions = {},
  ) {
    this.gl = gl;
    this.width = W;
    this.height = H;

    const cols = Math.ceil(W / CELL_W);
    const rows = Math.ceil(H / CELL_H);
    const atlas = getAtlasData();
    const totalGlyphs = RAMP.length + STROKE_BINS * STROKE_WEIGHTS_COUNT;

    let cellRT: RenderTarget | null = null;
    let atlasTex: WebGLTexture | null = null;
    let reduceProg: WebGLProgram | null = null;
    let drawProg: WebGLProgram | null = null;
    let quadVao: WebGLVertexArrayObject | null = null;

    try {
      cellRT = createRenderTarget(gl, cols, rows, 1, gl.NEAREST, false);
      atlasTex = createDataTextureRGBA(gl, atlas.data, atlas.width, CELL_H, gl.NEAREST);

      reduceProg = createProgram(
        gl,
        FULLSCREEN_VS,
        /* glsl */ `#version 300 es
          precision highp float;
          uniform sampler2D tColor, tDir;
          uniform vec2 uRes, uCell;
          out vec4 fragColor;

          void main() {
            vec2 cell = floor(gl_FragCoord.xy);
            vec3 sum = vec3(0.0), mx = vec3(0.0);
            vec3 dir = vec3(0.0);
            for (int y = 0; y < 3; y++) {
              for (int x = 0; x < 2; x++) {
                vec2 sub = vec2((float(x) + 0.5) / 2.0, (float(y) + 0.5) / 3.0);
                vec2 uv = (cell * uCell + sub * uCell) / uRes;
                vec3 c = clamp(texture(tColor, uv).rgb, 0.0, 16.0);
                sum += c;
                mx = max(mx, c);
                dir += texture(tDir, uv).rgb;
              }
            }
            float coh = dir.z > 1e-4 ? length(dir.xy) / dir.z : 0.0;
            float cover = dir.z / 6.0;
            float theta = dir.z > 1e-4 ? mod(0.5 * atan(dir.y, dir.x), 3.14159265) : 0.0;
            float bin = mod(floor(theta / (3.14159265 / ${STROKE_BINS}.0) + 0.5), ${STROKE_BINS}.0);
            fragColor = vec4(
              mix(sum / 6.0, mx, 0.3),
              bin + 0.9 * clamp(coh * smoothstep(0.15, 0.6, cover), 0.0, 1.0)
            );
          }
        `,
      );

      drawProg = createProgram(
        gl,
        FULLSCREEN_VS,
        /* glsl */ `#version 300 es
          precision highp float;
          uniform sampler2D tCells, tAtlas;
          uniform vec2 uCell, uGrid, uRes;
          uniform float uCount, uStrokes, uSat, uGlyphBoost, uHighlightBoost, uLift;
          uniform float uCover[${totalGlyphs}];
          out vec4 fragColor;

          float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

          void main() {
            vec2 fc = gl_FragCoord.xy;
            vec2 cell = floor(fc / uCell);
            vec2 local = fract(fc / uCell);
            vec4 texel = texture(tCells, (cell + 0.5) / uGrid);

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
              float vp = v > 0.0 ? pow(v, 1.3) : 0.0;
              idx = clamp(floor(vp * ${RAMP.length}.0), 0.0, ${RAMP.length - 1}.0);
            }

            float m = texture(tAtlas, vec2((idx + local.x) / uCount, local.y)).r;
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
            fragColor = vec4(col, 1.0);
          }
        `,
      );

      quadVao = gl.createVertexArray();
      if (!quadVao) {
        throw new Error("Could not allocate WebGL2 quad VAO");
      }

      // Bind constant uniforms once at initialization.
      gl.useProgram(reduceProg);
      gl.uniform1i(gl.getUniformLocation(reduceProg, "tColor"), 0);
      gl.uniform1i(gl.getUniformLocation(reduceProg, "tDir"), 1);
      gl.uniform2f(gl.getUniformLocation(reduceProg, "uRes"), W, H);
      gl.uniform2f(gl.getUniformLocation(reduceProg, "uCell"), CELL_W, CELL_H);

      gl.useProgram(drawProg);
      gl.uniform1i(gl.getUniformLocation(drawProg, "tCells"), 0);
      gl.uniform1i(gl.getUniformLocation(drawProg, "tAtlas"), 1);
      gl.uniform2f(gl.getUniformLocation(drawProg, "uCell"), CELL_W, CELL_H);
      gl.uniform2f(gl.getUniformLocation(drawProg, "uGrid"), cols, rows);
      gl.uniform2f(gl.getUniformLocation(drawProg, "uRes"), W, H);
      gl.uniform1f(gl.getUniformLocation(drawProg, "uCount"), atlas.count);
      gl.uniform1f(gl.getUniformLocation(drawProg, "uStrokes"), atlas.strokes);
      gl.uniform1fv(gl.getUniformLocation(drawProg, "uCover"), atlas.covers);
      gl.uniform1f(gl.getUniformLocation(drawProg, "uSat"), sat);
      gl.uniform1f(gl.getUniformLocation(drawProg, "uGlyphBoost"), glyphBoost);
      gl.uniform1f(gl.getUniformLocation(drawProg, "uHighlightBoost"), highlightBoost);
      gl.uniform1f(gl.getUniformLocation(drawProg, "uLift"), lift);
    } catch (err) {
      if (quadVao) gl.deleteVertexArray(quadVao);
      if (drawProg) gl.deleteProgram(drawProg);
      if (reduceProg) gl.deleteProgram(reduceProg);
      if (atlasTex) gl.deleteTexture(atlasTex);
      cellRT?.dispose();
      throw err;
    }

    this.cellRT = cellRT;
    this.atlasTex = atlasTex;
    this.reduceProg = reduceProg;
    this.drawProg = drawProg;
    this.quadVao = quadVao;
  }

  render(colorTex: WebGLTexture, dirTex: WebGLTexture) {
    const { gl } = this;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(this.quadVao);

    // 1. Reduce 2x3 supersampled MRT cells into cellRT
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.cellRT.fbo);
    gl.viewport(0, 0, this.cellRT.width, this.cellRT.height);
    gl.useProgram(this.reduceProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, colorTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, dirTex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. Render full-resolution 5x7 rotated ASCII strokes to screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(this.drawProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.cellRT.textures[0]);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindVertexArray(null);
  }

  dispose() {
    const { gl } = this;
    gl.deleteVertexArray(this.quadVao);
    gl.deleteProgram(this.reduceProg);
    gl.deleteProgram(this.drawProg);
    gl.deleteTexture(this.atlasTex);
    this.cellRT.dispose();
  }
}
