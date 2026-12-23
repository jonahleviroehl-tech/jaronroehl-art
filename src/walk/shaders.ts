/**
 * Licht und Material. Das Licht wird nicht vorberechnet, sondern je Bildpunkt aus einer
 * geschlossenen Formel für ein langes, weiches Oberlicht bestimmt. Das kostet kaum
 * Rechenzeit und braucht keine Lichttexturen.
 */

const HEAD = `#version 300 es
precision highp float;
precision highp int;
const float SKY_X = 1.35;
const float SKY_Y = 9.15;
const float WALL_X = 4.0;
uniform vec3 uEye;
uniform float uLight;   // 0 dunkel … 1 Tageslicht
uniform float uDim;     // 1 normal … 0 Umgebung abgedunkelt
uniform vec4 uSpot;     // Mitte und halbe Größe des angestrahlten Salonbilds
float lit(vec3 p){
  vec2 q = abs(p.xy - uSpot.xy);
  return max(uDim, step(q.x, uSpot.z) * step(q.y, uSpot.w));
}
uniform float uLength;  // Länge der Halle
`;

const OUT = `
vec3 encode(vec3 c){
  vec3 h = max(c - .72, 0.);
  c = min(c, .72) + .28 * (1. - exp(-h / .28));      // Lichter weich auslaufen lassen
  c = mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c));
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  return c + (n - .5) / 255.;                         // gegen Streifen in Verläufen
}
vec3 haze(vec3 c, vec3 p){
  float d = max(length(uEye - p) - 7., 0.);
  return mix(c, vec3(.88, .865, .83) * uLight, 1. - exp(-d * .0032));
}`;

const LIGHT = `
const vec3 SKY = vec3(1.0, 1.0, .985);
const vec3 SUN = vec3(1.0, .83, .6);
const vec3 SUN_DIR = vec3(.60, .80, .16);

vec3 daylight(vec3 p, vec3 n, float ao){
  vec2 a = normalize(vec2(-SKY_X, SKY_Y) - p.xy);
  vec2 b = normalize(vec2( SKY_X, SKY_Y) - p.xy);
  float side = max(0., .5 * (n.y * (b.x - a.x) - n.x * (b.y - a.y)));
  float front = abs(n.z) * acos(clamp(dot(a, b), -1., 1.)) * .1592;
  vec3 bounce = mix(vec3(.60, .525, .43), vec3(.40, .405, .415), n.y * .5 + .5);
  return SKY * (side * 3.0 + front * 5.0) * mix(.5, 1., ao) + bounce * ao;
}

// Sonnenflecken: Strahl von p zur Sonne; trifft er das Oberlicht zwischen den Sprossen?
float sunlight(vec3 p, vec3 n){
  if (p.z > -.02) {
    // Fassade: schräges Fensterlicht, das beim Angehen des Lichts langsam hereinwandert
    if (n.z < .5) return 0.;
    vec2 q = vec2(p.x + p.y * .62 - mix(6.2, 3.1, uLight), p.y);
    float w = .10 + .02 * p.y;
    vec2 g = vec2(abs(fract(q.x / 1.7) - .5) * 1.7, abs(fract((q.y + p.x * .16) / 1.55) - .5) * 1.55);
    float pane = smoothstep(.80 + w * .3, .80 - w, g.x) * smoothstep(.73 + w * .3, .73 - w, g.y);
    return pane * smoothstep(-1.75, -1.6, q.x) * smoothstep(1.75, 1.6, q.x) * smoothstep(1.2, 3.4, p.y) * .24;
  }
  float t = (SKY_Y - p.y) / SUN_DIR.y;
  vec3 h = p + SUN_DIR * t;
  float s = .012 * t + .01;
  float lit = smoothstep(SKY_X + s, SKY_X - s, abs(h.x));
  float z = mod(-h.z - 1.1 - .42, 6.5);
  lit *= smoothstep(0., s * 2., z) * smoothstep(5.66, 5.66 - s * 2., z);
  vec2 g = vec2(abs(fract(h.x / .9 + .5) - .5) * .9, abs(fract(z / 1.132 + .5) - .5) * 1.132);
  lit *= smoothstep(.02 - s, .045 + s, g.x) * smoothstep(.02 - s, .045 + s, g.y);
  return lit * max(dot(n, SUN_DIR), 0.) * step(p.z, -.7);
}`;

