import type { V3 } from './math';

/**
 * Baut die Architektur: Eingangsportal, tonnengewölbte Halle mit Oberlicht,
 * Stellwände, Salonwand und Rahmen. Alles entsteht beim Laden aus wenigen Maßen,
 * es wird kein 3D-Modell geladen. Einheit: Meter. Die Halle läuft entlang −z.
 */

export const HALL = {
  half: 4, // halbe Breite
  cornice: 5, // Höhe, auf der das Gewölbe ansetzt
  bay: 6.5, // Abstand der Gurtbögen
  skyHalf: 1.35, // halbe Breite des Oberlichts
  skyY: 9.15,
  portal: 0.7, // Wandstärke am Eingang
};

/** Oberflächen, siehe shaders.ts */
export const KIND = { plain: 0, ashlar: 1, glass: 2, panel: 3, gold: 4, wood: 5 } as const;

const STRIDE = 20;

/** sRGB-Hex → Wurzel des linearen Werts: hält dunkle Töne in 8 Bit sauber. */
const color = (hex: string): V3 => {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255].map((c) => Math.sqrt(Math.pow(c / 255, 2.2)) * 255) as V3;
};

const TONE = {
  stone: color('#EAE4D9'),
  plaster: color('#F3EFE7'),
  trim: color('#EFEAE0'),
  dado: color('#DCD5C8'),
  glass: color('#FFFFFF'),
  red: color('#7A2B24'),
  mat: color('#F2EEE4'),
  gold: color('#FFFFFF'),
  wood: color('#1C1815'),
};

export class Mesh {
  private data = new ArrayBuffer(STRIDE * 60000);
  private f = new Float32Array(this.data);
  private b = new Int8Array(this.data);
  private u = new Uint8Array(this.data);
  private index: number[] = [];
  private n = 0;

  get count() {
    return this.index.length;
  }

  private vertex(p: V3, n: V3, c: V3, ao: number, kind: number) {
    const i = this.n++;
    this.f.set(p, i * 5);
    const o = i * STRIDE + 12;
    this.b[o] = n[0] * 127;
    this.b[o + 1] = n[1] * 127;
    this.b[o + 2] = n[2] * 127;
    this.u[o + 3] = kind;
    this.u[o + 4] = c[0];
    this.u[o + 5] = c[1];
    this.u[o + 6] = c[2];
    this.u[o + 7] = ao * 255;
    return i;
  }

  /** Viereck; die Umlaufrichtung wird aus der gewünschten Normale bestimmt. */
  quad(p: [V3, V3, V3, V3], n: V3 | [V3, V3, V3, V3], c: V3, kind: number = KIND.plain, ao: number | number[] = 1) {
    const ns = (Array.isArray(n[0]) ? n : [n, n, n, n]) as V3[];
    const as = Array.isArray(ao) ? ao : [ao, ao, ao, ao];
    const v = p.map((q, i) => this.vertex(q, ns[i], c, as[i], kind));
    const [a, b, d] = [p[0], p[1], p[2]];
    const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const g = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const m = ns[0];
    const facing =
      (e[1] * g[2] - e[2] * g[1]) * m[0] + (e[2] * g[0] - e[0] * g[2]) * m[1] + (e[0] * g[1] - e[1] * g[0]) * m[2];
    if (facing >= 0) this.index.push(v[0], v[1], v[2], v[0], v[2], v[3]);
    else this.index.push(v[0], v[2], v[1], v[0], v[3], v[2]);
  }

  /** Quader mit frei drehbarer Achse; `skip` lässt unsichtbare Seiten weg. */
  box(c: V3, r: V3, f: V3, w: number, h: number, d: number, col: V3, kind: number = KIND.plain, skip = '', ao: number[] = [1, 1]) {
    const at = (x: number, y: number, z: number): V3 => [
      c[0] + r[0] * x + f[0] * z,
      c[1] + y,
      c[2] + r[2] * x + f[2] * z,
    ];
    const [x, z] = [w / 2, d / 2];
    const [lo, hi] = ao;
    const neg = (v: V3): V3 => [-v[0], -v[1], -v[2]];
    const side = [lo, lo, hi, hi];
    if (!skip.includes('f')) this.quad([at(-x, 0, z), at(x, 0, z), at(x, h, z), at(-x, h, z)], f, col, kind, side);
    if (!skip.includes('k')) this.quad([at(-x, 0, -z), at(x, 0, -z), at(x, h, -z), at(-x, h, -z)], neg(f), col, kind, side);
    if (!skip.includes('r')) this.quad([at(x, 0, z), at(x, 0, -z), at(x, h, -z), at(x, h, z)], r, col, kind, side);
    if (!skip.includes('l')) this.quad([at(-x, 0, z), at(-x, 0, -z), at(-x, h, -z), at(-x, h, z)], neg(r), col, kind, side);
    if (!skip.includes('t')) this.quad([at(-x, h, z), at(x, h, z), at(x, h, -z), at(-x, h, -z)], [0, 1, 0], col, kind, hi);
    if (!skip.includes('b')) this.quad([at(-x, 0, z), at(x, 0, z), at(x, 0, -z), at(-x, 0, -z)], [0, -1, 0], col, kind, lo);
  }

