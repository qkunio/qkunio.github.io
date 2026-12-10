/*
 * Adapted from living-ascii (https://github.com/yusen-dev/living-ascii)
 * MIT License — Copyright (c) 2026 Yusen
 *
 * Rebuilds the source image as an instanced field of swaying grass strands
 * rendered in a single native WebGL2 MRT pass (color + doubled-angle heading)
 * using precomputed structure-tensor maps and GPU UV cropping.
 */
import { createProgram } from "./glUtils";

const TAU = Math.PI * 2;
const SEG = 4; // smooth 4-segment ribbon per strand
const REF_W = 1080;
const REF_H = 1772;
const REF_STRANDS = 160000;

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COMMON = /* glsl */ `
  uniform sampler2D tImg;
  uniform sampler2D tMap;
  uniform vec2 uRes;
  uniform vec2 uWind;
  uniform vec3 uSheen;
  uniform vec4 uCrop;
  uniform float uMapHalfTexel;
  uniform float uT;
  uniform float uLight;
  uniform float uAmp;
  const float TAU = 6.28318530718;

  vec2 cropUv(vec2 uv) {
    return uCrop.xy + clamp(uv, 0.0, 1.0) * uCrop.zw;
  }

  vec2 sampleHeight(vec2 uv) {
    vec2 p = cropUv(uv);
    float uL = clamp(p.x * 0.5, uMapHalfTexel, 0.5 - uMapHalfTexel);
    return texture(tMap, vec2(uL, p.y)).rg;
  }

  vec4 sampleMap(vec2 uv) {
    vec2 p = cropUv(uv);
    float uL = clamp(p.x * 0.5, uMapHalfTexel, 0.5 - uMapHalfTexel);
    vec2 rg = texture(tMap, vec2(uL, p.y)).rg;
    vec2 ba = texture(tMap, vec2(uL + 0.5, p.y)).rg;
    return vec4(rg, ba);
  }

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float pnoise(vec2 p, vec2 per) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(mod(i, per)), hash(mod(i + vec2(1.0, 0.0), per)), u.x),
      mix(hash(mod(i + vec2(0.0, 1.0), per)), hash(mod(i + vec2(1.0, 1.0), per)), u.x),
      u.y
    );
  }

  float pfbm(vec2 p, vec2 per) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 3; i++) {
      s += a * pnoise(p, per);
      p *= 2.0;
      per *= 2.0;
      a *= 0.5;
    }
    return s / 0.875;
  }

  vec3 toLin(vec3 c) { return pow(max(c, 0.0), vec3(2.2)); }
  vec2 isoOf(vec2 uv) { return vec2(uv.x * uRes.x / uRes.y, uv.y); }
  vec2 windFrame(vec2 q) { return vec2(dot(q, uWind), dot(q, vec2(-uWind.y, uWind.x))); }

  vec3 sunDir() {
    float az = uLight + 0.7 * sin(TAU * uT) + 0.15 * sin(TAU * 2.0 * uT + 1.3);
    float el = 0.8 + 0.25 * sin(TAU * uT + 2.1);
    return normalize(vec3(cos(az), sin(az), el));
  }

  float sunPool(vec2 rq) {
    return smoothstep(0.32, 0.72, pfbm(rq * 1.3 + vec2(0.0, 5.1) - vec2(2.0 * uT, 0.0), vec2(2.0, 1000.0)));
  }

  vec3 poolTint(float sun) { return mix(vec3(0.74, 0.84, 0.72), vec3(1.25, 1.2, 0.98), sun); }

  float relight(vec2 uv) {
    vec2 px = 5.0 / uRes;
    vec2 l = sampleHeight(uv - vec2(px.x, 0.0));
    vec2 r = sampleHeight(uv + vec2(px.x, 0.0));
    vec2 d = sampleHeight(uv - vec2(0.0, px.y));
    vec2 u = sampleHeight(uv + vec2(0.0, px.y));
    vec3 N = normalize(vec3((l.r - r.r) * 7.0 + (l.g - r.g) * 2.5, (d.r - u.r) * 7.0 + (d.g - u.g) * 2.5, 1.0));
    vec3 L0 = normalize(vec3(cos(uLight), sin(uLight), 0.75));
    return clamp((0.3 + max(dot(N, sunDir()), 0.0)) / (0.3 + max(dot(N, L0), 0.0)), 0.5, 2.0);
  }
`;