/** Was eine glänzende Oberfläche in Richtung r sieht: Oberlicht, Gewölbe, Wände, Parkett. */
const ENV = `
vec3 environment(vec3 p, vec3 r, float rough){
  float up = max(r.y, .02);
  float hx = p.x + r.x * (SKY_Y - p.y) / up;
  float sky = smoothstep(SKY_X + rough * 3., SKY_X - rough, abs(hx));
  sky *= smoothstep(.05, .32, r.y); // das Oberlicht endet irgendwo: flache Blicke sehen es nicht
  vec3 above = mix(vec3(.36, .34, .30), vec3(3.2, 3.1, 2.95), sky);
  vec3 below = vec3(.13, .085, .05);
  return mix(below, above, smoothstep(-.12, .22, r.y));
}`;

const NOISE = `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p, vec2 per){
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  #define H(o) hash(mod(i + o, per))
  return mix(mix(H(vec2(0,0)), H(vec2(1,0)), f.x), mix(H(vec2(0,1)), H(vec2(1,1)), f.x), f.y);
}`;

/* ── Architektur ─────────────────────────────────────────────────────── */

export const stoneVert = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in uint aKind;
layout(location=3) in vec4 aColor;
uniform mat4 uVP;
out vec3 vP; out vec3 vN; out vec4 vC; flat out int vK;
void main(){
  vP = aPos; vN = aNormal; vC = aColor; vK = int(aKind);
  gl_Position = uVP * vec4(aPos, 1.);
}`;

export const stoneFrag = `${HEAD}
uniform sampler2D uStone;
in vec3 vP; in vec3 vN; in vec4 vC; flat in int vK;
out vec4 o;
${LIGHT}${OUT}
void main(){
  vec3 n = normalize(vN);
  if (vK == 2) {                                      // Glas des Oberlichts mit Sprossen
    float z = mod(-vP.z - 1.1 - .42, 6.5);
    vec2 g = vec2(abs(fract(vP.x / .9 + .5) - .5) * .9, abs(fract(z / 1.132 + .5) - .5) * 1.132);
    vec2 w = fwidth(vP.xz) * .8 + .001;
    float bar = min(smoothstep(.025 - w.x, .025 + w.x, g.x), smoothstep(.025 - w.y, .025 + w.y, g.y));
    vec3 c = mix(vec3(.55, .57, .58), vec3(1.25, 1.28, 1.3), bar) * uLight;
    o = vec4(encode(c * mix(.04, 1., uDim)), 1.); return;
  }
  vec3 alb = vC.rgb * vC.rgb;
  vec2 uv = abs(n.x) > .6 ? vP.zy : abs(n.z) > .6 ? vP.xy : vP.xz;
  float grain = texture(uStone, uv * .31).r * .65 + texture(uStone, uv * 1.7 + .37).r * .35;
  alb *= vK == 3 ? .97 + .06 * grain : .90 + .20 * grain;
  float ao = vC.a;
  if (vK == 1) {                                      // Quaderfugen am Portal
    float row = floor(vP.y / .62);
    vec2 q = vec2(vP.x + mod(row, 2.) * .7, vP.y);
    vec2 d = vec2(abs(fract(q.x / 1.4 + .5) - .5) * 1.4, abs(fract(q.y / .62 + .5) - .5) * .62);
    vec2 w = fwidth(vP.xy) + .0005;
    float joint = min(smoothstep(.004 - w.x, .004 + w.x, d.x), smoothstep(.004 - w.y, .004 + w.y, d.y));
    alb *= mix(.80, 1., joint);
    float id = texture(uStone, vec2(floor(q.x / 1.4 + .5) * .37, row * .23)).r;
    alb *= .96 + .08 * id;
  }
  bool inside = vP.z < -.01;
  if (vK != 3 && inside) {
    ao *= 1. - .34 * exp(-vP.y * 2.4) * step(.3, 1. - abs(n.y));
    ao *= 1. - .25 * exp(-(vP.z + uLength) * 1.6) * step(abs(n.z), .5);
  }
  vec3 e = daylight(vP, n, ao);
  if (!inside) e *= mix(.62, .84, smoothstep(0., 8., vP.y)) * (1. - .25 * exp(-vP.y * 1.8));
  vec3 c = alb * (e + SUN * 2.1 * sunlight(vP, n)) * uLight;
  c *= mix(.012, 1., lit(vP));
  o = vec4(encode(haze(c, vP)), 1.);
}`;

/* ── Rahmen ──────────────────────────────────────────────────────────── */

export const metalFrag = `${HEAD}
uniform sampler2D uStone;
in vec3 vP; in vec3 vN; in vec4 vC; flat in int vK;
out vec4 o;
${LIGHT}${ENV}${OUT}
void main(){
  vec3 n = normalize(vN);
  vec3 v = normalize(uEye - vP);
  vec2 uv = vP.xy + vP.z * .7;
  float leaf = texture(uStone, uv * mat2(.83, -.56, .56, .83) * 5.3).r;
  float fine = texture(uStone, uv * mat2(.6, .8, -.8, .6) * 17.).r;
  n = normalize(n + (vec3(leaf, fine, leaf * fine) - vec3(.5, .5, .25)) * (vK == 4 ? .05 : .03));
  vec3 r = reflect(-v, n);
  vec3 e = daylight(vP, n, vC.a);
  vec3 c;
  if (vK == 4) {
    vec3 gold = mix(vec3(.93, .64, .28), vec3(1.0, .71, .34), leaf);
    c = gold * (environment(vP, r, .5) * .68 + e * .16);
    c = mix(c, vec3(.34, .13, .06) * e, smoothstep(.70, .95, fine) * .14); // Bolus scheint durch
  } else {
    float f = .04 + .5 * pow(1. - max(dot(n, v), 0.), 5.);
    c = vC.rgb * vC.rgb * e + environment(vP, r, .3) * f * .5;
  }
  c *= uLight * mix(.015, 1., lit(vP));
  o = vec4(encode(haze(c, vP)), 1.);
}`;

/* ── Parkett ─────────────────────────────────────────────────────────── */

export const floorVert = `#version 300 es
layout(location=0) in vec2 aQ;
uniform mat4 uVP; uniform float uLength;
out vec3 vP;
void main(){
  vP = vec3(aQ.x * 11., 0., mix(12., -uLength - .1, aQ.y));
  gl_Position = uVP * vec4(vP, 1.);
}`;

export const floorFrag = `${HEAD}
uniform sampler2D uParquet, uMirror, uStone;
uniform vec2 uRes;
uniform float uReflect;
in vec3 vP;
out vec4 o;
${LIGHT}${OUT}
void main(){
  vec2 uv = mat2(.7071, -.7071, .7071, .7071) * vP.xz / 2.4;
  vec4 wood = texture(uParquet, uv);
  float wear = texture(uStone, vP.xz * .11).r;
  vec3 alb = wood.rgb * wood.rgb * (.92 + .16 * wear);
  float inside = smoothstep(.1, -.9, vP.z);
  float ao = 1. - .45 * exp(-max(WALL_X - .1 - abs(vP.x), 0.) * 2.4) * inside;
  ao *= 1. - .4 * exp(-abs(vP.z + uLength) * 1.8);
  ao *= mix(1. - .35 * exp(-vP.z * 1.4), 1., inside);
  vec3 e = daylight(vP, vec3(0., 1., 0.), ao) * mix(.74, 1., inside);
  vec3 c = alb * e * uLight;

  vec3 v = normalize(uEye - vP);
  float f = .11 + .89 * pow(1. - v.y, 4.2);
  vec3 r;
  if (uReflect > .5) {
    // Jede Diele liegt minimal anders: das bricht die Spiegelung wie bei echtem Wachs
    vec2 p = gl_FragCoord.xy / uRes + (wood.a - .5) * vec2(.012, .05) + (wear - .5) * .006;
    float s = .010 + .014 * wear;
    r  = texture(uMirror, p).rgb * .28;
    r += texture(uMirror, p + vec2(0.,  s)).rgb * .2;
    r += texture(uMirror, p + vec2(0., -s)).rgb * .2;
    r += texture(uMirror, p + vec2( s * .5,  s * 2.2)).rgb * .16;
    r += texture(uMirror, p + vec2(-s * .5, -s * 2.2)).rgb * .16;
    r = pow(r, vec3(2.2));
  } else r = vec3(.62, .60, .56) * uLight;
  c = mix(c, r, clamp(f * .9 + .035, 0., .66) * (.75 + .5 * wear));
  c *= mix(.03, 1., uDim);
  o = vec4(encode(haze(c, vP)), 1.);
}`;

/* ── Flächen auf der Wand: Bilder, Schatten, Inschrift ───────────────── */

export const quadVert = `#version 300 es
layout(location=0) in vec2 aQ;
uniform mat4 uVP; uniform vec3 uC, uR, uU;
uniform vec2 uHalf;
out vec2 vUv; out vec2 vL; out vec3 vP;
void main(){
  vec2 q = aQ * vec2(.5, 1.) + vec2(.5, 0.);          // aQ.x: −1…1, aQ.y: 0…1
  vUv = vec2(q.x, 1. - q.y);
  vL = (q * 2. - 1.) * uHalf;
  vP = uC + uR * vL.x + uU * vL.y;
  gl_Position = uVP * vec4(vP, 1.);
}`;

export const paintFrag = `${HEAD}
uniform sampler2D uTex;
uniform vec3 uN;
uniform float uReady, uGloss, uSelf;
in vec2 vUv; in vec2 vL; in vec3 vP;
out vec4 o;
${ENV}${OUT}
void main(){
  vec3 c = mix(vec3(.10, .095, .09), texture(uTex, vUv).rgb, uReady);
  // Firnis: Das Oberlicht wandert beim Gehen als matter Glanz über die Leinwand
  vec3 v = normalize(uEye - vP);
  float f = pow(1. - max(dot(uN, v), 0.), 4.);
  c += environment(vP, reflect(-v, uN), 1.4) * f * uGloss;
  c *= uLight * mix(.012, 1., max(uDim, uSelf));
  o = vec4(encode(haze(c, vP)), 1.);
}`;

/** Weicher Schatten eines Rechtecks und Lichtkegel des Strahlers, in einem Durchgang. */
export const shadowFrag = `${HEAD}
uniform vec2 uBox;
uniform vec4 uSoft;   // Weichheit, Stärke, Versatz x, Versatz y
uniform vec3 uGlow;   // Lichtkegel: Radius x, Radius y, Stärke
in vec2 vUv; in vec2 vL; in vec3 vP;
out vec4 o;
void main(){
  vec2 d = max(abs(vL - uSoft.zw) - uBox, 0.);
  float s = uSoft.y * exp(-dot(d, d) / (uSoft.x * uSoft.x));
  vec2 dc = max(abs(vL) - uBox, 0.);
  s = max(s, uSoft.y * .8 * exp(-dot(dc, dc) / (uSoft.x * uSoft.x * .05)));   // Kontaktschatten
  float fade = smoothstep(1., .8, max(abs(vUv.x - .5), abs(vUv.y - .5)) * 2.);
  float g = uGlow.z * exp(-dot(vL / uGlow.xy, vL / uGlow.xy)) * fade * uLight;
  o = vec4(vec3(1., .95, .86) * g, s * fade);
}`;

export const letterFrag = `${HEAD}
uniform sampler2D uTex, uStone;
uniform float uShow;
in vec2 vUv; in vec2 vL; in vec3 vP;
out vec4 o;
${ENV}${OUT}
void main(){
  float m = texture(uTex, vUv).r;
  vec2 px = 1. / vec2(textureSize(uTex, 0));
  #define B(o, l) textureLod(uTex, vUv + (o) * px, l).r
  vec2 g = vec2(B(vec2(5., 0.), 2.) - B(vec2(-5., 0.), 2.), B(vec2(0., -5.), 2.) - B(vec2(0., 5.), 2.));
  float leaf = texture(uStone, vL * 1.9).r;
  // Eingetieft: Die Flanken fallen zur Buchstabenmitte hin ab
  vec3 n = normalize(vec3(g * .95 + (leaf - .5) * .05, 1.));
  vec3 r = reflect(-normalize(uEye - vP), n);
  vec3 gold = mix(vec3(.80, .54, .24), vec3(.98, .74, .40), leaf);
  float lit = .62 + .75 * clamp(n.y, -1., 1.);
  vec3 c = gold * (environment(vP, r, 1.2) * .30 + lit * .62);
  // Glanz, der einmal über die Schrift läuft, wenn das Licht angeht
  float sweep = exp(-pow((vUv.x * .8 + vUv.y * .3 - uShow * 1.5 + .2) * 7., 2.)) * step(uShow, .999);
  c += vec3(1., .86, .6) * sweep * .8;
  c *= uLight * mix(.06, 1., uDim);
  float a = m * smoothstep(0., .5, uShow);
  // feine Schattenkante über den Buchstaben: sie liegen tiefer als der Stein
  float edge = clamp(B(vec2(0., 6.), 1.5) - m, 0., 1.) * .16 * uShow;
  o = vec4(encode(c) * a, max(a, edge));
}`;

/* ── Einmalig erzeugte Texturen ──────────────────────────────────────── */

export const bakeVert = `#version 300 es
layout(location=0) in vec2 aQ;
out vec2 vUv;
void main(){ vUv = aQ * vec2(.5, 1.) + vec2(.5, 0.); gl_Position = vec4(aQ.x, aQ.y * 2. - 1., 0., 1.); }`;

/** Kachelbares Korn für Stein, Blattgold und Bohnerwachs. */
export const bakeStone = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
${NOISE}
void main(){
  float a = 0., k = .5, f = 4.;
  for (int i = 0; i < 6; i++) { a += k * vnoise(vUv * f + float(i) * 3., vec2(f)); f *= 2.; k *= .55; }
  o = vec4(vec3(clamp((a - .52) * 1.9 + .5, 0., 1.)), 1.);
}`;

