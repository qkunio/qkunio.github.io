/*
 * Adapted from living-ascii (https://github.com/yusen-dev/living-ascii)
 * MIT License — Copyright (c) 2026 Yusen
 *
 * Minimal zero-dependency WebGL2 helpers for shader compilation, textures,
 * and floating-point MRT framebuffers.
 */

export function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error("Could not allocate WebGL2 shader");
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || "unknown error";
    gl.deleteShader(shader);
    throw new Error(`WebGL2 shader compile failed: ${log}`);
  }
  return shader;
}

export function createProgram(
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  let fs: WebGLShader;
  try {
    fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  } catch (err) {
    gl.deleteShader(vs);
    throw err;
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error("Could not allocate WebGL2 program");
  }

  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || "unknown error";
    gl.deleteProgram(program);
    throw new Error(`WebGL2 program link failed: ${log}`);
  }
  return program;
}

export interface ImageTextureOptions {
  flipY: boolean;
  mipmaps: boolean;
  minFilter: number;
  magFilter: number;
}

export function createTextureFromImage(
  gl: WebGL2RenderingContext,
  image: TexImageSource,
  opts: ImageTextureOptions,
): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) {
    throw new Error("Could not allocate WebGL2 texture");
  }
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, opts.flipY ? 1 : 0);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, opts.minFilter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, opts.magFilter);
  if (opts.mipmaps) {
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

export function createDataTextureRGBA(
  gl: WebGL2RenderingContext,
  data: Uint8Array,
  width: number,
  height: number,
  filter: number,
): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) {
    throw new Error("Could not allocate WebGL2 data texture");
  }
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

export function createHalfFloatTexture(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  filter: number,
): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) {
    throw new Error("Could not allocate WebGL2 half-float texture");
  }
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

export interface RenderTarget {
  fbo: WebGLFramebuffer;
  textures: WebGLTexture[];
  depthBuffer: WebGLRenderbuffer | null;
  width: number;
  height: number;
  dispose: () => void;
}

export function createRenderTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  colorCount: number,
  filter: number,
  withDepth: boolean,
): RenderTarget {
  const fbo = gl.createFramebuffer();
  if (!fbo) {
    throw new Error("Could not allocate WebGL2 framebuffer");
  }

  const textures: WebGLTexture[] = [];
  let depthBuffer: WebGLRenderbuffer | null = null;

  const cleanup = () => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (const tex of textures) {
      gl.deleteTexture(tex);
    }
    if (depthBuffer) {
      gl.deleteRenderbuffer(depthBuffer);
    }
    gl.deleteFramebuffer(fbo);
  };

  try {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const attachments: number[] = [];
    for (let i = 0; i < colorCount; i += 1) {
      const tex = createHalfFloatTexture(gl, width, height, filter);
      textures.push(tex);
      const attachment = gl.COLOR_ATTACHMENT0 + i;
      attachments.push(attachment);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, tex, 0);
    }
    gl.drawBuffers(attachments);

    if (withDepth) {
      depthBuffer = gl.createRenderbuffer();
      if (!depthBuffer) {
        throw new Error("Could not allocate WebGL2 depth renderbuffer");
      }
      gl.bindRenderbuffer(gl.RENDERBUFFER, depthBuffer);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthBuffer);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    }

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error(`WebGL2 framebuffer incomplete: 0x${status.toString(16)}`);
    }
  } catch (err) {
    cleanup();
    throw err;
  }

  return {
    fbo,
    textures,
    depthBuffer,
    width,
    height,
    dispose: cleanup,
  };
}
