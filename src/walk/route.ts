import { ease, mix, mix3, type V3 } from './math';
import { axes, FRAME, HALL, type Framed, type Panel, type Portal } from './hall';

/**
 * Hängeplan und Kameraweg. Alles wird aus der Bildschirmgröße berechnet:
 * Im Hochformat steht der Text unter dem Bild, im Querformat rechts daneben.
 */

export interface WorkInfo {
  id: string;
  aspect: number; // Breite / Höhe
  scale: number; // Wurzel der echten Fläche in Metern
  paper: boolean;
  wall?: string;
  label: { w: number; h: number }; // Größe des Wandtexts in CSS-Pixeln
}

export interface Pose {
  eye: V3;
  yaw: number;
  fov: number;
  sx: number;
  sy: number;
}

export interface Stop extends Pose {
  look: V3; // Blickziel und Drehpunkt
  ppm: number; // CSS-Pixel je Meter auf der Bildebene
  orbit: number; // wie weit man sich um das Bild drehen darf
  clear: number; // x, an dem die Kamera an der Stellwand vorbeikommt
  label?: { o: V3; r: V3 }; // linke obere Ecke des Wandtexts
}

export interface Screen {
  w: number;
  h: number; // Höhe der Zeichenfläche
  visible: number; // sicher sichtbare Höhe (ohne Browserleisten)
}

export interface Plan {
  portrait: boolean;
  door: Portal;
  words: { c: V3; cap: number }[];
  length: number;
  panels: Panel[];
  works: (Framed & { id: string })[];
  stops: Stop[]; // Eingang, Hauptwerke, Salon
  close: Map<string, Stop>; // Nahsicht der Salonbilder
}

const EYE = 1.62;
const TOP = 72; // Platz für die Navigation
const HEAD = 34; // darunter bleibt ein Streifen Gewölbe sichtbar
const BOTTOM = 70; // Platz für den Saalplan

const worldSize = (w: WorkInfo, k = 1) => {
  const g = 1.5 * Math.pow(w.scale, 0.55) * k;
  return { w: g * Math.sqrt(w.aspect), h: g / Math.sqrt(w.aspect), reach: FRAME.reach(g, w.paper) };
};

/** Rechnet aus, wo die Kamera stehen muss, damit ein Block samt Text gut im Bild sitzt. */
function compose(s: Screen, portrait: boolean, ow: number, oh: number, label: { w: number; h: number }, fov: number, fill = portrait ? 0.8 : 0.7, head = 0) {
  const tan = Math.tan(fov / 2);
  const gap = portrait ? 20 : 36;
  let ppm: number, px: number, py: number, lx: number, ly: number;
  if (portrait) {
    const top = TOP + head;
    const room = s.visible - top - BOTTOM - gap - label.h;
    ppm = Math.min(Math.min(s.w * fill, 560) / ow, room / oh);
    const block = oh * ppm + gap + label.h;
    const y0 = top + Math.max(0, (s.visible - top - BOTTOM - block) * 0.42);
    px = s.w / 2;
    py = y0 + (oh * ppm) / 2;
    lx = -ow / 2;
    ly = -oh / 2 - gap / ppm;
    // schmale Bilder: Text nicht über den Rand laufen lassen
    const over = px + lx * ppm + label.w - (s.w - 20);
    if (over > 0) lx -= over / ppm;
  } else {
    const room = s.visible - TOP - BOTTOM - head;
    ppm = Math.min((s.w * fill - gap - label.w) / ow, (room * 0.84) / oh);
    const block = ow * ppm + gap + label.w;
    px = (s.w - block) / 2 + (ow * ppm) / 2;
    py = TOP + head + room * 0.46;
    lx = ow / 2 + gap / ppm;
    ly = -oh / 2 + label.h / ppm;
  }
  const d = s.h / (2 * tan * ppm);
  return { ppm, d, gap, lx, ly, py, sx: (2 * px) / s.w - 1, yc: 1 - (2 * py) / s.h, tan };
}