  buffers() {
    return { vertices: this.data.slice(0, this.n * STRIDE), indices: new Uint16Array(this.index), stride: STRIDE };
  }
}

export interface Portal {
  half: number; // halbe lichte Breite
  spring: number; // Höhe, auf der der Bogen ansetzt
}

export interface Panel {
  c: V3; // Mitte der Vorderseite am Boden
  yaw: number;
  w: number;
  h: number;
  color: string;
}

export interface Framed {
  c: V3; // Bildmitte auf der Wand
  yaw: number;
  w: number;
  h: number;
  paper: boolean;
}

export const FRAME = {
  /** Wie weit Rahmen (und Passepartout) über das Bild hinausragen */
  reach: (size: number, paper: boolean) => (paper ? 0.055 + size * 0.075 : 0.045 + size * 0.055),
};

export const PANEL_DEPTH = 0.26;

export function axes(yaw: number): { r: V3; f: V3 } {
  // Vorderseite blickt nach +z, gedreht um yaw
  return { r: [Math.cos(yaw), 0, -Math.sin(yaw)], f: [Math.sin(yaw), 0, Math.cos(yaw)] };
}

/* ── Eingang ─────────────────────────────────────────────────────────── */

function portal(m: Mesh, { half, spring }: Portal) {
  const T = HALL.portal;
  const SEG = 28;
  const [X, Y] = [11, 13];
  // Umriss der Öffnung: linker Pfosten, Bogen, rechter Pfosten
  const path: { p: [number, number]; n: [number, number] }[] = [{ p: [-half, 0], n: [-1, 0] }];
  for (let i = 0; i <= SEG; i++) {
    const a = Math.PI - (i / SEG) * Math.PI;
    path.push({ p: [Math.cos(a) * half, spring + Math.sin(a) * half], n: [Math.cos(a), Math.sin(a)] });
  }
  path.push({ p: [half, 0], n: [1, 0] });

  // Wandfläche um die Öffnung
  const face = (z: number, n: V3) => {
    m.quad([[-X, 0, z], [-half, 0, z], [-half, spring, z], [-X, spring, z]], n, TONE.stone, KIND.ashlar);
    m.quad([[half, 0, z], [X, 0, z], [X, spring, z], [half, spring, z]], n, TONE.stone, KIND.ashlar);
    m.quad([[-X, spring, z], [-half, spring, z], [-half, Y, z], [-X, Y, z]], n, TONE.stone, KIND.ashlar);
    m.quad([[half, spring, z], [X, spring, z], [X, Y, z], [half, Y, z]], n, TONE.stone, KIND.ashlar);
    for (let i = 1; i <= SEG; i++) {
      const [a, b] = [path[i].p, path[i + 1].p];
      m.quad([[a[0], a[1], z], [b[0], b[1], z], [b[0], Y, z], [a[0], Y, z]], n, TONE.stone, KIND.ashlar);
    }
  };
  face(0, [0, 0, 1]);

  // Profil: [Abstand von der Öffnung, Tiefe vor der Wand]
  const profile: [number, number][] = [
    [0, -T], [0, 0.05], [0.09, 0.05], [0.09, 0.075], [0.2, 0.075], [0.2, 0.1], [0.27, 0.13], [0.31, 0.13], [0.31, 0],
  ];
  for (let k = 0; k < profile.length - 1; k++) {
    const [d0, z0] = profile[k];
    const [d1, z1] = profile[k + 1];
    const len = Math.hypot(d1 - d0, z1 - z0);
    const nOut = -(z1 - z0) / len; // Anteil weg von der Öffnung
    const nz = (d1 - d0) / len;
    const reveal = k === 0;
    for (let i = 0; i < path.length - 1; i++) {
      const [a, b] = [path[i], path[i + 1]];
      const at = (q: typeof a, d: number, z: number): V3 => [q.p[0] + q.n[0] * d, q.p[1] + q.n[1] * d, z];
      const nn = (q: typeof a): V3 => [q.n[0] * nOut, q.n[1] * nOut, nz];
      m.quad(
        [at(a, d0, z0), at(b, d0, z0), at(b, d1, z1), at(a, d1, z1)],
        [nn(a), nn(b), nn(b), nn(a)],
        reveal ? TONE.stone : TONE.trim,
        KIND.plain,
        reveal ? [0.72, 0.72, 0.95, 0.95] : k % 2 ? 0.82 : 1
      );
    }
  }
}