const STRAND_VS = /* glsl */ `#version 300 es
  precision highp float;
  precision highp int;
  ${COMMON}
  layout(location = 0) in vec2 aStrand;
  layout(location = 1) in vec2 aRoot;
  layout(location = 2) in vec4 aParam;
  layout(location = 3) in float aDepth;
  out vec2 vRestUv;
  out vec2 vDir;
  out float vS, vSide, vGust, vSun, vRelight;
  const int SEG = ${SEG};

  void main() {
    vec4 m = sampleMap(aRoot);
    vec2 q = isoOf(aRoot), rq = windFrame(q);

    vec2 sv = m.ba * 2.0 - 1.0;
    float svLen = length(sv);
    float windAng = atan(uWind.y, uWind.x);
    float combed = windAng;
    if (svLen > 1e-4) {
      float th = 0.5 * atan(sv.y, sv.x);
      vec2 d = vec2(cos(th), sin(th));
      if (dot(d, uWind) < 0.0) d = -d;
      combed = atan(d.y, d.x);
    }
    float base = mix(windAng + (fract(aParam.z * 0.731) - 0.5) * 0.9, combed, smoothstep(0.04, 0.3, svLen));

    float sub = pfbm(rq * 2.2 - vec2(8.0 * uT, 0.0), vec2(4.0, 1000.0)) * 2.0 - 1.0;
    float lean = 0.3 * sin(TAU * uT);
    float gust = smoothstep(
      0.25,
      0.9,
      (0.5 + 0.5 * sin(TAU * 1.6 * rq.x - TAU * 3.0 * uT))
        * (0.5 + 0.9 * pfbm(rq * 4.0 - vec2(8.0 * uT, 0.0), vec2(8.0, 1000.0)))
    );
    float amp = (1.05 + 0.6 * gust) * uAmp;
    float own = 0.12 * sin(TAU * 6.0 * uT + aParam.z) + 0.06 * sin(TAU * 9.0 * uT + aParam.z * 1.7);
    float L = aParam.x * (0.8 + 0.5 * m.g), W = aParam.y;

    int seg = int(aStrand.y + 0.5);
    float sHere = aStrand.y / float(SEG);
    vec2 pos = aRoot * uRes, rest = pos;
    float angHere = base, restHere = base;
    for (int i = 0; i <= SEG; i++) {
      float s = i == seg ? sHere : (float(i) + 0.5) / float(SEG);
      float wave = sin(TAU * (1.25 * rq.x + 0.3 * rq.y) - TAU * 3.0 * (uT - 0.03 * s) + 2.0 * sub);
      float heading = 0.62 * wave + 0.38 * sub + lean;
      float sp = s > 0.0 ? pow(s, 1.1) : 0.0;
      float bend = clamp(heading * amp + own, -1.45, 1.45) * sp;
      float ra = base + aParam.w * s;
      if (i == seg) { angHere = ra + bend; restHere = ra; break; }
      pos += vec2(cos(ra + bend), sin(ra + bend)) * L / float(SEG);
      rest += vec2(cos(ra), sin(ra)) * L / float(SEG);
    }

    vec2 dir = vec2(cos(angHere), sin(angHere)), rdir = vec2(cos(restHere), sin(restHere));
    float side = 0.5 * W * (1.0 - 0.85 * sHere) * aStrand.x;
    pos += vec2(-dir.y, dir.x) * side;
    rest += vec2(-rdir.y, rdir.x) * side;

    vec2 restUv = rest / uRes;
    vec2 screenUv = pos / uRes;

    vRestUv = restUv;
    vDir = dir;
    vS = sHere;
    vSide = aStrand.x;
    vGust = gust;
    vSun = sunPool(windFrame(isoOf(screenUv)));
    vRelight = relight(restUv);

    float z = 0.9 - 0.85 * (0.65 * m.g + 0.35 * aDepth);
    gl_Position = vec4(screenUv * 2.0 - 1.0, z, 1.0);
  }
`;