export function makePlan(s: Screen, main: WorkInfo[], rest: WorkInfo[], salonLabel: { w: number; h: number }, introH: number): Plan {
  const portrait = s.w / s.visible < 0.9;
  const fov = (portrait ? 50 : 44) * (Math.PI / 180);
  const panels: Panel[] = [];
  const works: Plan['works'] = [];
  const stops: Stop[] = [];
  const close = new Map<string, Stop>();

  /* Eingang */
  const door: Portal = portrait ? { half: 1.15, spring: 2.95 } : { half: 2.5, spring: 2.35 };
  const doorTop = door.spring + door.half + 0.31;
  const cap = portrait ? 0.56 : 0.64;
  const words: Plan['words'] = portrait
    ? [{ c: [0, doorTop + 0.42 + cap * 1.95, 0.006], cap }, { c: [0, doorTop + 0.42 + cap / 2, 0.006], cap }]
    : [{ c: [-(door.half + 0.31 + 2.15), door.spring + 0.2, 0.006], cap }, { c: [door.half + 0.31 + 2.15, door.spring + 0.2, 0.006], cap }];
  {
    const tan = Math.tan(fov / 2);
    const height = portrait ? doorTop + 0.42 + cap * 2.7 : doorTop + 0.3;
    const floor = introH + (portrait ? 34 : 30);
    const width = portrait ? 2 * (door.half + 0.31) / 0.78 : 2 * (door.half + 0.31 + 4.2);
    const ppm = Math.min(s.w / width, (s.visible - 60 - floor) / height);
    const d = s.h / (2 * tan * ppm);
    const yc = 1 - (2 * (s.visible - floor)) / s.h; // Bodenlinie
    stops.push({
      eye: [0, EYE, d], yaw: 0, fov, sx: 0, sy: yc + EYE / (d * tan),
      look: [0, EYE, -14], ppm, orbit: 0.05, clear: 0,
    });
  }

  /* Stellwände, abwechselnd links und rechts */
  let z = 0;
  main.forEach((w, i) => {
    const side = i % 2 ? 1 : -1;
    const yaw = -side * 0.11;
    const size = worldSize(w);
    const [ow, oh] = [size.w + 2 * size.reach, size.h + 2 * size.reach];
    const c = compose(s, portrait, ow, oh, w.label, fov, portrait ? 0.76 : 0.68, HEAD);
    const under = portrait ? (c.gap + w.label.h) / c.ppm + 0.26 : 0.55;
    const cy = Math.max(1.7, oh / 2 + under);
    const block = portrait ? ow : ow + (c.gap + w.label.w) / c.ppm;
    const pw = portrait ? Math.max(ow + 0.3, Math.min(w.label.w, s.w * 0.8) / c.ppm + 0.12) : block + 0.55;
    const shift = (ow - block) / 2; // Bildmitte relativ zur Wandmitte
    const { r, f } = axes(yaw);

    const px = side * (portrait ? 1.2 : Math.min(HALL.half - 0.55 - pw / 2, 1.75));
    z -= i ? Math.max(5.8, c.d + 1.7) : Math.max(5.6, c.d + 1.2);
    panels.push({ c: [px, 0, z], yaw, w: pw, h: cy + oh / 2 + (portrait ? 0.2 : 0.26), color: w.wall! });

    const at = (x: number, y: number, k = 0): V3 => [px + r[0] * (shift + x) + f[0] * k, cy + y, z + r[2] * (shift + x) + f[2] * k];
    works.push({ id: w.id, c: at(0, 0), yaw, w: size.w, h: size.h, paper: w.paper });
    stops.push({
      eye: [at(0, 0, c.d)[0], EYE, at(0, 0, c.d)[2]], yaw: -yaw, fov, sx: c.sx, sy: c.yc - (cy - EYE) / (c.d * c.tan),
      look: at(0, 0), ppm: c.ppm, orbit: 0.62, clear: px - side * (pw / 2 + 0.72),
      label: { o: at(c.lx, c.ly, 0.004), r },
    });
  });

  /* Salon: Spalten füllen, dann mittig ausrichten */
  const cols = portrait ? 3 : Math.min(5, Math.ceil(rest.length / 2) + 1);
  const gap = 0.13;
  const colW = 0.98;
  const columns: { info: WorkInfo; w: number; h: number; reach: number }[][] = Array.from({ length: cols }, () => []);
  const heights = new Array(cols).fill(0);
  for (const info of rest) {
    const size = worldSize(info);
    const k = Math.min(1, colW / (size.w + 2 * size.reach));
    const g = { info, w: size.w * k, h: size.h * k, reach: size.reach * k };
    const at = heights.indexOf(Math.min(...heights));
    columns[at].push(g);
    heights[at] += g.h + 2 * g.reach + gap;
  }
  const widths = columns.map((c) => Math.max(0, ...c.map((g) => g.w + 2 * g.reach)));
  const aw = widths.reduce((a, b) => a + b + gap, -gap);
  const ah = Math.max(...heights) - gap;
  const c = compose(s, portrait, aw, ah, salonLabel, fov, portrait ? 0.86 : 0.8, HEAD);
  // Bilder und Text müssen zusammen auf die rote Wand passen
  const tall = portrait ? ah + (c.gap + salonLabel.h) / c.ppm : ah;
  const wide = portrait ? aw : aw + (c.gap + salonLabel.w) / c.ppm;
  const grow = Math.min(1.25, (portrait ? 4.2 : 3.7) / tall, 6.5 / wide);
  const below = portrait ? (c.gap + salonLabel.h) / (c.ppm / grow) + 0.42 : 0.75;
  const clear = 4.86 - (c.py - TOP - 6) / (c.ppm / grow); // Oberkante der roten Wand bleibt unter der Navigation
  const cy = Math.min(Math.max(2.35, (ah * grow) / 2 + below, clear), 4.75 - (ah * grow) / 2);
  const d = c.d * grow;
  const block = wide * grow;
  const cx = (aw * grow - block) / 2;
  const length = -z + Math.max(7.5, d + 1.9);

  let x = cx - (aw * grow) / 2;
  columns.forEach((col, i) => {
    let y = cy + ((heights[i] - gap) * grow) / 2;
    for (const g of col) {
      const [w, h, reach] = [g.w * grow, g.h * grow, FRAME.reach(Math.sqrt(g.w * g.h) * grow, g.info.paper)];
      const pos: V3 = [x + (widths[i] * grow) / 2, y - (g.h / 2 + g.reach) * grow, -length];
      works.push({ id: g.info.id, c: pos, yaw: 0, w, h, paper: g.info.paper });
      const n = compose(s, portrait, w + 2 * reach, h + 2 * reach, g.info.label, fov);
      close.set(g.info.id, {
        eye: [pos[0], EYE, pos[2] + n.d], yaw: 0, fov, sx: n.sx, sy: n.yc - (pos[1] - EYE) / (n.d * n.tan),
        look: pos, ppm: n.ppm, orbit: 0.5, clear: 0,
        label: { o: [pos[0] + n.lx, pos[1] + n.ly, pos[2] + 0.09], r: [1, 0, 0] },
      });
      y -= (g.h + 2 * g.reach + gap) * grow;
    }
    x += (widths[i] + gap) * grow;
  });
  stops.push({
    eye: [cx, EYE, -length + d], yaw: 0, fov, sx: c.sx, sy: c.yc - (cy - EYE) / (d * c.tan),
    look: [cx, cy, -length], ppm: c.ppm / grow, orbit: 0.3, clear: 0,
    label: { o: [cx + c.lx * grow, cy + c.ly * grow, -length + 0.004], r: [1, 0, 0] },
  });

  return { portrait, door, words, length, panels, works, stops, close };
}