/* ── Halle ───────────────────────────────────────────────────────────── */

function hall(m: Mesh, length: number) {
  const { half: W, cornice: H, bay, skyHalf, skyY, portal: T } = HALL;
  const [z0, z1] = [-T, -length];

  // Wandprofil von unten nach oben: [Abstand von der Achse, Höhe, Ton, Verschattung]
  const wall: [number, number, V3, number][] = [
    [W - 0.12, 0, TONE.dado, 0.6], [W - 0.12, 0.22, TONE.dado, 0.95], [W - 0.07, 0.27, TONE.dado, 0.9],
    [W - 0.07, 0.88, TONE.dado, 0.95], [W - 0.14, 0.93, TONE.trim, 1], [W - 0.14, 0.99, TONE.trim, 1],
    [W, 1.02, TONE.stone, 0.8], [W, 4.42, TONE.stone, 0.92], [W - 0.06, 4.45, TONE.trim, 0.8],
    [W - 0.06, 4.6, TONE.trim, 0.9], [W - 0.15, 4.67, TONE.trim, 0.8], [W - 0.2, 4.8, TONE.trim, 0.85],
    [W - 0.34, 4.86, TONE.trim, 0.8], [W - 0.34, H, TONE.trim, 1], [W, H, TONE.trim, 0.8],
  ];
  for (const s of [-1, 1])
    for (let i = 0; i < wall.length - 1; i++) {
      const [xa, ya, , aa] = wall[i];
      const [xb, yb, c, ab] = wall[i + 1];
      const l = Math.hypot(xb - xa, yb - ya);
      const n: V3 = [(-s * (yb - ya)) / l, (xb - xa) / l, 0];
      m.quad([[s * xa, ya, z0], [s * xb, yb, z0], [s * xb, yb, z1], [s * xa, ya, z1]], n, c, KIND.plain, [aa, ab, ab, aa]);
    }

  // Rückseite des Portals
  // (aus der Halle nie sichtbar, wird deshalb nicht gebaut)

  const bays = Math.ceil(length / bay);
  const top = Math.asin(skyHalf / W); // halber Öffnungswinkel des Oberlichts
  const onVault = (a: number, r: number, z: number): V3 => [Math.cos(a) * r, H + Math.sin(a) * r, z];
  const inward = (a: number): V3 => [-Math.cos(a), -Math.sin(a), 0];

  for (let b = 0; b <= bays; b++) {
    const zc = -T - 0.4 - b * bay;
    if (zc - 0.45 < z1 - 0.5) break;

    // Gurtbogen und Pilaster
    const [rib, half] = [0.17, 0.42];
    const SEG = 44;
    for (let i = 0; i < SEG; i++) {
      const [a0, a1] = [(i / SEG) * Math.PI, ((i + 1) / SEG) * Math.PI];
      const r = W - rib;
      m.quad(
        [onVault(a0, r, zc + half), onVault(a1, r, zc + half), onVault(a1, r, zc - half), onVault(a0, r, zc - half)],
        [inward(a0), inward(a1), inward(a1), inward(a0)], TONE.trim
      );
      for (const s of [1, -1])
        m.quad(
          [onVault(a0, r, zc + s * half), onVault(a1, r, zc + s * half), onVault(a1, W + 0.3, zc + s * half), onVault(a0, W + 0.3, zc + s * half)],
          [0, 0, s], TONE.trim, KIND.plain, [1, 1, 0.6, 0.6]
        );
    }
    for (const s of [-1, 1]) {
      const r: V3 = [0, 0, -s];
      const f: V3 = [-s, 0, 0];
      const px = (d: number) => s * (W - d / 2);
      m.box([px(0.36), 0, zc], r, f, 0.98, 0.34, 0.36, TONE.dado, KIND.plain, 'bk', [0.6, 1]);
      m.box([px(0.24), 0.34, zc], r, f, 0.8, 3.72, 0.24, TONE.stone, KIND.plain, 'bkt', [0.8, 0.95]);
      m.box([px(0.3), 4.06, zc], r, f, 0.88, 0.1, 0.3, TONE.trim, KIND.plain, 'k', [0.75, 1]);
      m.box([px(0.36), 4.16, zc], r, f, 0.94, 0.26, 0.36, TONE.trim, KIND.plain, 'k', [0.8, 1]);
    }

    // Kassetten zwischen den Bögen
    const [za, zb] = [zc - half, Math.max(zc - bay + half, z1)];
    if (za - zb < 1) continue;
    const rows = 3;
    const cols = 4;
    const lo = 0.1;
    const span = (Math.PI / 2 - top - 0.05 - lo) / rows;
    const step = (za - zb) / cols;
    for (const s of [0, 1])
      for (let i = 0; i < rows; i++)
        for (let j = 0; j < cols; j++) {
          const flip = (a: number) => (s ? Math.PI - a : a);
          coffer(m, flip(lo + i * span), flip(lo + (i + 1) * span), za - j * step, za - (j + 1) * step);
        }
    // Glatte Streifen am Ansatz und am Oberlicht
    for (const s of [0, 1])
      for (const [a0, a1] of [[0, lo], [Math.PI / 2 - top - 0.05, Math.PI / 2 - top]]) {
        const [u, v] = s ? [Math.PI - a0, Math.PI - a1] : [a0, a1];
        m.quad([onVault(u, W, za), onVault(v, W, za), onVault(v, W, zb), onVault(u, W, zb)], [inward(u), inward(v), inward(v), inward(u)], TONE.plaster, KIND.plain, 0.92);
      }

    // Lichtkasten des Oberlichts
    const yo = H + Math.cos(top) * W;
    for (const s of [-1, 1])
      m.quad([[s * skyHalf, yo, za], [s * skyHalf, skyY, za], [s * skyHalf, skyY, zb], [s * skyHalf, yo, zb]], [-s, 0, 0], TONE.plaster);
    for (const [z, n] of [[za, -1], [zb, 1]])
      m.quad([[-skyHalf, yo - 0.3, z], [skyHalf, yo - 0.3, z], [skyHalf, skyY, z], [-skyHalf, skyY, z]], [0, 0, n], TONE.plaster);
    m.quad([[-skyHalf, skyY, za], [skyHalf, skyY, za], [skyHalf, skyY, zb], [-skyHalf, skyY, zb]], [0, -1, 0], TONE.glass, KIND.glass);
  }

  // Salonwand: tiefes Rot bis zum Gesims, darüber heller Putz
  const zs = -length;
  const x = W;
  m.quad([[-x, 0, zs + 0.09], [x, 0, zs + 0.09], [x, 0.24, zs + 0.09], [-x, 0.24, zs + 0.09]], [0, 0, 1], TONE.dado, KIND.plain, [0.6, 0.6, 1, 1]);
  m.quad([[-x, 0.24, zs + 0.09], [x, 0.24, zs + 0.09], [x, 0.24, zs], [-x, 0.24, zs]], [0, 1, 0], TONE.dado);
  m.quad([[-x, 0.24, zs], [x, 0.24, zs], [x, 4.86, zs], [-x, 4.86, zs]], [0, 0, 1], TONE.red, KIND.panel);
  m.quad([[-x, 4.86, zs + 0.2], [x, 4.86, zs + 0.2], [x, H, zs + 0.2], [-x, H, zs + 0.2]], [0, 0, 1], TONE.trim);
  m.quad([[-x, 4.86, zs], [x, 4.86, zs], [x, 4.86, zs + 0.2], [-x, 4.86, zs + 0.2]], [0, -1, 0], TONE.trim, KIND.plain, 0.6);
  const SEG = 24;
  for (let i = 0; i < SEG; i++) {
    const [a0, a1] = [(i / SEG) * Math.PI, ((i + 1) / SEG) * Math.PI];
    m.quad([[0, H, zs], onVault(a0, W + 0.4, zs), onVault(a1, W + 0.4, zs), [0, H, zs]], [0, 0, 1], TONE.plaster, KIND.plain, 0.95);
  }
}