// Single MRT fragment shader outputting both shaded color and doubled-angle direction.
const STRAND_MRT_FS = /* glsl */ `#version 300 es
  precision highp float;
  ${COMMON}
  in vec2 vRestUv;
  in vec2 vDir;
  in float vS, vSide, vGust, vSun, vRelight;
  layout(location = 0) out vec4 gColor;
  layout(location = 1) out vec4 gDir;

  void main() {
    float s = clamp(vS, 0.0, 1.0);
    vec3 c = toLin(texture(tImg, cropUv(vRestUv)).rgb);
    float sp = s > 0.0 ? pow(s, 0.6) : 0.0;
    c *= mix(0.72, 1.18, sp) * (1.0 - 0.22 * vSide * vSide);
    c *= mix(1.0, vRelight, 0.7) * poolTint(vSun);

    vec3 T = normalize(vec3(vDir, 0.55));
    vec3 H = normalize(sunDir() + vec3(0.0, 0.0, 1.0));
    float th = dot(T, H);
    float glint = pow(sqrt(max(0.0, 1.0 - th * th)), 70.0) * smoothstep(0.2, 1.0, s);
    vec3 lightCol = vec3(1.0, 0.94, 0.7) * (0.35 + 0.65 * vSun);
    c += lightCol * glint * (0.25 + 0.6 * vGust) * (0.3 + dot(c, vec3(2.0)));
    c += uSheen * vGust * vSun * s * 0.6;
    gColor = vec4(c, 1.0);

    float w = 0.4 + s;
    gDir = vec4(vec2(vDir.x * vDir.x - vDir.y * vDir.y, 2.0 * vDir.x * vDir.y) * w, w, 1.0);
  }
`;

const GROUND_VS = /* glsl */ `#version 300 es
  precision highp float;
  out vec2 vUv;
  void main() {
    vec2 p = vec2(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0);
    vUv = p * 0.5 + 0.5;
    gl_Position = vec4(p, 0.999, 1.0);
  }
`;

const GROUND_MRT_FS = /* glsl */ `#version 300 es
  precision highp float;
  ${COMMON}
  in vec2 vUv;
  layout(location = 0) out vec4 gColor;
  layout(location = 1) out vec4 gDir;

  void main() {
    vec3 c = toLin(textureLod(tImg, cropUv(vUv), 1.5).rgb) * 0.62;
    c *= poolTint(sunPool(windFrame(isoOf(vUv))));
    gColor = vec4(c, 1.0);
    gDir = vec4(0.0, 0.0, 0.0, 0.0);
  }
`;

export interface FieldOptions {
  photoTex: WebGLTexture;
  mapTex: WebGLTexture;
  mapTexWidth: number;
  crop: readonly [number, number, number, number];
  tint: readonly [number, number, number];
  fieldWidth: number;
  fieldHeight: number;
  outputWidth: number;
  outputHeight: number;
  wind: number;
  light: number;
  amp: number;
  targetStrands: number;
}

export interface StrandField {
  count: number;
  render: (t: number) => void;
  dispose: () => void;
}

function createBuffer(
  gl: WebGL2RenderingContext,
  target: number,
  data: ArrayBufferView,
): WebGLBuffer {
  const buf = gl.createBuffer();
  if (!buf) {
    throw new Error("Could not allocate WebGL2 buffer");
  }
  gl.bindBuffer(target, buf);
  gl.bufferData(target, data, gl.STATIC_DRAW);
  return buf;
}

function setStaticUniforms(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  opts: FieldOptions,
) {
  gl.useProgram(program);
  gl.uniform1i(gl.getUniformLocation(program, "tImg"), 0);
  gl.uniform1i(gl.getUniformLocation(program, "tMap"), 1);
  gl.uniform2f(gl.getUniformLocation(program, "uRes"), opts.fieldWidth, opts.fieldHeight);
  gl.uniform2f(gl.getUniformLocation(program, "uWind"), Math.cos(opts.wind), Math.sin(opts.wind));
  gl.uniform3f(
    gl.getUniformLocation(program, "uSheen"),
    opts.tint[0] * 0.36,
    opts.tint[1] * 0.36,
    opts.tint[2] * 0.36,
  );
  gl.uniform4f(
    gl.getUniformLocation(program, "uCrop"),
    opts.crop[0],
    opts.crop[1],
    opts.crop[2],
    opts.crop[3],
  );
  gl.uniform1f(gl.getUniformLocation(program, "uMapHalfTexel"), 0.5 / opts.mapTexWidth);
  gl.uniform1f(gl.getUniformLocation(program, "uLight"), opts.light);
  gl.uniform1f(gl.getUniformLocation(program, "uAmp"), opts.amp);
}

