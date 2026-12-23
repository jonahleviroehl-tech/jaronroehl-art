/** Das bisschen Mathematik, das der Rundgang braucht. Matrizen sind spaltenweise abgelegt. */

export type V3 = [number, number, number];
export type M4 = Float32Array;

export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const mix3 = (a: V3, b: V3, t: number): V3 => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

/** Weicher Übergang zwischen a und b, Geschwindigkeit und Beschleunigung an beiden Enden null. */
export const ease = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
};

/**
 * Perspektive mit Shift, wie bei einem Architekturobjektiv: Der Bildausschnitt wandert
 * nach oben oder unten, ohne dass die Kamera kippt. Senkrechte Linien bleiben senkrecht.
 */
export function perspective(fovY: number, aspect: number, shiftX: number, shiftY: number, near = 0.12, far = 90): M4 {
  const f = 1 / Math.tan(fovY / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[8] = -shiftX;
  m[9] = -shiftY;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

/** Blick waagerecht nach vorn (−z), yaw > 0 dreht nach rechts. */
export function view(eye: V3, yaw: number): M4 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const m = new Float32Array(16);
  m[0] = c;
  m[8] = s;
  m[12] = -(c * eye[0] + s * eye[2]);
  m[5] = 1;
  m[13] = -eye[1];
  m[2] = -s;
  m[10] = c;
  m[14] = s * eye[0] - c * eye[2];
  m[15] = 1;
  return m;
}

export function multiply(a: M4, b: M4): M4 {
  const m = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      m[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return m;
}

/** Spiegelt die Szene am Boden (y → −y). */
export function mirrorY(vp: M4): M4 {
  const m = new Float32Array(vp);
  for (let r = 4; r < 8; r++) m[r] = -m[r];
  return m;
}

/** Gedämpftes Nachziehen mit Höchsttempo: gibt [Wert, Geschwindigkeit] zurück. */
export function smoothDamp(x: number, target: number, vel: number, time: number, maxSpeed: number, dt: number): [number, number] {
  const omega = 2 / time;
  const k = omega * dt;
  const exp = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
  const maxChange = maxSpeed * time;
  const change = clamp(x - target, -maxChange, maxChange);
  const goal = x - change;
  const temp = (vel + omega * change) * dt;
  let v = (vel - omega * temp) * exp;
  let out = goal + (change + temp) * exp;
  if (target - x > 0 === out > target) {
    out = target;
    v = 0;
  }
  return [out, v];
}