function coffer(m: Mesh, a0: number, a1: number, z0: number, z1: number) {
  const R = HALL.half;
  const H = HALL.cornice;
  const P = (a: number, r: number, z: number): V3 => [Math.cos(a) * r, H + Math.sin(a) * r, z];
  const N = (a: number): V3 => [-Math.cos(a), -Math.sin(a), 0];
  const d = Math.sign(a1 - a0);
  const SUB = 3;
  // zwei Stufen: Rand, erste Vertiefung, Spiegel
  const levels = [
    { inset: 0, r: R, ao: 0.96 },
    { inset: 0.13, r: R, ao: 0.96 },
    { inset: 0.13, r: R + 0.1, ao: 0.74 },
    { inset: 0.24, r: R + 0.1, ao: 0.8 },
    { inset: 0.24, r: R + 0.2, ao: 0.6 },
  ];
  const rect = (k: number) => {
    const { inset, r } = levels[k];
    return { r, a0: a0 + (d * inset) / R, a1: a1 - (d * inset) / R, z0: z0 - inset, z1: z1 + inset };
  };
  const lerp = (x: number, y: number, t: number) => x + (y - x) * t;
  for (let k = 0; k < levels.length - 1; k++) {
    const [o, i] = [rect(k), rect(k + 1)];
    const flat = levels[k].r === levels[k + 1].r;
    const ao = [levels[k].ao, levels[k].ao, levels[k + 1].ao, levels[k + 1].ao];
    const mid = (a0 + a1) / 2;
    // Seiten entlang z
    for (const [ao0, ai0, sgn] of [[o.a0, i.a0, 1], [o.a1, i.a1, -1]] as const) {
      const tangent: V3 = [-Math.sin(ao0) * sgn * d, Math.cos(ao0) * sgn * d, 0];
      m.quad([P(ao0, o.r, o.z0), P(ao0, o.r, o.z1), P(ai0, i.r, i.z1), P(ai0, i.r, i.z0)], flat ? N(mid) : tangent, TONE.plaster, KIND.plain, ao);
    }
    // Seiten entlang des Bogens
    for (const [zo, zi, sgn] of [[o.z0, i.z0, -1], [o.z1, i.z1, 1]] as const)
      for (let s = 0; s < SUB; s++) {
        const [t0, t1] = [s / SUB, (s + 1) / SUB];
        const [oa, ob] = [lerp(o.a0, o.a1, t0), lerp(o.a0, o.a1, t1)];
        const [ia, ib] = [lerp(i.a0, i.a1, t0), lerp(i.a0, i.a1, t1)];
        m.quad([P(oa, o.r, zo), P(ob, o.r, zo), P(ib, i.r, zi), P(ia, i.r, zi)], flat ? N(mid) : [0, 0, sgn], TONE.plaster, KIND.plain, ao);
      }
  }
  const f = rect(levels.length - 1);
  for (let s = 0; s < SUB; s++) {
    const [aa, ab] = [lerp(f.a0, f.a1, s / SUB), lerp(f.a0, f.a1, (s + 1) / SUB)];
    m.quad([P(aa, f.r, f.z0), P(ab, f.r, f.z0), P(ab, f.r, f.z1), P(aa, f.r, f.z1)], [N(aa), N(ab), N(ab), N(aa)], TONE.plaster, KIND.plain, 0.78);
  }
}