export function buildField(gl: WebGL2RenderingContext, opts: FieldOptions): StrandField {
  const { fieldWidth: W, fieldHeight: H, outputWidth, outputHeight, targetStrands } = opts;
  const count = Math.max(6000, Math.round(targetStrands));
  const fieldScale = W / Math.max(1, outputWidth);
  const screenScale = Math.sqrt((outputWidth * outputHeight) / (REF_W * REF_H));
  const refCountAtOutput = (REF_STRANDS * (outputWidth * outputHeight)) / (REF_W * REF_H);
  const widthBoost = Math.min(2.15, Math.max(1.0, Math.sqrt(refCountAtOutput / count) * 0.72));

  const rand = mulberry32(640);
  const base = new Float32Array((SEG + 1) * 4);
  for (let i = 0; i <= SEG; i += 1) {
    base[i * 4] = -1;
    base[i * 4 + 1] = i;
    base[i * 4 + 2] = 1;
    base[i * 4 + 3] = i;
  }
  const index = new Uint16Array(SEG * 6);
  for (let i = 0; i < SEG; i += 1) {
    const a = i * 2;
    const o = i * 6;
    index[o] = a;
    index[o + 1] = a + 1;
    index[o + 2] = a + 2;
    index[o + 3] = a + 1;
    index[o + 4] = a + 3;
    index[o + 5] = a + 2;
  }

  const root = new Float32Array(count * 2);
  const param = new Float32Array(count * 4);
  const depth = new Float32Array(count);

  const cols = Math.ceil(Math.sqrt(count * (W / H)));
  const rows = Math.ceil(count / cols);
  const lengthScale = screenScale * fieldScale;
  const widthScale = screenScale * fieldScale * widthBoost;

  for (let i = 0; i < count; i += 1) {
    const cx = i % cols;
    const cy = Math.floor(i / cols) % rows;
    root[i * 2] = -0.04 + ((cx + rand()) / cols) * 1.06;
    root[i * 2 + 1] = -0.03 + ((cy + rand()) / rows) * 1.05;
    param[i * 4] = (48 + 62 * rand()) * lengthScale;
    param[i * 4 + 1] = (3.0 + 2.4 * rand()) * widthScale;
    param[i * 4 + 2] = rand() * TAU;
    param[i * 4 + 3] = (rand() - 0.5) * 0.6;
    depth[i] = rand();
  }

  let groundProg: WebGLProgram | null = null;
  let strandProg: WebGLProgram | null = null;
  let groundVao: WebGLVertexArrayObject | null = null;
  let strandVao: WebGLVertexArrayObject | null = null;
  const buffers: WebGLBuffer[] = [];

  const dispose = () => {
    gl.bindVertexArray(null);
    for (const b of buffers) {
      gl.deleteBuffer(b);
    }
    buffers.length = 0;
    if (strandVao) gl.deleteVertexArray(strandVao);
    if (groundVao) gl.deleteVertexArray(groundVao);
    if (strandProg) gl.deleteProgram(strandProg);
    if (groundProg) gl.deleteProgram(groundProg);
    strandVao = null;
    groundVao = null;
    strandProg = null;
    groundProg = null;
  };

  try {
    groundProg = createProgram(gl, GROUND_VS, GROUND_MRT_FS);
    strandProg = createProgram(gl, STRAND_VS, STRAND_MRT_FS);
    setStaticUniforms(gl, groundProg, opts);
    setStaticUniforms(gl, strandProg, opts);

    groundVao = gl.createVertexArray();
    strandVao = gl.createVertexArray();
    if (!groundVao || !strandVao) {
      throw new Error("Could not allocate WebGL2 vertex array objects");
    }

    gl.bindVertexArray(strandVao);
    const indexBuf = createBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, index);
    buffers.push(indexBuf);

    const baseBuf = createBuffer(gl, gl.ARRAY_BUFFER, base);
    buffers.push(baseBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, 0);

    const rootBuf = createBuffer(gl, gl.ARRAY_BUFFER, root);
    buffers.push(rootBuf);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);

    const paramBuf = createBuffer(gl, gl.ARRAY_BUFFER, param);
    buffers.push(paramBuf);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);

    const depthBuf = createBuffer(gl, gl.ARRAY_BUFFER, depth);
    buffers.push(depthBuf);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(3, 1);

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  } catch (err) {
    dispose();
    throw err;
  }

  const groundTLoc = gl.getUniformLocation(groundProg, "uT");
  const strandTLoc = gl.getUniformLocation(strandProg, "uT");
  const indexCount = SEG * 6;

  function render(t: number) {
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, opts.photoTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, opts.mapTex);

    // 1. Ground undergrowth pass (depthWrite = false)
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.useProgram(groundProg);
    gl.uniform1f(groundTLoc, t);
    gl.bindVertexArray(groundVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. Instanced grass strands (depth-tested, double-sided)
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.useProgram(strandProg);
    gl.uniform1f(strandTLoc, t);
    gl.bindVertexArray(strandVao);
    gl.drawElementsInstanced(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0, count);

    gl.bindVertexArray(null);
  }

  return { count, render, dispose };
}
