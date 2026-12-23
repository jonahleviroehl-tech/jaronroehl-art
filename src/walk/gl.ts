/** Dünne Schicht über WebGL2: Programme, Puffer, Texturen. */

export type GL = WebGL2RenderingContext;

export interface Program {
  use(): void;
  u: Record<string, WebGLUniformLocation | null>;
}

export function program(gl: GL, vert: string, frag: string): Program {
  const p = gl.createProgram()!;
  const shaders = [
    [gl.VERTEX_SHADER, vert],
    [gl.FRAGMENT_SHADER, frag],
  ] as const;
  for (const [type, src] of shaders) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  const u: Program['u'] = {};
  let ready = false;
  return {
    u,
    use() {
      // Erst beim ersten Gebrauch prüfen: so übersetzt der Treiber alle Programme gleichzeitig
      if (!ready) {
        if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
          const log = gl.getAttachedShaders(p)?.map((s) => gl.getShaderInfoLog(s)).join('\n');
          throw new Error(`Shader: ${gl.getProgramInfoLog(p)}\n${log}`);
        }
        const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) {
          const { name } = gl.getActiveUniform(p, i)!;
          u[name] = gl.getUniformLocation(p, name);
        }
        ready = true;
      }
      gl.useProgram(p);
    },
  };
}

/** Rechteck als Dreiecksstreifen, x: −1…1, y: 0…1 */
export function quad(gl: GL) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 0, 1, 0, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  return vao;
}

export function sampler(gl: GL, wrap: number, mips: boolean, aniso = 1) {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  const ext = gl.getExtension('EXT_texture_filter_anisotropic');
  if (ext && aniso > 1) {
    const max = gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
    gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(aniso, max));
  }
}

/** Zeichnet einen Shader einmalig in eine kachelbare Textur. */
export function bake(gl: GL, vao: WebGLVertexArrayObject | null, vert: string, frag: string, size: number, aniso: number) {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, Math.log2(size) + 1, gl.RGBA8, size, size);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.viewport(0, 0, size, size);
  program(gl, vert, frag).use();
  gl.bindVertexArray(vao);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fbo);
  gl.generateMipmap(gl.TEXTURE_2D);
  sampler(gl, gl.REPEAT, true, aniso);
  return tex;
}

/** Kleines Bild der gespiegelten Halle, aus dem das Parkett seinen Glanz nimmt. */
export class Mirror {
  readonly tex: WebGLTexture;
  private fbo: WebGLFramebuffer;
  private depth: WebGLRenderbuffer;
  w = 0;
  h = 0;

  constructor(private gl: GL) {
    this.tex = gl.createTexture()!;
    this.fbo = gl.createFramebuffer()!;
    this.depth = gl.createRenderbuffer()!;
  }

  bind(w: number, h: number) {
    const { gl } = this;
    w = Math.max(16, Math.round(w));
    h = Math.max(16, Math.round(h));
    if (w !== this.w || h !== this.h) {
      this.w = w;
      this.h = h;
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      sampler(gl, gl.CLAMP_TO_EDGE, false);
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, w, h);
  }
}