/* ── Stellwände und Rahmen ───────────────────────────────────────────── */

function panel(m: Mesh, p: Panel) {
  const { r, f } = axes(p.yaw);
  const D = PANEL_DEPTH;
  const mid: V3 = [p.c[0] - f[0] * (D / 2), 0, p.c[2] - f[2] * (D / 2)];
  // zurückgesetzter Sockel: die Wand schwebt eine Handbreit über dem Parkett
  m.box(mid, r, f, p.w - 0.06, 0.035, D - 0.06, TONE.dado, KIND.plain, 'tb', [0.12, 0.12]);
  m.box([mid[0], 0.035, mid[2]], r, f, p.w, p.h - 0.035, D, color(p.color), KIND.panel, '');
}

/** Rahmenprofile: [Abstand von der Außenkante 0…1, Höhe über der Wand in Metern] */
const GILT: [number, number][] = [
  [0, 0], [0, 0.05], [0.03, 0.068], [0.09, 0.082], [0.16, 0.086], [0.22, 0.08], [0.27, 0.066], [0.33, 0.05],
  [0.41, 0.038], [0.5, 0.031], [0.6, 0.03], [0.68, 0.036], [0.74, 0.05], [0.8, 0.056], [0.86, 0.05], [0.89, 0.034],
  [1, 0.012],
];
const BLACK: [number, number][] = [[0, 0], [0, 0.034], [0.06, 0.038], [0.94, 0.038], [1, 0.034], [1, 0.014]];

