import { bake, Mirror, program, quad, sampler, type GL } from './gl';
import { axes, buildHall, PANEL_DEPTH } from './hall';
import { clamp, mirrorY, multiply, perspective, smoothDamp, view, type M4, type V3 } from './math';
import { blend, makePlan, orbit, poseAt, type Plan, type Pose, type Stop, type WorkInfo } from './route';
import * as glsl from './shaders';

/**
 * Der Rundgang. Die Seite bleibt eine normale, scrollbare Seite: Jeder Abschnitt ist eine
 * Station, die Scrollposition bestimmt, wo die Kamera steht. Gezeichnet wird nur, solange
 * sich etwas bewegt. Steht man vor einem Bild, ruht auch der Grafikchip.
 */

interface Picture {
  id: string;
  c: V3;
  r: V3;
  n: V3;
  half: [number, number];
  reach: number;
  paper: boolean;
  stop: number;
  tex: WebGLTexture | null;
  level: 0 | 1 | 2; // geladen: nichts, klein, groß
  busy: boolean;
  ready: number;
}

const FONT = '"Old Standard TT"';

export function startWalk(root: HTMLElement): () => void {
  const canvas = root.querySelector<HTMLCanvasElement>('canvas')!;
  const gl = canvas.getContext('webgl2', {
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  }) as GL | null;
  if (!gl) {
    root.classList.remove('on');
    return () => {};
  }

  const abort = new AbortController();
  const on = <K extends keyof WindowEventMap>(t: EventTarget, type: K | string, fn: (e: any) => void, o: AddEventListenerOptions = {}) =>
    t.addEventListener(type, fn as EventListener, { ...o, signal: abort.signal });

  const sections = [...root.querySelectorAll<HTMLElement>('[data-stop]')];
  const labels = sections.map((s) => s.querySelector<HTMLElement>('[data-label]'));
  const closeLabels = new Map(
    [...root.querySelectorAll<HTMLElement>('[data-close]')].map((el) => [el.dataset.close!, el] as const)
  );
  const planDot = root.querySelector<HTMLElement>('[data-dot]');
  const planLinks = [...root.querySelectorAll<HTMLAnchorElement>('[data-goto]')];
  const back = root.querySelector<HTMLButtonElement>('[data-back]')!;
  const last = sections.length - 1;
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;

  /* ── Grafik vorbereiten ── */

  const P = {
    stone: program(gl, glsl.stoneVert, glsl.stoneFrag),
    metal: program(gl, glsl.stoneVert, glsl.metalFrag),
    floor: program(gl, glsl.floorVert, glsl.floorFrag),
    paint: program(gl, glsl.quadVert, glsl.paintFrag),
    shadow: program(gl, glsl.quadVert, glsl.shadowFrag),
    letter: program(gl, glsl.quadVert, glsl.letterFrag),
  };
  const unit = quad(gl);
  const stoneTex = bake(gl, unit, glsl.bakeVert, glsl.bakeStone, 512, 4);
  const parquetTex = bake(gl, unit, glsl.bakeVert, glsl.bakeParquet, 1024, 8);
  const mirror = new Mirror(gl);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.CULL_FACE);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  let plan: Plan;
  let hall: { vao: WebGLVertexArrayObject; buffers: WebGLBuffer[]; stone: number; metal: number } | null = null;
  let pictures: Picture[] = [];
  let letters: { tex: WebGLTexture; half: [number, number] }[] = [];

  /* ── Maße ── */

  let W = 0;
  let H = 0;
  let sectionH = 1;

  const info = (el: HTMLElement): WorkInfo => {
    const d = el.dataset;
    const label = (d.close ? el : el.querySelector<HTMLElement>('[data-label]'))!;
    return {
      id: (d.work ?? d.close)!,
      aspect: +d.aspect!,
      scale: +d.scale!,
      paper: d.paper === '1',
      wall: d.wall,
      label: { w: label.offsetWidth, h: label.offsetHeight },
    };
  };

  function layout() {
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    sectionH = sections[0].offsetHeight;
    const salonLabel = labels[last]!;
    plan = makePlan(
      { w: W, h: H, visible: Math.min(sectionH, H) },
      sections.filter((s) => s.dataset.work).map(info),
      [...closeLabels.values()].map(info),
      { w: salonLabel.offsetWidth, h: salonLabel.offsetHeight },
      labels[0]!.offsetHeight
    );

    const mesh = buildHall(plan.door, plan.length, plan.panels, plan.works);
    if (hall) {
      gl!.deleteVertexArray(hall.vao);
      hall.buffers.forEach((b) => gl!.deleteBuffer(b));
    }
    const vao = gl!.createVertexArray()!;
    gl!.bindVertexArray(vao);
    const vb = gl!.createBuffer()!;
    gl!.bindBuffer(gl!.ARRAY_BUFFER, vb);
    gl!.bufferData(gl!.ARRAY_BUFFER, mesh.vertices, gl!.STATIC_DRAW);
    const ib = gl!.createBuffer()!;
    gl!.bindBuffer(gl!.ELEMENT_ARRAY_BUFFER, ib);
    gl!.bufferData(gl!.ELEMENT_ARRAY_BUFFER, mesh.indices, gl!.STATIC_DRAW);
    for (let i = 0; i < 4; i++) gl!.enableVertexAttribArray(i);
    gl!.vertexAttribPointer(0, 3, gl!.FLOAT, false, mesh.stride, 0);
    gl!.vertexAttribPointer(1, 3, gl!.BYTE, true, mesh.stride, 12);
    gl!.vertexAttribIPointer(2, 1, gl!.UNSIGNED_BYTE, mesh.stride, 15);
    gl!.vertexAttribPointer(3, 4, gl!.UNSIGNED_BYTE, true, mesh.stride, 16);
    gl!.bindVertexArray(null);
    hall = { vao, buffers: [vb, ib], stone: mesh.stone, metal: mesh.metal };

    const known = new Map(pictures.map((p) => [p.id, p]));
    pictures = plan.works.map((w) => {
      const { r, f } = axes(w.yaw);
      const main = sections.findIndex((s) => s.dataset.work === w.id);
      const old = known.get(w.id);
      return {
        id: w.id,
        c: [w.c[0] + f[0] * 0.014, w.c[1], w.c[2] + f[2] * 0.014],
        r,
        n: f,
        half: [w.w / 2, w.h / 2],
        reach: (w.paper ? 0.055 : 0.045) + Math.sqrt(w.w * w.h) * (w.paper ? 0.075 : 0.055),
        paper: w.paper,
        stop: main < 0 ? last : main,
        tex: old?.tex ?? null,
        level: old?.level ?? 0,
        busy: old?.busy ?? false,
        ready: old?.ready ?? 0,
      };
    });
    drawLetters();
  }

  /** Der Name als Inschrift. Schrift kommt aus dem Webfont, gemeißelt wird im Shader. */
  function drawLetters() {
    const words = ['JARON', 'RÖHL'];
    letters.forEach((l) => gl!.deleteTexture(l.tex));
    letters = words.map((word, i) => {
      const size = 230;
      const c = document.createElement('canvas');
      c.height = 384;
      const ctx = c.getContext('2d')!;
      ctx.font = `400 ${size}px ${FONT}, Georgia, serif`;
      const space = size * 0.12;
      const chars = [...word];
      const width = chars.reduce((x, ch) => x + ctx.measureText(ch).width + space, -space);
      const cap = ctx.measureText('H').actualBoundingBoxAscent;
      c.width = Math.ceil(width + 48);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = '#fff';
      ctx.font = `400 ${size}px ${FONT}, Georgia, serif`;
      let x = 24;
      for (const ch of chars) {
        ctx.fillText(ch, x, c.height / 2 + cap / 2);
        x += ctx.measureText(ch).width + space;
      }
      const tex = gl!.createTexture()!;
      gl!.bindTexture(gl!.TEXTURE_2D, tex);
      gl!.pixelStorei(gl!.UNPACK_ALIGNMENT, 1);
      gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.R8, gl!.RED, gl!.UNSIGNED_BYTE, c);
      gl!.generateMipmap(gl!.TEXTURE_2D);
      sampler(gl!, gl!.CLAMP_TO_EDGE, true, 4);
      const k = plan.words[i].cap / cap;
      return { tex, half: [(c.width * k) / 2, (c.height * k) / 2] };
    });
  }

  /* ── Bilder nachladen ── */

  async function load(p: Picture, level: 1 | 2) {
    if (p.busy || p.level >= level) return;
    p.busy = true;
    try {
      const res = await fetch(`/walk/${p.id}-${level === 1 ? 's' : 'l'}.webp`, { signal: abort.signal });
      const bitmap = await createImageBitmap(await res.blob());
      if (abort.signal.aborted) return;
      // Große Texturen erst hochladen, wenn die Kamera ruht, sonst ruckelt der Gang
      if (level === 2) await still();
      if (abort.signal.aborted) return;
      const tex = gl!.createTexture()!;
      gl!.bindTexture(gl!.TEXTURE_2D, tex);
      gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.SRGB8_ALPHA8, gl!.RGBA, gl!.UNSIGNED_BYTE, bitmap);
      gl!.generateMipmap(gl!.TEXTURE_2D);
      sampler(gl!, gl!.CLAMP_TO_EDGE, true, 8);
      bitmap.close();
      const now = pictures.find((q) => q.id === p.id) ?? p;
      if (now.tex) gl!.deleteTexture(now.tex);
      now.tex = tex;
      now.level = level;
      wake();
    } catch {
      /* Verbindung weg oder Seite verlassen: das Bild bleibt in der kleinen Fassung */
    } finally {
      const now = pictures.find((q) => q.id === p.id) ?? p;
      now.busy = p.busy = false;
    }
  }

  let resting: (() => void)[] = [];
  const still = () => (moving ? new Promise<void>((r) => resting.push(r)) : Promise.resolve());

  /** Reihenfolge: erst alles klein, dann das nächste Werk groß. */
  async function fetchNearby() {
    const near = [...pictures].sort((a, b) => Math.abs(a.stop - S.goal) - Math.abs(b.stop - S.goal));
    for (const p of near) if (!p.level) await load(p, 1);
    for (const p of pictures) {
      const ahead = p.stop - Math.round(S.goal);
      if ((ahead === 0 || ahead === 1) && p.stop < last) await load(p, 2);
    }
  }

  /* ── Zustand ── */

  const S = {
    t: 0,
    vt: 0,
    goal: 0,
    turn: 0,
    vTurn: 0,
    turnGoal: 0,
    light: 0,
    name: 0,
    focus: 0,
    vFocus: 0,
    focusGoal: 0,
  };
  let focused: Picture | null = null;
  let focusPose: Pose | null = null;
  let zoom = false; // Nahsicht vor einem Hauptwerk
  let pan: V3 = [0, 0, 0];
  let moving = true;
  let raf = 0;
  let then = 0;
  let started = 0;
  let covered = false;

  /* ── Auflösung: beim Gehen begrenzt, im Stand scharf ── */

  const native = window.devicePixelRatio || 1;
  let walkDpr = Math.min(native, 2);
  let reflect = true;
  let slow = 0;
  let measured = 0;
  let before = 0; // Bildzeit vor der ersten Sparstufe
  let paced = false;

  function size(dpr: number) {
    const [w, h] = [Math.round(W * dpr), Math.round(H * dpr)];
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }
  const restDpr = () => Math.min(native, 3, Math.sqrt(4.4e6 / (W * H)));

  /**
   * Wird es eng, sinkt zuerst die Auflösung, dann entfällt die Spiegelung. Hilft beides nicht,
   * bremst das Gerät selbst (iPhone im Stromsparmodus: 30 Bilder/s). Dann gilt wieder volle Qualität.
   */
  function pace(ms: number) {
    if (paced || ms > 100) return; // über 100 ms: Tab war im Hintergrund
    measured = measured ? measured * 0.9 + ms * 0.1 : ms;
    slow = measured > 21 ? slow + 1 : 0;
    if (slow > 14) {
      before ||= measured;
      if (walkDpr > 1.01) walkDpr = Math.max(1, walkDpr - 0.35);
      else if (reflect) reflect = false;
      else {
        paced = true;
        if (measured > before * 0.9) {
          walkDpr = Math.min(native, 2);
          reflect = true;
        }
      }
      slow = 0;
      measured = 0;
    }
  }

  /* ── Zeichnen ── */

  function camera(): Pose {
    const i = Math.round(S.t);
    const stop = plan.stops[clamp(i, 0, last)];
    const near = 1 - clamp(Math.abs(S.t - i) / 0.3, 0, 1);
    let pose = poseAt(plan, S.t);
    const angle = S.turn * near;
    if (angle && S.focus < 0.999) pose = orbit(pose, stop.look, clamp(angle, -stop.orbit, stop.orbit));
    if (S.focus > 0.001 && focusPose) {
      let target = focusPose;
      if (zoom) target = { ...target, eye: [target.eye[0] + pan[0], target.eye[1] + pan[1], target.eye[2] + pan[2]] };
      else if (focused) target = orbit(target, focused.c, clamp(S.turn, -0.5, 0.5));
      pose = blend(pose, target, S.focus);
    }
    if (S.light < 1 && S.t < 0.5) {
      const k = 1 - S.light;
      pose = { ...pose, eye: [pose.eye[0], pose.eye[1], pose.eye[2] + k * k * 1.1] };
    }
    return pose;
  }

  function scene(vp: M4, eye: V3, flip: boolean) {
    const dim = 1 - S.focus * (zoom ? 0.55 : 0.975);
    const common = (p: ReturnType<typeof program>) => {
      p.use();
      gl!.uniformMatrix4fv(p.u.uVP, false, vp);
      gl!.uniform3f(p.u.uEye, eye[0], flip ? -eye[1] : eye[1], eye[2]);
      gl!.uniform1f(p.u.uLight, S.light);
      gl!.uniform1f(p.u.uDim, dim);
      if (p.u.uSpot) {
        const f = zoom ? null : focused;
        gl!.uniform4f(p.u.uSpot, f?.c[0] ?? 0, f?.c[1] ?? 0, f ? f.half[0] + f.reach + 0.005 : -1, f ? f.half[1] + f.reach + 0.005 : -1);
      }
      if (p.u.uLength) gl!.uniform1f(p.u.uLength, plan.length);
      if (p.u.uStone) gl!.uniform1i(p.u.uStone, 0);
    };
    gl!.activeTexture(gl!.TEXTURE0);
    gl!.bindTexture(gl!.TEXTURE_2D, stoneTex);
    gl!.frontFace(flip ? gl!.CW : gl!.CCW);

    gl!.bindVertexArray(hall!.vao);
    common(P.stone);
    gl!.drawElements(gl!.TRIANGLES, hall!.stone, gl!.UNSIGNED_SHORT, 0);
    common(P.metal);
    gl!.drawElements(gl!.TRIANGLES, hall!.metal, gl!.UNSIGNED_SHORT, hall!.stone * 2);

    gl!.bindVertexArray(unit);
    gl!.activeTexture(gl!.TEXTURE1);
    gl!.disable(gl!.CULL_FACE);

    if (!flip) {
      const p = P.floor;
      common(p);
      gl!.uniform1i(p.u.uParquet, 1);
      gl!.uniform1i(p.u.uMirror, 2);
      gl!.uniform2f(p.u.uRes, canvas.width, canvas.height);
      gl!.uniform1f(p.u.uReflect, reflect ? 1 : 0);
      gl!.bindTexture(gl!.TEXTURE_2D, parquetTex);
      gl!.activeTexture(gl!.TEXTURE2);
      gl!.bindTexture(gl!.TEXTURE_2D, reflect ? mirror.tex : parquetTex);
      gl!.activeTexture(gl!.TEXTURE1);
      gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
    }

    const place = (u: ReturnType<typeof program>['u'], c: V3, r: V3, up: V3, hw: number, hh: number) => {
      gl!.uniform3fv(u.uC, c);
      gl!.uniform3fv(u.uR, r);
      gl!.uniform3fv(u.uU, up);
      gl!.uniform2f(u.uHalf, hw, hh);
    };
    const UP: V3 = [0, 1, 0];
    const visible = (z: number) => z < eye[2] + 0.5;

    common(P.paint);
    {
      const { u } = P.paint;
      gl!.uniform1i(u.uTex, 1);
      for (const p of pictures) {
        if (!visible(p.c[2])) continue;
        gl!.bindTexture(gl!.TEXTURE_2D, p.tex ?? stoneTex);
        place(u, p.c, p.r, UP, p.half[0], p.half[1]);
        gl!.uniform3fv(u.uN, p.n);
        gl!.uniform1f(u.uReady, p.tex ? p.ready : 0);
        gl!.uniform1f(u.uGloss, p.paper ? 0.16 : 0.42);
        gl!.uniform1f(u.uSelf, p === focused ? S.focus : 0);
        gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
      }
    }

    if (!flip) {
      gl!.enable(gl!.BLEND);
      gl!.depthMask(false);
      common(P.shadow);
      const { u } = P.shadow;
      for (const w of plan.panels) {
        if (!visible(w.c[2])) continue;
        // Stellwand auf dem Boden
        const { r, f } = axes(w.yaw);
        const c: V3 = [w.c[0] - (f[0] * PANEL_DEPTH) / 2, 0.004, w.c[2] - (f[2] * PANEL_DEPTH) / 2];
        gl!.uniform2f(u.uBox, w.w / 2, PANEL_DEPTH / 2);
        gl!.uniform4f(u.uSoft, 0.6, 0.46, 0, 0);
        gl!.uniform3f(u.uGlow, 1, 1, 0);
        place(u, c, r, f, w.w / 2 + 1.1, 1.3);
        gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
      }
      for (const p of pictures) {
        if (!visible(p.c[2])) continue;
        const [x, y] = [p.half[0] + p.reach, p.half[1] + p.reach];
        const c: V3 = [p.c[0] - p.n[0] * 0.011, p.c[1], p.c[2] - p.n[2] * 0.011];
        const glow = p === focused ? 0.16 : p.stop === last ? 0.05 : 0.13;
        gl!.uniform2f(u.uBox, x, y);
        gl!.uniform4f(u.uSoft, 0.115, p.stop === last ? 0.42 : 0.21, 0.01, -0.07);
        gl!.uniform3f(u.uGlow, x * 1.25, y * 1.15, glow);
        place(u, c, p.r, UP, x + 0.32, y + 0.36);
        gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
      }
      if (visible(0) && S.t < 1) {
        common(P.letter);
        const l = P.letter.u;
        gl!.uniform1i(l.uTex, 1);
        gl!.uniform1f(l.uShow, S.name);
        letters.forEach((w, i) => {
          gl!.bindTexture(gl!.TEXTURE_2D, w.tex);
          place(l, plan.words[i].c, [1, 0, 0], UP, w.half[0], w.half[1]);
          gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
        });
      }
      gl!.depthMask(true);
      gl!.disable(gl!.BLEND);
    }
    gl!.enable(gl!.CULL_FACE);
  }

  let vpNow: M4 = new Float32Array(16);
  let poseNow: Pose;

  function render(dpr: number) {
    size(dpr);
    const pose = (poseNow = camera());
    const vp = multiply(perspective(pose.fov, W / H, pose.sx, pose.sy), view(pose.eye, pose.yaw));
    vpNow = vp;
    if (reflect) {
      const k = Math.min(0.5, 460 / canvas.width);
      mirror.bind(canvas.width * k, canvas.height * k);
      gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT);
      scene(mirrorY(vp), pose.eye, true);
    }
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    const bg = 0.9 * S.light * (1 - S.focus * (zoom ? 0.5 : 0.8));
    gl!.clearColor(bg, bg * 0.985, bg * 0.955, 1);
    gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT);
    scene(vp, pose.eye, false);
    placeLabels(vp);
  }

  /* ── Wandtexte: echtes HTML, perspektivisch auf die Wand gelegt ── */

  /** Unsichtbar heißt nur durchsichtig: Vorleseprogramme und Tabulatortaste erreichen jeden Text. */
  function fade(el: HTMLElement, alpha: number) {
    const shown = alpha > 0.01;
    if (!shown && !el.hasAttribute('data-shown')) return false;
    el.toggleAttribute('data-shown', shown);
    el.toggleAttribute('data-live', alpha > 0.6);
    el.style.opacity = shown ? alpha.toFixed(3) : '0';
    return shown;
  }

  function pin(el: HTMLElement, vp: M4, stop: Stop, alpha: number) {
    if (!fade(el, alpha) || !stop.label) return;
    const { o, r } = stop.label;
    const k = 1 / stop.ppm;
    const row = (v: V3, w: number) => [0, 1, 3].map((i) => vp[i] * v[0] + vp[4 + i] * v[1] + vp[8 + i] * v[2] + vp[12 + i] * w);
    const toPx = ([x, y, w]: number[]) => [((x + w) / 2) * W, ((w - y) / 2) * H, w];
    const X = toPx(row([r[0] * k, 0, r[2] * k], 0));
    const Y = toPx(row([0, -k, 0], 0));
    const O = toPx(row(o, 1));
    const s = O[2];
    if (s <= 0.05) {
      fade(el, 0);
      return;
    }
    const flat = Math.abs(X[0] / s - 1) < 0.004 && Math.abs(X[1] / s) < 0.002 && Math.abs(Y[0] / s) < 0.002;
    el.style.transform = flat
      ? `translate(${Math.round(O[0] / s)}px, ${Math.round(O[1] / s)}px)` // auf ganze Pixel: gestochen scharf
      : `matrix3d(${[X[0], X[1], 0, X[2], Y[0], Y[1], 0, Y[2], 0, 0, s, 0, O[0], O[1], 0, s].map((v) => (v / s).toFixed(6)).join()})`;
  }

  function placeLabels(vp: M4) {
    const away = zoom || focused ? 1 - S.focus : 1;
    labels.forEach((el, i) => {
      if (!el || !i) return;
      pin(el, vp, plan.stops[i], clamp(1 - (Math.abs(S.t - i) - 0.05) / 0.13, 0, 1) * clamp(away * 2 - 1, 0, 1) * S.light);
    });
    closeLabels.forEach((el, id) => {
      const mine = !zoom && focused?.id === id;
      pin(el, vp, plan.close.get(id)!, mine ? clamp(S.focus * 2.5 - 1.5, 0, 1) : 0);
    });
    fade(labels[0]!, clamp(1 - S.t / 0.12, 0, 1) * clamp(S.light * 2 - 1, 0, 1));
    if (planDot) {
      const x = clamp(S.t / last, 0, 1);
      planDot.style.transform = `translate(${(x * 100).toFixed(2)}cqw, ${(poseNow.eye[0] * 2.4).toFixed(2)}px)`;
    }
  }

  /* ── Takt ── */

  function wake() {
    if (!raf && !covered) {
      then = 0;
      raf = requestAnimationFrame(tick);
    }
  }

  function tick(now: number) {
    raf = 0;
    const ms = then ? now - then : 16;
    const dt = Math.min(ms / 1000, 0.05);
    if (then && moving) pace(ms);
    then = now;

    const gap = Math.abs(S.goal - S.t);
    [S.t, S.vt] = smoothDamp(S.t, S.goal, S.vt, 0.62, Math.max(0.95, gap * 0.8), dt);
    if (Math.abs(S.goal - S.t) < 0.0004 && Math.abs(S.vt) < 0.002) [S.t, S.vt] = [S.goal, 0];

    [S.turn, S.vTurn] = smoothDamp(S.turn, S.turnGoal, S.vTurn, drag ? 0.09 : 0.42, 9, dt);
    if (Math.abs(S.turnGoal - S.turn) < 0.0003 && Math.abs(S.vTurn) < 0.002) [S.turn, S.vTurn] = [S.turnGoal, 0];

    [S.focus, S.vFocus] = smoothDamp(S.focus, S.focusGoal, S.vFocus, 0.42, 9, dt);
    if (Math.abs(S.focusGoal - S.focus) < 0.0008) [S.focus, S.vFocus] = [S.focusGoal, 0];
    if (!S.focusGoal && !S.focus && (focused || zoom)) {
      focused = null;
      zoom = false;
      focusPose = null;
    }

    if (!started) started = now;
    const age = (now - started) / 1000;
    const brisk = S.goal > 0.5 ? 3 : 1; // wer mittendrin einsteigt, wartet nicht
    S.light = Math.min(1, Math.pow(clamp((age * brisk) / 1.9, 0, 1), 1.6));
    S.name = clamp((age * brisk - 0.7) / 2.2, 0, 1);

    let fading = false;
    for (const p of pictures)
      if (p.tex && p.ready < 1) {
        p.ready = Math.min(1, p.ready + dt * 2.5);
        fading = true;
      }

    moving =
      S.t !== S.goal || S.turn !== S.turnGoal || S.focus !== S.focusGoal || S.light < 1 || S.name < 1 || fading || !!drag;
    if (moving) {
      render(walkDpr);
      raf = requestAnimationFrame(tick);
    } else {
      render(restDpr());
      resting.splice(0).forEach((r) => r());
      fetchNearby();
    }
  }

  /* ── Bedienung ── */

  function readScroll() {
    const y = scrollY / sectionH;
    const wasCovered = covered;
    covered = y > last + 0.995;
    const goal = clamp(y, 0, last);
    if (goal !== S.goal) {
      S.goal = goal;
      if (S.focusGoal && Math.abs(goal - Math.round(goal)) > 0.04) stepBack();
      wake();
    } else if (wasCovered && !covered) wake();
    const current = Math.round(goal);
    planLinks.forEach((a, i) => (i === current ? a.setAttribute('aria-current', 'step') : a.removeAttribute('aria-current')));
    root.toggleAttribute('data-inside', goal > 0.5);
    root.toggleAttribute('data-out', y > last + 0.4);
    root.toggleAttribute('data-gone', y > last + 0.9);
  }

  function goTo(i: number, smooth = true) {
    scrollTo({ top: i * sectionH, behavior: smooth ? 'smooth' : 'instant' });
  }

  function stepBack() {
    S.focusGoal = 0;
    S.turnGoal = 0;
    root.removeAttribute('data-near');
    wake();
  }

  function stepUp(p: Picture, at?: [number, number]) {
    if (p.stop === last && S.goal > last - 0.5) {
      focused = p;
      zoom = false;
      focusPose = plan.close.get(p.id)!;
    } else {
      const stop = plan.stops[p.stop];
      const d = Math.hypot(stop.eye[0] - p.c[0], stop.eye[2] - p.c[2]) / 2.3;
      focused = p;
      zoom = true;
      const y = p.c[1];
      pan = [0, 0, 0];
      focusPose = { eye: [p.c[0] + p.n[0] * d, y, p.c[2] + p.n[2] * d], yaw: stop.yaw, fov: stop.fov, sx: 0, sy: 0 };
      if (at) movePan(at[0], at[1]);
    }
    S.turnGoal = 0;
    S.focusGoal = 1;
    root.setAttribute('data-near', zoom ? 'zoom' : 'salon');
    load(p, 2);
    wake();
  }

  /** Verschiebt die Nahsicht, ohne über den Bildrand hinauszulaufen. */
  function movePan(dx: number, dy: number) {
    if (!focused || !focusPose) return;
    const d = Math.hypot(focusPose.eye[0] - focused.c[0], focusPose.eye[2] - focused.c[2]);
    const seen = Math.tan(focusPose.fov / 2) * d;
    const [mx, my] = [
      Math.max(0, focused.half[0] + focused.reach * 1.4 - (seen * W) / H),
      Math.max(0, focused.half[1] + focused.reach * 1.4 - seen * 0.86),
    ];
    const { r } = focused;
    const x = clamp(pan[0] * r[0] + pan[2] * r[2] + dx, -mx, mx);
    const y = clamp(pan[1] + dy, -my, my);
    pan = [r[0] * x, y, r[2] * x];
    wake();
  }

  /** Welches Bild liegt unter dem Finger? */
  function pick(px: number, py: number) {
    let best: { p: Picture; x: number; y: number; d: number } | null = null;
    for (const p of pictures) {
      const project = (x: number, y: number) => {
        const q = [p.c[0] + p.r[0] * x, p.c[1] + y, p.c[2] + p.r[2] * x];
        const [cx, cy, cw] = [0, 1, 3].map((i) => vpNow[i] * q[0] + vpNow[4 + i] * q[1] + vpNow[8 + i] * q[2] + vpNow[12 + i]);
        return { x: ((cx / cw + 1) / 2) * W, y: ((1 - cy / cw) / 2) * H, w: cw };
      };
      const [hx, hy] = [p.half[0] + p.reach, p.half[1] + p.reach];
      const [a, b] = [project(-hx, hy), project(hx, -hy)];
      if (a.w < 0.2 || b.w < 0.2) continue;
      if (px < a.x || px > b.x || py < a.y || py > b.y) continue;
      const d = a.w;
      if (!best || d < best.d)
        best = { p, d, x: ((px - a.x) / (b.x - a.x) - 0.5) * 2 * hx, y: (0.5 - (py - a.y) / (b.y - a.y)) * 2 * hy };
    }
    return best;
  }

  let drag: { id: number; x: number; y: number; t: number; far: boolean; turn: number } | null = null;

  on(root, 'pointerdown', (e: PointerEvent) => {
    if (e.button || (e.target as Element).closest('a, button, [data-exit]')) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), far: false, turn: S.turnGoal };
  });
  on(window, 'pointermove', (e: PointerEvent) => {
    if (drag && e.pointerId === drag.id) {
      const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
      if (Math.hypot(dx, dy) > 9) drag.far = true;
      if (!drag.far) return;
      if (zoom && S.focusGoal) {
        const k = (2 * Math.tan(focusPose!.fov / 2) * Math.hypot(focusPose!.eye[0] - focused!.c[0], focusPose!.eye[2] - focused!.c[2])) / H;
        movePan(-dx * k, dy * k);
        drag.x = e.clientX;
        drag.y = e.clientY;
      } else {
        S.turnGoal = clamp(drag.turn - (dx / W) * (fine ? 1.4 : 1.15), -0.62, 0.62);
        wake();
      }
    } else if (fine && e.pointerType === 'mouse' && !covered && !zoom) {
      S.turnGoal = (e.clientX / W - 0.5) * 0.09;
      wake();
    }
  });
  const release = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { far, t } = drag;
    drag = null;
    if (!zoom) S.turnGoal = 0;
    wake();
    if (e.type === 'pointercancel' || far || performance.now() - t > 450) return;
    const hit = pick(e.clientX, e.clientY);
    if (S.focusGoal) stepBack();
    else if (hit && Math.abs(S.t - hit.p.stop) < 0.25) stepUp(hit.p, [hit.x, hit.y]);
    else if (S.t < 0.25) goTo(1);
  };
  on(window, 'pointerup', release);
  on(window, 'pointercancel', release);

  on(back, 'click', stepBack);
  root.querySelectorAll<HTMLElement>('[data-show]').forEach((b) =>
    on(b, 'click', () => {
      const p = pictures.find((q) => q.id === b.dataset.show);
      if (p) stepUp(p);
    })
  );
  planLinks.forEach((a, i) =>
    on(a, 'click', (e: Event) => {
      e.preventDefault();
      if (S.focusGoal) stepBack();
      goTo(i);
    })
  );
  root.querySelectorAll<HTMLElement>('[data-enter]').forEach((b) =>
    on(b, 'click', (e: Event) => {
      e.preventDefault();
      goTo(1);
    })
  );

  on(window, 'keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape' && S.focusGoal) return stepBack();
    if (e.altKey || e.ctrlKey || e.metaKey || (e.target as Element).closest?.('input, textarea, select')) return;
    const step = { ArrowDown: 1, ArrowRight: 1, PageDown: 1, ArrowUp: -1, ArrowLeft: -1, PageUp: -1 }[e.key];
    if (!step || scrollY > last * sectionH + 4) return;
    e.preventDefault();
    if (S.focusGoal) stepBack();
    goTo(clamp(Math.round(S.goal) + step, 0, last + 1));
  });

  // Wer mit der Tabulatortaste zu einem Link springt, geht mit
  sections.forEach((s, i) =>
    on(s, 'focusin', () => {
      if (Math.round(S.goal) !== i) goTo(i);
    })
  );
  closeLabels.forEach((el, id) =>
    on(el, 'focusin', () => {
      const p = pictures.find((q) => q.id === id);
      if (p && !(focused === p && S.focusGoal)) stepUp(p);
    })
  );

  // Mausrad und Trackpad: frei scrollen, danach sanft vor dem nächsten Bild ankommen.
  // Auf Touchgeräten übernimmt das der Browser selbst (scroll-snap).
  let lastY = scrollY;
  let direction = 1;
  let settle = 0;
  on(
    window,
    'scroll',
    () => {
      if (scrollY !== lastY) direction = Math.sign(scrollY - lastY);
      lastY = scrollY;
      readScroll();
      if (!fine) return;
      clearTimeout(settle);
      settle = window.setTimeout(() => {
        const y = scrollY / sectionH;
        if (y >= last || Math.abs(y - Math.round(y)) < 0.012) return;
        const part = y - Math.floor(y);
        goTo(direction > 0 ? (part > 0.06 ? Math.ceil(y) : Math.floor(y)) : part < 0.94 ? Math.floor(y) : Math.ceil(y));
      }, 130);
    },
    { passive: true }
  );

  let resizing = 0;
  on(window, 'resize', () => {
    clearTimeout(resizing);
    resizing = window.setTimeout(() => {
      // Auf dem Handy meldet schon die ein- und ausfahrende Adressleiste eine neue Größe
      if (canvas.clientWidth === W && Math.abs(canvas.clientHeight - H) < 2 && sections[0].offsetHeight === sectionH) return;
      const at = Math.round(S.goal);
      if (S.focusGoal) stepBack();
      layout();
      if (scrollY < (last + 0.5) * sectionH) goTo(at, false);
      readScroll();
      then = 0;
      wake();
    }, 120);
  });

  on(canvas, 'webglcontextlost', (e: Event) => {
    e.preventDefault();
    stop();
    root.classList.remove('ready');
    root.dispatchEvent(new Event('walk:lost'));
  });

  /* ── Los ── */

  function stop() {
    abort.abort();
    cancelAnimationFrame(raf);
    clearTimeout(settle);
    clearTimeout(resizing);
    raf = -1;
  }

  const fonts = Promise.race([
    Promise.all([document.fonts.load(`400 40px ${FONT}`, 'JARONÖHL'), document.fonts.load(`italic 400 40px ${FONT}`)]),
    new Promise((r) => setTimeout(r, 1500)),
  ]);
  fonts.catch(() => {}).then(() => {
    if (abort.signal.aborted) return;
    layout();
    readScroll();
    S.t = S.goal;
    root.classList.add('ready');
    wake();
    fetchNearby();
  });

  if (import.meta.env.DEV) {
    // Prüfwerte für die Entwicklung
    (window as any).__walk = {
      S,
      get plan() { return plan; },
      get stats() { return { walkDpr, reflect, measured, moving, canvas: [canvas.width, canvas.height] }; },
      frame: (dpr = walkDpr) => { render(dpr); gl!.finish(); },
      gl,
    };
  }

  return () => {
    stop();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
}