/** Kameraposition an der Stelle t (0 = Eingang, 1 = erstes Werk …). */
export function poseAt(plan: Plan, t: number): Pose {
  const { stops } = plan;
  const i = Math.min(Math.floor(t), stops.length - 2);
  const u = t - i;
  const [A, B] = [stops[i], stops[i + 1]];
  const walk = ease(i ? 0.06 : 0, 1, u);
  const z = mix(A.eye[2], B.eye[2], walk);
  // Erst seitlich an der Stellwand vorbei, dann vor das nächste Bild
  let x = i ? mix(A.eye[0], A.clear, ease(0.02, 0.58, u)) : A.eye[0];
  x = mix(x, B.eye[0], ease(i ? 0.5 : 0.45, 1, u));
  const T = mix3(A.look, B.look, ease(i ? 0.08 : 0.2, i ? 0.56 : 0.85, u));
  return {
    eye: [x, EYE, z],
    yaw: Math.atan2(T[0] - x, z - T[2]),
    fov: mix(A.fov, B.fov, u) + 0.2 * 4 * u * (1 - u) * ease(0, 0.3, u) * ease(1, 0.7, u),
    sx: mix(A.sx, B.sx, walk),
    sy: mix(A.sy, B.sy, walk),
  };
}

/** Dreht die Kamera um einen Punkt, wie beim Betrachten eines Modells. */
export function orbit(p: Pose, pivot: V3, angle: number): Pose {
  const [vx, vz] = [p.eye[0] - pivot[0], p.eye[2] - pivot[2]];
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return { ...p, eye: [pivot[0] + vx * c + vz * s, p.eye[1], pivot[2] - vx * s + vz * c], yaw: p.yaw - angle };
}

export function blend(a: Pose, b: Pose, k: number): Pose {
  return {
    eye: mix3(a.eye, b.eye, k),
    yaw: mix(a.yaw, b.yaw, k),
    fov: mix(a.fov, b.fov, k),
    sx: mix(a.sx, b.sx, k),
    sy: mix(a.sy, b.sy, k),
  };
}