function sweep(m: Mesh, w: Framed, profile: [number, number][], width: number, inner: number, kind: number, col: V3) {
  const { r, f } = axes(w.yaw);
  const place = (x: number, y: number, z: number): V3 => [w.c[0] + r[0] * x + f[0] * z, w.c[1] + y, w.c[2] + r[2] * x + f[2] * z];
  const dir = (x: number, y: number, z: number): V3 => [r[0] * x + f[0] * z, y, r[2] * x + f[2] * z];

  // Normalen der Segmente, an sanften Übergängen gemittelt
  const seg = profile.slice(1).map(([t, h], i) => {
    const dt = (t - profile[i][0]) * width;
    const dh = h - profile[i][1];
    const l = Math.hypot(dt, dh);
    return [dh / l, dt / l]; // [nach außen, nach vorn]
  });
  const smooth = (i: number, j: number) => {
    const [a, b] = [seg[i], seg[j]];
    if (!b || a[0] * b[0] + a[1] * b[1] < 0.6) return a;
    const [x, y] = [a[0] + b[0], a[1] + b[1]];
    const l = Math.hypot(x, y);
    return [x / l, y / l];
  };

  for (let i = 0; i < seg.length; i++) {
    const [t0, h0] = profile[i];
    const [t1, h1] = profile[i + 1];
    const [n0, n1] = [smooth(i, i - 1), smooth(i, i + 1)];
    const half = (t: number) => [w.w / 2 + inner + width * (1 - t), w.h / 2 + inner + width * (1 - t)];
    const [ox, oy] = half(t0);
    const [ix, iy] = half(t1);
    for (const [ex, ey] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      const corner = (x: number, y: number, z: number, s: number) => (ex ? place(ex * x, s * y, z) : place(s * x, ey * y, z));
      const n = ([o, z]: number[]) => dir(ex * o, ey * o, z);
      m.quad(
        [corner(ox, oy, h0, -1), corner(ox, oy, h0, 1), corner(ix, iy, h1, 1), corner(ix, iy, h1, -1)],
        [n(n0), n(n0), n(n1), n(n1)], col, kind
      );
    }
  }
}

function frame(m: Mesh, w: Framed) {
  const size = Math.sqrt(w.w * w.h);
  const reach = FRAME.reach(size, w.paper);
  if (!w.paper) return sweep(m, w, GILT, reach, 0, KIND.gold, TONE.gold);
  sweep(m, w, BLACK, 0.026, reach - 0.026, KIND.wood, TONE.wood);
}

function mat(m: Mesh, w: Framed) {
  const reach = FRAME.reach(Math.sqrt(w.w * w.h), true);
  const { r, f } = axes(w.yaw);
  const at = (x: number, y: number): V3 => [w.c[0] + r[0] * x + f[0] * 0.012, w.c[1] + y, w.c[2] + r[2] * x + f[2] * 0.012];
  const [X, Y] = [w.w / 2 + reach - 0.02, w.h / 2 + reach - 0.02];
  m.quad([at(-X, -Y), at(X, -Y), at(X, Y), at(-X, Y)], f, TONE.mat, KIND.panel);
}

/** Baut alles in einen Puffer. Rahmen liegen am Ende, sie bekommen einen eigenen Shader. */
export function buildHall(door: Portal, length: number, panels: Panel[], works: Framed[]) {
  const m = new Mesh();
  panels.forEach((p) => panel(m, p));
  works.filter((w) => w.paper).forEach((w) => mat(m, w));
  portal(m, door);
  hall(m, length);
  const stone = m.count;
  works.forEach((w) => frame(m, w));
  return { ...m.buffers(), stone, metal: m.count - stone };
}