/** Fischgrätparkett in Eiche: Farbe in rgb, Neigung der einzelnen Diele in a. */
export const bakeParquet = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
${NOISE}
void main(){
  const float L = 6., T = 24.;
  vec2 p = vUv * T;
  vec2 c = floor(p);
  float u = mod(c.x - c.y, 2. * L);
  vec2 q; vec2 id;
  if (u < L) { q = vec2(u + fract(p.x), fract(p.y)); id = vec2(mod(c.x - u, T), c.y); }
  else { float v = 2. * L - 1. - u; q = vec2(v + fract(p.y), fract(p.x)); id = vec2(c.x, mod(c.y - v, T) + 100.); }
  float r1 = hash(id + 1.7), r2 = hash(id * 1.3 + 7.1), r3 = hash(id * 2.1 + 3.3);
  vec2 g = vec2(q.x * .55 + r1 * 40., q.y * 9. + r2 * 40.);
  float grain = vnoise(g, vec2(4096.)) * .6 + vnoise(g * vec2(2.3, 3.1), vec2(4096.)) * .4;
  float ring = sin((q.y * 5. + vnoise(vec2(q.x * .5 + r3 * 30., q.y * 2.), vec2(4096.)) * 5. + r2 * 9.) * 2.6) * .5 + .5;
  vec3 light = vec3(.735, .565, .385), dark = vec3(.545, .385, .240);
  vec3 col = mix(dark, light, clamp(.42 + (r1 - .5) * .62 + (grain - .5) * .55 + (ring - .5) * .16, 0., 1.));
  col = mix(col, col * vec3(1.04, .97, .92), r3);
  vec2 e = min(q, vec2(L, 1.) - q);
  float gap = smoothstep(.0, .055, min(e.x, e.y));
  col *= mix(.42, 1., gap);
  o = vec4(col, r2);
}`;
